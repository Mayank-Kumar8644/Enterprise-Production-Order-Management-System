import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { FACTORY_STATE_ID, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STATE_TABLE, SUPABASE_URL } from './env';
import type { AppState, Order, OrderItem, OrderStatus, PaymentType, WorkflowStage } from './domain';

const globalState = globalThis as unknown as {
  __indubinduWebState?: AppState;
};

const supabaseKey = SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY;
const supabase: SupabaseClient | null = SUPABASE_URL && supabaseKey
  ? createClient(SUPABASE_URL, supabaseKey, { auth: { persistSession: false } })
  : null;

const requireSupabaseClient = (): SupabaseClient => {
  if (!supabase) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY).');
  }
  return supabase;
};

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const normalizePaymentType = (value: unknown): PaymentType => {
  const token = String(value || '').trim().toLowerCase();
  return token === 'cod' ? 'cod' : 'prepaid';
};

const normalizeOrderStatus = (value: unknown): OrderStatus => {
  const token = String(value || '').trim();
  const allowed: OrderStatus[] = [
    'pendingConfirmation',
    'confirmed',
    'inManufacturing',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled'
  ];
  return allowed.includes(token as OrderStatus) ? (token as OrderStatus) : 'confirmed';
};

const normalizeStage = (value: unknown): WorkflowStage => {
  const token = String(value || '').trim();
  const allowed: WorkflowStage[] = [
    'pendingConfirmation',
    'confirmed',
    'readyForCutting',
    'inCutting',
    'readyForStitching',
    'inStitching',
    'readyForHandwork',
    'inHandwork',
    'readyForQc',
    'rework',
    'readyForPackaging',
    'inPackaging',
    'readyForShipping',
    'shipped',
    'delivered',
    'cancelled'
  ];

  return allowed.includes(token as WorkflowStage) ? (token as WorkflowStage) : 'confirmed';
};

const normalizeOrders = (raw: any[]): Order[] => {
  const now = new Date().toISOString();
  return raw.map((entry, index) => ({
    id: String(entry?.id || `O-AUTO-${index + 1}`),
    shopifyOrderId: entry?.shopifyOrderId ? String(entry.shopifyOrderId) : undefined,
    orderNumber: String(entry?.orderNumber || entry?.name || `#AUTO${index + 1}`),
    customer: String(entry?.customer || 'Unknown Customer'),
    phone: String(entry?.phone || entry?.customerPhone || '').trim() || undefined,
    customerEmail: String(entry?.customerEmail || '').trim().toLowerCase() || undefined,
    address: String(entry?.address || entry?.shippingAddress || '').trim() || undefined,
    pincode: String(entry?.pincode || '').trim() || undefined,
    paymentType: normalizePaymentType(entry?.paymentType),
    orderValue: Number(entry?.orderValue || 0),
    status: normalizeOrderStatus(entry?.status || entry?.orderStatus),
    orderNotes: String(entry?.orderNotes || '').trim() || undefined,
    totalItems: Number(entry?.totalItems || 0),
    createdAt: String(entry?.createdAt || now).slice(0, 10),
    updatedAt: String(entry?.updatedAt || now),
    dueDate: String(entry?.dueDate || now).slice(0, 10),
    sizeVerified: !!entry?.sizeVerified,
    shippingMethod: String(entry?.shippingMethod || '').trim() || undefined,
    awbNumber: String(entry?.awbNumber || '').trim() || undefined,
  }));
};

