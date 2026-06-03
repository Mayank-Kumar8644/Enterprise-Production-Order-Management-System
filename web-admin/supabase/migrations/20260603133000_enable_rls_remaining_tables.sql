-- =============================================================================
-- Migration: Enable Row Level Security on the remaining indubindu_* tables
-- Date:      2026-06-03
-- =============================================================================

-- Enable RLS on the remaining 4 tables
ALTER TABLE public.indubindu_dashboard_refresh_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_wages_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_worker_daily_wages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indubindu_worker_wage_events ENABLE ROW LEVEL SECURITY;

-- 1. indubindu_dashboard_refresh_signals Policies
DROP POLICY IF EXISTS "dashboard_refresh_signals_select" ON public.indubindu_dashboard_refresh_signals;
CREATE POLICY "dashboard_refresh_signals_select"
  ON public.indubindu_dashboard_refresh_signals
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "dashboard_refresh_signals_all" ON public.indubindu_dashboard_refresh_signals;
CREATE POLICY "dashboard_refresh_signals_all"
  ON public.indubindu_dashboard_refresh_signals
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- 2. indubindu_wages_rates Policies
DROP POLICY IF EXISTS "wages_rates_select" ON public.indubindu_wages_rates;
CREATE POLICY "wages_rates_select"
  ON public.indubindu_wages_rates
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 3. indubindu_worker_wage_events Policies
DROP POLICY IF EXISTS "worker_wage_events_select" ON public.indubindu_worker_wage_events;
CREATE POLICY "worker_wage_events_select"
  ON public.indubindu_worker_wage_events
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 4. indubindu_worker_daily_wages Policies
-- Only service role (Web Admin server-side) reads/writes this table.
-- No public policies created to keep it secure.
