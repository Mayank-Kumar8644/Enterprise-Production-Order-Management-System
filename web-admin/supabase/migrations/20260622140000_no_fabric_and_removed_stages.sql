-- No Fabric handling.
-- Two new item stages, both must carry NO active worker in raw (same rule as the other
-- queue/terminal stages and onHold):
--   * noFabric — the view-only app user flagged the item as having no fabric. It is pulled out of the
--     QR/cutting flow and parked in the web "No Fabric" tab for an admin to remove or replace (edit SKU).
--   * removed  — the item was removed (or replaced by a new SKU). It is excluded from all
--     manufacturing/worker/QR/wage flows and is shown ONLY on the order detail page tagged "Removed".
-- Add both to the assignment-integrity guard's forbidden-worker list. readyForRework stays excluded
-- (it intentionally keeps the original tailor for rework gating).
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
    'onHold',
    'noFabric',
    'removed'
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

DROP TRIGGER IF EXISTS trg_enforce_order_item_assignment_integrity ON indubindu_order_items;

CREATE TRIGGER trg_enforce_order_item_assignment_integrity
BEFORE INSERT OR UPDATE ON indubindu_order_items
FOR EACH ROW
EXECUTE FUNCTION enforce_order_item_assignment_integrity();

-- Index the No Fabric tab lookup (items that were ever flagged noFabric, regardless of current stage,
-- since resolved rows move to 'removed' but stay listed until cleared).
CREATE INDEX IF NOT EXISTS indubindu_order_items_no_fabric_idx
  ON indubindu_order_items ((raw->>'noFabricAt'))
  WHERE raw->>'noFabricAt' IS NOT NULL;
