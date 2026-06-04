import type { AppState, DashboardStats, Order, OrderItem, OrderStatus, ProductFabricRule, User } from './domain';
import { getWorkerItemEarningRate } from './state';

const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);

const ROLE_PREFIX: Record<User['role'], string> = {
  admin: 'ADM',
  manager: 'MGR',
  cutting: 'CUT',
  tailor: 'TLR',
  handwork: 'HND',
  qc: 'QC',
  packing: 'PKG',
};

const PRIORITY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const PAYMENT_RANK: Record<string, number> = {
  prepaid: 0,
  cod: 1,
};

const normalizeSizeToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const ROLE_EARNING_RATE: Record<string, number> = {
  cutting: 140,
  tailor: 180,
  handwork: 160,
  qc: 110,
  packing: 90,
};

const LOW_FABRIC_ALERT_AMOUNT = 5;

const STAGES_ALLOWING_SIZE_EDIT = new Set([
  'pendingConfirmation',
  'confirmed',
  'readyForCutting',
  'inCutting',
]);

const ASSIGNABLE_ROLE_BY_STAGE: Record<string, string> = {
  readyForCutting: 'cutting',
  inCutting: 'cutting',
  readyForStitching: 'tailor',
  inStitching: 'tailor',
  readyForRework: 'tailor',
  inRework: 'tailor',
  rework: 'tailor',
  readyForHandwork: 'handwork',
  inHandwork: 'handwork',
  readyForQc: 'qc',
  inQualityCheck: 'qc',
  inPackaging: 'packing',
  readyForShipping: 'packing',
};

const ACTIVE_ASSIGNMENT_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
  'inQualityCheck',
]);

const MANUFACTURING_ACTIVE_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
  'inQualityCheck',
]);

const MANUFACTURING_QUEUE_STAGES = new Set([
  'readyForCutting',
  'inCutting',
  'readyForStitching',
  'inStitching',
  'readyForRework',
  'inRework',
  'rework',
  'readyForHandwork',
  'inHandwork',
  'readyForQc',
  'inQualityCheck',
  'inPackaging',
  'readyForShipping',
]);

const normalizeShipmentStage = (stage: string) => {
  if (stage === 'readyForPackaging' || stage === 'inPackaging') return 'readyForShipping';
  return stage;
};

const INVENTORY_DECISION_REQUIRED_STAGES = new Set(['confirmed', 'readyForCutting', 'inCutting']);

const CANCEL_RESTORE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

const shouldKeepAssignmentForStage = (stage: string) => ACTIVE_ASSIGNMENT_STAGES.has(stage);

const resolveOriginalTailorForRework = (state: AppState, item: OrderItem): User | undefined => {
  const timeline = Array.isArray(item.stageTimeline) ? [...item.stageTimeline].reverse() : [];
  for (const event of timeline) {
    if (!['inStitching', 'readyForStitching'].includes(String(event.stage || ''))) continue;
    const workerId = Number(event.workerId || 0);
    const worker = state.users.find((entry) => entry.id === workerId && entry.role === 'tailor');
    if (worker) return worker;
  }

  return state.users.find((entry) => entry.id === Number(item.assignedWorkerId || 0) && entry.role === 'tailor');
};

const normalizeSku = (value: unknown) => String(value || '').trim().toLowerCase();
const normalizeName = (value: unknown) => String(value || '').trim().toLowerCase();
const FABRIC_FREE_READMADE_TOKENS = ['saree', 'dupatta'];

const isFabricFreeReadymadeItem = (item: OrderItem) => {
  const haystack = `${normalizeName(item.productName)} ${normalizeSku(item.sku)}`;
  return FABRIC_FREE_READMADE_TOKENS.some((token) => haystack.includes(token));
};

const getApplicableFabricRule = (state: AppState, item: OrderItem) => {
  const sku = normalizeSku(item.sku);
  const productName = normalizeName(item.productName);

  const bySkuPrefix = state.productFabricRules.find((rule) => {
    const prefix = normalizeSku(rule.skuPrefix);
    return !!prefix && sku.startsWith(prefix);
  });
  if (bySkuPrefix) return bySkuPrefix;

  const byProductName = state.productFabricRules.find((rule) => {
    const token = normalizeName(rule.productName);
    return !!token && productName.includes(token);
  });
  if (byProductName) return byProductName;

  return undefined;
};

const findFabricBySkuSuffix = (state: AppState, item: OrderItem) => {
  const sku = normalizeSku(item.sku).replace(/\s+/g, '');
  if (!sku) return undefined;

  return [...state.fabricInventory]
    .filter((entry) => !!String(entry.code || '').trim())
    .sort((a, b) => String(b.code).length - String(a.code).length)
    .find((entry) => sku.endsWith(normalizeSku(entry.code)));
};

const pushFabricWarning = (state: AppState, title: string, message: string) => {
  state.notifications.unshift({
    id: `note-${Date.now().toString(36)}`,
    title,
    message,
    level: 'warning',
    createdAt: new Date().toISOString(),
  });
  state.notifications = state.notifications.slice(0, 50);
};

const deductFabricForItem = (state: AppState, item: OrderItem) => {
  if (item.inventoryUsed && Number(item.inventoryQuantityUsed || 0) > 0) {
    return;
  }
  if (isFabricFreeReadymadeItem(item)) {
    return;
  }

  const qty = Math.max(1, Number(item.quantity || 1));
  const fabric = findFabricBySkuSuffix(state, item);
  if (!fabric) {
    pushFabricWarning(
      state,
      'Fabric code not matched from SKU',
      `No fabric code suffix matched for SKU ${item.sku || 'N/A'}.`
    );
    return;
  }

  const rule = getApplicableFabricRule(state, item);
  const usagePerUnit = Math.max(0, Number(rule?.amountPerUnit || 0));
  const requiredAmount = Math.max(usagePerUnit || 1, 0.1) * qty;

  if (!rule) {
    pushFabricWarning(
      state,
      'Fabric usage rule missing',
      `No product rule found for ${item.productName}. Used default 1 meter per unit.`
    );
  }

  fabric.amountLeft = Math.max(0, Number((fabric.amountLeft - requiredAmount).toFixed(2)));
};

const sortOrders = (a: Order, b: Order) => {
  const aTime = Date.parse(String(a.createdAt || '')) || Date.parse(String(a.updatedAt || '')) || 0;
  const bTime = Date.parse(String(b.createdAt || '')) || Date.parse(String(b.updatedAt || '')) || 0;
  if (aTime !== bTime) return bTime - aTime;

  const payA = PAYMENT_RANK[a.paymentType || 'prepaid'] ?? 1;
  const payB = PAYMENT_RANK[b.paymentType || 'prepaid'] ?? 1;
  if (payA !== payB) return payA - payB;

  const ap = PRIORITY_RANK[(a as any).priority || 'low'] ?? 3;
  const bp = PRIORITY_RANK[(b as any).priority || 'low'] ?? 3;
  if (ap !== bp) return ap - bp;

  return String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''));
};

