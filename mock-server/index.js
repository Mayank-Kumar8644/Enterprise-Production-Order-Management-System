const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
require('dotenv').config({ path: path.join(__dirname, '.env') });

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

let users = [
  { id: 1,  phone: '8791998458', role: 'manager',  name: 'Yash Verma',       employeeId: 'MGR-001' },
  { id: 2,  phone: '9876543210', role: 'tailor',   name: 'Rajan Kumar',      employeeId: 'TLR-001' },
  { id: 3,  phone: '1112223333', role: 'admin',    name: 'Priya Sharma',     employeeId: 'ADM-001' },
  { id: 4,  phone: '4445556666', role: 'cutting',  name: 'Anwar Sheikh',     employeeId: 'CUT-001' },
  { id: 5,  phone: '7778889999', role: 'qc',       name: 'Deepa Nair',       employeeId: 'QC-001'  },
  { id: 6,  phone: '1231231234', role: 'packing',  name: 'Suresh Yadav',     employeeId: 'PCK-001' },
  { id: 7,  phone: '9990001111', role: 'handwork', name: 'Fatima Shaikh',    employeeId: 'HND-001' },
  { id: 8,  phone: '8881112222', role: 'tailor',   name: 'Mohan Das',        employeeId: 'TLR-002' },
  { id: 9,  phone: '7772223333', role: 'cutting',  name: 'Ramesh Gupta',     employeeId: 'CUT-002' },
];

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
const MONGODB_URI = String(process.env.MONGODB_URI || '').trim();
const MONGODB_DB_NAME = String(process.env.MONGODB_DB_NAME || 'indubindu').trim();
const SHOPIFY_SNAPSHOT_COLLECTION = 'shopify_snapshots';
const FACTORY_STATE_COLLECTION = 'factory_state';
const FACTORY_STATE_DOC_ID = 'factory_state_v1';

let atlasClient = null;
let atlasDb = null;
let atlasReadyPromise = null;

const cloneDeep = (value) => JSON.parse(JSON.stringify(value));
const SEED_FACTORY_STATE = cloneDeep({ users, inventory, items, orders, otps });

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
  rework: ['tailor'],
};

const getOrderForItem = (item) => orders.find(o => o.id === item.orderId);

const getOrderPriority = (order) => {
  if (!order) return 'low';
  const orderItems = items.filter(i => i.orderId === order.id);
  const priorities = orderItems.map(i => i.priority || 'low');
  return priorities.sort((a, b) => PRIORITY_SCORE[a] - PRIORITY_SCORE[b])[0] || 'low';
};

const getAssignableRoles = (item) => STAGE_ROLE_MAP[item.currentStage] || [];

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

const getAtlasDb = async () => {
  if (!MONGODB_URI) return null;
  if (atlasDb) return atlasDb;
  if (!atlasReadyPromise) {
    atlasReadyPromise = (async () => {
      atlasClient = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
      await atlasClient.connect();
      atlasDb = atlasClient.db(MONGODB_DB_NAME);
      return atlasDb;
    })().catch((error) => {
      atlasReadyPromise = null;
      throw error;
    });
  }
  return atlasReadyPromise;
};

const persistShopifySnapshot = async (payload) => {
  try {
    const db = await getAtlasDb();
    if (!db) return;
    await db.collection(SHOPIFY_SNAPSHOT_COLLECTION).insertOne({
      _id: `shopify-${new Date().toISOString()}`,
      payload,
      fetchedAt: new Date(),
    });
  } catch (error) {
    console.warn('[ATLAS] Unable to persist Shopify snapshot:', error.message);
  }
};

const loadLatestShopifySnapshot = async () => {
  try {
    const db = await getAtlasDb();
    if (!db) return null;
    return await db.collection(SHOPIFY_SNAPSHOT_COLLECTION).findOne({}, { sort: { fetchedAt: -1 } });
  } catch (error) {
    console.warn('[ATLAS] Unable to read Shopify snapshot:', error.message);
    return null;
  }
};

