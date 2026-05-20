-- =============================================================================
-- Migration: Merge legacy split KS rows back into a single order-item row
-- Project:   pxhotzevcvzqeapyxwig (InduBindu Active)
-- Date:      2026-05-20
--
-- Context:
--   Older sync logic split KS...D sets into separate Kurta/Pants order-item rows.
--   Current product rule is: keep one DB row, but print two QR cards on the web.
-- =============================================================================

SET statement_timeout = 0;
SET lock_timeout = 0;

DO $$
DECLARE
  rec RECORD;
  keep_row public.indubindu_order_items%ROWTYPE;
  merged_codes text[];
  merged_note text;
  merged_raw jsonb;
  sibling_note text;
  fallback_barcode text;
BEGIN
  FOR rec IN
    SELECT
      order_id,
      upper(coalesce(raw->>'parentSku', product_code, '')) AS parent_sku,
      coalesce(size, 'NA') AS normalized_size,
      coalesce(
        nullif(regexp_replace(coalesce(raw->>'id', ''), '^gid://shopify/LineItem/', ''), ''),
        substring(coalesce(raw->>'id', id) FROM '(?:MI-SH-|^O-)\d+-(\d+)-\d+$'),
        substring(id FROM '(?:MI-SH-|^O-)\d+-(\d+)-\d+$'),
        nullif(variant_id, ''),
        id
      ) AS line_token,
      array_agg(
        id ORDER BY
          CASE workflow_status
            WHEN 'delivered' THEN 160
            WHEN 'shipped' THEN 150
            WHEN 'readyForShipping' THEN 140
            WHEN 'inPackaging' THEN 130
            WHEN 'readyForPackaging' THEN 120
            WHEN 'rework' THEN 110
            WHEN 'inRework' THEN 100
            WHEN 'readyForRework' THEN 90
            WHEN 'inHandwork' THEN 80
            WHEN 'readyForHandwork' THEN 70
            WHEN 'inStitching' THEN 60
            WHEN 'readyForStitching' THEN 50
            WHEN 'inCutting' THEN 40
            WHEN 'readyForCutting' THEN 30
            WHEN 'readyForQc' THEN 20
            WHEN 'confirmed' THEN 10
            WHEN 'cancelled' THEN -10
            ELSE 0
          END DESC,
          CASE WHEN inventory_used IS TRUE THEN 1 ELSE 0 END DESC,
          coalesce(inventory_quantity_used, 0) DESC,
          CASE WHEN nullif(btrim(coalesce(item_notes, '')), '') IS NOT NULL THEN 1 ELSE 0 END DESC,
          id ASC
      ) AS grouped_ids
    FROM public.indubindu_order_items
    WHERE upper(coalesce(raw->>'parentSku', product_code, '')) ~ '^KS\d{1,3}[A-Z]\d{2,5}D$'
    GROUP BY 1, 2, 3, 4
  LOOP
    IF coalesce(array_length(rec.grouped_ids, 1), 0) = 0 THEN
      CONTINUE;
    END IF;

    SELECT * INTO keep_row
    FROM public.indubindu_order_items
    WHERE id = rec.grouped_ids[1];

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT
      array_agg(DISTINCT code ORDER BY code)
    INTO merged_codes
    FROM (
      SELECT nullif(btrim(unnest(coalesce(production_codes, '{}'::text[]))), '') AS code
      FROM public.indubindu_order_items
      WHERE id = ANY(rec.grouped_ids)
      UNION
      SELECT rec.parent_sku || '-KK' || substring(rec.parent_sku FROM '^KS(.*)D$')
      UNION
      SELECT rec.parent_sku || '-KP' || substring(rec.parent_sku FROM '^KS(.*)D$')
    ) codes
    WHERE code IS NOT NULL;

    SELECT nullif(btrim(item_notes), '')
    INTO sibling_note
    FROM public.indubindu_order_items
    WHERE id = ANY(rec.grouped_ids)
      AND nullif(btrim(item_notes), '') IS NOT NULL
    ORDER BY CASE WHEN id = rec.grouped_ids[1] THEN 0 ELSE 1 END, id
    LIMIT 1;

    merged_note := sibling_note;

    SELECT nullif(btrim(barcode), '')
    INTO fallback_barcode
    FROM public.indubindu_order_items
    WHERE id = ANY(rec.grouped_ids)
      AND nullif(btrim(barcode), '') IS NOT NULL
    ORDER BY CASE WHEN id = rec.grouped_ids[1] THEN 0 ELSE 1 END, id
    LIMIT 1;

    merged_raw := jsonb_strip_nulls(
      (coalesce(keep_row.raw, '{}'::jsonb)
        - 'subItemLabel'
        - 'sharedInstructions')
      || jsonb_build_object(
        'displaySku', rec.parent_sku,
        'parentSku', rec.parent_sku,
        'childSku', rec.parent_sku,
        'splitPieceIndex', 1,
        'splitPieceCount', 1,
        'dualQrCodes', to_jsonb(coalesce(merged_codes, ARRAY[]::text[]))
      )
      || CASE
        WHEN merged_note IS NOT NULL
          THEN jsonb_build_object(
            'itemNotes', merged_note,
            'adminNote', merged_note,
            'sharedInstructions', merged_note
          )
        ELSE '{}'::jsonb
      END
    );

    UPDATE public.indubindu_order_items
    SET
      product_code = rec.parent_sku,
      sku = rec.parent_sku,
      production_codes = coalesce(merged_codes, ARRAY[]::text[]),
      quantity = GREATEST(1, keep_row.quantity),
      unit_price = (
        SELECT max(coalesce(unit_price, 0))
        FROM public.indubindu_order_items
        WHERE id = ANY(rec.grouped_ids)
      ),
      line_price = (
        SELECT max(coalesce(line_price, 0))
        FROM public.indubindu_order_items
        WHERE id = ANY(rec.grouped_ids)
      ),
      barcode = coalesce(nullif(btrim(keep_row.barcode), ''), fallback_barcode),
      inventory_status = (
        SELECT inventory_status
        FROM public.indubindu_order_items
        WHERE id = ANY(rec.grouped_ids)
          AND nullif(btrim(coalesce(inventory_status, '')), '') IS NOT NULL
        ORDER BY
          CASE WHEN inventory_used IS TRUE THEN 1 ELSE 0 END DESC,
          coalesce(inventory_quantity_used, 0) DESC,
          id ASC
        LIMIT 1
      ),
      inventory_used = CASE
        WHEN EXISTS (
          SELECT 1 FROM public.indubindu_order_items
          WHERE id = ANY(rec.grouped_ids) AND inventory_used IS TRUE
        ) THEN TRUE
        WHEN EXISTS (
          SELECT 1 FROM public.indubindu_order_items
          WHERE id = ANY(rec.grouped_ids) AND inventory_used IS FALSE
        ) THEN FALSE
        ELSE keep_row.inventory_used
      END,
      inventory_quantity_used = (
        SELECT max(coalesce(inventory_quantity_used, 0))
        FROM public.indubindu_order_items
        WHERE id = ANY(rec.grouped_ids)
      ),
      item_notes = merged_note,
      raw = merged_raw
    WHERE id = keep_row.id;

    IF coalesce(array_length(rec.grouped_ids, 1), 0) > 1 THEN
      DELETE FROM public.indubindu_order_items
      WHERE id = ANY(rec.grouped_ids[2:array_length(rec.grouped_ids, 1)]);
    END IF;
  END LOOP;

  UPDATE public.indubindu_orders AS orders
  SET
    total_items = recalculated.total_items,
    updated_at = now()
  FROM (
    SELECT order_id, coalesce(sum(GREATEST(quantity, 1)), 0)::integer AS total_items
    FROM public.indubindu_order_items
    GROUP BY order_id
  ) AS recalculated
  WHERE orders.id = recalculated.order_id
    AND orders.total_items IS DISTINCT FROM recalculated.total_items;
END $$;