const inferOrderStatusFromItems = (items: OrderItem[]): OrderStatus => {
  if (!items.length) return 'confirmed';

  const stages = items.map((item) => normalizeShipmentStage(item.currentStage || item.workflowStatus || ''));
  if (stages.every((stage) => stage === 'cancelled')) return 'cancelled';
  if (stages.every((stage) => stage === 'delivered')) return 'delivered';
  if (stages.every((stage) => stage === 'shipped' || stage === 'delivered')) return 'shipped';
  if (stages.every((stage) => stage === 'readyForShipping' || stage === 'shipped' || stage === 'delivered')) return 'readyForShipping';
  if (stages.every((stage) => stage === 'pendingConfirmation')) return 'pendingConfirmation';
  if (stages.every((stage) => stage === 'confirmed')) return 'confirmed';
  if (stages.some((stage) => MANUFACTURING_QUEUE_STAGES.has(String(stage || '')))) return 'inManufacturing';
  return 'confirmed';
};

const coercePositiveInteger = (value: unknown, fallback: number) => {
  const next = Math.floor(Number(value));
  if (Number.isFinite(next) && next > 0) return next;
  return Math.max(1, Math.floor(Number(fallback) || 1));
};

const pushStageTimeline = (item: OrderItem, stage: string) => {
  if (!Array.isArray(item.stageTimeline)) item.stageTimeline = [];
  const last = item.stageTimeline[item.stageTimeline.length - 1];
  if (last?.stage === stage && !last.completedAt) return;

  const queueStage = String(stage || '').startsWith('readyFor');
  item.stageTimeline.push({
    stage: stage as any,
    startedAt: new Date().toISOString(),
    workerId: queueStage ? undefined : item.assignedWorkerId,
    workerName: queueStage ? undefined : item.assignedWorkerName,
  });
};

const generateSplitItemId = (state: AppState, baseId: string) => {
  let index = 1;
  let candidate = `${baseId}-S${index}`;
  while (state.items.some((entry) => entry.id === candidate)) {
    index += 1;
    candidate = `${baseId}-S${index}`;
  }
  return candidate;
};

const generateSplitBarcode = (state: AppState, baseBarcode: string, fallback: string) => {
  const root = String(baseBarcode || fallback || 'ITEM').trim();
  let index = 1;
  let candidate = `${root}-S${index}`;
  while (state.items.some((entry) => entry.barcode === candidate)) {
    index += 1;
    candidate = `${root}-S${index}`;
  }
  return candidate;
};

export function syncOrderState(state: AppState, orderId: string) {
  const order = state.orders.find((entry) => entry.id === orderId);
  if (!order) return;

  const relatedItems = state.items.filter((item) => item.orderId === order.id);
  order.totalItems = relatedItems.length;
  order.status = inferOrderStatusFromItems(relatedItems);
  order.updatedAt = new Date().toISOString();
}

export function getDashboardStats(state: AppState): DashboardStats {
  const today = new Date().toISOString().slice(0, 10);
  const archived = state.archivedMetrics || {
    archivedOrderCount: 0,
    archivedShippedCount: 0,
    archivedCancelledCount: 0,
    archivedDeliveredCount: 0,
    productCounts: {},
    qcDecisionCount: 0,
    qcRejectedCount: 0,
  };

  return {
    totalOrders: state.orders.length + Number(archived.archivedOrderCount || 0),
    codPending: state.orders.filter((o) => o.paymentType === 'cod' && o.status === 'pendingConfirmation').length,
    prepaidPending: state.orders.filter((o) => o.paymentType === 'prepaid' && o.status === 'pendingConfirmation').length,
    inManufacturing: state.orders.filter((o) => o.status === 'inManufacturing').length,
    readyToShip: state.orders.filter((o) => o.status === 'readyForShipping').length,
    shipped: state.orders.filter((o) => o.status === 'shipped').length + Number(archived.archivedShippedCount || 0),
    delivered: state.orders.filter((o) => o.status === 'delivered').length + Number(archived.archivedDeliveredCount || 0),
    cancelled: state.orders.filter((o) => o.status === 'cancelled').length + Number(archived.archivedCancelledCount || 0),
    delayedOrders: state.orders.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled' && o.dueDate < today).length,
    lowFabricAlerts: state.fabricInventory.filter((f) => Number(f.amountLeft || 0) <= LOW_FABRIC_ALERT_AMOUNT).length,
  };
}

export function listOrders(
  state: AppState,
  filters: {
    paymentType?: string;
    status?: string;
    search?: string;
  }
): Array<Order & { items: OrderItem[] }> {
  const searchToken = String(filters.search || '').trim().toLowerCase();

  // Optimization: Group items by orderId once to avoid nested O(N*M) lookups
  const itemsByOrderId = new Map<string, OrderItem[]>();
  (state.items || []).forEach(item => {
    const id = String(item.orderId || '');
    const bucket = itemsByOrderId.get(id) || [];
    bucket.push(item);
    itemsByOrderId.set(id, bucket);
  });

  return (state.orders || [])
    .filter((order) => (filters.paymentType ? order.paymentType === filters.paymentType : true))
    .filter((order) => (filters.status ? order.status === filters.status : true))
    .filter((order) => {
      if (!searchToken) return true;
      const row = [
        order.id,
        order.orderNumber,
        order.customer,
        order.phone,
        order.customerEmail,
        order.address,
        order.pincode,
      ].join(' ').toLowerCase();
      return row.includes(searchToken);
    })
    .sort(sortOrders)
    .map((order) => ({
      ...order,
      items: itemsByOrderId.get(String(order.id || '')) || [],
    }));
}

