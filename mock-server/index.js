const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', 'app', '.env') });

const app = express();
app.use(cors());
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = Buffer.from(buf);
  },
}));

// ============================================================
// USERS / WORKERS
// ============================================================

let users = [];

// ============================================================
// INVENTORY
// ============================================================

let inventory = [
  { id: 'INV-001', sku: 'BLZ-NAV-M',  size: 'M',  quantity: 2, source: 'rto',        warehouseLocation: 'A-12' },
  { id: 'INV-002', sku: 'SHRT-WHT-L', size: 'L',  quantity: 1, source: 'exchange',   warehouseLocation: 'B-04' },
  { id: 'INV-003', sku: 'KRT-EMB-XL', size: 'XL', quantity: 3, source: 'readyStock', warehouseLocation: 'C-07' },
];

// ============================================================
// MANUFACTURING ITEMS
// ============================================================

let items = [
  {
    id: 'MI-001', orderId: 'O-2401', orderNumber: '#2401',
    productName: 'Navy Blue Blazer', productImage: 'https://images.unsplash.com/photo-1594938298596-36359c938c64?w=600&q=80',
    productImages: [
      'https://images.unsplash.com/photo-1594938298596-36359c938c64?w=600&q=80',
      'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=600&q=80',
    ],
    measurementImage: 'https://images.unsplash.com/photo-1556909114-f6e7ad7d3136?w=1200&q=80',
    sku: 'BLZ-NAV-M', size: 'M', quantity: 1, barcode: 'BC001',
    currentStage: 'readyForCutting', handworkRequired: false, inventoryAvailable: true, inventorySource: 'rto',
    assignedWorkerId: null, assignedWorkerName: null,
    priority: 'high', customer: 'Arjun Mehta', customerPhone: '9088070605',
    dueDate: '2026-03-18', createdAt: '2026-03-10',
    stageTimeline: [{ stage: 'confirmed', completedAt: '2026-03-10T09:00:00Z' }],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-002', orderId: 'O-2401', orderNumber: '#2401',
    productName: 'Matching Trouser', productImage: 'https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?w=600&q=80',
    sku: 'TRS-BLK-M', size: 'M', quantity: 1, barcode: 'BC002',
    currentStage: 'inCutting', handworkRequired: false, inventoryAvailable: false,
    assignedWorkerId: 4, assignedWorkerName: 'Anwar Sheikh',
    priority: 'high', customer: 'Arjun Mehta', customerPhone: '9088070605',
    dueDate: '2026-03-18', createdAt: '2026-03-10',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-03-10T09:00:00Z' },
      { stage: 'readyForCutting', completedAt: '2026-03-11T10:00:00Z' },
      { stage: 'inCutting', startedAt: '2026-03-14T08:30:00Z', workerId: 4, workerName: 'Anwar Sheikh' },
    ],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-003', orderId: 'O-2402', orderNumber: '#2402',
    productName: 'White Formal Shirt', productImage: 'https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=600&q=80',
    sku: 'SHRT-WHT-L', size: 'L', quantity: 1, barcode: 'BC003',
    currentStage: 'readyForStitching', handworkRequired: false, inventoryAvailable: true, inventorySource: 'exchange',
    assignedWorkerId: null, assignedWorkerName: null,
    priority: 'medium', customer: 'Vikram Singh', customerPhone: '9012345678',
    dueDate: '2026-03-20', createdAt: '2026-03-12',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-03-12T10:00:00Z' },
      { stage: 'readyForCutting', completedAt: '2026-03-13T08:00:00Z' },
      { stage: 'inCutting', startedAt: '2026-03-14T09:00:00Z', completedAt: '2026-03-15T14:00:00Z', workerId: 9, workerName: 'Ramesh Gupta' },
    ],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-004', orderId: 'O-2402', orderNumber: '#2402',
    productName: 'Charcoal Trouser', productImage: 'https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=600&q=80',
    sku: 'TRS-CHR-L', size: 'L', quantity: 1, barcode: 'BC004',
    currentStage: 'inStitching', handworkRequired: false, inventoryAvailable: false,
    assignedWorkerId: 2, assignedWorkerName: 'Rajan Kumar',
    priority: 'medium', customer: 'Vikram Singh', customerPhone: '9012345678',
    dueDate: '2026-03-20', createdAt: '2026-03-12',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-03-12T10:00:00Z' },
      { stage: 'readyForStitching', completedAt: '2026-03-15T10:00:00Z' },
      { stage: 'inStitching', startedAt: '2026-03-15T11:00:00Z', workerId: 2, workerName: 'Rajan Kumar' },
    ],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-005', orderId: 'O-2403', orderNumber: '#2403',
    productName: 'Embroidered Sherwani', productImage: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?w=600&q=80',
    productImages: [
      'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?w=600&q=80',
      'https://images.unsplash.com/photo-1551232864-3f0890e580d9?w=600&q=80',
      'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=600&q=80',
    ],
    measurementImage: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=1200&q=80',
    sku: 'SHR-EMB-40', size: '40', quantity: 1, barcode: 'BC005',
    currentStage: 'readyForHandwork', handworkRequired: true, inventoryAvailable: false,
    assignedWorkerId: null, assignedWorkerName: null,
    priority: 'urgent', customer: 'Rahul Sharma', customerPhone: '9876501234',
    dueDate: '2026-03-17', createdAt: '2026-03-10',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-03-10T09:00:00Z' },
      { stage: 'readyForCutting', completedAt: '2026-03-10T11:00:00Z' },
      { stage: 'inCutting', startedAt: '2026-03-11T08:00:00Z', completedAt: '2026-03-12T16:00:00Z', workerId: 4, workerName: 'Anwar Sheikh' },
      { stage: 'readyForStitching', completedAt: '2026-03-12T17:00:00Z' },
      { stage: 'inStitching', startedAt: '2026-03-13T09:00:00Z', completedAt: '2026-03-14T17:00:00Z', workerId: 8, workerName: 'Mohan Das' },
    ],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-012', orderId: 'O-2407', orderNumber: '#2407',
    productName: 'Velvet Bandhgala Jacket', productImage: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=600&q=80',
    sku: 'BDG-VLV-40', size: '40', quantity: 1, barcode: 'BC012',
    currentStage: 'pendingConfirmation', handworkRequired: false, inventoryAvailable: false,
    assignedWorkerId: null, assignedWorkerName: null,
    priority: 'medium', customer: 'Karan Mehrotra', customerPhone: '9112233445',
    dueDate: '2026-03-21', createdAt: '2026-03-15',
    stageTimeline: [{ stage: 'pendingConfirmation', startedAt: '2026-03-15T09:00:00Z' }],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-017', orderId: 'O-2411', orderNumber: '#2411',
    productName: 'Pintuck Kurta', productImage: 'https://images.unsplash.com/photo-1622340268560-618f081591c2?w=600&q=80',
    sku: 'KRT-PIN-L', size: 'L', quantity: 1, barcode: 'BC017',
    currentStage: 'confirmed', handworkRequired: false, inventoryAvailable: false,
    assignedWorkerId: null, assignedWorkerName: null,
    priority: 'medium', customer: 'Siddharth Rao', customerPhone: '9011223344',
    dueDate: '2026-03-25', createdAt: '2026-03-16',
    stageTimeline: [{ stage: 'confirmed', startedAt: '2026-03-16T09:00:00Z' }],
    qcDecision: null, rejectionReason: null,
  },
  {
    id: 'MI-021', orderId: 'O-2398', orderNumber: '#2398',
    productName: 'Powder Pink Anarkali', productImage: 'https://images.unsplash.com/photo-1496747611176-843222e1e57c?w=600&q=80',
    productImages: [
      'https://images.unsplash.com/photo-1496747611176-843222e1e57c?w=600&q=80',
      'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=600&q=80',
    ],
    measurementImage: 'https://images.unsplash.com/photo-1559582798-678dfc71ccd8?w=1200&q=80',
    sku: 'ANK-PPK-38', size: '38', quantity: 1, barcode: 'BC021',
    currentStage: 'delivered', handworkRequired: true, inventoryAvailable: false,
    assignedWorkerId: 7, assignedWorkerName: 'Fatima Shaikh',
    priority: 'medium', customer: 'Neha Kapoor', customerPhone: '9221100110',
    dueDate: '2026-03-05', createdAt: '2026-02-26',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-02-26T08:00:00Z' },
      { stage: 'readyForCutting', completedAt: '2026-02-27T09:00:00Z' },
      { stage: 'inCutting', startedAt: '2026-02-27T10:00:00Z', completedAt: '2026-02-28T14:00:00Z', workerId: 4, workerName: 'Anwar Sheikh' },
      { stage: 'readyForStitching', completedAt: '2026-02-28T15:00:00Z' },
      { stage: 'inStitching', startedAt: '2026-03-01T09:00:00Z', completedAt: '2026-03-02T17:00:00Z', workerId: 8, workerName: 'Mohan Das' },
      { stage: 'readyForHandwork', completedAt: '2026-03-03T10:00:00Z' },
      { stage: 'inHandwork', startedAt: '2026-03-03T11:00:00Z', completedAt: '2026-03-04T16:00:00Z', workerId: 7, workerName: 'Fatima Shaikh' },
      { stage: 'readyForQc', completedAt: '2026-03-04T17:00:00Z' },
      { stage: 'readyForPackaging', completedAt: '2026-03-04T18:00:00Z' },
      { stage: 'readyForShipping', completedAt: '2026-03-05T10:00:00Z', workerId: 6, workerName: 'Suresh Yadav' },
      { stage: 'shipped', completedAt: '2026-03-05T12:00:00Z', workerId: 6, workerName: 'Suresh Yadav' },
      { stage: 'delivered', completedAt: '2026-03-06T09:00:00Z' },
    ],
    qcDecision: { approved: true, inspectedAt: '2026-03-04T16:40:00Z', inspectorId: 5 },
    rejectionReason: null,
  },
  {
    id: 'MI-022', orderId: 'O-2398', orderNumber: '#2398',
    productName: 'Embroidered Dupatta', productImage: 'https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=600&q=80',
    measurementImage: 'https://images.unsplash.com/photo-1551232864-3f0890e580d9?w=1200&q=80',
    sku: 'DUP-EMB-FS', size: 'Free', quantity: 1, barcode: 'BC022',
    currentStage: 'delivered', handworkRequired: false, inventoryAvailable: false,
    assignedWorkerId: 2, assignedWorkerName: 'Rajan Kumar',
    priority: 'low', customer: 'Neha Kapoor', customerPhone: '9221100110',
    dueDate: '2026-03-05', createdAt: '2026-02-26',
    stageTimeline: [
      { stage: 'confirmed', completedAt: '2026-02-26T08:00:00Z' },
      { stage: 'readyForCutting', completedAt: '2026-02-27T09:00:00Z' },
      { stage: 'inCutting', startedAt: '2026-02-27T10:00:00Z', completedAt: '2026-02-27T14:00:00Z', workerId: 4, workerName: 'Anwar Sheikh' },
      { stage: 'readyForStitching', completedAt: '2026-02-27T15:00:00Z' },
      { stage: 'inStitching', startedAt: '2026-02-28T09:00:00Z', completedAt: '2026-02-28T15:00:00Z', workerId: 2, workerName: 'Rajan Kumar' },
      { stage: 'readyForQc', completedAt: '2026-02-28T16:00:00Z' },
      { stage: 'readyForPackaging', completedAt: '2026-02-28T17:00:00Z' },
      { stage: 'readyForShipping', completedAt: '2026-03-01T09:00:00Z', workerId: 6, workerName: 'Suresh Yadav' },
      { stage: 'shipped', completedAt: '2026-03-01T12:00:00Z', workerId: 6, workerName: 'Suresh Yadav' },
      { stage: 'delivered', completedAt: '2026-03-02T10:00:00Z' },
    ],
    qcDecision: { approved: true, inspectedAt: '2026-02-28T15:50:00Z', inspectorId: 5 },
    rejectionReason: null,
  },
];