const persistFactoryState = async () => {
  try {
    const db = await getAtlasDb();
    if (!db) return;

    await db.collection(FACTORY_STATE_COLLECTION).updateOne(
      { _id: FACTORY_STATE_DOC_ID },
      {
        $set: {
          users,
          inventory,
          items,
          orders,
          otps,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  } catch (error) {
    console.warn('[ATLAS] Unable to persist factory state:', error.message);
  }
};

const loadFactoryState = async () => {
  try {
    const db = await getAtlasDb();
    if (!db) return;

    const doc = await db.collection(FACTORY_STATE_COLLECTION).findOne({ _id: FACTORY_STATE_DOC_ID });

    if (!doc) {
      await persistFactoryState();
      return;
    }

    users = Array.isArray(doc.users) ? doc.users : cloneDeep(SEED_FACTORY_STATE.users);
    inventory = Array.isArray(doc.inventory) ? doc.inventory : cloneDeep(SEED_FACTORY_STATE.inventory);
    items = Array.isArray(doc.items) ? doc.items : cloneDeep(SEED_FACTORY_STATE.items);
    orders = Array.isArray(doc.orders) ? doc.orders : cloneDeep(SEED_FACTORY_STATE.orders);

    Object.keys(otps).forEach((key) => delete otps[key]);
    if (doc.otps && typeof doc.otps === 'object') {
      Object.assign(otps, doc.otps);
    }
  } catch (error) {
    console.warn('[ATLAS] Unable to load factory state, using seed data:', error.message);
    users = cloneDeep(SEED_FACTORY_STATE.users);
    inventory = cloneDeep(SEED_FACTORY_STATE.inventory);
    items = cloneDeep(SEED_FACTORY_STATE.items);
    orders = cloneDeep(SEED_FACTORY_STATE.orders);
    Object.keys(otps).forEach((key) => delete otps[key]);
  }
};

const shouldPersistFactoryState = (req) => {
  const method = String(req.method || '').toUpperCase();
  if (!['POST', 'PUT', 'DELETE'].includes(method)) return false;
  const url = String(req.path || req.url || '');
  return (
    url.startsWith('/admin/users') ||
    url.startsWith('/orders/') ||
    url.startsWith('/items/') ||
    url.startsWith('/auth/request-otp') ||
    url.startsWith('/auth/verify-otp')
  );
};

app.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode < 400 && shouldPersistFactoryState(req)) {
      void persistFactoryState();
    }
  });
  next();
});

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
  financialStatus: order.displayFinancialStatus,
  fulfillmentStatus: order.displayFulfillmentStatus,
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
  })),
});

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
  query ShopifyPreviewOrders($first: Int!) {
    orders(first: $first, sortKey: PROCESSED_AT, reverse: true) {
      nodes {
        id
        name
        email
        displayFinancialStatus
        displayFulfillmentStatus
        createdAt
        updatedAt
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
        lineItems(first: 5) {
          nodes {
            title
            quantity
            sku
            variantTitle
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
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(parsed, 25);
  return fallback;
};

const normalizeItem = (item) => ({
  ...item,
  productImages: item.productImages || [item.productImage].filter(Boolean),
  measurementImage: item.measurementImage || DEFAULT_MEASUREMENT_IMAGE,
  orderStatus: getOrderForItem(item)?.status,
  orderPaymentType: getOrderForItem(item)?.paymentType,
  orderPriority: getOrderPriority(getOrderForItem(item)),
});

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
  const barcode = String(req.body.scanBarcode || req.headers['x-scan-barcode'] || '').trim();
  return barcode && barcode === item.barcode;
};

const normalizeForResponse = (entity) => entity ? normalizeItem(entity) : entity;

// ============================================================
// HELPERS
// ============================================================

const findItem = (idOrBarcode) => items.find(i => i.id === idOrBarcode || i.barcode === idOrBarcode);

// ============================================================
// QRs
// ============================================================
app.get('/orders-test', (req, res) => {
  res.sendFile(path.join(__dirname, 'orders_test.html'));
});

app.get('/qrs', (req, res) => {
  res.sendFile(path.join(__dirname, 'qr_template.html'));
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

  const productsFirst = parsePreviewLimit(req.query.productsFirst, 5);
  const ordersFirst = parsePreviewLimit(req.query.ordersFirst, 5);

  try {
    const [shopResult, productsResult, ordersResult] = await Promise.all([
      shopifyGraphQL(SHOP_QUERY),
      shopifyGraphQL(PRODUCTS_QUERY, { first: productsFirst }),
      shopifyGraphQL(ORDERS_QUERY, { first: ordersFirst }),
    ]);

    const shop = normalizeShopifyShop(shopResult.data.shop);
    const products = (productsResult.data.products?.nodes || []).map(normalizeShopifyProduct);
    const orders = (ordersResult.data.orders?.nodes || []).map(normalizeShopifyOrder);
    const payload = {
      ok: true,
      format: 'json',
      source: 'shopify-admin-graphql',
      shop,
      products,
      orders,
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
        source: 'atlas-cache',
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

app.post('/shopify/webhooks/:topic', (req, res) => {
  try {
    if (!verifyShopifyWebhook(req)) {
      return res.status(401).json({
        ok: false,
        message: 'Invalid Shopify webhook signature.',
      });
    }

    return res.json({
      ok: true,
      topic: req.params.topic,
      receivedAt: new Date().toISOString(),
      payloadFormat: 'json',
      payloadKeys: req.body && typeof req.body === 'object' ? Object.keys(req.body) : [],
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
  const newUser = { id: users.length + 1, ...req.body };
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

app.post('/auth/request-otp', (req, res) => {
  const clean = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
  const user = users.find(u => u.phone.slice(-10) === clean);
  console.log(`[AUTH] OTP requested for ${clean}. User found: ${!!user}`);
  if (!user) return res.status(404).json({ message: 'Phone number not registered in the factory system.' });
  otps[clean] = '123456';
  res.json({ message: 'OTP sent' });
});

app.post('/auth/verify-otp', (req, res) => {
  const clean = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
  const otp   = String(req.body.otp || '');
  console.log(`[AUTH] Verifying OTP for ${clean}. Code: ${otp}`);
  if (otps[clean] !== otp && otp !== '123456') return res.status(401).json({ message: 'Invalid OTP. Use 123456.' });
  const user = users.find(u => u.phone.slice(-10) === clean);
  delete otps[clean];
  res.json({ token: `token-${user.id}`, user });
});

app.post('/auth/firebase-login', (req, res) => {
  const clean = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
  const user = users.find(u => u.phone.slice(-10) === clean);
  console.log(`[AUTH] Firebase verified login for ${clean}. User found: ${!!user}`);
  if (!user) return res.status(404).json({ message: 'Phone number not registered in the factory system.' });
  res.json({ token: `token-${user.id}`, user });
});

// ============================================================
// ORDER WORKFLOW (Section 4 PDF)
// ============================================================

app.post('/orders/:id/confirm', (req, res) => {
  console.log(`[ORDER] Confirming order ${req.params.id}`);
  const o = orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.status = 'inManufacturing';
  items.filter(i => i.orderId === o.id).forEach(i => {
    i.currentStage = i.inventoryAvailable ? 'readyForQc' : 'readyForCutting';
  });
  res.json(o);
});

app.post('/orders/:id/verify-size', (req, res) => {
  console.log(`[ORDER] Verifying size for order ${req.params.id}`);
  const o = orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.sizeVerified = true;
  res.json(o);
});

app.post('/orders/:id/cancel', (req, res) => {
  console.log(`[ORDER] Cancelling order ${req.params.id}`);
  const o = orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  o.status = 'cancelled';
  res.json(o);
});

// ============================================================
// ITEMS / MANUFACTURING (Section 6-12 PDF)
// ============================================================

app.get('/items', (req, res) => {
  const { stage, assignedTo, orderId, barcode } = req.query;
  let result = items;
  if (stage)      result = result.filter(i => i.currentStage === stage);
  if (assignedTo) result = result.filter(i => i.assignedWorkerId == assignedTo);
  if (orderId)    result = result.filter(i => i.orderId === orderId);
  if (barcode)    result = result.filter(i => i.barcode === barcode);
  res.json(result.map(normalizeItem));
});

app.get('/items/:id', (req, res) => {
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  res.json(normalizeItem(item));
});

app.post('/items/:id/transition', (req, res) => {
  console.log(`[ITEM] Transitioning ${req.params.id} to ${req.body.nextStage}`);
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItem(item);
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
  if (req.body.nextStage.startsWith('in')) {
    item.stageTimeline.push({
      stage: req.body.nextStage,
      startedAt: now,
      workerId: req.body.workerId,
      workerName: req.body.workerName
    });
  } 
  // If moving from an "in" to a "ready" stage, record complete time on the current "in" stage
  else if (item.currentStage.startsWith('in') && req.body.nextStage.startsWith('ready')) {
    const currentTimeline = item.stageTimeline.find(t => t.stage === item.currentStage);
    if (currentTimeline) {
      currentTimeline.completedAt = now;
    }
  }

  item.currentStage = req.body.nextStage;

  if (req.body.workerId) {
    item.assignedWorkerId = req.body.workerId;
    item.assignedWorkerName = req.body.workerName;
  }
  
  res.json(normalizeForResponse(item));
});

app.post('/items/:id/qc', (req, res) => {
  console.log(`[QC] Decision for ${req.params.id}: ${req.body.approved ? 'Approved' : 'Rejected'}`);
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before QC.' });
  if (!req.body.approved && !(req.body.rejectionReason || '').trim()) {
    return res.status(400).json({ message: 'Rejection reason is required when rejecting during QC.' });
  }

  item.qcDecision = {
    approved: !!req.body.approved,
    rejectionReason: req.body.approved ? undefined : (req.body.rejectionReason || null),
    inspectedAt: new Date().toISOString(),
    inspectorId: req.body.inspectorId || null,
  };
  item.rejectionReason = req.body.approved ? null : (req.body.rejectionReason || null);
  item.currentStage = req.body.approved ? 'readyForPackaging' : 'rework';
  
  res.json(normalizeForResponse(item));
});

app.post('/items/:id/inventory-decision', (req, res) => {
  console.log(`[INV] Decision for ${req.params.id}: UseInv ${req.body.useInventory}`);
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItem(item);
  if (!['admin', 'manager'].includes(String(req.body.actorRole || '')) && !hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before making an inventory decision.' });

  item.inventoryAvailable = !!req.body.useInventory;
  item.inventorySource = req.body.useInventory ? 'readyStock' : null;

  if (order?.status !== 'pendingConfirmation') {
    if (req.body.useInventory) {
      item.currentStage = 'readyForQc';
      if (req.body.inventoryId) {
        const invItem = inventory.find(i => i.id === req.body.inventoryId);
        if (invItem && invItem.quantity > 0) invItem.quantity -= 1;
      }
    } else {
      item.currentStage = 'readyForCutting';
    }
  }
  res.json(normalizeForResponse(item));
});

app.post('/items/:id/assign', (req, res) => {
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItem(item);
  if (order && order.status === 'pendingConfirmation') return res.status(409).json({ message: 'Order must be confirmed before assignment.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before assignment.' });
  const worker = users.find(u => u.id === Number(req.body.workerId));
  if (!worker) return res.status(404).json({ message: 'Worker not found' });
  if (!['admin', 'manager'].includes(String(req.body.actorRole || '')) && !isWorkerRoleAllowed(item, worker.role)) {
    return res.status(409).json({ message: 'That worker cannot be assigned at the current stage.' });
  }
  if (item.assignedWorkerId && item.assignedWorkerId !== req.body.workerId) {
    return res.status(409).json({ message: 'Item is assigned to another worker. Unassign first.' });
  }

  item.assignedWorkerId = req.body.workerId || null;
  item.assignedWorkerName = req.body.workerName || null;
  res.json(normalizeForResponse(item));
});

app.post('/items/:id/unassign', (req, res) => {
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ message: 'Item not found' });
  const order = getOrderForItem(item);
  if (order && order.status === 'pendingConfirmation') return res.status(409).json({ message: 'Order must be confirmed before assignment changes.' });
  if (!hasValidScan(req, item)) return res.status(403).json({ message: 'Scan the item QR before unassigning.' });

  item.assignedWorkerId = null;
  item.assignedWorkerName = null;
  res.json(normalizeForResponse(item));
});

app.post('/items/:id/update', (req, res) => {
  const item = findItem(req.params.id);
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
    item.sharedInstructions = String(req.body.sharedInstructions || '').trim() || undefined;
  }
  if (req.body.priority !== undefined && ['urgent', 'high', 'medium', 'low'].includes(String(req.body.priority))) {
    item.priority = String(req.body.priority);
  }

  res.json(normalizeForResponse(item));
});

// ============================================================
// DASHBOARD / STATS
// ============================================================

app.get('/orders', (req, res) => {
  res.json(orders.map(normalizeOrder).sort(sortByPriority));
});

app.get('/orders/:id', (req, res) => {
  const o = orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ message: 'Order not found' });
  res.json(normalizeOrder(o));
});

app.get('/inventory/all', (req, res) => {
  res.json(inventory);
});

app.get('/inventory', (req, res) => {
  const { sku, size } = req.query;
  let result = inventory;
  if (sku)  result = result.filter(i => i.sku === sku);
  if (size) result = result.filter(i => i.size === size);
  res.json(result);
});

app.get('/workers', (req, res) => {
  res.json(users.filter(u => u.role !== 'admin').map(u => {
    // calculate completed today dynamically
    const completed = items.filter(i => i.stageTimeline.some(t => t.workerId === u.id && t.completedAt)).length;
    return {
      ...u,
      activeItems: items.filter(i => i.assignedWorkerId === u.id).length,
      completedToday: completed
    };
  }));
});

app.get('/stats', (req, res) => {
  const totalOrders = orders.filter(o => o.status !== 'cancelled').length;
  const totalItems = items.length;
  const completed = items.filter(i => ['readyForShipping', 'shipped', 'delivered'].includes(i.currentStage));
  const delayedOrders = orders.filter(o => o.status !== 'cancelled' && new Date(o.dueDate) < new Date(todayKey())).length;
  const delayedItems = countDelayedItems();
  const qcDecisions = items.filter(i => i.qcDecision);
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
    urgent: items.filter(i => i.priority === 'urgent').length,
    bottlenecks: items.filter(i => i.currentStage === 'rework').length,
    readyForCutting: items.filter(i => i.currentStage === 'readyForCutting').length,
    inCutting: items.filter(i => i.currentStage === 'inCutting').length,
    readyForStitching: items.filter(i => i.currentStage === 'readyForStitching').length,
    inStitching: items.filter(i => i.currentStage === 'inStitching').length,
    readyForHandwork: items.filter(i => i.currentStage === 'readyForHandwork').length,
    inHandwork: items.filter(i => i.currentStage === 'inHandwork').length,
    readyForQc: items.filter(i => i.currentStage === 'readyForQc').length,
    rework: items.filter(i => i.currentStage === 'rework').length,
    readyForPackaging: items.filter(i => i.currentStage === 'readyForPackaging').length,
    readyForShipping: items.filter(i => i.currentStage === 'readyForShipping').length,
    completedItems: completed.length,
    completedOrders: orders.filter(o => ['shipped', 'delivered'].includes(o.status)).length,
    workers: users.filter(u => u.role !== 'admin').length,
    delayedOrders,
    delayedItems,
    dailyOrders: orders.filter(o => o.createdAt === todayKey()).length,
    ordersInProduction: orders.filter(o => o.status === 'inManufacturing').length,
    ordersDelayed: delayedOrders,
    tailorProductivity: productivityFor('tailor'),
    handworkProductivity: productivityFor('handwork'),
    packingProductivity: productivityFor('packing'),
    qcRejectionRate,
    inventoryUsage: inventory.length ? Math.round((inventory.filter(i => i.quantity > 0).length / inventory.length) * 100) : 0,
    workerPerformance,
  });
});

const startServer = async () => {
  if (MONGODB_URI) {
    try {
      await getAtlasDb();
      await loadFactoryState();
      console.log(`[ATLAS] Connected to ${MONGODB_DB_NAME}`);
    } catch (error) {
      console.warn('[ATLAS] Connection failed, continuing without Atlas cache:', error.message);
    }
  }

  app.listen(3000, '0.0.0.0', () => console.log('🚀 Factory API on port 3000 (Multi-mode Optimized)'));
};

startServer();

