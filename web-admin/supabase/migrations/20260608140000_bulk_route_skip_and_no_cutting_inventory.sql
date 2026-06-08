-- Inventory-check bulk routing: make "Send to Cutting" / "Send to QC" robust and correct.
--
-- Three behaviour changes vs 20260603193000 (forward-guard version):
--   1. CUTTING never consumes ready stock. Routing to readyForCutting forces use_inventory = false,
--      so a stray client flag (or a matching-size variant) can no longer deduct inventory. Cutting
--      just queues the item to be made.
--   2. QC deducts EXACTLY ONE unit per item (each order item is a single piece).
--   3. A row that cannot be routed is SKIPPED, not raised — so one bad row never rolls back the whole
--      batch (the "I send several for QC and they all come back / nothing happens" bug). Specifically:
--        - a QC row with no matching variant, or whose variant is out of stock (incl. exhausted by an
--          earlier row in the SAME batch sharing the SKU+size), is skipped — the remaining units are
--          handed out one-by-one and the rest stay in Inventory Check, untouched;
--        - a row already past the cutting/QC decision point (or already at the requested stage) is
--          skipped idempotently.
--      Only the routed rows are returned (the caller reconciles selection/UI from the returned set).
create or replace function public.indubindu_bulk_route_items(route_requests jsonb)
returns setof public.indubindu_order_items
language plpgsql
security definer
set search_path = public
as $$
declare
  request_count integer;
  request_row jsonb;
  request_index integer := 0;
  target_item public.indubindu_order_items%rowtype;
  inventory_row public.indubindu_inventory_variants%rowtype;
  inventory_found boolean;
  item_id text;
  raw_item_id text;
  next_stage text;
  current_stage text;
  use_inventory boolean;
  inventory_id text;
  used_quantity integer;
  worker_id integer;
  now_value timestamptz := now();
  timeline jsonb;
  next_raw jsonb;
  updated_ids text[] := array[]::text[];
  touched_order_ids text[] := array[]::text[];
