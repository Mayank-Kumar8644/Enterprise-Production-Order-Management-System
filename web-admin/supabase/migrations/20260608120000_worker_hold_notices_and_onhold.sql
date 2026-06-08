-- Hold/Resume support.
-- 1) Worker hold notices: created when an order is put ON HOLD while a worker is actively working on
--    an item. The app reads this on refresh to show a one-time popup ("put on hold, you've been paid").
--    Unlike cancellation, the PAY is recorded in the normal wage ledger (the active stage entry is
--    closed with completedAt), so this notice is purely a notification — its earnings field is only
--    used for the popup message and is NOT folded into earnings totals by the app.
create table if not exists public.indubindu_worker_hold_notices (
  id text primary key,
  worker_id bigint not null,
  item_id text not null,
  order_id text not null,
  order_number text,
  product_name text,
  compensation_earnings numeric not null default 0,
  stage_at_hold text not null,
  held_at timestamptz not null,
  dismissed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists indubindu_worker_hold_notices_worker_idx
  on public.indubindu_worker_hold_notices (worker_id, dismissed_at);

create index if not exists indubindu_worker_hold_notices_item_idx
  on public.indubindu_worker_hold_notices (item_id);

alter table public.indubindu_worker_hold_notices enable row level security;

create policy "Allow all reads" on public.indubindu_worker_hold_notices
  for select using (true);

create policy "Allow service writes" on public.indubindu_worker_hold_notices
  for all using (true) with check (true);

-- 2) onHold is a queue/terminal-like stage: it must carry no active worker in raw (same as the other
--    ready/terminal stages). Add it to the assignment-integrity guard's forbidden list. readyForRework
--    remains intentionally excluded (it keeps the original tailor for rework gating).
CREATE OR REPLACE FUNCTION enforce_order_item_assignment_integrity()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.workflow_status IN (
    'pendingConfirmation',
    'readyForCutting',
    'readyForStitching',
    'readyForHandwork',
    'readyForQc',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled',
    'onHold'
  ) THEN
    IF NEW.raw IS NOT NULL AND (
      (NEW.raw ? 'assignedWorkerId' AND (NEW.raw->>'assignedWorkerId') IS NOT NULL) OR
      (NEW.raw ? 'assignedWorkerName' AND (NEW.raw->>'assignedWorkerName') IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Data integrity violation: Order item % in queue/terminal stage % cannot have an assigned worker in raw metadata.',
        NEW.id, NEW.workflow_status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
