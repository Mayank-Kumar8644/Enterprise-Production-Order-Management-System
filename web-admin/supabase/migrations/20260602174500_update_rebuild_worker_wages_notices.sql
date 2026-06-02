-- Migration: Update indubindu_rebuild_worker_wages to automatically update compensation earnings for cancellation notices
-- Automatically updates compensation earnings for all cancellation notices based on current rates when wages are rebuilt

CREATE OR REPLACE FUNCTION public.indubindu_rebuild_worker_wages()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
declare
  item_record record;
  rebuilt_count integer := 0;
begin
  truncate table public.indubindu_worker_wage_events;
  truncate table public.indubindu_worker_daily_wages;

  for item_record in 
    select id 
    from public.indubindu_order_items 
    where raw ? 'stageTimeline' 
      and jsonb_array_length(raw->'stageTimeline') > 0 
  loop
    perform public.indubindu_rebuild_worker_wage_events_for_item(item_record.id);
    rebuilt_count := rebuilt_count + 1;
  end loop;

  -- Automatically update compensation earnings for all cancellation notices based on current rates
  update public.indubindu_worker_cancellation_notices n
  set compensation_earnings = public.indubindu_wage_rate_for(
    public.indubindu_wage_role_for_stage(n.stage_at_cancel),
    coalesce(i.product_type, i.raw->>'productType', '__misc__')
  )
  from public.indubindu_order_items i
  where n.item_id = i.id;

  perform public.indubindu_refresh_worker_daily_wages();

  return jsonb_build_object(
    'rebuiltItems', rebuilt_count,
    'rebuiltAt', now()
  );
end;
$function$;
