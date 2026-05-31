import type { ManufacturingItem, Order } from '../types';

type CancellationSource = Partial<ManufacturingItem & Order> & {
  raw?: Record<string, unknown>;
  cancelReason?: string;
  cancelledAt?: string;
};

const normalize = (value: unknown) => String(value || '').trim().toLowerCase();

export const isOrderCancelled = (source: CancellationSource | null | undefined) => {
  if (!source) return false;
  return [
    source.status,
    source.orderStatus,
    source.currentStage,
    source.workflowStatus,
  ].some((value) => normalize(value) === 'cancelled') || !!source.cancelledAt;
};

export const cancelledOrderMessage = (source: CancellationSource | null | undefined) => {
  const reason = String(source?.cancelReason || source?.raw?.cancelReason || '').trim();
  return reason
    ? `This order was cancelled by admin/Shopify. Reason: ${reason}. Please switch to another item or order.`
    : 'This order was cancelled by admin/Shopify. Please switch to another item or order.';
};
