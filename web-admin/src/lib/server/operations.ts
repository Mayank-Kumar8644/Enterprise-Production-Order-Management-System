import type { AppState, DashboardStats, Order, OrderItem, OrderStatus, User } from './domain';

const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);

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

const sortOrders = (a: Order, b: Order) => {
  const ap = PRIORITY_RANK[(a as any).priority || 'low'] ?? 3;
  const bp = PRIORITY_RANK[(b as any).priority || 'low'] ?? 3;
  if (ap !== bp) return ap - bp;

  const payA = PAYMENT_RANK[a.paymentType || 'prepaid'] ?? 1;
  const payB = PAYMENT_RANK[b.paymentType || 'prepaid'] ?? 1;
  if (payA !== payB) return payA - payB;

  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
};

const inferOrderStatusFromItems = (items: OrderItem[]): OrderStatus => {
  if (!items.length) return 'confirmed';

  const stages = items.map((item) => item.currentStage || item.workflowStatus);
  if (stages.every((stage) => stage === 'cancelled')) return 'cancelled';
  if (stages.every((stage) => stage === 'delivered')) return 'delivered';
  if (stages.every((stage) => stage === 'shipped' || stage === 'delivered')) return 'shipped';
  if (stages.every((stage) => stage === 'readyForShipping' || stage === 'shipped' || stage === 'delivered')) return 'readyForShipping';
  if (stages.every((stage) => stage === 'pendingConfirmation')) return 'pendingConfirmation';
  if (stages.every((stage) => stage === 'confirmed')) return 'confirmed';
  return 'inManufacturing';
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

  return {
    totalOrders: state.orders.length,
    codPending: state.orders.filter((o) => o.paymentType === 'cod' && o.status === 'pendingConfirmation').length,
    prepaidPending: state.orders.filter((o) => o.paymentType === 'prepaid' && o.status === 'pendingConfirmation').length,
    inManufacturing: state.orders.filter((o) => o.status === 'inManufacturing').length,
    readyToShip: state.orders.filter((o) => o.status === 'readyForShipping').length,
    shipped: state.orders.filter((o) => o.status === 'shipped').length,
    delivered: state.orders.filter((o) => o.status === 'delivered').length,
    cancelled: state.orders.filter((o) => o.status === 'cancelled').length,
    delayedOrders: state.orders.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled' && o.dueDate < today).length,
    lowFabricAlerts: state.fabricInventory.filter((f) => f.stockMeters <= f.lowStockThreshold).length,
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

  return state.orders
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
      items: state.items.filter((item) => item.orderId === order.id),
    }));
}

