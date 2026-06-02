-- Migration: Enforce assignment integrity on order items in queue and terminal stages
-- Ensures raw JSONB metadata cannot contain assignedWorkerId/Name when in queue/terminal stages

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
    'readyForRework',
    'shipped',
    'delivered',
    'cancelled'
  ) THEN
    -- Check if raw contains non-null assignedWorkerId or assignedWorkerName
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