// ============================================================
// ORDERS
// ============================================================

let orders = [
  { id: 'O-2401', orderNumber: '#2401', customer: 'Arjun Mehta',    phone: '9088070605', address: '12 Shivaji Nagar, Pune', pincode: '411005', orderValue: 18500, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 2, createdAt: '2026-03-10', dueDate: '2026-03-18', shippingMethod: 'BluDart', sizeVerified: true },
  { id: 'O-2402', orderNumber: '#2402', customer: 'Vikram Singh',   phone: '9012345678', address: '45 MG Road, Bengaluru',  pincode: '560001', orderValue: 12000, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 2, createdAt: '2026-03-12', dueDate: '2026-03-20', shippingMethod: 'Delhivery', sizeVerified: true },
  { id: 'O-2403', orderNumber: '#2403', customer: 'Rahul Sharma',   phone: '9876501234', address: '7 Bandra West, Mumbai',  pincode: '400050', orderValue: 45000, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 1, createdAt: '2026-03-10', dueDate: '2026-03-17', shippingMethod: 'BluDart', sizeVerified: true },
  { id: 'O-2407', orderNumber: '#2407', customer: 'Karan Mehrotra', phone: '9112233445', address: '6 Park Street, Kolkata', pincode: '700016', orderValue: 16000, paymentType: 'cod',     status: 'pendingConfirmation', totalItems: 1, createdAt: '2026-03-15', dueDate: '2026-03-21', shippingMethod: 'BluDart', sizeVerified: false },
  { id: 'O-2411', orderNumber: '#2411', customer: 'Siddharth Rao',  phone: '9011223344', address: '5 Koramangala, Bengaluru',pincode:'560034', orderValue: 11000, paymentType: 'prepaid', status: 'confirmed',           totalItems: 1, createdAt: '2026-03-16', dueDate: '2026-03-25', shippingMethod: 'Shiprocket', sizeVerified: false },
  { id: 'O-2409', orderNumber: '#2409', customer: 'Sameer Patel',   phone: '9898989898', address: '33 CG Road, Ahmedabad', pincode: '380009', orderValue:  7800, paymentType: 'prepaid', status: 'cancelled',           totalItems: 0, createdAt: '2026-03-15', dueDate: '2026-03-24', shippingMethod: 'Delhivery', sizeVerified: true },
  { id: 'O-2398', orderNumber: '#2398', customer: 'Neha Kapoor',    phone: '9221100110', address: '18 MG Road, Jaipur',    pincode: '302001', orderValue: 24600, paymentType: 'prepaid', status: 'delivered',            totalItems: 2, createdAt: '2026-02-26', dueDate: '2026-03-05', shippingMethod: 'Delhivery', sizeVerified: true, awbNumber: 'SR-55110' },
  { id: 'O-2399', orderNumber: '#2399', customer: 'Farhan Ali',     phone: '9332211445', address: '91 Park Circus, Kolkata', pincode: '700017', orderValue: 16750, paymentType: 'cod',     status: 'inManufacturing',      totalItems: 1, createdAt: '2026-03-01', dueDate: '2026-03-11', shippingMethod: 'BluDart', sizeVerified: true },
];