export function updateOrder(state: AppState, orderId: string, payload: Record<string, any>) {
  const order = state.orders.find((entry) => entry.id === orderId);
  if (!order) {
    throw new Error('Order not found');
  }

  const action = String(payload.action || '').trim();
  const relatedItems = state.items.filter((entry) => entry.orderId === order.id);

  if (action === 'confirm') {
    order.status = 'confirmed';
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) === 'pendingConfirmation') {
        item.currentStage = 'confirmed';
        item.workflowStatus = 'confirmed';
      }
    });
  } else if (action === 'cancel') {
    order.status = 'cancelled';
    relatedItems.forEach((item) => {
      item.currentStage = 'cancelled';
      item.workflowStatus = 'cancelled';
      item.assignedWorkerId = undefined;
      item.assignedWorkerName = undefined;
    });
  } else if (action === 'verify-size') {
    order.sizeVerified = true;
    if (order.status === 'pendingConfirmation') {
      order.status = 'confirmed';
    }
  } else if (action === 'ship') {
    order.status = 'shipped';
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) !== 'cancelled' && (item.currentStage || item.workflowStatus) !== 'delivered') {
        item.currentStage = 'shipped';
        item.workflowStatus = 'shipped';
      }
    });
  } else if (action === 'deliver') {
    order.status = 'delivered';
    relatedItems.forEach((item) => {
      if ((item.currentStage || item.workflowStatus) !== 'cancelled') {
        item.currentStage = 'delivered';
        item.workflowStatus = 'delivered';
      }
    });
  }

  if (payload.orderNotes !== undefined) {
    order.orderNotes = String(payload.orderNotes || '').trim() || undefined;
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

  if (TERMINAL_STAGES.has(item.currentStage || item.workflowStatus)) {
    throw new Error('Terminal stage item cannot be updated');
  }

  const action = String(payload.action || '').trim();

  if (action === 'transition') {
    const nextStage = String(payload.nextStage || '').trim();
    if (!nextStage) throw new Error('nextStage is required');
    item.currentStage = nextStage as any;
    item.workflowStatus = nextStage as any;
    item.stageTimeline.push({
      stage: nextStage as any,
      startedAt: new Date().toISOString(),
      workerId: payload.workerId ? Number(payload.workerId) : undefined,
      workerName: payload.workerName ? String(payload.workerName) : undefined,
    });
  }

  if (action === 'assign') {
    if (!payload.workerId) throw new Error('workerId is required');
    const workerId = Number(payload.workerId);
    const worker = state.users.find((u) => u.id === workerId);
    if (!worker) throw new Error('Worker not found');

    const alreadyBusy = state.items.find((entry) => entry.id !== item.id && entry.assignedWorkerId === workerId && !TERMINAL_STAGES.has(entry.currentStage || entry.workflowStatus));
    if (alreadyBusy) throw new Error('Worker already has an active task');

    item.assignedWorkerId = workerId;
    item.assignedWorkerName = worker.name;
  }

  if (action === 'unassign') {
    item.assignedWorkerId = undefined;
    item.assignedWorkerName = undefined;
  }

  if (action === 'inventory-decision') {
    item.inventoryUsed = !!payload.useInventory;
    if (item.inventoryUsed) {
      const inventoryId = String(payload.inventoryId || '').trim();
      const inventoryItem = state.inventory.find((entry) => entry.id === inventoryId);
      if (inventoryItem && inventoryItem.quantity > 0) {
        inventoryItem.quantity -= 1;
        item.inventorySource = inventoryItem.source;
      }
      item.currentStage = 'readyForQc';
      item.workflowStatus = 'readyForQc';
    } else {
      item.inventorySource = undefined;
      item.currentStage = 'readyForCutting';
      item.workflowStatus = 'readyForCutting';
    }
  }

  if (action === 'qc') {
    const approved = !!payload.approved;
    item.qcDecision = {
      approved,
      rejectionReason: approved ? undefined : String(payload.rejectionReason || '').trim() || 'QC rejection',
      inspectedAt: new Date().toISOString(),
      inspectorId: payload.inspectorId ? Number(payload.inspectorId) : undefined,
    };
    item.currentStage = approved ? 'readyForPackaging' : 'rework';
    item.workflowStatus = approved ? 'readyForPackaging' : 'rework';
  }

  if (payload.itemNotes !== undefined) {
    item.itemNotes = String(payload.itemNotes || '').trim() || undefined;
  }

  const order = state.orders.find((entry) => entry.id === item.orderId);
  if (order) {
    syncOrderState(state, order.id);
  }

  return item;
}

export function listWorkers(state: AppState) {
  const workers = state.users.filter((user) => user.role !== 'admin' && user.role !== 'manager');

  return workers.map((worker) => {
    const activeItems = state.items.filter((item) => item.assignedWorkerId === worker.id && !TERMINAL_STAGES.has(item.currentStage || item.workflowStatus));
    const completedToday = state.items.filter((item) =>
      item.stageTimeline.some((stage) =>
        stage.workerId === worker.id
        && stage.completedAt
        && String(stage.completedAt).slice(0, 10) === new Date().toISOString().slice(0, 10)
      )
    ).length;

    return {
      ...worker,
      activeItems: activeItems.length,
      completedToday,
    };
  });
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
  return {
    stats: getDashboardStats(state),
    codPendingOrders: listOrders(state, { paymentType: 'cod', status: 'pendingConfirmation' }),
    prepaidPendingOrders: listOrders(state, { paymentType: 'prepaid', status: 'pendingConfirmation' }),
    allOrders: listOrders(state, {}),
    workers: listWorkers(state),
    fabricInventory: state.fabricInventory,
    readyInventory: state.inventory,
  };
}

export function normalizeRole(role: string | undefined | null): User['role'] {
  const token = String(role || '').trim().toLowerCase();
  if (token === 'admin' || token === 'manager' || token === 'manufacturing_manager' || token === 'customer_support' || token === 'cutting' || token === 'tailor' || token === 'handwork' || token === 'qc' || token === 'packing') {
    return token;
  }
  return 'manager';
}