export function updateOrder(state: AppState, orderId: string, payload: Record<string, any>) {
  const order = state.orders.find((entry) => entry.id === orderId);
  if (!order) {
    throw new Error('Order not found');
  }

  const action = String(payload.action || '').trim();
  const relatedItems = state.items.filter((entry) => entry.orderId === order.id);
  const now = new Date().toISOString();

  if (action === 'confirm') {
    order.status = 'confirmed';
    order.cancelReason = undefined;
    order.cancelledAt = undefined;
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) === 'pendingConfirmation') {
        item.currentStage = 'confirmed';
        item.workflowStatus = 'confirmed';
      }
      if (!item.inventoryStatus) {
        item.inventoryStatus = 'pending';
      }
    });
  } else if (action === 'cancel') {
    const cancelReason = String(payload.cancelReason || '').trim();
    order.status = 'cancelled';
    order.cancelReason = cancelReason || undefined;
    order.cancelledAt = now;
    relatedItems.forEach((item) => {
      item.currentStage = 'cancelled';
      item.workflowStatus = 'cancelled';
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
      if (!Array.isArray(item.stageTimeline)) item.stageTimeline = [];
      item.stageTimeline.push({
        stage: 'cancelled',
        completedAt: now,
        workerId: payload.workerId ? Number(payload.workerId) : undefined,
        workerName: payload.workerName ? String(payload.workerName) : undefined,
      });
    });
  } else if (action === 'restore') {
    if (order.status !== 'cancelled') {
      throw new Error('Only cancelled orders can be restored.');
    }
    const cancelledAtMs = Date.parse(String(order.cancelledAt || '')) || 0;
    if (!cancelledAtMs || Date.now() - cancelledAtMs > CANCEL_RESTORE_WINDOW_MS) {
      throw new Error('Restore window expired for this cancelled order.');
    }
    order.status = 'confirmed';
    order.cancelReason = undefined;
    order.cancelledAt = undefined;
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) === 'cancelled') {
        item.currentStage = 'confirmed';
        item.workflowStatus = 'confirmed';
        item.stageTimeline.push({
          stage: 'confirmed',
          completedAt: now,
          workerId: payload.workerId ? Number(payload.workerId) : undefined,
          workerName: payload.workerName ? String(payload.workerName) : undefined,
        });
      }
    });
  } else if (action === 'ship') {
    order.status = 'shipped';
    order.cancelReason = undefined;
    order.cancelledAt = undefined;
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) !== 'cancelled' && (item.currentStage || item.workflowStatus) !== 'delivered') {
        item.stageTimeline.push({
          stage: 'shipped',
          completedAt: now,
          workerId: payload.workerId ? Number(payload.workerId) : undefined,
          workerName: payload.workerName ? String(payload.workerName) : undefined,
        });
        item.currentStage = 'shipped';
        item.workflowStatus = 'shipped';
      }
    });
  } else if (action === 'deliver') {
    order.status = 'delivered';
    order.cancelReason = undefined;
    order.cancelledAt = undefined;
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) !== 'cancelled') {
        item.stageTimeline.push({
          stage: 'delivered',
          completedAt: now,
          workerId: payload.workerId ? Number(payload.workerId) : undefined,
          workerName: payload.workerName ? String(payload.workerName) : undefined,
        });
        item.currentStage = 'delivered';
        item.workflowStatus = 'delivered';
      }
    });
  } else if (action === 'comment') {
    const message = String(payload.comment || payload.message || '').trim();
    if (!message) {
      throw new Error('Comment text is required.');
    }

    const authorName = String(payload.commentAuthorName || payload.authorName || 'User').trim() || 'User';
    const authorRole = String(payload.commentAuthorRole || payload.authorRole || '').trim() || undefined;
    const authorId = String(payload.commentAuthorId || payload.authorId || '').trim() || undefined;
    if (!Array.isArray(order.timelineComments)) {
      order.timelineComments = [];
    }
    order.timelineComments.push({
      id: `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      authorId,
      authorName,
      authorRole,
      message,
      createdAt: now,
    });
  }

  if (payload.orderNotes !== undefined) {
    const nextOrderNote = String(payload.orderNotes || '').trim() || undefined;
    order.orderNotes = nextOrderNote;
    order.adminNote = nextOrderNote;
  }
  if (payload.address !== undefined) {
    order.address = String(payload.address || '').trim() || undefined;
  }
  if (payload.phone !== undefined) {
    order.phone = String(payload.phone || '').trim() || undefined;
  }
  if (payload.pincode !== undefined) {
    order.pincode = String(payload.pincode || '').trim() || undefined;
  }
  if (payload.shippingMethod !== undefined) {
    order.shippingMethod = String(payload.shippingMethod || '').trim() || undefined;
  }
  if (payload.awbNumber !== undefined) {
    order.awbNumber = String(payload.awbNumber || '').trim() || undefined;
  }

  order.updatedAt = new Date().toISOString();
  syncOrderState(state, order.id);

  return {
    ...order,
    items: relatedItems,
  };
}

export function updateItem(state: AppState, itemId: string, payload: Record<string, any>) {
  const item = state.items.find((entry) => entry.id === itemId || entry.barcode === itemId);
  if (!item) {
    throw new Error('Item not found');
  }

  const parentOrder = state.orders.find((entry) => entry.id === item.orderId);
  const orderIsTerminal = ['shipped', 'delivered', 'cancelled'].includes(String(parentOrder?.status || '').trim());

  if (TERMINAL_STAGES.has(item.currentStage || item.workflowStatus) && orderIsTerminal) {
    throw new Error('Terminal stage item cannot be updated');
  }

  const action = String(payload.action || '').trim();

  if (action === 'generate-qr') {
    if (typeof item.inventoryUsed !== 'boolean' || (item.inventoryStatus || 'pending') === 'pending') {
      throw new Error('Complete inventory decision (In Inventory / Not In Inventory) before generating QR/Barcode.');
    }

    const now = new Date().toISOString();
    const nextStage = String(payload.nextStage || '').trim();
    const useInventory = !!payload.useInventory;
    const inventoryId = String(payload.inventoryId || '').trim();
    const inventoryQuantityRequested = Math.max(0, Math.floor(Number(payload.inventoryQuantityUsed || 0)));
    if (useInventory) {
      const preferredInventory = inventoryId
        ? state.inventory.find((entry) => entry.id === inventoryId)
        : undefined;
      const fallbackInventory = state.inventory.find(
        (entry) => entry.sku === item.sku && normalizeSizeToken(entry.size) === normalizeSizeToken(item.size) && Number(entry.quantity || 0) > 0
      );
      const inventoryItem = preferredInventory && Number(preferredInventory.quantity || 0) > 0
        ? preferredInventory
        : fallbackInventory;
      if (!inventoryItem || Number(inventoryItem.quantity || 0) <= 0) {
        throw new Error('No matching ready inventory is available for this SKU/size.');
      }
      const availableQuantity = Math.max(0, Math.floor(Number(inventoryItem.quantity || 0)));
      const totalQuantity = Math.max(1, Math.floor(Number(item.quantity || 1)));
      const usedQuantity = Math.min(totalQuantity, availableQuantity, inventoryQuantityRequested || totalQuantity);
      if (usedQuantity <= 0) {
        throw new Error('Requested inventory quantity is not available.');
      }
      inventoryItem.quantity = Math.max(0, availableQuantity - usedQuantity);
      item.inventoryUsed = true;
      item.inventoryQuantityUsed = usedQuantity;
      item.inventorySource = inventoryItem.source;
      item.inventoryStatus = 'in_stock';
    }
    item.qrGeneratedAt = now;
    item.qrGeneratedBy = payload.workerId ? Number(payload.workerId) : undefined;
    if (nextStage === 'readyForCutting' || nextStage === 'readyForQc') {
      item.currentStage = nextStage as any;
      item.workflowStatus = nextStage as any;
      if (nextStage === 'readyForCutting' && item.inventoryStatus !== 'in_stock') {
        item.inventoryStatus = 'out_of_stock';
      }
      pushStageTimeline(item, nextStage as any);
    }
    if (!item.inventoryStatus) {
      item.inventoryStatus = 'pending';
    }
    const order = state.orders.find((entry) => entry.id === item.orderId);
    if (order) {
      order.status = 'confirmed';
      order.updatedAt = now;
    }
    return item;
  }

  if (action === 'mark-qr-downloaded') {
    item.qrDownloadedAt = new Date().toISOString();
    return item;
  }

  if (action === 'remove-from-qr-queue') {
    item.qrQueueRemovedAt = new Date().toISOString();
    return item;
  }

  if (action === 'remove-from-qc-queue') {
    item.qcQueueRemovedAt = new Date().toISOString();
    return item;
  }

  const inventoryDecisionPending = typeof item.inventoryUsed !== 'boolean';
  const stageForDecision = String(item.currentStage || item.workflowStatus || '');
  const shouldRequireInventoryDecision = INVENTORY_DECISION_REQUIRED_STAGES.has(stageForDecision);
  if ((action === 'transition' || action === 'assign' || action === 'unassign') && inventoryDecisionPending && shouldRequireInventoryDecision) {
    throw new Error('Decide inventory first (In Inventory / Not In Inventory) before stage or worker updates.');
  }
  if ((action === 'transition' || action === 'assign' || action === 'unassign') && inventoryDecisionPending && !shouldRequireInventoryDecision) {
    item.inventoryUsed = false;
    item.inventoryQuantityUsed = 0;
    item.inventorySource = undefined;
  }

  if (payload.size !== undefined) {
    const nextSize = String(payload.size || '').trim();
    if (nextSize) {
      const currentStage = String(item.currentStage || item.workflowStatus || '');
      if (!STAGES_ALLOWING_SIZE_EDIT.has(currentStage)) {
        throw new Error('Size can only be edited before cutting is complete.');
      }
      item.size = nextSize;
    }
  }

  if (action === 'transition') {
    const previousStage = String(item.currentStage || item.workflowStatus || '');
    const nextStage = String(payload.nextStage || '').trim();
    if (!nextStage) throw new Error('nextStage is required');

    const requiredWorkerStages = new Set(['inCutting', 'inStitching', 'inHandwork', 'inPackaging', 'inRework', 'rework', 'inQualityCheck']);
    const requiresWorker = requiredWorkerStages.has(nextStage);
    const expectedRole = ASSIGNABLE_ROLE_BY_STAGE[nextStage];
    const payloadWorkerId = payload.workerId ? Number(payload.workerId) : undefined;

    if (nextStage.startsWith('readyFor') && nextStage !== 'readyForRework') {
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
    }

    if (requiresWorker) {
      const resolvedWorkerId = payloadWorkerId || Number(item.assignedWorkerId || 0);
      if (!resolvedWorkerId) {
        throw new Error(`Selecting a ${expectedRole || 'worker'} is required when moving to ${nextStage}.`);
      }
      const worker = state.users.find((u) => u.id === resolvedWorkerId);
      if (!worker) throw new Error('Worker not found');
      if (expectedRole && worker.role !== expectedRole) {
        throw new Error(`Only ${expectedRole} workers can be assigned in ${nextStage}.`);
      }

      const isReworkItem = ['readyForRework', 'inRework', 'rework'].includes(nextStage);
      if (!isReworkItem) {
        const pendingReworks = state.items.filter(entry => 
          entry.id !== item.id && 
          Number(entry.assignedWorkerId || 0) === resolvedWorkerId &&
          ['readyForRework', 'inRework', 'rework'].includes(String(entry.currentStage || entry.workflowStatus || ''))
        );
        if (pendingReworks.length > 0) {
          const firstRework = pendingReworks[0];
          throw new Error(`You have pending rework. Please complete item #${firstRework.id.split('-').pop() || firstRework.id} before starting new work.`);
        }
      }

      const activeAssignment = state.items.find((entry) => {
        if (entry.id === item.id) return false;
        if (Number(entry.assignedWorkerId || 0) !== resolvedWorkerId) return false;
        const stage = String(entry.currentStage || entry.workflowStatus || '');
        if (TERMINAL_STAGES.has(stage)) return false;
        if (stage === 'readyForRework') return false; // Not an active state
        return ['inCutting', 'inStitching', 'inHandwork', 'inPackaging', 'inRework', 'rework'].includes(stage);
      });
      if (activeAssignment) {
        throw new Error(`Finish active task first — worker has item '${activeAssignment.productName || 'in progress'}' currently in progress.`);
      }

      item.assignedWorkerId = resolvedWorkerId;
      item.assignedWorkerName = worker.name;
    }

    if (nextStage === 'inCutting' && item.currentStage !== 'inCutting') {
      const alreadyDeducted = item.stageTimeline.some((stage) => stage.stage === 'inCutting' && !!stage.completedAt);
      if (!alreadyDeducted) {
        deductFabricForItem(state, item);
      }
    }

    item.currentStage = nextStage as any;
    item.workflowStatus = nextStage as any;

    if (!shouldKeepAssignmentForStage(nextStage)) {
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
    }

    const prevRole = ASSIGNABLE_ROLE_BY_STAGE[previousStage];
    const nextRole = ASSIGNABLE_ROLE_BY_STAGE[nextStage];
    if (prevRole && nextRole && prevRole !== nextRole && !nextStage.startsWith('in')) {
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
    }

    const queueStage = String(nextStage || '').startsWith('readyFor');
    item.stageTimeline.push({
      stage: nextStage as any,
      startedAt: new Date().toISOString(),
      workerId: queueStage ? undefined : item.assignedWorkerId,
      workerName: queueStage ? undefined : item.assignedWorkerName,
    });
  }

  if (action === 'assign') {
    if (!payload.workerId) throw new Error('workerId is required');
    const workerId = Number(payload.workerId);
    const worker = state.users.find((u) => u.id === workerId);
    if (!worker) throw new Error('Worker not found');

    const currentStage = String(item.currentStage || item.workflowStatus || '');
    const order = state.orders.find((entry) => entry.id === item.orderId);
    if (order && ['pendingConfirmation', 'cancelled', 'delivered'].includes(String(order.status || '').trim())) {
      throw new Error('This order status does not allow worker assignment.');
    }

    if (!shouldKeepAssignmentForStage(currentStage)) {
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
      return item;
    }

    const expectedRole = ASSIGNABLE_ROLE_BY_STAGE[currentStage];
    if (!expectedRole) {
      throw new Error(`Stage ${currentStage} is not assignable.`);
    }
    if (worker.role !== expectedRole) {
      throw new Error(`Only ${expectedRole} workers can be assigned in ${currentStage}.`);
    }

    const isReworkItem = ['readyForRework', 'inRework', 'rework'].includes(currentStage);
    if (!isReworkItem) {
      const pendingReworks = state.items.filter(entry => 
        entry.id !== item.id && 
        Number(entry.assignedWorkerId || 0) === workerId &&
        ['readyForRework', 'inRework', 'rework'].includes(String(entry.currentStage || entry.workflowStatus || ''))
      );
      if (pendingReworks.length > 0) {
        const firstRework = pendingReworks[0];
        throw new Error(`You have pending rework. Please complete item #${firstRework.id.split('-').pop() || firstRework.id} before starting new work.`);
      }
    }

    const activeAssignment = state.items.find((entry) => {
      if (entry.id === item.id) return false;
      if (Number(entry.assignedWorkerId || 0) !== workerId) return false;
      const stage = String(entry.currentStage || entry.workflowStatus || '');
      if (TERMINAL_STAGES.has(stage)) return false;
      if (stage === 'readyForRework') return false;
      return ['inCutting', 'inStitching', 'inHandwork', 'inPackaging', 'inRework', 'rework'].includes(stage);
    });
    if (activeAssignment) {
      throw new Error(`Finish active task first — worker has item '${activeAssignment.productName || 'in progress'}' currently in progress.`);
    }

    item.assignedWorkerId = workerId;
    item.assignedWorkerName = worker.name;
  }

  if (action === 'unassign') {
    item.assignedWorkerId = undefined;
    item.assignedWorkerName = undefined;
  }

  if (action === 'inventory-decision') {
    const useInventory = !!payload.useInventory;
    const totalQuantity = Math.max(1, Math.floor(Number(item.quantity || 1)));

    if (!useInventory) {
      item.inventoryUsed = false;
      item.inventoryQuantityUsed = 0;
      item.inventorySource = undefined;
      item.inventoryStatus = 'out_of_stock';
      item.currentStage = 'readyForCutting';
      item.workflowStatus = 'readyForCutting';
      pushStageTimeline(item, 'readyForCutting');
    } else {
      const inventoryId = String(payload.inventoryId || '').trim();
      const preferredInventory = inventoryId
        ? state.inventory.find((entry) => entry.id === inventoryId)
        : undefined;
      const fallbackInventory = state.inventory.find(
        (entry) => entry.sku === item.sku && normalizeSizeToken(entry.size) === normalizeSizeToken(item.size) && Number(entry.quantity || 0) > 0
      );
      const inventoryItem = preferredInventory && Number(preferredInventory.quantity || 0) > 0
        ? preferredInventory
        : fallbackInventory;

      if (!inventoryItem || Number(inventoryItem.quantity || 0) <= 0) {
        throw new Error('No matching ready inventory is available for this SKU/size.');
      }

      const availableQuantity = Math.max(0, Math.floor(Number(inventoryItem.quantity || 0)));
      const requestedQuantity = coercePositiveInteger(payload.inventoryQuantityUsed ?? payload.quantityUsed, totalQuantity);
      const usedQuantity = Math.min(totalQuantity, availableQuantity, requestedQuantity);

      if (usedQuantity <= 0) {
        throw new Error('Requested inventory quantity is not available.');
      }

      const original = {
        ...item,
        stageTimeline: Array.isArray(item.stageTimeline) ? [...item.stageTimeline] : [],
      };

      inventoryItem.quantity = Math.max(0, availableQuantity - usedQuantity);

      item.quantity = usedQuantity;
      item.inventoryUsed = true;
      item.inventoryQuantityUsed = usedQuantity;
      item.inventorySource = inventoryItem.source;
      item.inventoryStatus = 'in_stock';
      item.currentStage = 'readyForQc';
      item.workflowStatus = 'readyForQc';
      pushStageTimeline(item, 'readyForQc');

      const remainingQuantity = totalQuantity - usedQuantity;
      if (remainingQuantity > 0) {
        const splitId = generateSplitItemId(state, original.id);
        const splitItem: OrderItem = {
          ...original,
          id: splitId,
          barcode: generateSplitBarcode(state, original.barcode, splitId),
          quantity: remainingQuantity,
          inventoryUsed: false,
          inventoryQuantityUsed: 0,
          inventorySource: undefined,
          inventoryStatus: 'out_of_stock',
          assignedWorkerId: undefined,
          assignedWorkerName: undefined,
          qcDecision: undefined,
          currentStage: 'readyForCutting',
          workflowStatus: 'readyForCutting',
          stageTimeline: [...original.stageTimeline],
        };

        pushStageTimeline(splitItem, 'readyForCutting');
        state.items.push(splitItem);
      }
    }
  }

  if (action === 'qc') {
    const currentStage = item.currentStage || item.workflowStatus;
    if (currentStage !== 'readyForQc' && currentStage !== 'inQualityCheck') {
      throw new Error('QC can only be performed from the ready-for-QC or in-Quality-Check stage.');
    }

    const approved = !!payload.approved;
    const rejectionReason = String(payload.rejectionReason || '').trim();
    if (!approved && !rejectionReason) {
      throw new Error('Rejection reason is required for QC rejection.');
    }

    const inspectedAt = new Date().toISOString();
    const inspectorId = payload.inspectorId ? Number(payload.inspectorId) : undefined;
    const inspector = inspectorId ? state.users.find((u) => u.id === inspectorId) : undefined;

    item.qcDecision = {
      approved,
      rejectionReason: approved ? undefined : rejectionReason,
      inspectedAt,
      inspectorId,
    };
    const currentQcEntry = item.stageTimeline.find(
      (entry) => (entry.stage === 'readyForQc' || entry.stage === 'inQualityCheck') && !entry.completedAt
    );
    if (currentQcEntry) {
      currentQcEntry.completedAt = inspectedAt;
      if (inspector) {
        currentQcEntry.workerId = inspector.id;
        currentQcEntry.workerName = inspector.name;
      }
    }

    item.currentStage = approved ? 'readyForShipping' : 'readyForRework';
    item.workflowStatus = approved ? 'readyForShipping' : 'readyForRework';
    
    if (approved) {
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
    } else {
      const originalTailor = resolveOriginalTailorForRework(state, item);
      if (originalTailor) {
        item.assignedWorkerId = originalTailor.id;
        item.assignedWorkerName = originalTailor.name;
      } else {
        item.assignedWorkerId = undefined;
        item.assignedWorkerName = undefined;
      }
    }
    pushStageTimeline(item, item.currentStage);
  }

  if (payload.itemNotes !== undefined) {
    const nextItemNote = String(payload.itemNotes || '').trim() || undefined;
    item.itemNotes = nextItemNote;
    item.adminNote = nextItemNote;
  }

  const order = state.orders.find((entry) => entry.id === item.orderId);
  if (order) {
    syncOrderState(state, order.id);
  }

  return item;
}