begin
  if jsonb_typeof(route_requests) <> 'array' then
    raise exception 'route_requests must be a JSON array';
  end if;

  request_count := jsonb_array_length(route_requests);
  if request_count = 0 then
    raise exception 'At least one item is required';
  end if;
  if request_count > 200 then
    raise exception 'A maximum of 200 items can be routed at once';
  end if;

  for request_row in select value from jsonb_array_elements(route_requests) loop
    request_index := request_index + 1;
    raw_item_id := btrim(coalesce(request_row->>'itemId', request_row->>'id', ''));
    item_id := regexp_replace(raw_item_id, '(::|-)(KK|KP|KURTA|PANT|PANTS|PAJAMA|PYJAMA)$', '', 'i');
    next_stage := btrim(coalesce(request_row->>'nextStage', ''));
    use_inventory := coalesce((request_row->>'useInventory')::boolean, false);
    inventory_id := nullif(btrim(coalesce(request_row->>'inventoryId', '')), '');
    worker_id := nullif(btrim(coalesce(request_row->>'workerId', '')), '')::integer;

    if raw_item_id = '' then
      raise exception 'Item id is required at batch row %', request_index;
    end if;
    if next_stage not in ('readyForCutting', 'readyForQc') then
      raise exception 'Invalid routing stage "%" at batch row %', next_stage, request_index;
    end if;

    -- (1) Cutting NEVER consumes inventory.
    if next_stage = 'readyForCutting' then
      use_inventory := false;
    end if;
    -- A QC route with no inventory flag cannot proceed (QC = use ready stock) — skip it.
    if next_stage = 'readyForQc' and not use_inventory then
      continue;
    end if;

    select *
      into target_item
      from public.indubindu_order_items
      where id = raw_item_id
      for update;

    if not found then
      select *
        into target_item
        from public.indubindu_order_items
        where barcode = raw_item_id
        for update;
    end if;

    if not found and item_id <> raw_item_id then
      select *
        into target_item
        from public.indubindu_order_items
        where id = item_id
        for update;
    end if;

    if not found and item_id <> raw_item_id then
      select *
        into target_item
        from public.indubindu_order_items
        where barcode = item_id
        for update;
    end if;

    if not found then
      raise exception 'Item not found: %', item_id;
    end if;

    -- (3) Forward-only guard, now SKIP instead of abort: routing is only legitimate at the cutting/QC
    -- decision point. An item already at the requested stage is idempotent; one that advanced past the
    -- decision point is left where it is — neither aborts the rest of the batch.
    current_stage := coalesce(nullif(target_item.workflow_status, ''), target_item.raw->>'currentStage', '');
    if current_stage = next_stage then
      continue;
    end if;
    if current_stage not in ('', 'pendingConfirmation', 'confirmed', 'readyForCutting', 'inCutting') then
      continue;
    end if;

    used_quantity := 0;
    inventory_row := null;
    inventory_found := false;

    if use_inventory then
      if target_item.inventory_used is true and coalesce(target_item.inventory_quantity_used, 0) > 0 then
        -- Already consumed stock for this item on an earlier route — idempotent, no new deduction.
        used_quantity := target_item.inventory_quantity_used;
      else
        if inventory_id is not null then
          select *
            into inventory_row
            from public.indubindu_inventory_variants
            where id = inventory_id
            for update;
          inventory_found := found;
        else
          select *
            into inventory_row
            from public.indubindu_inventory_variants
            where product_code = coalesce(nullif(target_item.product_code, ''), nullif(target_item.sku, ''))
              and size = target_item.size
            order by updated_at desc nulls last
            limit 1
            for update;
          inventory_found := found;
        end if;

        -- (3) No matching variant, or it's out of stock (incl. exhausted earlier in this same batch)
        -- → SKIP this QC row rather than failing the batch.
        if not inventory_found or inventory_row.id is null or coalesce(inventory_row.quantity, 0) < 1 then
          continue;
        end if;

        -- (2) Deduct exactly one unit.
        used_quantity := 1;
        update public.indubindu_inventory_variants
        set quantity = quantity - used_quantity,
            is_manual_quantity = true,
            updated_at = now_value
        where id = inventory_row.id;
      end if;
    end if;

    -- Close the last still-open active (in*) timeline entry before appending the routed stage,
    -- so durations stay continuous and the history never carries a dangling open stage.
    with elems as (
      select e.value, e.ordinality
      from jsonb_array_elements(coalesce(target_item.raw->'stageTimeline', '[]'::jsonb))
        with ordinality as e(value, ordinality)
    ),
    last_open as (
      select max(ordinality) as ord
      from elems
      where (value->>'stage') like 'in%' and (value->'completedAt') is null
    )
    select coalesce(jsonb_agg(
      case when last_open.ord is not null and elems.ordinality = last_open.ord
        then elems.value || jsonb_build_object('completedAt', to_jsonb(now_value))
        else elems.value end
      order by elems.ordinality), '[]'::jsonb)
    into timeline
    from elems left join last_open on true;

    -- Append the routed (queue) stage unless it is already the open tail entry (de-dupe).
    -- Routed stages (readyForCutting / readyForQc) are QUEUE/ready states, NOT active work, so they
    -- carry NO workerId (only active in* stages get a worker, stamped when a worker picks the item up).
    if not (
      jsonb_array_length(timeline) > 0
      and (timeline->-1->>'stage') = next_stage
      and (timeline->-1->'completedAt') is null
    ) then
      timeline := timeline || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'stage', next_stage,
        'startedAt', now_value
      )));
    end if;

    next_raw := coalesce(target_item.raw, '{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object(
        'currentStage', next_stage,
        'workflowStatus', next_stage,
        'stageTimeline', timeline,
        'assignedWorkerId', null,
        'assignedWorkerName', null,
        'inventorySource', case when use_inventory and inventory_row.id is not null then coalesce(inventory_row.source, inventory_row.id) else target_item.raw->>'inventorySource' end,
        'qrGeneratedAt', now_value,
        'qrGeneratedBy', worker_id
      ));

    update public.indubindu_order_items
    set workflow_status = next_stage,
        inventory_used = use_inventory,
        inventory_status = case when use_inventory then 'in_stock' else 'out_of_stock' end,
        inventory_quantity_used = case when use_inventory then used_quantity else 0 end,
        updated_at = now_value,
        raw = next_raw
    where id = target_item.id;

    updated_ids := array_append(updated_ids, target_item.id);
    touched_order_ids := array_append(touched_order_ids, target_item.order_id);
  end loop;

  update public.indubindu_orders
  set status = 'inManufacturing',
      updated_at = now_value
  where id = any(touched_order_ids)
    and status in ('confirmed', 'pendingConfirmation');

  return query
    select *
    from public.indubindu_order_items
    where id = any(updated_ids)
    order by array_position(updated_ids, id);
end;
$$;