const otps = {};
const DEFAULT_MEASUREMENT_IMAGE = 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?w=1200&q=80';
const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-01';
const SHOPIFY_LOOKBACK_DAYS = Math.max(1, Number(process.env.SHOPIFY_LOOKBACK_DAYS || 30));
const SHOPIFY_EXCLUDE_TERMINAL_ORDERS = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.SHOPIFY_EXCLUDE_TERMINAL_ORDERS || '1').trim().toLowerCase()
);
const SUPABASE_URL = String(process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();
const SUPABASE_STATE_TABLE = String(process.env.SUPABASE_STATE_TABLE || 'indubindu_app_state').trim();
const SUPABASE_FACTORY_STATE_ID = String(process.env.SUPABASE_FACTORY_STATE_ID || 'factory').trim() || 'factory';
const SUPABASE_SHOPIFY_CACHE_ID = String(process.env.SUPABASE_SHOPIFY_CACHE_ID || 'shopify-cache').trim() || 'shopify-cache';
const HAS_SUPABASE_CONFIG = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let supabaseClient = null;
let latestShopifySnapshot = null;

const cloneDeep = (value) => JSON.parse(JSON.stringify(value));

const EMPLOYEE_ID_PREFIX_BY_ROLE = {
  admin: 'ADM',
  manager: 'MGR',
  cutting: 'CUT',
  tailor: 'TLR',
  handwork: 'HND',
  qc: 'QC',
  packing: 'PCK',
};

const getEmployeeIdPrefix = (role) => EMPLOYEE_ID_PREFIX_BY_ROLE[String(role || '').trim().toLowerCase()] || 'USR';

const generateEmployeeId = (role, userCollection = users) => {
  const prefix = getEmployeeIdPrefix(role);
  const suffixes = userCollection
    .map((user) => String(user?.employeeId || '').trim().toUpperCase())
    .filter((employeeId) => employeeId.startsWith(`${prefix}-`))
    .map((employeeId) => Number.parseInt(employeeId.slice(prefix.length + 1), 10))
    .filter((value) => Number.isFinite(value) && value > 0);

  const nextNumber = suffixes.length ? Math.max(...suffixes) + 1 : 1;
  return `${prefix}-${String(nextNumber).padStart(3, '0')}`;
};

const generateNextUserId = (userCollection = users) => (
  userCollection.reduce((maxId, user) => Math.max(maxId, Number(user?.id) || 0), 0) + 1
);

const normalizeUpperToken = (value) => String(value || '').trim().toUpperCase();

const buildCanonicalBarcode = (orderId, itemId) => {
  const orderToken = normalizeUpperToken(orderId);
  const itemToken = normalizeUpperToken(itemId);
  if (!orderToken || !itemToken) return '';
  return `${orderToken}-${itemToken}`;
};

const parseOrderItemLookup = (value) => {
  const compact = normalizeUpperToken(value).replace(/\s+/g, '');
  const match = compact.match(/^(O-\d+|#\d+|\d+)[\-_|:/]+(MI-[A-Z0-9-]+)$/i);
  if (!match) return null;

  const orderToken = String(match[1] || '').toUpperCase();
  const itemId = String(match[2] || '').toUpperCase();
  const orderId =
    /^O-\d+$/.test(orderToken)
      ? orderToken
      : /^#\d+$/.test(orderToken)
        ? `O-${orderToken.slice(1)}`
        : /^\d+$/.test(orderToken)
          ? `O-${orderToken}`
          : '';

  if (!orderId || !itemId) return null;
  return { orderId, itemId, canonicalBarcode: buildCanonicalBarcode(orderId, itemId) };
};

const getItemBarcodeCandidates = (item) => {
  const canonical = buildCanonicalBarcode(item.orderId, item.id);
  const legacy = Array.isArray(item.legacyBarcodes) ? item.legacyBarcodes : [];
  const candidates = [item.id, item.barcode, canonical, ...legacy]
    .map((entry) => normalizeUpperToken(entry))
    .filter(Boolean);

  return Array.from(new Set(candidates));
};

const getSupabaseClient = () => {
  if (supabaseClient) return supabaseClient;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;

  supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return supabaseClient;
};

const getSupabaseStateIdForMode = (mode) => (mode === 'shopify' ? SUPABASE_SHOPIFY_CACHE_ID : SUPABASE_FACTORY_STATE_ID);

const snapshotFactoryState = () => ({
  users: cloneDeep(users),
  inventory: cloneDeep(inventory),
  items: cloneDeep(items),
  orders: cloneDeep(orders),
  otps: cloneDeep(otps),
});

const applyFactoryStateSnapshot = (payload) => {
  if (!payload || typeof payload !== 'object') return false;
  if (!Array.isArray(payload.users)) return false;
  if (!Array.isArray(payload.inventory)) return false;
  if (!Array.isArray(payload.items)) return false;
  if (!Array.isArray(payload.orders)) return false;

  users = cloneDeep(payload.users);
  inventory = cloneDeep(payload.inventory);
  items = cloneDeep(payload.items);
  orders = cloneDeep(payload.orders);

  Object.keys(otps).forEach((key) => delete otps[key]);
  if (payload.otps && typeof payload.otps === 'object') {
    Object.assign(otps, cloneDeep(payload.otps));
  }

  return true;
};

const persistFactoryStateToSupabase = async (id = SUPABASE_FACTORY_STATE_ID) => {
  const client = getSupabaseClient();
  if (!client) return false;

  const payload = snapshotFactoryState();
  const { error } = await client.from(SUPABASE_STATE_TABLE).upsert(
    {
      id,
      payload,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) throw error;
  return true;
};

const loadFactoryStateFromSupabase = async (id = SUPABASE_FACTORY_STATE_ID) => {
  const client = getSupabaseClient();
  if (!client) return false;

  const { data, error } = await client
    .from(SUPABASE_STATE_TABLE)
    .select('payload')
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return applyFactoryStateSnapshot(data?.payload);
};

const persistShopifySnapshot = async (payload) => {
  const snapshot = {
    payload,
    fetchedAt: new Date().toISOString(),
  };
  latestShopifySnapshot = snapshot;

  const client = getSupabaseClient();
  if (!client) return;

  const { error } = await client.from(SUPABASE_STATE_TABLE).upsert(
    {
      id: SUPABASE_SHOPIFY_CACHE_ID,
      payload: snapshot,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) {
    console.warn('[SUPABASE] Could not persist Shopify cache:', error.message);
  }
};

const loadLatestShopifySnapshot = async () => {
  if (latestShopifySnapshot) return latestShopifySnapshot;

  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from(SUPABASE_STATE_TABLE)
      .select('payload')
      .eq('id', SUPABASE_SHOPIFY_CACHE_ID)
      .maybeSingle();

    if (error) throw error;

    const cachedPayload = data?.payload || null;
    if (cachedPayload?.payload && cachedPayload?.fetchedAt) {
      latestShopifySnapshot = cachedPayload;
    }
  } catch (error) {
    console.warn('[SUPABASE] Could not read Shopify cache:', error.message);
  }

  return latestShopifySnapshot;
};

const PRIORITY_SCORE = { urgent: 0, high: 1, medium: 2, low: 3 };
const PAYMENT_SCORE = { prepaid: 0, cod: 1 };
const STAGE_ROLE_MAP = {
  readyForCutting: ['cutting'],
  inCutting: ['cutting'],
  readyForStitching: ['tailor'],
  inStitching: ['tailor'],
  readyForHandwork: ['handwork'],
  inHandwork: ['handwork'],
  readyForQc: ['qc'],
  readyForPackaging: ['packing'],
  inPackaging: ['packing'],
  readyForShipping: ['packing'],
  readyForRework: ['tailor'],
  inRework: ['tailor'],
  rework: ['tailor'],
};

const ACTIVE_ASSIGNMENT_STAGES = new Set([
  'inCutting',
  'inStitching',
  'inHandwork',
  'inRework',
  'readyForRework',
  'rework',
  'inPackaging',
]);

const getOrderForItem = (item) => orders.find(o => o.id === item.orderId);

const getOrderPriority = (order) => {
  if (!order) return 'low';
  const orderItems = items.filter(i => i.orderId === order.id);
  const priorities = orderItems.map(i => i.priority || 'low');
  return priorities.sort((a, b) => PRIORITY_SCORE[a] - PRIORITY_SCORE[b])[0] || 'low';
};

const getAssignableRoles = (item) => STAGE_ROLE_MAP[item.currentStage] || [];

const getAssignableRolesForStage = (stage) => STAGE_ROLE_MAP[String(stage || '').trim()] || [];

const getAssignablePrimaryRoleForStage = (stage) => getAssignableRolesForStage(stage)[0] || null;

const shouldKeepAssignmentForStage = (stage) => ACTIVE_ASSIGNMENT_STAGES.has(String(stage || '').trim());

const isWorkerRoleAllowed = (item, role) => getAssignableRoles(item).includes(role);

const sortByPriority = (a, b) => {
  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.paymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.paymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
};

const sortItemsByPriority = (a, b) => {
  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.orderPaymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.orderPaymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
};

const todayKey = () => new Date().toISOString().slice(0, 10);

const formatAddress = (...parts) => {
  const value = parts
    .map((entry) => String(entry || '').trim())
    .filter(Boolean)
    .join(', ');
  return value || undefined;
};

const getShopifyConfig = () => {
  const shopDomain = String(process.env.SHOPIFY_SHOP_DOMAIN || process.env.SHOPIFY_STORE_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const accessToken = String(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
  const webhookSecret = String(process.env.SHOPIFY_WEBHOOK_SECRET || '').trim();

  return { shopDomain, accessToken, webhookSecret };
};

const shopifyGraphQL = async (query, variables = {}) => {
  const { shopDomain, accessToken } = getShopifyConfig();

  if (!shopDomain || !accessToken) {
    const error = new Error('Missing Shopify configuration. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN.');
    error.code = 'SHOPIFY_CONFIG_MISSING';
    throw error;
  }

  const response = await fetch(`https://${shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = await response.json().catch(() => ({}));

  if (!response.ok || json.errors) {
    const error = new Error(`Shopify GraphQL request failed with status ${response.status}`);
    error.status = response.status;
    error.details = json.errors || json;
    throw error;
  }

  return json;
};

const verifyShopifyWebhook = (req) => {
  const { webhookSecret } = getShopifyConfig();
  if (!webhookSecret) {
    const error = new Error('Missing Shopify webhook secret. Set SHOPIFY_WEBHOOK_SECRET.');
    error.code = 'SHOPIFY_WEBHOOK_SECRET_MISSING';
    throw error;
  }

  const signature = String(req.get('x-shopify-hmac-sha256') || '').trim();
  const body = req.rawBody || Buffer.from('');

  if (!signature || !body.length) return false;

  const expected = crypto.createHmac('sha256', webhookSecret).update(body).digest('base64');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const signatureBuffer = Buffer.from(signature, 'utf8');

  if (expectedBuffer.length !== signatureBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, signatureBuffer);
};

const normalizeShopifyShop = (shop) => ({
  id: shop.id,
  name: shop.name,
  email: shop.email,
  myshopifyDomain: shop.myshopifyDomain,
  currencyCode: shop.currencyCode,
  primaryDomain: shop.primaryDomain || null,
});

const normalizeShopifyProduct = (product) => ({
  id: product.id,
  title: product.title,
  handle: product.handle,
  vendor: product.vendor,
  productType: product.productType,
  status: product.status,
  tags: product.tags || [],
  createdAt: product.createdAt,
  updatedAt: product.updatedAt,
  options: product.options || [],
  images: (product.images?.nodes || []).map(image => ({
    id: image.id,
    url: image.url,
    altText: image.altText,
  })),
  variants: (product.variants?.nodes || []).map(variant => ({
    id: variant.id,
    title: variant.title,
    sku: variant.sku,
    barcode: variant.barcode,
    price: variant.price,
    inventoryQuantity: variant.inventoryQuantity,
    availableForSale: variant.availableForSale,
  })),
});

const normalizeShopifyOrder = (order) => ({
  id: order.id,
  name: order.name,
  email: order.email,
  note: order.note,
  financialStatus: order.displayFinancialStatus,
  fulfillmentStatus: order.displayFulfillmentStatus,
  cancelledAt: order.cancelledAt || null,
  billingAddress: order.billingAddress || null,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
  totalPrice: order.totalPriceSet?.shopMoney || null,
  customer: order.customer ? {
    id: order.customer.id,
    displayName: order.customer.displayName,
    email: order.customer.email,
    phone: order.customer.phone,
  } : null,
  shippingAddress: order.shippingAddress || null,
  lineItems: (order.lineItems?.nodes || []).map(item => ({
    title: item.title,
    quantity: item.quantity,
    sku: item.sku,
    variantTitle: item.variantTitle,
    customAttributes: Array.isArray(item.customAttributes)
      ? item.customAttributes
        .map((attribute) => ({
          key: String(attribute?.key || '').trim(),
          value: String(attribute?.value || '').trim(),
        }))
        .filter((attribute) => attribute.key || attribute.value)
      : [],
  })),
});

const buildLineItemCustomerNote = (lineItem, fallback = '') => {
  const propertyRows = Array.isArray(lineItem?.properties)
    ? lineItem.properties
      .map((entry) => {
        const key = String(entry?.name || entry?.key || '').trim();
        const value = String(entry?.value || '').trim();
        return key && value ? `${key}: ${value}` : value || key;
      })
      .filter(Boolean)
    : [];

  if (propertyRows.length) return propertyRows.join(' | ');
  return String(fallback || '').trim() || undefined;
};

const SHOP_QUERY = `#graphql
  query ShopifyPreviewShop {
    shop {
      id
      name
      email
      myshopifyDomain
      currencyCode
      primaryDomain {
        host
        url
      }
    }
  }
`;

const PRODUCTS_QUERY = `#graphql
  query ShopifyPreviewProducts($first: Int!) {
    products(first: $first, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        id
        title
        handle
        vendor
        productType
        status
        tags
        createdAt
        updatedAt
        options {
          name
          values
        }
        images(first: 5) {
          nodes {
            id
            url
            altText
          }
        }
        variants(first: 5) {
          nodes {
            id
            title
            sku
            barcode
            price
            inventoryQuantity
            availableForSale
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
`;

const ORDERS_QUERY = `#graphql
  query ShopifyPreviewOrders($first: Int!, $query: String) {
    orders(first: $first, query: $query, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        email
        displayFinancialStatus
        displayFulfillmentStatus
        createdAt
        updatedAt
        cancelledAt
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        customer {
          id
          displayName
          email
          phone
        }
        shippingAddress {
          name
          address1
          address2
          city
          province
          zip
          country
          phone
        }
        billingAddress {
          name
          phone
          address1
          address2
          city
          province
          zip
          country
        }
        note
        lineItems(first: 50) {
          nodes {
            title
            quantity
            sku
            variantTitle
            customAttributes {
              key
              value
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
`;

const parsePreviewLimit = (value, fallback) => {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, 250);
  return fallback;
};

const parsePreviewLookbackDays = (value) => {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, 180);
  return SHOPIFY_LOOKBACK_DAYS;
};

const parsePreviewBoolean = (value, fallback) => {
  const token = String(value || '').trim().toLowerCase();
  if (!token) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(token)) return true;
  if (['0', 'false', 'no', 'off'].includes(token)) return false;
  return fallback;
};

const isTerminalShopifyOrder = (order) => {
  if (order?.cancelledAt) return true;
  const fulfillment = String(order?.displayFulfillmentStatus || order?.fulfillmentStatus || '').toLowerCase();
  if (fulfillment.includes('fulfilled')) return true;
  const financial = String(order?.displayFinancialStatus || order?.financialStatus || '').toLowerCase();
  return financial.includes('voided') || financial.includes('refunded');
};

const normalizeItem = (item) => {
  const canonicalBarcode = buildCanonicalBarcode(item.orderId, item.id);
  const currentBarcode = normalizeUpperToken(item.barcode);
  const legacySet = new Set(
    (Array.isArray(item.legacyBarcodes) ? item.legacyBarcodes : [])
      .map((entry) => normalizeUpperToken(entry))
      .filter(Boolean)
  );

  if (currentBarcode && canonicalBarcode && currentBarcode !== canonicalBarcode) {
    legacySet.add(currentBarcode);
  }

  return {
    ...item,
    barcode: canonicalBarcode || currentBarcode,
    legacyBarcodes: legacySet.size > 0 ? Array.from(legacySet) : undefined,
    productImages: item.productImages || [item.productImage].filter(Boolean),
    measurementImage: item.measurementImage || DEFAULT_MEASUREMENT_IMAGE,
    orderStatus: getOrderForItem(item)?.status,
    orderPaymentType: getOrderForItem(item)?.paymentType,
    orderPriority: getOrderPriority(getOrderForItem(item)),
  };
};

const normalizeOrder = (order) => ({
  ...order,
  priority: getOrderPriority(order),
  items: items.filter(i => i.orderId === order.id).map(normalizeItem).sort(sortItemsByPriority),
});

const daysBetween = (a, b) => Math.ceil((new Date(b).getTime() - new Date(a).getTime()) / (1000 * 60 * 60 * 24));

const getProgressStage = (item) => item.currentStage;

const countDelayedItems = () => items.filter(item => {
  const overdue = new Date(item.dueDate) < new Date(todayKey());
  const activeStages = ['readyForCutting','inCutting','readyForStitching','inStitching','readyForHandwork','inHandwork','readyForQc','rework','readyForPackaging','readyForShipping'];
  return overdue && activeStages.includes(item.currentStage) && item.currentStage !== 'shipped' && item.currentStage !== 'delivered';
}).length;

const completedItems = () => items.filter(i => ['readyForShipping', 'shipped', 'delivered'].includes(i.currentStage)).length;

const calcWorkerPerformance = (worker) => {
  const workerItems = items.filter(i => i.assignedWorkerId === worker.id || i.stageTimeline.some(t => t.workerId === worker.id));
  const completed = workerItems.filter(i => ['readyForShipping', 'shipped', 'delivered'].includes(i.currentStage)).length;
  const delayed = workerItems.filter(i => daysBetween(i.createdAt, i.dueDate) < daysBetween(i.createdAt, todayKey()) && !['shipped', 'delivered'].includes(i.currentStage)).length;
  const leadHours = workerItems
    .map(i => {
      const first = i.stageTimeline.find(t => t.workerId === worker.id && t.startedAt);
      const last = [...i.stageTimeline].reverse().find(t => t.workerId === worker.id && (t.completedAt || t.startedAt));
      if (!first || !last) return 0;
      return (new Date(last.completedAt || last.startedAt).getTime() - new Date(first.startedAt).getTime()) / (1000 * 60 * 60);
    })
    .filter(Boolean);
  const avgLead = leadHours.length ? Math.round((leadHours.reduce((a, b) => a + b, 0) / leadHours.length) * 10) / 10 : 0;
  return {
    workerId: worker.id,
    workerName: worker.name,
    role: worker.role,
    activeItems: items.filter(i => i.assignedWorkerId === worker.id).length,
    completedItems: completed,
    delayedItems: delayed,
    onTimeItems: Math.max(completed - delayed, 0),
    averageLeadHours: avgLead,
  };
};

const hasValidScan = (req, item) => {
  const actorRole = String(req.body.actorRole || req.headers['x-actor-role'] || '').trim();
  if (actorRole === 'admin' || actorRole === 'manager') return true;
  const barcode = normalizeUpperToken(req.body.scanBarcode || req.headers['x-scan-barcode'] || '');
  if (!barcode) return false;
  return getItemBarcodeCandidates(item).includes(barcode);
};

const persistShopifyModeStateIfNeeded = async (modeState) => {
  if (modeState.mode !== 'shopify') return;
  await persistModeStateToSupabase('shopify', modeState.state);
};

const normalizeForResponse = (entity) => entity ? normalizeItem(entity) : entity;

const toQrDisplayItem = (normalizedItem, order) => {
  const productImages = Array.isArray(normalizedItem.productImages)
    ? normalizedItem.productImages.filter((entry) => typeof entry === 'string' && String(entry).trim())
    : [];
  const productImage = typeof normalizedItem.productImage === 'string' && normalizedItem.productImage.trim()
    ? normalizedItem.productImage.trim()
    : (productImages[0] || null);

  return {
    id: normalizedItem.id,
    orderId: normalizedItem.orderId,
    orderNumber: normalizedItem.orderNumber,
    productName: normalizedItem.productName,
    currentStage: normalizedItem.currentStage,
    barcode: normalizedItem.barcode,
    legacyBarcodes: normalizedItem.legacyBarcodes || [],
    sku: normalizedItem.sku || '',
    size: normalizedItem.size || '',
    quantity: Number(normalizedItem.quantity || 1) || 1,
    priority: normalizedItem.priority || 'medium',
    handworkRequired: !!normalizedItem.handworkRequired,
    inventoryAvailable: !!normalizedItem.inventoryAvailable,
    inventorySource: normalizedItem.inventorySource || null,
    assignedWorkerId: normalizedItem.assignedWorkerId || null,
    assignedWorkerName: normalizedItem.assignedWorkerName || null,
    customer: normalizedItem.customer || order?.customer || '',
    customerPhone: normalizedItem.customerPhone || order?.phone || '',
    customerEmail: normalizedItem.customerEmail || order?.customerEmail || '',
    dueDate: normalizedItem.dueDate || order?.dueDate || '',
    createdAt: normalizedItem.createdAt || order?.createdAt || '',
    bundleIndex: normalizedItem.bundleIndex || null,
    bundleCount: normalizedItem.bundleCount || null,
    bundleLabel: normalizedItem.bundleLabel || null,
    orderStatus: normalizedItem.orderStatus || order?.status || '',
    orderPaymentType: normalizedItem.orderPaymentType || order?.paymentType || '',
    orderValue: Number(order?.orderValue || 0) || 0,
    shippingMethod: order?.shippingMethod || '',
    address: order?.address || '',
    pincode: order?.pincode || '',
    productImage,
    productImages,
  };
};

const toQrItem = (item) => {
  const normalized = normalizeItem(item);
  const order = getOrderForItem(item);
  return toQrDisplayItem(normalized, order);
};

const loadSupabaseQrItems = async (mode = 'factory') => {
  const client = getSupabaseClient();
  if (!client) return null;
  const stateId = getSupabaseStateIdForMode(mode);

  const { data, error } = await client
    .from(SUPABASE_STATE_TABLE)
    .select('payload')
    .eq('id', stateId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const payload = data?.payload || null;
  const statePayload = isValidStatePayload(payload)
    ? payload
    : (isValidStatePayload(payload?.payload) ? payload.payload : null);

  if (!statePayload) {
    return [];
  }

  return statePayload.items.map((item) =>
    toQrItemForState(item, statePayload.orders, statePayload.items)
  );
};

const resolveDataMode = (req) => {
  const headerMode = String(req.get('x-indubindu-data-mode') || '').trim().toLowerCase();
  const queryMode = String(req.query?.mode || '').trim().toLowerCase();
  const mode = headerMode || queryMode;
  return mode === 'shopify' ? 'shopify' : 'factory';
};

const isValidStatePayload = (payload) => {
  if (!payload || typeof payload !== 'object') return false;
  return Array.isArray(payload.users)
    && Array.isArray(payload.inventory)
    && Array.isArray(payload.items)
    && Array.isArray(payload.orders);
};

const loadModeStateFromSupabase = async (mode) => {
  const client = getSupabaseClient();
  if (!client) return null;

  const stateId = getSupabaseStateIdForMode(mode);
  const { data, error } = await client
    .from(SUPABASE_STATE_TABLE)
    .select('payload')
    .eq('id', stateId)
    .maybeSingle();

  if (error) throw error;

  const payload = data?.payload || null;
  if (!isValidStatePayload(payload)) return null;
  return cloneDeep(payload);
};

const persistModeStateToSupabase = async (mode, payload) => {
  const client = getSupabaseClient();
  if (!client) return false;
  if (!isValidStatePayload(payload)) return false;

  const stateId = getSupabaseStateIdForMode(mode);
  const { error } = await client
    .from(SUPABASE_STATE_TABLE)
    .upsert(
      {
        id: stateId,
        payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

  if (error) throw error;
  return true;
};

const getModeState = async (req) => {
  const mode = resolveDataMode(req);
  if (mode === 'factory') {
    return {
      mode,
      state: {
        users,
        inventory,
        items,
        orders,
        otps,
      },
      source: 'factory-memory',
    };
  }

  try {
    const supabaseState = await loadModeStateFromSupabase('shopify');
    if (supabaseState) {
      const stateWithTeam = await mergeTeamUsersIntoState(supabaseState, { persist: true });
      return {
        mode,
        state: stateWithTeam,
        source: 'shopify-supabase',
      };
    }
  } catch (error) {
    console.warn('[SUPABASE] Could not load shopify state:', error.message);
  }

  return {
    mode: 'factory',
    state: {
      users,
      inventory,
      items,
      orders,
      otps,
    },
    source: 'factory-fallback',
  };
};

const rejectShopifyWrite = (modeState, res, actionLabel) => {
  if (modeState.mode !== 'shopify') return false;
  res.status(403).json({
    message: `Shopify mode is read-only. ${actionLabel} is only allowed in factory mode.`,
  });
  return true;
};

const findItemInCollection = (idOrBarcode, itemCollection) => {
  const token = normalizeUpperToken(idOrBarcode);
  if (!token) return undefined;

  const parsedPair = parseOrderItemLookup(token);
  if (parsedPair) {
    const byPair = itemCollection.find(
      (item) => normalizeUpperToken(item.orderId) === parsedPair.orderId
        && normalizeUpperToken(item.id) === parsedPair.itemId
    );
    if (byPair) return byPair;
  }

  return itemCollection.find((item) => getItemBarcodeCandidates(item).includes(token));
};

const findOrderInCollection = (idOrNumber, orderCollection) => {
  const token = normalizeUpperToken(idOrNumber);
  if (!token) return undefined;

  const parsedPair = parseOrderItemLookup(token);
  const effective = parsedPair?.orderId || token;
  const normalizedNumber = effective.replace(/^O-/, '').replace(/^#/, '');

  return orderCollection.find((order) => {
    const orderId = normalizeUpperToken(order.id);
    const orderNumber = normalizeUpperToken(String(order.orderNumber || '').replace(/^#/, ''));
    return orderId === effective || orderNumber === normalizedNumber;
  });
};

const getOrderForItemInCollection = (item, orderCollection) => orderCollection.find((order) => order.id === item.orderId);

const getOrderPriorityInCollection = (order, itemCollection) => {
  if (!order) return 'low';
  const orderItems = itemCollection.filter((item) => item.orderId === order.id);
  const priorities = orderItems.map((item) => item.priority || 'low');
  return priorities.sort((a, b) => PRIORITY_SCORE[a] - PRIORITY_SCORE[b])[0] || 'low';
};

const normalizeItemForState = (item, orderCollection, itemCollection) => {
  const canonicalBarcode = buildCanonicalBarcode(item.orderId, item.id);
  const currentBarcode = normalizeUpperToken(item.barcode);
  const legacySet = new Set(
    (Array.isArray(item.legacyBarcodes) ? item.legacyBarcodes : [])
      .map((entry) => normalizeUpperToken(entry))
      .filter(Boolean)
  );

  if (currentBarcode && canonicalBarcode && currentBarcode !== canonicalBarcode) {
    legacySet.add(currentBarcode);
  }

  const order = getOrderForItemInCollection(item, orderCollection);

  return {
    ...item,
    barcode: canonicalBarcode || currentBarcode,
    legacyBarcodes: legacySet.size > 0 ? Array.from(legacySet) : undefined,
    productImages: item.productImages || [item.productImage].filter(Boolean),
    measurementImage: item.measurementImage || DEFAULT_MEASUREMENT_IMAGE,
    customerNote: String(item.customerNote || order?.customerNote || '').trim() || undefined,
    adminNote: String(item.adminNote || item.sharedInstructions || '').trim() || undefined,
    orderStatus: order?.status,
    orderPaymentType: order?.paymentType,
    orderPriority: getOrderPriorityInCollection(order, itemCollection),
  };
};

const normalizeOrderForState = (order, orderCollection, itemCollection) => ({
  ...order,
  customerNote: String(order.customerNote || '').trim() || undefined,
  adminNote: String(order.adminNote || order.orderNotes || '').trim() || undefined,
  priority: getOrderPriorityInCollection(order, itemCollection),
  items: itemCollection
    .filter((item) => item.orderId === order.id)
    .map((item) => normalizeItemForState(item, orderCollection, itemCollection))
    .sort(sortItemsByPriority),
});

const toQrItemForState = (item, orderCollection, itemCollection) => {
  const normalized = normalizeItemForState(item, orderCollection, itemCollection);
  const order = getOrderForItemInCollection(item, orderCollection);
  return toQrDisplayItem(normalized, order);
};

// ============================================================
// HELPERS
// ============================================================

const findItem = (idOrBarcode) => {
  const token = normalizeUpperToken(idOrBarcode);
  if (!token) return undefined;

  const parsedPair = parseOrderItemLookup(token);
  if (parsedPair) {
    const byPair = items.find((item) => normalizeUpperToken(item.orderId) === parsedPair.orderId && normalizeUpperToken(item.id) === parsedPair.itemId);
    if (byPair) return byPair;
  }

  return items.find((item) => getItemBarcodeCandidates(item).includes(token));
};

const shouldPersistFactoryState = (req) => {
  if (resolveDataMode(req) !== 'factory') return false;

  const method = String(req.method || '').toUpperCase();
  if (!['POST', 'PUT', 'DELETE'].includes(method)) return false;

  const requestPath = String(req.path || req.url || '');
  return (
    requestPath.startsWith('/admin/users') ||
    requestPath.startsWith('/auth/request-otp') ||
    requestPath.startsWith('/auth/verify-otp') ||
    requestPath.startsWith('/orders/') ||
    requestPath.startsWith('/items/')
  );
};

app.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    if (!shouldPersistFactoryState(req)) return;

    void persistFactoryStateToSupabase().catch((error) => {
      console.warn('[SUPABASE] Could not persist factory state:', error.message);
    });
  });

  next();
});

// ============================================================
// QRs
// ============================================================
app.get('/orders-test', (req, res) => {
  res.sendFile(path.join(__dirname, 'orders_test.html'));
});

app.get('/qrs', (req, res) => {
  res.sendFile(path.join(__dirname, 'qr_template.html'));
});

app.get('/qrs/data', async (req, res) => {
  const mode = String(req.query.mode || 'factory').trim().toLowerCase() === 'shopify' ? 'shopify' : 'factory';
  const sourcePref = String(req.query.source || 'supabase').trim().toLowerCase();

  if (sourcePref !== 'local') {
    try {
      const supabaseItems = await loadSupabaseQrItems(mode);
      if (Array.isArray(supabaseItems)) {
        return res.json({
          ok: true,
          source: 'supabase',
          mode,
          count: supabaseItems.length,
          items: supabaseItems,
        });
      }
    } catch (error) {
      console.warn('[SUPABASE] Could not load QR items:', error.message);
    }
  }

  const modeState = await getModeState(req);
  const localItems = modeState.state.items.map((item) =>
    toQrItemForState(item, modeState.state.orders, modeState.state.items)
  );

  return res.json({
    ok: true,
    source: modeState.source,
    mode,
    count: localItems.length,
    items: localItems,
  });
});

// ============================================================
// SHOPIFY
// ============================================================

app.get('/shopify/preview', async (req, res) => {
  const { shopDomain, accessToken } = getShopifyConfig();
  if (!shopDomain || !accessToken) {
    return res.status(400).json({
      ok: false,
      message: 'Shopify is not configured.',
      required: ['SHOPIFY_SHOP_DOMAIN', 'SHOPIFY_ADMIN_ACCESS_TOKEN'],
      format: 'JSON via Shopify GraphQL Admin API',
      canFetch: [
        'shop { id name email myshopifyDomain currencyCode primaryDomain { host url } }',
        'products(first: N) { nodes { id title handle vendor productType status tags createdAt updatedAt options variants images } pageInfo }',
        'orders(first: N) { nodes { id name email displayFinancialStatus displayFulfillmentStatus createdAt updatedAt totalPriceSet customer shippingAddress lineItems } pageInfo }',
      ],
      note: 'Provide the store domain and a valid Admin API access token before retrying.',
    });
  }

  const productsFirst = parsePreviewLimit(req.query.productsFirst, 40);
  const ordersFirst = parsePreviewLimit(req.query.ordersFirst, 100);
  const lookbackDays = parsePreviewLookbackDays(req.query.lookbackDays);
  const excludeTerminal = parsePreviewBoolean(req.query.excludeTerminal, SHOPIFY_EXCLUDE_TERMINAL_ORDERS);
  const searchToken = String(req.query.search || '').trim();

  const lookbackDate = new Date();
  lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);
  const lookbackKey = lookbackDate.toISOString().slice(0, 10);
  const ordersQuery = `created_at:>=${lookbackKey}`;
  const normalizedSearchToken = searchToken.replace(/^O-/, '').replace(/^#/, '').trim();
  const searchQuery = normalizedSearchToken ? `name:#${normalizedSearchToken}` : '';

  try {
    const [shopResult, productsResult, ordersResult] = await Promise.all([
      shopifyGraphQL(SHOP_QUERY),
      shopifyGraphQL(PRODUCTS_QUERY, { first: productsFirst }),
      shopifyGraphQL(ORDERS_QUERY, { first: ordersFirst, query: searchQuery || ordersQuery }),
    ]);

    const shop = normalizeShopifyShop(shopResult.data.shop);
    const products = (productsResult.data.products?.nodes || []).map(normalizeShopifyProduct);
    const allOrders = (ordersResult.data.orders?.nodes || []).map(normalizeShopifyOrder);
    const orders = allOrders
      .filter((order) => String(order.createdAt || '').slice(0, 10) >= lookbackKey)
      .filter((order) => (excludeTerminal ? !isTerminalShopifyOrder(order) : true));

    const payload = {
      ok: true,
      format: 'json',
      source: 'shopify-admin-graphql',
      shop,
      products,
      orders,
      filters: {
        lookbackDays,
        excludeTerminal,
        search: searchToken || undefined,
      },
      pageInfo: {
        products: productsResult.data.products?.pageInfo || null,
        orders: ordersResult.data.orders?.pageInfo || null,
      },
      cachedAt: new Date().toISOString(),
    };

    void persistShopifySnapshot(payload);

    return res.json(payload);
  } catch (error) {
    const cached = await loadLatestShopifySnapshot();
    if (cached?.payload) {
      return res.json({
        ...cached.payload,
        source: 'database-cache',
        cachedAt: cached.fetchedAt,
      });
    }

    return res.status(error.status || 502).json({
      ok: false,
      message: error.message,
      code: error.code,
      details: error.details || null,
    });
  }
});

const normalizeWebhookOrderId = (payload) => {
  const orderName = String(payload?.name || payload?.order_name || '').trim();
  if (orderName) {
    const number = orderName.replace('#', '').trim();
    if (number) return `O-${number}`;
  }

  const orderNumber = String(payload?.order_number || '').trim();
  if (orderNumber) return `O-${orderNumber}`;

  const fallbackId = String(payload?.id || payload?.admin_graphql_api_id || '').trim();
  const digits = fallbackId.match(/(\d+)$/)?.[1];
  if (digits) return `O-${digits.slice(-6)}`;

  return `O-${Date.now()}`;
};

const nextWebhookItemId = (state) => {
  const max = state.items.reduce((top, item) => {
    const match = String(item.id || '').match(/MI-(\d+)/i);
    if (!match) return top;
    return Math.max(top, Number(match[1] || 0));
  }, 0);
  return `MI-${String(max + 1).padStart(3, '0')}`;
};

const findWebhookOrder = (state, payload) => {
  const byId = normalizeWebhookOrderId(payload);
  return state.orders.find((entry) => String(entry.id || '').toUpperCase() === byId.toUpperCase())
    || state.orders.find((entry) => String(entry.orderNumber || '').replace(/^#/, '') === byId.replace(/^O-/, ''));
};

const webhookPaymentType = (payload) => {
  const gateways = Array.isArray(payload?.payment_gateway_names) ? payload.payment_gateway_names.join(' ').toLowerCase() : '';
  const financial = String(payload?.financial_status || payload?.displayFinancialStatus || '').toLowerCase();
  if (gateways.includes('cod') || financial === 'pending') return 'cod';
  return 'prepaid';
};

const appendTimeline = (item, stage, workerId, workerName) => {
  item.stageTimeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
  item.stageTimeline.push({
    stage,
    completedAt: new Date().toISOString(),
    workerId: workerId || undefined,
    workerName: workerName || undefined,
  });
};

app.post('/shopify/webhooks/:topic', async (req, res) => {
  try {
    if (!verifyShopifyWebhook(req)) {
      return res.status(401).json({
        ok: false,
        message: 'Invalid Shopify webhook signature.',
      });
    }

    const rawTopic = String(req.get('x-shopify-topic') || req.params.topic || '').trim();
    const topic = decodeURIComponent(rawTopic).trim().toLowerCase();
    const payload = req.body && typeof req.body === 'object' ? req.body : {};
    const baseState = await loadModeStateFromSupabase('shopify').catch(() => null);
    const state = baseState
      ? cloneDeep(baseState)
      : {
        users: cloneDeep(users),
        inventory: cloneDeep(inventory),
        items: cloneDeep(items),
        orders: cloneDeep(orders),
        otps: {},
      };

    let order = findWebhookOrder(state, payload);
    let changed = false;

    if (topic === 'orders/create') {
      const nextOrderId = normalizeWebhookOrderId(payload);
      const paymentType = webhookPaymentType(payload);
      const baseStatus = paymentType === 'cod' ? 'pendingConfirmation' : 'confirmed';

      if (!order) {
        order = {
          id: nextOrderId,
          shopifyOrderId: String(payload.id || payload.admin_graphql_api_id || '').trim() || undefined,
          orderNumber: String(payload.name || '').trim() || `#${nextOrderId.replace(/^O-/, '')}`,
          customer: String(payload.customer?.first_name || payload.customer?.name || 'Shopify Customer').trim(),
          customerNote: String(payload.note || '').trim() || undefined,
          phone: String(payload.phone || payload.customer?.phone || '').trim() || undefined,
          customerEmail: String(payload.email || payload.customer?.email || '').trim() || undefined,
          address: formatAddress(payload.shipping_address?.address1, payload.shipping_address?.address2, payload.shipping_address?.city, payload.shipping_address?.province, payload.shipping_address?.country),
          pincode: String(payload.shipping_address?.zip || '').trim() || undefined,
          paymentType,
          orderValue: Number(payload.total_price || 0) || 0,
          status: baseStatus,
          totalItems: 0,
          createdAt: String(payload.created_at || todayKey()).slice(0, 10),
          dueDate: String(payload.created_at || todayKey()).slice(0, 10),
          shippingMethod: String(payload.shipping_lines?.[0]?.title || '').trim() || 'Shopify',
          sizeVerified: paymentType === 'prepaid',
        };
        state.orders.push(order);
      }

      const lineItems = Array.isArray(payload.line_items) ? payload.line_items : [];
      lineItems.forEach((lineItem) => {
        const qty = Math.max(1, Number(lineItem.quantity || 1));
        for (let index = 0; index < qty; index += 1) {
          const itemId = nextWebhookItemId(state);
          const barcode = buildCanonicalBarcode(order.id, itemId);
          state.items.push({
            id: itemId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            customerNote: buildLineItemCustomerNote(lineItem, order.customerNote),
            adminNote: undefined,
            productName: String(lineItem.title || `Item ${itemId}`).trim(),
            productImage: String(lineItem.image?.src || '').trim() || undefined,
            sku: String(lineItem.sku || `SKU-${itemId}`).trim(),
            size: String(lineItem.variant_title || 'M').split('/')[0].trim() || 'M',
            quantity: 1,
            barcode,
            currentStage: baseStatus,
            handworkRequired: false,
            inventoryAvailable: false,
            assignedWorkerId: null,
            assignedWorkerName: null,
            priority: 'medium',
            customer: order.customer,
            customerPhone: order.phone,
            customerEmail: order.customerEmail,
            dueDate: order.dueDate,
            createdAt: order.createdAt,
            stageTimeline: [{ stage: baseStatus, startedAt: new Date().toISOString() }],
            qcDecision: null,
            rejectionReason: null,
          });
        }
      });

      order.totalItems = state.items.filter((item) => item.orderId === order.id).length;
      changed = true;
    }

    if (topic === 'orders/updated' && order) {
      order.customerNote = String(payload.note || order.customerNote || '').trim() || order.customerNote;
      order.customer = String(payload.customer?.first_name || payload.customer?.name || order.customer || '').trim() || order.customer;
      order.phone = String(payload.phone || payload.customer?.phone || order.phone || '').trim() || order.phone;
      order.customerEmail = String(payload.email || payload.customer?.email || order.customerEmail || '').trim() || order.customerEmail;
      order.address = formatAddress(payload.shipping_address?.address1, payload.shipping_address?.address2, payload.shipping_address?.city, payload.shipping_address?.province, payload.shipping_address?.country) || order.address;
      order.pincode = String(payload.shipping_address?.zip || order.pincode || '').trim() || order.pincode;
      order.orderValue = Number(payload.total_price || order.orderValue || 0) || 0;
      changed = true;
    }

    if (topic === 'orders/cancelled' && order) {
      order.status = 'cancelled';
      state.items.filter((item) => item.orderId === order.id).forEach((item) => {
        if (item.currentStage !== 'cancelled') {
          appendTimeline(item, 'cancelled');
        }
        item.currentStage = 'cancelled';
        item.assignedWorkerId = null;
        item.assignedWorkerName = null;
      });
      changed = true;
    }

    if ((topic === 'fulfillments/create' || topic === 'orders/fulfilled') && order) {
      const tracking = String(payload.tracking_number || payload.tracking_numbers?.[0] || '').trim();
      const carrier = String(payload.tracking_company || payload.shipping_lines?.[0]?.title || order.shippingMethod || 'Shopify').trim() || 'Shopify';
      order.shippingMethod = carrier;
      if (tracking) order.awbNumber = tracking;
      order.status = 'shipped';

      state.items
        .filter((item) => item.orderId === order.id && item.currentStage !== 'cancelled' && item.currentStage !== 'delivered')
        .forEach((item) => {
          if (item.currentStage !== 'readyForShipping') {
            appendTimeline(item, 'readyForShipping');
            item.currentStage = 'readyForShipping';
          }
          appendTimeline(item, 'shipped');
          item.currentStage = 'shipped';
        });

      changed = true;
    }

    if (changed) {
      state.orders.forEach((entry) => {
        entry.totalItems = state.items.filter((item) => item.orderId === entry.id).length;
      });
      await persistModeStateToSupabase('shopify', state).catch(() => undefined);
    }

    return res.json({
      ok: true,
      topic,
      receivedAt: new Date().toISOString(),
      payloadFormat: 'json',
      payloadKeys: req.body && typeof req.body === 'object' ? Object.keys(req.body) : [],
      changed,
    });
  } catch (error) {
    return res.status(503).json({
      ok: false,
      message: error.message,
      code: error.code,
    });
  }
});

// ============================================================
// ADMIN - USERS
// ============================================================

app.get('/admin/users', (req, res) => {
  res.json(users);
});

app.post('/admin/users', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const role = String(body.role || '').trim();
  const employeeId = String(body.employeeId || '').trim() || generateEmployeeId(role, users);
  const newUser = {
    id: generateNextUserId(users),
    ...body,
    role,
    employeeId,
  };
  users.push(newUser);
  res.json(newUser);
});

app.put('/admin/users/:id', (req, res) => {
  const user = users.find(u => u.id == req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found' });
  Object.assign(user, req.body);
  res.json(user);
});

app.delete('/admin/users/:id', (req, res) => {
  users = users.filter(u => u.id != req.params.id);
  res.json({ success: true });
});

// ============================================================
// AUTH
// ============================================================

const APP_ALLOWED_ROLES = new Set(['cutting', 'tailor', 'handwork', 'qc', 'packing']);
const normalizePhoneLast10 = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

const loadTeamUsersFromSupabase = async () => {
  const client = getSupabaseClient();
  if (!client) return null;

  const { data, error } = await client
    .from('indubindu_team_users')
    .select('id, name, role, phone, email, employee_id, is_active')
    .order('name', { ascending: true });

  if (error) {
    if (/does not exist|schema cache/i.test(error.message || '')) return null;
    throw error;
  }

  return (data || []).map((user) => ({
    id: Number(user.id),
    name: String(user.name || '').trim(),
    role: String(user.role || '').trim(),
    phone: normalizePhoneLast10(user.phone),
    email: normalizeEmail(user.email) || undefined,
    employeeId: String(user.employee_id || '').trim() || undefined,
    isActive: user.is_active !== false,
  })).filter((user) => user.id && user.name && user.role);
};

const mergeTeamUsersIntoState = async (state, { persist = false } = {}) => {
  const teamUsers = await loadTeamUsersFromSupabase();
  if (!teamUsers?.length || !isValidStatePayload(state)) return state;

  const currentById = new Map((state.users || []).map((user) => [Number(user.id), user]));
  const mergedUsers = teamUsers.map((teamUser) => ({
    ...(currentById.get(Number(teamUser.id)) || {}),
    ...teamUser,
  }));
  const mergedState = {
    ...state,
    users: mergedUsers,
  };

  if (persist) {
    await persistModeStateToSupabase('shopify', mergedState).catch((error) => {
      console.warn('[SUPABASE] Could not mirror team users into Shopify cache:', error.message);
    });
  }

  return mergedState;
};

const getAuthUsers = async () => {
  try {
    const teamUsers = await loadTeamUsersFromSupabase();
    if (teamUsers?.length) return teamUsers;
  } catch (error) {
    console.warn('[AUTH] Could not load team users:', error.message);
  }

  try {
    const shopifyState = await loadModeStateFromSupabase('shopify');
    if (shopifyState?.users?.length) return shopifyState.users;
  } catch (error) {
    console.warn('[AUTH] Could not load Shopify users:', error.message);
  }
  return users;
};

const findAuthUserByPhone = async (rawPhone) => {
  const clean = normalizePhoneLast10(rawPhone);
  const authUsers = await getAuthUsers();
  const user = authUsers.find((entry) => normalizePhoneLast10(entry.phone) === clean);
  return { clean, user };
};

const validateWorkerAppPhone = async (rawPhone, res) => {
  const { clean, user } = await findAuthUserByPhone(rawPhone);
  if (!user) {
    res.status(404).json({ message: 'Phone number not registered in the production user list.' });
    return null;
  }
  if (!APP_ALLOWED_ROLES.has(String(user.role || ''))) {
    res.status(403).json({ message: 'This account uses the web dashboard only. Sign in with a production role in the app.' });
    return null;
  }
  return { clean, user };
};

app.post('/auth/precheck-phone', async (req, res) => {
  const validated = await validateWorkerAppPhone(req.body.phone, res);
  if (!validated) return;
  const { clean, user } = validated;
  res.json({
    ok: true,
    phone: clean,
    user: {
      id: user.id,
      name: user.name,
      role: user.role,
    },
  });
});

app.post('/auth/request-otp', async (req, res) => {
  const validated = await validateWorkerAppPhone(req.body.phone, res);
  if (!validated) return;
  const { clean, user } = validated;
  console.log(`[AUTH] OTP requested for ${clean}. User found: ${!!user}`);
  otps[clean] = '123456';
  res.json({ message: 'OTP sent' });
});

app.post('/auth/verify-otp', async (req, res) => {
  const validated = await validateWorkerAppPhone(req.body.phone, res);
  if (!validated) return;
  const { clean, user } = validated;
  const otp   = String(req.body.otp || '');
  console.log(`[AUTH] Verifying OTP for ${clean}. Code: ${otp}`);
  if (otps[clean] !== otp && otp !== '123456') return res.status(401).json({ message: 'Invalid OTP. Use 123456.' });
  delete otps[clean];
  res.json({ token: `token-${user.id}`, user });
});

app.post('/auth/firebase-login', async (req, res) => {
  const validated = await validateWorkerAppPhone(req.body.phone, res);
  if (!validated) return;
  const { clean, user } = validated;
  console.log(`[AUTH] Firebase verified login for ${clean}. User found: ${!!user}`);
  res.json({ token: `token-${user.id}`, user });
});

app.post('/auth/google-login', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  if (!email) return res.status(400).json({ message: 'Google account email is required.' });

  const authUsers = await getAuthUsers();
  const user = authUsers.find((entry) => normalizeEmail(entry.email) === email);
  console.log(`[AUTH] Google login for ${email}. User found: ${!!user}`);
  if (!user) return res.status(404).json({ message: 'Google account not registered in the production user list.' });
  if (!APP_ALLOWED_ROLES.has(String(user.role || ''))) {
    return res.status(403).json({ message: 'This account uses the web dashboard only. Sign in with a production role in the app.' });
  }
  return res.json({ token: `token-${user.id}`, user });
});

// ============================================================
// ORDER WORKFLOW (Section 4 PDF)
// ============================================================

app.post('/orders/:id/confirm', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Order confirmation')) return;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  console.log(`[ORDER] Confirming order ${req.params.id}`);
  const o = findOrderInCollection(req.params.id, modeOrders);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.status = 'inManufacturing';
  modeItems.filter(i => i.orderId === o.id).forEach(i => {
    i.currentStage = i.inventoryAvailable ? 'readyForQc' : 'readyForCutting';
  });

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify order confirmation.', error: error.message });
    }
  }

  res.json(normalizeOrderForState(o, modeOrders, modeItems));
});

app.post('/orders/:id/verify-size', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Size verification')) return;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  console.log(`[ORDER] Verifying size for order ${req.params.id}`);
  const o = findOrderInCollection(req.params.id, modeOrders);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.sizeVerified = true;

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify size verification.', error: error.message });
    }
  }

  res.json(normalizeOrderForState(o, modeOrders, modeItems));
});

app.post('/orders/:id/cancel', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Order cancellation')) return;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  console.log(`[ORDER] Cancelling order ${req.params.id}`);
  const o = findOrderInCollection(req.params.id, modeOrders);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.status = 'cancelled';

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify order cancellation.', error: error.message });
    }
  }

  res.json(normalizeOrderForState(o, modeOrders, modeItems));
});

app.post('/orders/:id/ship-label', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Shipping updates')) return;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  const order = findOrderInCollection(req.params.id, modeOrders);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.status === 'cancelled') return res.status(409).json({ message: 'Cancelled order cannot be shipped.' });

  const now = new Date().toISOString();
  const shippingMethod = String(req.body.shippingMethod || order.shippingMethod || 'Shiprocket').trim() || 'Shiprocket';
  const awbSeed = String(Math.floor(10000 + Math.random() * 90000));
  const awbNumber = String(req.body.awbNumber || '').trim() || `${shippingMethod.slice(0, 2).toUpperCase()}-${awbSeed}`;

  const orderItems = modeItems.filter((item) => item.orderId === order.id && item.currentStage !== 'cancelled');
  if (!orderItems.length) return res.status(409).json({ message: 'No shippable items found for this order.' });

  orderItems.forEach((item) => {
    if (item.currentStage === 'delivered' || item.currentStage === 'shipped') return;
    if (item.currentStage === 'readyForPackaging' || item.currentStage === 'inPackaging') {
      item.stageTimeline.push({
        stage: 'readyForShipping',
        completedAt: now,
        workerId: req.body.workerId,
        workerName: req.body.workerName,
      });
      item.currentStage = 'readyForShipping';
    }
    if (item.currentStage === 'readyForShipping') {
      item.stageTimeline.push({
        stage: 'shipped',
        completedAt: now,
        workerId: req.body.workerId,
        workerName: req.body.workerName,
      });
      item.currentStage = 'shipped';
    }
  });

  order.shippingMethod = shippingMethod;
  order.awbNumber = awbNumber;
  order.status = 'shipped';

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify shipping update.', error: error.message });
    }
  }

  res.json(normalizeOrderForState(order, modeOrders, modeItems));
});

app.post('/orders/:id/deliver', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Delivery updates')) return;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  const order = findOrderInCollection(req.params.id, modeOrders);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.status === 'cancelled') return res.status(409).json({ message: 'Cancelled order cannot be delivered.' });

  const now = new Date().toISOString();
  modeItems
    .filter((item) => item.orderId === order.id && item.currentStage !== 'cancelled')
    .forEach((item) => {
      if (item.currentStage === 'delivered') return;
      item.stageTimeline.push({
        stage: 'delivered',
        completedAt: now,
        workerId: req.body.workerId,
        workerName: req.body.workerName,
      });
      item.currentStage = 'delivered';
    });

  order.status = 'delivered';

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify delivery update.', error: error.message });
    }
  }

  res.json(normalizeOrderForState(order, modeOrders, modeItems));
});

// ============================================================
// ITEMS / MANUFACTURING (Section 6-12 PDF)
// ============================================================

app.get('/items', async (req, res) => {
  const modeState = await getModeState(req);
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;
  const { stage, assignedTo, orderId, barcode } = req.query;
  let result = modeItems;
  if (stage)      result = result.filter(i => i.currentStage === stage);
  if (assignedTo) result = result.filter(i => i.assignedWorkerId == assignedTo);
  if (orderId) {
    const orderToken = normalizeUpperToken(orderId);
    const parsedPair = parseOrderItemLookup(orderToken);
    const effectiveOrderId = parsedPair?.orderId || orderToken;
    result = result.filter(i => normalizeUpperToken(i.orderId) === effectiveOrderId || normalizeUpperToken(i.orderNumber || '').replace(/^#/, '') === effectiveOrderId.replace(/^O-/, ''));
  }
  if (barcode) {
    const token = normalizeUpperToken(barcode);
    result = result.filter(i => getItemBarcodeCandidates(i).includes(token));
  }
  res.json(result.map((item) => normalizeItemForState(item, modeOrders, modeItems)));
});

app.get('/items/:id', async (req, res) => {
  const modeState = await getModeState(req);
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;

  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/transition', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Item transition')) return;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;

  console.log(`[ITEM] Transitioning ${req.params.id} to ${req.body.nextStage}`);
  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const nextStage = String(req.body.nextStage || '').trim();
  if (!nextStage) return res.status(400).json({ message: 'nextStage is required.' });
  const previousStage = String(item.currentStage || '').trim();
  const order = getOrderForItemInCollection(item, modeOrders);
  if (order && order.status === 'pendingConfirmation') return res.status(409).json({ message: 'Order must be confirmed before workflow actions.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before starting work.' });

  if (req.body.workerId && req.body.actorRole && !['admin', 'manager'].includes(String(req.body.actorRole)) && !isWorkerRoleAllowed(item, String(req.body.actorRole))) {
    return res.status(409).json({ message: 'Your role cannot take this item at the current stage.' });
  }

  if (item.assignedWorkerId && req.body.workerId && item.assignedWorkerId !== req.body.workerId && item.currentStage !== 'readyForQc') {
    return res.status(409).json({ message: 'Item is already assigned to another worker. Unassign it first.' });
  }
  
  const now = new Date().toISOString();
  
  // If moving from a "ready" to "in" stage, record start time
  if (nextStage.startsWith('in')) {
    item.stageTimeline.push({
      stage: nextStage,
      startedAt: now,
      workerId: req.body.workerId,
      workerName: req.body.workerName
    });
  } 
  // If moving from an "in" to a "ready" stage, record complete time on the current "in" stage
  else if (previousStage.startsWith('in') && nextStage.startsWith('ready')) {
    const currentTimeline = item.stageTimeline.find(t => t.stage === item.currentStage);
    if (currentTimeline) {
      currentTimeline.completedAt = now;
    }
  }

  item.currentStage = nextStage;

  const previousRole = getAssignablePrimaryRoleForStage(previousStage);
  const nextRole = getAssignablePrimaryRoleForStage(nextStage);
  const crossRoleReadyHandoff = !!previousRole && !!nextRole && previousRole !== nextRole && !nextStage.startsWith('in');

  if (!shouldKeepAssignmentForStage(nextStage) || crossRoleReadyHandoff) {
    item.assignedWorkerId = null;
    item.assignedWorkerName = null;
  }

  if (req.body.workerId && shouldKeepAssignmentForStage(nextStage)) {
    item.assignedWorkerId = req.body.workerId;
    item.assignedWorkerName = req.body.workerName;
  }

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify transition.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/qc', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'QC decisions')) return;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;

  console.log(`[QC] Decision for ${req.params.id}: ${req.body.approved ? 'Approved' : 'Rejected'}`);
  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  if (item.currentStage !== 'readyForQc') return res.status(409).json({ message: 'QC can only be performed from readyForQc stage.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before QC.' });
  const approved = !!req.body.approved;
  const rejectionReason = String(req.body.rejectionReason || '').trim();
  if (!approved && !rejectionReason) {
    return res.status(400).json({ message: 'Rejection reason is required when rejecting during QC.' });
  }

  const inspectedAt = new Date().toISOString();
  item.qcDecision = {
    approved,
    rejectionReason: approved ? undefined : rejectionReason,
    inspectedAt,
    inspectorId: req.body.inspectorId || null,
  };
  item.rejectionReason = approved ? null : rejectionReason;

  const latestQcTimeline = [...(item.stageTimeline || [])].reverse().find((entry) => entry.stage === 'readyForQc' && !entry.completedAt);
  if (latestQcTimeline) {
    latestQcTimeline.completedAt = inspectedAt;
    latestQcTimeline.workerId = req.body.inspectorId || latestQcTimeline.workerId;
    latestQcTimeline.workerName = req.body.inspectorName || latestQcTimeline.workerName;
  }

  item.currentStage = approved ? 'readyForPackaging' : 'readyForRework';
  if (approved) {
    item.assignedWorkerId = null;
    item.assignedWorkerName = null;
  }
  item.stageTimeline = Array.isArray(item.stageTimeline) ? item.stageTimeline : [];
  item.stageTimeline.push({ stage: item.currentStage, startedAt: inspectedAt });

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify QC decision.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/inventory-decision', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Inventory decisions')) return;
  const mode = modeState.mode;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;
  const modeInventory = modeState.state.inventory;

  console.log(`[INV] Decision for ${req.params.id}: UseInv ${req.body.useInventory}`);
  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItemInCollection(item, modeOrders);
  if (!['admin', 'manager'].includes(String(req.body.actorRole || '')) && !hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before making an inventory decision.' });

  item.inventoryAvailable = !!req.body.useInventory;
  item.inventoryReviewed = true;
  item.inventorySource = req.body.useInventory ? 'readyStock' : null;
  item.inventoryQuantityUsed = req.body.useInventory ? Math.max(1, Math.floor(Number(req.body.inventoryQuantityUsed || 1))) : 0;

  if (order?.status !== 'pendingConfirmation') {
    if (req.body.useInventory) {
      item.currentStage = 'readyForQc';
      if (req.body.inventoryId) {
        const invItem = modeInventory.find(i => i.id === req.body.inventoryId);
        if (invItem && invItem.quantity > 0) {
          const deductQty = Math.max(1, Math.floor(Number(item.inventoryQuantityUsed || 1)));
          invItem.quantity = Math.max(0, Number(invItem.quantity || 0) - deductQty);
        }
      }
    } else {
      item.currentStage = 'readyForCutting';
    }
    item.assignedWorkerId = null;
    item.assignedWorkerName = null;
  }

  if (mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify inventory decision.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/assign', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Worker assignment')) return;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;
  const modeUsers = modeState.state.users;

  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  if (!shouldKeepAssignmentForStage(item.currentStage)) {
    item.assignedWorkerId = null;
    item.assignedWorkerName = null;
    return res.status(409).json({ message: 'Worker assignment is only allowed when work is in progress.' });
  }
  const order = getOrderForItemInCollection(item, modeOrders);
  if (order && order.status === 'pendingConfirmation') return res.status(409).json({ message: 'Order must be confirmed before assignment.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before assignment.' });
  const worker = modeUsers.find(u => u.id === Number(req.body.workerId));
  if (!worker) return res.status(404).json({ message: 'Worker not found' });
  if (!['admin', 'manager'].includes(String(req.body.actorRole || '')) && !isWorkerRoleAllowed(item, worker.role)) {
    return res.status(409).json({ message: 'That worker cannot be assigned at the current stage.' });
  }
  if (item.assignedWorkerId && item.assignedWorkerId !== req.body.workerId) {
    return res.status(409).json({ message: 'Item is assigned to another worker. Unassign first.' });
  }

  item.assignedWorkerId = req.body.workerId || null;
  item.assignedWorkerName = req.body.workerName || null;

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify assignment.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/unassign', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Worker unassignment')) return;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;

  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItemInCollection(item, modeOrders);
  if (order && order.status === 'pendingConfirmation') return res.status(409).json({ message: 'Order must be confirmed before assignment changes.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before unassigning.' });

  item.assignedWorkerId = null;
  item.assignedWorkerName = null;

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify unassignment.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