export function listWorkers(state: AppState) {
  const workers = state.users.filter((user) => user.role !== 'admin' && user.role !== 'manager');
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10); // IST (UTC+5:30), not UTC
  const archivedWorkerCompletedById = state.archivedMetrics?.workerCompletedById || {};
  const archivedWorkerDailyById = state.archivedMetrics?.workerDailyById || {};

  const buildDateKeys = (days = 7) => {
    const keys: string[] = [];
    const istNow = new Date(Date.now() + 19800000); // IST day keys, matching the Asia/Kolkata wage ledger
    for (let i = days - 1; i >= 0; i -= 1) {
      const stamp = new Date(istNow);
      stamp.setUTCDate(istNow.getUTCDate() - i);
      keys.push(stamp.toISOString().slice(0, 10));
    }
    return keys;
  };

  const buildDailySeries = (worker: User, days = 7) => {
    const keys = buildDateKeys(days);
    const seed = Object.fromEntries(keys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
    const archivedDaily = archivedWorkerDailyById[String(worker.id)] || {};

    keys.forEach((date) => {
      const row = archivedDaily[date];
      if (!row) return;
      seed[date].completedItems += Math.max(0, Number(row.completedItems || 0));
      seed[date].earnings += Math.max(0, Number(row.earnings || 0));
    });

    state.items.forEach((item) => {
      item.stageTimeline.forEach((stage) => {
        if (stage.workerId !== worker.id || !stage.completedAt) return;
        if (['readyForRework', 'inRework', 'rework'].includes(String(stage.stage || ''))) return;
        const day = String(stage.completedAt).slice(0, 10);
        const row = seed[day];
        if (!row) return;
        row.completedItems += 1;
        row.earnings += getWorkerItemEarningRate(worker.role, item);
      });
    });

    return keys.map((date) => seed[date]);
  };

  return workers.map((worker) => {
    const activeItems = state.items.filter((item) => item.assignedWorkerId === worker.id && !TERMINAL_STAGES.has(item.currentStage || item.workflowStatus));
    const completedTodayCurrent = state.items.filter((item) =>
      item.stageTimeline.some((stage) =>
        stage.workerId === worker.id
        && stage.completedAt
        && String(stage.completedAt).slice(0, 10) === today
        && !['readyForRework', 'inRework', 'rework'].includes(String(stage.stage || ''))
      )
    ).length;
    const completedTodayArchived = Math.max(0, Number(archivedWorkerDailyById[String(worker.id)]?.[today]?.completedItems || 0));
    const completedToday = completedTodayCurrent + completedTodayArchived;

    const workerItems = state.items.filter((item) => item.assignedWorkerId === worker.id || item.stageTimeline.some((stage) => stage.workerId === worker.id));
    const completedItemsCurrent = workerItems.filter((item) => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage || item.workflowStatus)).length;
    const completedItemsArchived = Math.max(0, Number(archivedWorkerCompletedById[String(worker.id)] || 0));
    const completedItems = completedItemsCurrent + completedItemsArchived;
    const delayedItems = workerItems.filter((item) => {
      const due = String(item.dueDate || '').slice(0, 10);
      const stage = item.currentStage || item.workflowStatus;
      return due < today && !['shipped', 'delivered', 'cancelled'].includes(stage);
    }).length;
    const productivityBase = completedItems + delayedItems;
    const productivityScore = productivityBase ? Math.round((completedItems / productivityBase) * 100) : 0;

    const leadHours = workerItems
      .map((item) => {
        const first = item.stageTimeline.find((stage) => stage.workerId === worker.id && stage.startedAt);
        const last = [...item.stageTimeline].reverse().find((stage) => stage.workerId === worker.id && (stage.completedAt || stage.startedAt));
        if (!first || !last) return 0;
        const firstStamp = first.startedAt || first.completedAt || '';
        const lastStamp = last.completedAt || last.startedAt || firstStamp;
        if (!firstStamp || !lastStamp) return 0;
        return (new Date(lastStamp).getTime() - new Date(firstStamp).getTime()) / (1000 * 60 * 60);
      })
      .filter((value) => Number.isFinite(value) && value > 0);
    const averageLeadHours = leadHours.length ? Math.round((leadHours.reduce((sum, value) => sum + value, 0) / leadHours.length) * 10) / 10 : 0;

    const monthlySeries = buildDailySeries(worker, 30);
    const dailySeries = monthlySeries.slice(-7);
    const earningsToday = dailySeries[dailySeries.length - 1]?.earnings || 0;
    const earningsWeek = dailySeries.reduce((sum, row) => sum + row.earnings, 0);
    const earningsMonth = monthlySeries.reduce((sum, row) => sum + row.earnings, 0);

    return {
      ...worker,
      activeItems: activeItems.length,
      completedToday,
      earningsToday,
      earningsWeek,
      earningsMonth,
      productivityScore,
      totalCompleted: completedItems,
      averageLeadHours,
      dailySeries,
    };
  });
}

