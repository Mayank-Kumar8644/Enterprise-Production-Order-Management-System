-- =============================================================================
-- Migration: Enable Row Level Security on all indubindu_* tables
-- Project:   pxhotzevcvzqeapyxwig (InduBindu Active)
-- Date:      2026-05-20
--
-- Threat model:
--   Web Admin uses SUPABASE_SERVICE_ROLE_KEY => bypasses RLS entirely.
--   Mobile App uses SUPABASE_ANON_KEY => subject to these policies.
--   Goal: prevent anonymous clients from deleting data or accessing secrets,
--         while keeping read + workflow-update operations functional.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Enable RLS on every table
-- ---------------------------------------------------------------------------
ALTER TABLE public.indubindu_app_state             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_shopify_credentials   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_customers             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_orders                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_order_items           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_inventory_products    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_inventory_variants    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_team_users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_timeline_comments     ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. indubindu_shopify_credentials — COMPLETELY LOCKED
--    No policies => anon and authenticated get zero access.
--    Only service_role (Web Admin server) can read/write.
-- ---------------------------------------------------------------------------
-- (intentionally empty — no CREATE POLICY statements)

-- ---------------------------------------------------------------------------
-- 3. indubindu_app_state — SELECT, INSERT, UPDATE (upsert pattern)
--    The mobile app reads factory state and writes back updates.
--    DELETE is not granted.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "app_state_select" ON public.indubindu_app_state;
DROP POLICY IF EXISTS "app_state_insert" ON public.indubindu_app_state;
DROP POLICY IF EXISTS "app_state_update" ON public.indubindu_app_state;

CREATE POLICY "app_state_select"
  ON public.indubindu_app_state
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "app_state_insert"
  ON public.indubindu_app_state
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "app_state_update"
  ON public.indubindu_app_state
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 4. indubindu_customers — READ ONLY
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "customers_select" ON public.indubindu_customers;

CREATE POLICY "customers_select"
  ON public.indubindu_customers
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 5. indubindu_orders — SELECT + UPDATE (stage transitions)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "orders_select" ON public.indubindu_orders;
DROP POLICY IF EXISTS "orders_update" ON public.indubindu_orders;

CREATE POLICY "orders_select"
  ON public.indubindu_orders
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "orders_update"
  ON public.indubindu_orders
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 6. indubindu_order_items — SELECT + UPDATE (stage transitions)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "order_items_select" ON public.indubindu_order_items;
DROP POLICY IF EXISTS "order_items_update" ON public.indubindu_order_items;

CREATE POLICY "order_items_select"
  ON public.indubindu_order_items
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "order_items_update"
  ON public.indubindu_order_items
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 7. indubindu_inventory_products — READ ONLY
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "inventory_products_select" ON public.indubindu_inventory_products;

CREATE POLICY "inventory_products_select"
  ON public.indubindu_inventory_products
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 8. indubindu_inventory_variants — READ ONLY
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "inventory_variants_select" ON public.indubindu_inventory_variants;

CREATE POLICY "inventory_variants_select"
  ON public.indubindu_inventory_variants
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 9. indubindu_team_users — READ ONLY
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "team_users_select" ON public.indubindu_team_users;

CREATE POLICY "team_users_select"
  ON public.indubindu_team_users
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 10. indubindu_timeline_comments — SELECT + INSERT
--     Workers can read the timeline and add comments.
--     No UPDATE or DELETE.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "timeline_comments_select" ON public.indubindu_timeline_comments;
DROP POLICY IF EXISTS "timeline_comments_insert" ON public.indubindu_timeline_comments;

CREATE POLICY "timeline_comments_select"
  ON public.indubindu_timeline_comments
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "timeline_comments_insert"
  ON public.indubindu_timeline_comments
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);