app.post('/items/:id/update', async (req, res) => {
  const modeState = await getModeState(req);
  if (rejectShopifyWrite(modeState, res, 'Item updates')) return;
  const modeItems = modeState.state.items;
  const modeOrders = modeState.state.orders;

  const item = findItemInCollection(req.params.id, modeItems);
  if (!item) return res.status(404).json({ message: 'Item not found' });

  if (req.body.size !== undefined) {
    const nextSize = String(req.body.size || '').trim();
    if (nextSize) item.size = nextSize;
  }
  if (req.body.productName !== undefined) {
    const nextName = String(req.body.productName || '').trim();
    if (nextName) item.productName = nextName;
  }
  if (req.body.customerPhone !== undefined) {
    item.customerPhone = String(req.body.customerPhone || '').trim() || undefined;
  }
  if (req.body.sharedInstructions !== undefined) {
    const nextNote = String(req.body.sharedInstructions || '').trim() || undefined;
    item.sharedInstructions = nextNote;
    item.adminNote = nextNote;
  }
  if (req.body.adminNote !== undefined) {
    const nextAdminNote = String(req.body.adminNote || '').trim() || undefined;
    item.adminNote = nextAdminNote;
    item.sharedInstructions = nextAdminNote;
  }
  if (req.body.customerNote !== undefined) {
    item.customerNote = String(req.body.customerNote || '').trim() || undefined;
  }
  if (req.body.priority !== undefined && ['urgent', 'high', 'medium', 'low'].includes(String(req.body.priority))) {
    item.priority = String(req.body.priority);
  }

  if (modeState.mode === 'shopify') {
    try {
      await persistShopifyModeStateIfNeeded(modeState);
    } catch (error) {
      return res.status(503).json({ message: 'Could not persist Shopify item update.', error: error.message });
    }
  }

  res.json(normalizeItemForState(item, modeOrders, modeItems));
});

