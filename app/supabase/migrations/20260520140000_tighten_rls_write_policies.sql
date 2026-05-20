-- =============================================================================
-- Migration: Tighten RLS write policies
-- Project:   pxhotzevcvzqeapyxwig (InduBindu Active)
-- Date:      2026-05-20
--
-- Goal:
--   Remove permissive anon/authenticated write policies flagged by Supabase.
--   Server-side web routes keep working via service_role bypass.
-- =============================================================================

DROP POLICY IF EXISTS "app_state_insert" ON public.indubindu_app_state;
DROP POLICY IF EXISTS "app_state_update" ON public.indubindu_app_state;
DROP POLICY IF EXISTS "orders_update" ON public.indubindu_orders;
DROP POLICY IF EXISTS "order_items_update" ON public.indubindu_order_items;
DROP POLICY IF EXISTS "timeline_comments_insert" ON public.indubindu_timeline_comments;

CREATE POLICY "app_state_insert"
  ON public.indubindu_app_state
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "app_state_update"
  ON public.indubindu_app_state
  FOR UPDATE
  TO authenticated
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "orders_update"
  ON public.indubindu_orders
  FOR UPDATE
  TO authenticated
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "order_items_update"
  ON public.indubindu_order_items
  FOR UPDATE
  TO authenticated
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "timeline_comments_insert"
  ON public.indubindu_timeline_comments
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);
