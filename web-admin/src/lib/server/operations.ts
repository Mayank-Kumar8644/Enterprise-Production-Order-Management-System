import type { AppState, DashboardStats, Order, OrderItem, OrderStatus, ProductFabricRule, User } from './domain';

const TERMINAL_STAGES = new Set(['shipped', 'delivered', 'cancelled']);

const ROLE_PREFIX: Record<User['role'], string> = {
  admin: 'ADM',
  manager: 'MGR',
  manufacturing_manager: 'MMG',
  customer_support: 'SUP',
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

const normalizeSku = (value: unknown) => String(value || '').trim().toLowerCase();
const normalizeName = (value: unknown) => String(value || '').trim().toLowerCase();

const getApplicableFabricRules = (state: AppState, item: OrderItem) => {
  const sku = normalizeSku(item.sku);
  const productName = normalizeName(item.productName);

  const bySku = state.productFabricRules.filter((rule) => normalizeSku(rule.sku) === sku);
  if (bySku.length) return bySku;

  return state.productFabricRules.filter((rule) => normalizeName(rule.productName) === productName);
};

const deductFabricForItem = (state: AppState, item: OrderItem) => {
  const qty = Math.max(1, Number(item.quantity || 1));
  const now = new Date().toISOString();
  const applicableRules = getApplicableFabricRules(state, item);

  if (applicableRules.length) {
    applicableRules.forEach((rule) => {
      const fabric = state.fabricInventory.find((entry) => entry.id === rule.fabricId);
      if (!fabric) return;

      const requiredMeters = Math.max(0, Number(rule.metersPerUnit || 0)) * qty;
      if (requiredMeters <= 0) return;

      fabric.stockMeters = Math.max(0, Number((fabric.stockMeters - requiredMeters).toFixed(2)));
      fabric.reservedMeters = Math.max(0, Number(((fabric.reservedMeters || 0) - requiredMeters).toFixed(2)));
    });
    return;
  }

  const fallbackFabric = state.fabricInventory[0];
  if (!fallbackFabric) return;
  const fallbackMeters = Math.max(0.1, Number((item as any).fabricConsumptionMeters || 1.5) * qty);
  fallbackFabric.stockMeters = Math.max(0, Number((fallbackFabric.stockMeters - fallbackMeters).toFixed(2)));
  fallbackFabric.reservedMeters = Math.max(0, Number(((fallbackFabric.reservedMeters || 0) - fallbackMeters).toFixed(2)));

  state.notifications.unshift({
    id: `note-${Date.now().toString(36)}`,
    title: 'Fabric deducted with fallback rule',
    message: `No fabric rule found for ${item.sku || item.productName}. Used fallback consumption.`,
    level: 'warning',
    createdAt: now,
  });
  state.notifications = state.notifications.slice(0, 50);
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

    if (nextStage === 'inCutting' && item.currentStage !== 'inCutting') {
      const alreadyDeducted = item.stageTimeline.some((stage) => stage.stage === 'inCutting' && !!stage.completedAt);
      if (!alreadyDeducted) {
        deductFabricForItem(state, item);
      }
    }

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

const generateEmployeeId = (role: User['role'], userId: number) => {
  const prefix = ROLE_PREFIX[role] || 'USR';
  return `${prefix}-${String(userId).padStart(3, '0')}`;
};

export function listTeamUsers(state: AppState) {
  const users = state.users.filter((entry) => entry.role !== 'admin');
  const today = new Date().toISOString().slice(0, 10);

  return users
    .map((user) => {
      const activeItems = state.items.filter((item) => item.assignedWorkerId === user.id && !TERMINAL_STAGES.has(item.currentStage || item.workflowStatus));
      const completedToday = state.items.filter((item) =>
        item.stageTimeline.some((stage) =>
          stage.workerId === user.id
          && stage.completedAt
          && String(stage.completedAt).slice(0, 10) === today
        )
      ).length;

      return {
        ...user,
        activeItems: activeItems.length,
        completedToday,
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
  if (!phone || phone.length !== 10) throw new Error('A valid 10-digit phone number is required.');
  if (role === 'admin') throw new Error('Admin users cannot be created from this panel.');

  ensureUniqueUserIdentifiers(state, { phone, email: email || undefined });

  const nextId = state.users.reduce((max, user) => Math.max(max, Number(user.id || 0)), 0) + 1;
  const user: User = {
    id: nextId,
    name,
    role,
    phone,
    email: email || undefined,
    employeeId: String(payload.employeeId || '').trim() || generateEmployeeId(role, nextId),
    isActive: payload.isActive === undefined ? true : !!payload.isActive,
  };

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

  if (!nextName) throw new Error('Name is required.');
  if (!nextPhone || nextPhone.length !== 10) throw new Error('A valid 10-digit phone number is required.');
  if (nextRole === 'admin') throw new Error('Admin role is not supported in this panel.');

  ensureUniqueUserIdentifiers(state, {
    phone: nextPhone,
    email: nextEmail || undefined,
    excludeUserId: user.id,
  });

  user.name = nextName;
  user.phone = nextPhone;
  user.email = nextEmail || undefined;
  user.role = nextRole;

  if (payload.employeeId !== undefined) {
    user.employeeId = String(payload.employeeId || '').trim() || generateEmployeeId(nextRole, user.id);
  } else if (!user.employeeId) {
    user.employeeId = generateEmployeeId(nextRole, user.id);
  }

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
  return {
    stats: getDashboardStats(state),
    codPendingOrders: listOrders(state, { paymentType: 'cod', status: 'pendingConfirmation' }),
    prepaidPendingOrders: listOrders(state, { paymentType: 'prepaid', status: 'pendingConfirmation' }),
    allOrders: listOrders(state, {}),
    workers: listWorkers(state),
    fabricInventory: state.fabricInventory,
    productFabricRules: state.productFabricRules || [],
    readyInventory: state.inventory,
  };
}

export function setProductFabricRules(state: AppState, rules: ProductFabricRule[]) {
  const now = new Date().toISOString();
  state.productFabricRules = rules
    .map((rule, index) => ({
      id: String(rule.id || `rule-${index + 1}`).trim(),
      sku: String(rule.sku || '').trim() || undefined,
      productName: String(rule.productName || '').trim() || undefined,
      fabricId: String(rule.fabricId || '').trim(),
      metersPerUnit: Number(rule.metersPerUnit || 0),
      updatedAt: String(rule.updatedAt || now),
    }))
    .filter((rule) => !!rule.fabricId && rule.metersPerUnit > 0 && (rule.sku || rule.productName));
}

export function normalizeRole(role: string | undefined | null): User['role'] {
  const token = String(role || '').trim().toLowerCase();
  if (token === 'admin' || token === 'manager' || token === 'manufacturing_manager' || token === 'customer_support' || token === 'cutting' || token === 'tailor' || token === 'handwork' || token === 'qc' || token === 'packing') {
    return token;
  }
  return 'manager';
}