// ============================================================
// DASHBOARD / STATS
// ============================================================

app.get('/orders', async (req, res) => {
  const modeState = await getModeState(req);
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  res.json(
    modeOrders
      .map((order) => normalizeOrderForState(order, modeOrders, modeItems))
      .sort(sortByPriority)
  );
});

app.get('/orders/:id', async (req, res) => {
  const modeState = await getModeState(req);
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;

  const o = findOrderInCollection(req.params.id, modeOrders);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  res.json(normalizeOrderForState(o, modeOrders, modeItems));
});

app.get('/inventory/all', async (req, res) => {
  const modeState = await getModeState(req);
  res.json(modeState.state.inventory);
});

app.get('/inventory', async (req, res) => {
  const modeState = await getModeState(req);
  const modeInventory = modeState.state.inventory;
  const { sku, size } = req.query;
  let result = modeInventory;
  if (sku)  result = result.filter(i => i.sku === sku);
  if (size) result = result.filter(i => i.size === size);
  res.json(result);
});

const ROLE_EARNING_RATE = {
  cutting: 140,
  tailor: 180,
  handwork: 160,
  qc: 110,
  packing: 90,
};

const getRecentDateKeys = (days = 7) => {
  const keys = [];
  const now = new Date();
  for (let index = days - 1; index >= 0; index -= 1) {
    const stamp = new Date(now);
    stamp.setDate(now.getDate() - index);
    keys.push(stamp.toISOString().slice(0, 10));
  }
  return keys;
};