const normalizePhoneLast10 = (value: unknown) => String(value || '').replace(/\D/g, '').slice(-10);

const normalizeEmail = (value: unknown) => String(value || '').trim().toLowerCase();

const ensureUniqueUserIdentifiers = (state: AppState, options: { phone?: string; email?: string; excludeUserId?: number }) => {
  const phone = options.phone ? normalizePhoneLast10(options.phone) : '';
  const email = options.email ? normalizeEmail(options.email) : '';

  const conflict = state.users.find((entry) => {
    if (options.excludeUserId && entry.id === options.excludeUserId) return false;
    const samePhone = phone && normalizePhoneLast10(entry.phone) === phone;
    const sameEmail = email && normalizeEmail(entry.email) === email;
    return !!(samePhone || sameEmail);
  });

  if (conflict) {
    throw new Error('Another user already exists with the same phone or email.');
  }
};

const ensureUniqueEmployeeId = (state: AppState, employeeIdRaw: unknown, excludeUserId?: number) => {
  const employeeId = String(employeeIdRaw || '').trim().toUpperCase();
  if (!employeeId) return;

  const conflict = state.users.find((entry) => {
    if (excludeUserId && entry.id === excludeUserId) return false;
    return String(entry.employeeId || '').trim().toUpperCase() === employeeId;
  });

  if (conflict) {
    throw new Error('Another user already exists with the same employee ID.');
  }
};