const normalizeItems = (raw: any[]): OrderItem[] => {
  const nowDate = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  return raw.map((entry, index) => ({
    id: String(entry?.id || `ITEM-AUTO-${index + 1}`),
    orderId: String(entry?.orderId || ''),
    orderNumber: String(entry?.orderNumber || ''),
    productName: String(entry?.productName || 'Unnamed Item'),
    productType: String(entry?.productType || '').trim() || undefined,
    sku: String(entry?.sku || 'UNKNOWN-SKU'),
    size: String(entry?.size || 'N/A'),
    quantity: Math.max(1, Number(entry?.quantity || 1)),
    productImage: String(entry?.productImage || '').trim() || undefined,
    variantId: String(entry?.variantId || '').trim() || undefined,
    barcode: String(entry?.barcode || `${entry?.orderId || 'ORDER'}-${entry?.id || index + 1}`),
    workflowStatus: normalizeStage(entry?.workflowStatus || entry?.currentStage),
    assignedCuttingMaster: entry?.assignedCuttingMaster ? Number(entry.assignedCuttingMaster) : undefined,
    assignedTailor: entry?.assignedTailor ? Number(entry.assignedTailor) : undefined,
    assignedWorkerId: entry?.assignedWorkerId ? Number(entry.assignedWorkerId) : undefined,
    assignedWorkerName: String(entry?.assignedWorkerName || '').trim() || undefined,
    inventoryUsed: !!entry?.inventoryUsed,
    inventorySource: entry?.inventorySource || undefined,
    itemNotes: String(entry?.itemNotes || entry?.sharedInstructions || '').trim() || undefined,
    customer: String(entry?.customer || '').trim() || undefined,
    customerPhone: String(entry?.customerPhone || '').trim() || undefined,
    customerEmail: String(entry?.customerEmail || '').trim().toLowerCase() || undefined,
    dueDate: String(entry?.dueDate || nowDate).slice(0, 10),
    createdAt: String(entry?.createdAt || nowDate).slice(0, 10),
    currentStage: normalizeStage(entry?.currentStage || entry?.workflowStatus),
    handworkRequired: !!entry?.handworkRequired,
    priority: entry?.priority || 'medium',
    stageTimeline: Array.isArray(entry?.stageTimeline)
      ? entry.stageTimeline.map((s: any) => ({
        stage: normalizeStage(s?.stage),
        startedAt: s?.startedAt ? String(s.startedAt) : undefined,
        completedAt: s?.completedAt ? String(s.completedAt) : undefined,
        workerId: s?.workerId ? Number(s.workerId) : undefined,
        workerName: s?.workerName ? String(s.workerName) : undefined,
      }))
      : [{ stage: normalizeStage(entry?.currentStage || entry?.workflowStatus), startedAt: nowIso }],
    qcDecision: entry?.qcDecision || undefined,
  }));
};

const normalizeState = (raw: any): AppState => {
  const state = raw && typeof raw === 'object' ? raw : {};
  const orders = normalizeOrders(Array.isArray(state.orders) ? state.orders : []);
  const items = normalizeItems(Array.isArray(state.items) ? state.items : []);

  const normalized: AppState = {
    users: Array.isArray(state.users) ? state.users : [],
    inventory: Array.isArray(state.inventory) ? state.inventory : [],
    fabricInventory: Array.isArray(state.fabricInventory) ? state.fabricInventory : [],
    items,
    orders,
    notifications: Array.isArray(state.notifications) ? state.notifications : [],
    otps: state.otps && typeof state.otps === 'object' ? state.otps : {},
  };

  normalized.orders = normalized.orders.map((order) => ({
    ...order,
    totalItems: normalized.items.filter((item) => item.orderId === order.id).length,
    updatedAt: order.updatedAt || new Date().toISOString(),
  }));

  return normalized;
};

export async function loadState(): Promise<AppState> {
  if (globalState.__indubinduWebState) {
    return clone(globalState.__indubinduWebState);
  }

  const supabaseClient = requireSupabaseClient();

  const { data, error } = await supabaseClient
    .from(SUPABASE_STATE_TABLE)
    .select('payload')
    .eq('id', FACTORY_STATE_ID)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to read state from Supabase: ${error.message}`);
  }

  if (!data?.payload) {
    throw new Error(
      `No state payload found in Supabase table ${SUPABASE_STATE_TABLE} for id ${FACTORY_STATE_ID}.`
    );
  }

  const payload = normalizeState(data.payload);
  globalState.__indubinduWebState = payload;
  return clone(payload);
}

export async function saveState(state: AppState): Promise<AppState> {
  const normalized = normalizeState(state);
  globalState.__indubinduWebState = clone(normalized);

  const supabaseClient = requireSupabaseClient();

  const { error } = await supabaseClient
    .from(SUPABASE_STATE_TABLE)
    .upsert({
      id: FACTORY_STATE_ID,
      payload: normalized,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });

  if (error) {
    throw new Error(`Failed to write state to Supabase: ${error.message}`);
  }

  return clone(normalized);
}

export async function mutateState(mutator: (state: AppState) => void | Promise<void>): Promise<AppState> {
  const current = await loadState();
  await mutator(current);
  return saveState(current);
}