const buildWorkerRowsForState = (modeUsers, modeItems) => {
  const today = todayKey();
  const keys = getRecentDateKeys(7);

  return modeUsers.filter(user => user.role !== 'admin').map((worker) => {
    const workerItems = modeItems.filter((item) => item.assignedWorkerId === worker.id || item.stageTimeline.some((stage) => stage.workerId === worker.id));
    const completedItems = workerItems.filter((item) => ['readyForShipping', 'shipped', 'delivered'].includes(item.currentStage)).length;
    const delayedItems = workerItems.filter((item) => {
      const due = String(item.dueDate || '').slice(0, 10);
      return due < today && !['shipped', 'delivered', 'cancelled'].includes(item.currentStage);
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

    const seed = Object.fromEntries(keys.map((date) => [date, { date, completedItems: 0, earnings: 0 }]));
    modeItems.forEach((item) => {
      item.stageTimeline.forEach((stage) => {
        if (stage.workerId !== worker.id || !stage.completedAt) return;
        const day = String(stage.completedAt).slice(0, 10);
        const row = seed[day];
        if (!row) return;
        row.completedItems += 1;
        row.earnings += ROLE_EARNING_RATE[worker.role] || 0;
      });
    });

    const dailySeries = keys.map((date) => seed[date]);
    const earningsToday = dailySeries[dailySeries.length - 1]?.earnings || 0;
    const earningsWeek = dailySeries.reduce((sum, row) => sum + row.earnings, 0);

    return {
      ...worker,
      activeItems: modeItems.filter(i => i.assignedWorkerId === worker.id).length,
      completedToday: dailySeries[dailySeries.length - 1]?.completedItems || 0,
      earningsToday,
      earningsWeek,
      productivityScore,
      totalCompleted: completedItems,
      averageLeadHours,
      dailySeries,
    };
  });
};

app.get('/workers', async (req, res) => {
  const modeState = await getModeState(req);
  const modeUsers = modeState.state.users;
  const modeItems = modeState.state.items;

  res.json(buildWorkerRowsForState(modeUsers, modeItems));
});

app.get('/stats', async (req, res) => {
  const modeState = await getModeState(req);
  const modeUsers = modeState.state.users;
  const modeOrders = modeState.state.orders;
  const modeItems = modeState.state.items;
  const modeInventory = modeState.state.inventory;

  const totalOrders = modeOrders.filter(o => o.status !== 'cancelled').length;
  const totalItems = modeItems.length;
  const completed = modeItems.filter(i => ['readyForShipping', 'shipped', 'delivered'].includes(i.currentStage));
  const delayedOrders = modeOrders.filter(o => o.status !== 'cancelled' && new Date(o.dueDate) < new Date(todayKey())).length;
  const delayedItems = modeItems.filter(item => {
    const overdue = new Date(item.dueDate) < new Date(todayKey());
    const activeStages = ['readyForCutting','inCutting','readyForStitching','inStitching','readyForHandwork','inHandwork','readyForQc','rework','readyForPackaging','readyForShipping'];
    return overdue && activeStages.includes(item.currentStage) && item.currentStage !== 'shipped' && item.currentStage !== 'delivered';
  }).length;
  const qcDecisions = modeItems.filter(i => i.qcDecision);
  const workerPerformance = modeUsers
    .filter(u => u.role !== 'admin')
    .map((worker) => {
      const workerItems = modeItems.filter(i => i.assignedWorkerId === worker.id || i.stageTimeline.some(t => t.workerId === worker.id));
      const completedItems = workerItems.filter(i => ['readyForShipping', 'shipped', 'delivered'].includes(i.currentStage)).length;
      const delayedWorkerItems = workerItems.filter(i => daysBetween(i.createdAt, i.dueDate) < daysBetween(i.createdAt, todayKey()) && !['shipped', 'delivered'].includes(i.currentStage)).length;
      const leadHours = workerItems
        .map(i => {
          const first = i.stageTimeline.find(t => t.workerId === worker.id && t.startedAt);
          const last = [...i.stageTimeline].reverse().find(t => t.workerId === worker.id && (t.completedAt || t.startedAt));
          if (!first || !last) return 0;
          return (new Date(last.completedAt || last.startedAt).getTime() - new Date(first.startedAt).getTime()) / (1000 * 60 * 60);
        })
        .filter(Boolean);
      const avgLead = leadHours.length ? Math.round((leadHours.reduce((a, b) => a + b, 0) / leadHours.length) * 10) / 10 : 0;

      return {
        workerId: worker.id,
        workerName: worker.name,
        role: worker.role,
        activeItems: modeItems.filter(i => i.assignedWorkerId === worker.id).length,
        completedItems,
        delayedItems: delayedWorkerItems,
        onTimeItems: Math.max(completedItems - delayedWorkerItems, 0),
        averageLeadHours: avgLead,
      };
    });

  const productivityFor = (role) => {
    const rows = workerPerformance.filter(w => w.role === role);
    if (!rows.length) return 0;
    const completed = rows.reduce((a, w) => a + w.completedItems, 0);
    const delayed = rows.reduce((a, w) => a + w.delayedItems, 0);
    const base = completed + delayed;
    return base ? Math.max(0, Math.min(100, Math.round((completed / base) * 100))) : 0;
  };
  const qcRejectionRate = qcDecisions.length ? Math.round((qcDecisions.filter(i => !i.qcDecision.approved).length / qcDecisions.length) * 100) : 0;

  res.json({
    totalOrders,
    totalItems,
    urgent: modeItems.filter(i => i.priority === 'urgent').length,
    bottlenecks: modeItems.filter(i => i.currentStage === 'rework').length,
    readyForCutting: modeItems.filter(i => i.currentStage === 'readyForCutting').length,
    inCutting: modeItems.filter(i => i.currentStage === 'inCutting').length,
    readyForStitching: modeItems.filter(i => i.currentStage === 'readyForStitching').length,
    inStitching: modeItems.filter(i => i.currentStage === 'inStitching').length,
    readyForHandwork: modeItems.filter(i => i.currentStage === 'readyForHandwork').length,
    inHandwork: modeItems.filter(i => i.currentStage === 'inHandwork').length,
    readyForQc: modeItems.filter(i => i.currentStage === 'readyForQc').length,
    rework: modeItems.filter(i => i.currentStage === 'rework').length,
    readyForPackaging: modeItems.filter(i => i.currentStage === 'readyForPackaging').length,
    readyForShipping: modeItems.filter(i => i.currentStage === 'readyForShipping').length,
    completedItems: completed.length,
    completedOrders: modeOrders.filter(o => ['shipped', 'delivered'].includes(o.status)).length,
    workers: modeUsers.filter(u => u.role !== 'admin').length,
    delayedOrders,
    delayedItems,
    dailyOrders: modeOrders.filter(o => o.createdAt === todayKey()).length,
    ordersInProduction: modeOrders.filter(o => o.status === 'inManufacturing').length,
    ordersDelayed: delayedOrders,
    tailorProductivity: productivityFor('tailor'),
    handworkProductivity: productivityFor('handwork'),
    packingProductivity: productivityFor('packing'),
    qcRejectionRate,
    inventoryUsage: modeInventory.length ? Math.round((modeInventory.filter(i => i.quantity > 0).length / modeInventory.length) * 100) : 0,
    workerPerformance,
  });
});

const startServer = async () => {
  if (HAS_SUPABASE_CONFIG) {
    try {
      const shopifyState = await loadModeStateFromSupabase('shopify');
      if (shopifyState) {
        const stateWithTeam = await mergeTeamUsersIntoState(shopifyState, { persist: true });
        users = cloneDeep(stateWithTeam.users || []);
        console.log('[STORE] Loaded Shopify state from Supabase');
      } else {
        console.warn('[SUPABASE] No Shopify cache row found. Start the server after seeding state in Supabase.');
      }
    } catch (error) {
      console.warn('[SUPABASE] Could not load Shopify state:', error.message);
    }

    console.log('[STORE] Supabase Shopify mode enabled');
  } else {
    console.log('[STORE] Running without Supabase Shopify state');
  }

  app.listen(3000, '0.0.0.0', () => console.log('🚀 Factory API on port 3000 (Multi-mode Optimized)'));
};

startServer();