const generateEmployeeId = (state: AppState, role: User['role']) => {
  const prefix = ROLE_PREFIX[role] || 'USR';
  const matcher = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  const maxByRole = state.users.reduce((max, entry) => {
    const match = String(entry.employeeId || '').trim().match(matcher);
    if (!match) return max;
    const current = Number.parseInt(match[1], 10);
    if (!Number.isFinite(current)) return max;
    return Math.max(max, current);
  }, 0);

  return `${prefix}-${String(maxByRole + 1).padStart(3, '0')}`;
};

export function listTeamUsers(state: AppState) {
  const users = state.users.filter((entry) => entry.role !== 'admin');
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10); // IST (UTC+5:30), not UTC
  const archivedWorkerCompletedById = state.archivedMetrics?.workerCompletedById || {};
  const archivedWorkerDailyById = state.archivedMetrics?.workerDailyById || {};
  const buildDateKeys = (days = 7) => {
    const keys: string[] = [];
    const istNow = new Date(Date.now() + 19800000); // IST day keys, matching the Asia/Kolkata wage ledger
    for (let index = days - 1; index >= 0; index -= 1) {
      const stamp = new Date(istNow);
      stamp.setUTCDate(istNow.getUTCDate() - index);
      keys.push(stamp.toISOString().slice(0, 10));
    }
    return keys;
  };
  const keys = buildDateKeys(7);
  const monthKeys = buildDateKeys(30);

  return users
    .map((user) => {
      const activeItems = state.items.filter((item) => item.assignedWorkerId === user.id && !TERMINAL_STAGES.has(item.currentStage || item.workflowStatus));
      const workerItems = state.items.filter((item) => item.assignedWorkerId === user.id || item.stageTimeline.some((stage) => stage.workerId === user.id));
      const completedTodayCurrent = state.items.filter((item) =>
        item.stageTimeline.some((stage) =>
          stage.workerId === user.id
          && stage.completedAt
          && String(stage.completedAt).slice(0, 10) === today
          && !['readyForRework', 'inRework', 'rework'].includes(String(stage.stage || ''))
        )
      ).length;
      const completedTodayArchived = Math.max(0, Number(archivedWorkerDailyById[String(user.id)]?.[today]?.completedItems || 0));
      const completedToday = completedTodayCurrent + completedTodayArchived;

      const completedItemsCurrent = workerItems.filter((item) => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage || item.workflowStatus)).length;
      const completedItemsArchived = Math.max(0, Number(archivedWorkerCompletedById[String(user.id)] || 0));
      const completedItems = completedItemsCurrent + completedItemsArchived;
      const delayedItems = workerItems.filter((item) => {
        const due = String(item.dueDate || '').slice(0, 10);
        const stage = item.currentStage || item.workflowStatus;
        return due < today && !['shipped', 'delivered', 'cancelled'].includes(stage);
      }).length;
      const productivityBase = completedItems + delayedItems;
      const productivityScore = productivityBase ? Math.round((completedItems / productivityBase) * 100) : 0;

      const leadHours = workerItems
        .map((item) => {
          const first = item.stageTimeline.find((stage) => stage.workerId === user.id && stage.startedAt);
          const last = [...item.stageTimeline].reverse().find((stage) => stage.workerId === user.id && (stage.completedAt || stage.startedAt));
          if (!first || !last) return 0;
          const firstStamp = first.startedAt || first.completedAt || '';
          const lastStamp = last.completedAt || last.startedAt || firstStamp;
          if (!firstStamp || !lastStamp) return 0;
          return (new Date(lastStamp).getTime() - new Date(firstStamp).getTime()) / (1000 * 60 * 60);
        })
        .filter((value) => Number.isFinite(value) && value > 0);
      const averageLeadHours = leadHours.length ? Math.round((leadHours.reduce((sum, value) => sum + value, 0) / leadHours.length) * 10) / 10 : 0;

      const seed = Object.fromEntries(keys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
      const archivedDaily = archivedWorkerDailyById[String(user.id)] || {};
      keys.forEach((date) => {
        const row = archivedDaily[date];
        if (!row) return;
        seed[date].completedItems += Math.max(0, Number(row.completedItems || 0));
        seed[date].earnings += Math.max(0, Number(row.earnings || 0));
      });
      state.items.forEach((item) => {
        item.stageTimeline.forEach((stage) => {
          if (stage.workerId !== user.id || !stage.completedAt) return;
          if (['readyForRework', 'inRework', 'rework'].includes(String(stage.stage || ''))) return;
          const day = String(stage.completedAt).slice(0, 10);
          const row = seed[day];
          if (!row) return;
          row.completedItems += 1;
          row.earnings += getWorkerItemEarningRate(user.role, item);
        });
      });

      const dailySeries = keys.map((date) => seed[date]);
      const monthlySeed = Object.fromEntries(monthKeys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
      monthKeys.forEach((date) => {
        const row = archivedDaily[date];
        if (!row) return;
        monthlySeed[date].completedItems += Math.max(0, Number(row.completedItems || 0));
        monthlySeed[date].earnings += Math.max(0, Number(row.earnings || 0));
      });
      state.items.forEach((item) => {
        item.stageTimeline.forEach((stage) => {
          if (stage.workerId !== user.id || !stage.completedAt) return;
          if (['readyForRework', 'inRework', 'rework'].includes(String(stage.stage || ''))) return;
          const day = String(stage.completedAt).slice(0, 10);
          const row = monthlySeed[day];
          if (!row) return;
          row.completedItems += 1;
          row.earnings += getWorkerItemEarningRate(user.role, item);
        });
      });
      const earningsToday = dailySeries[dailySeries.length - 1]?.earnings || 0;
      const earningsWeek = dailySeries.reduce((sum, row) => sum + row.earnings, 0);
      const earningsMonth = monthKeys.reduce((sum, date) => sum + monthlySeed[date].earnings, 0);

      return {
        ...user,
        activeItems: activeItems.length,
        completedToday,
        earningsToday,
        earningsWeek,
        earningsMonth,
        productivityScore,
        totalCompleted: completedItems,
        averageLeadHours,
        dailySeries,
      };
    })
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

export function createTeamUser(state: AppState, payload: Record<string, any>) {
  const name = String(payload.name || '').trim();
  const role = normalizeRole(payload.role) as User['role'];
  const phone = normalizePhoneLast10(payload.phone);
  const email = normalizeEmail(payload.email);

  if (!name) throw new Error('Name is required.');
  if (phone && phone.length !== 10) throw new Error('Phone must be a valid 10-digit number.');
  if (!phone && !email) throw new Error('Phone or email is required.');
  if (role === 'admin') throw new Error('Admin users cannot be created from this panel.');

  ensureUniqueUserIdentifiers(state, { phone, email: email || undefined });

  const nextId = state.users.reduce((max, user) => Math.max(max, Number(user.id || 0)), 0) + 1;
  const user: User = {
    id: nextId,
    name,
    role,
    phone: phone || undefined,
    email: email || undefined,
    employeeId: generateEmployeeId(state, role),
    bankId: String(payload.bankId || '').trim() || undefined,
    isActive: payload.isActive === undefined ? true : !!payload.isActive,
  };

  ensureUniqueEmployeeId(state, user.employeeId);

  state.users.push(user);
  return user;
}

export function updateTeamUser(state: AppState, userId: number, payload: Record<string, any>) {
  const user = state.users.find((entry) => Number(entry.id) === Number(userId));
  if (!user) throw new Error('User not found.');
  if (user.role === 'admin') throw new Error('Admin users cannot be edited from this panel.');

  const nextName = payload.name !== undefined ? String(payload.name || '').trim() : user.name;
  const nextPhone = payload.phone !== undefined ? normalizePhoneLast10(payload.phone) : normalizePhoneLast10(user.phone);
  const nextEmail = payload.email !== undefined ? normalizeEmail(payload.email) : normalizeEmail(user.email);
  const nextRole = payload.role !== undefined ? (normalizeRole(payload.role) as User['role']) : user.role;
  const nextBankId = payload.bankId !== undefined ? String(payload.bankId || '').trim() : String(user.bankId || '').trim();

  if (!nextName) throw new Error('Name is required.');
  if (nextPhone && nextPhone.length !== 10) throw new Error('Phone must be a valid 10-digit number.');
  if (!nextPhone && !nextEmail) throw new Error('Phone or email is required.');
  if (nextRole === 'admin') throw new Error('Admin role is not supported in this panel.');

  ensureUniqueUserIdentifiers(state, {
    phone: nextPhone,
    email: nextEmail || undefined,
    excludeUserId: user.id,
  });

  user.name = nextName;
  user.phone = nextPhone || undefined;
  user.email = nextEmail || undefined;
  user.bankId = nextBankId || undefined;
  const roleChanged = nextRole !== user.role;
  user.role = nextRole;

  if (!user.employeeId || roleChanged) {
    user.employeeId = generateEmployeeId(state, nextRole);
  }

  ensureUniqueEmployeeId(state, user.employeeId, user.id);

  if (payload.isActive !== undefined) {
    user.isActive = !!payload.isActive;
  }

  return user;
}

export function removeTeamUser(state: AppState, userId: number) {
  const index = state.users.findIndex((entry) => Number(entry.id) === Number(userId));
  if (index < 0) throw new Error('User not found.');

  const user = state.users[index];
  if (user.role === 'admin') throw new Error('Admin users cannot be removed from this panel.');

  const hasActiveAssignments = state.items.some((item) => item.assignedWorkerId === user.id && !TERMINAL_STAGES.has(item.currentStage || item.workflowStatus));
  if (hasActiveAssignments) {
    throw new Error('User has active assignments. Unassign their items before removing this user.');
  }

  state.users.splice(index, 1);
  return { success: true };
}

export function getOrderHistoryForCustomer(state: AppState, customerKey: string) {
  const token = customerKey.trim().toLowerCase();
  const orders = state.orders.filter((order) => {
    const haystack = [order.customer, order.phone, order.customerEmail].join(' ').toLowerCase();
    return haystack.includes(token);
  });

  return {
    totalOrders: orders.length,
    deliveredOrders: orders.filter((order) => order.status === 'delivered').length,
    rtoOrders: orders.filter((order) => order.status === 'cancelled').length,
    cancelledOrders: orders.filter((order) => order.status === 'cancelled').length,
    previousProducts: state.items
      .filter((item) => orders.some((order) => order.id === item.orderId))
      .map((item) => item.productName),
  };
}

export function getDashboardPayload(state: AppState) {
  const archived = state.archivedMetrics || {
    archivedOrderCount: 0,
    archivedShippedCount: 0,
    archivedCancelledCount: 0,
    archivedDeliveredCount: 0,
    productCounts: {},
    qcDecisionCount: 0,
    qcRejectedCount: 0,
  };
  return {
    stats: getDashboardStats(state),
    codPendingOrders: listOrders(state, { paymentType: 'cod', status: 'pendingConfirmation' }),
    prepaidPendingOrders: listOrders(state, { paymentType: 'prepaid', status: 'pendingConfirmation' }),
    allOrders: listOrders(state, {}),
    workers: listWorkers(state),
    fabricInventory: state.fabricInventory,
    productFabricRules: state.productFabricRules || [],
    readyInventory: state.inventory,
    archivedMetrics: archived,
  };
}

export function setProductFabricRules(state: AppState, rules: ProductFabricRule[]) {
  const now = new Date().toISOString();
  state.productFabricRules = rules
    .map((rule, index) => ({
      id: String(rule.id || `rule-${index + 1}`).trim(),
      skuPrefix: String(rule.skuPrefix || '').trim() || undefined,
      productName: String(rule.productName || '').trim() || undefined,
      amountPerUnit: Number(rule.amountPerUnit || 0),
      updatedAt: String(rule.updatedAt || now),
    }))
    .filter((rule) => rule.amountPerUnit > 0 && (rule.skuPrefix || rule.productName));
}

export function normalizeRole(role: string | undefined | null): User['role'] {
  const token = String(role || '').trim().toLowerCase();
  if (token === 'admin' || token === 'manager' || token === 'cutting' || token === 'tailor' || token === 'handwork' || token === 'qc' || token === 'packing') {
    return token;
  }
  return 'manager';
}
