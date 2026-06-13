// ============================================================
// Shared TypeScript interfaces — InduBindu Factory App
// ============================================================

export type UserRole =
  | 'admin'
  | 'manager'
  | 'cutting'
  | 'tailor'
  | 'qc'
  // 'viewer' is an app-internal, view-only identity for non-worker logins (admins/managers and
  // unregistered Google accounts). It has no production permissions — scan + view image only.
  | 'viewer';

export interface User {
  id: number;
  phone: string;
  email?: string;
  role: UserRole;
  name: string;
  employeeId?: string;
  // True for non-worker logins: read-only scan-to-view-image mode, no details/actions/earnings.
  viewOnly?: boolean;
}

export type ManufacturingStage =
  | 'pendingConfirmation'
  | 'confirmed'
  | 'inventoryCheck'
  | 'readyForCutting'
  | 'inCutting'
  | 'readyForStitching'
  | 'inStitching'
  | 'readyForRework'
  | 'inRework'
  | 'readyForHandwork'
  | 'inHandwork'
  | 'readyForQc'
  | 'inQualityCheck'
  | 'rework'
  | 'readyForPackaging'
  | 'inPackaging'
  | 'readyForShipping'
  | 'shipped'
  | 'delivered'
  | 'onHold'
  | 'cancelled';

export type OrderStatus =
  | 'pendingConfirmation'
  | 'confirmed'
  | 'inManufacturing'
  | 'readyForShipping'
  | 'shipped'
  | 'delivered'
  | 'onHold'
  | 'cancelled';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export interface StageTimestamp {
  stage: ManufacturingStage;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
  // Stamped on each inQualityCheck pass: true = accepted, false = rejected (drives the
  // per-rejection QC incentive / per-rework tailor penalty — see rejection-wage feature).
  qcApproved?: boolean;
}

export interface QcDecision {
  approved: boolean;
  rejectionReason?: string;
  inspectedAt: string;
  inspectorId: number;
}

export interface InventoryMatch {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: 'rto' | 'exchange' | 'readyStock' | 'cancelled' | 'shopify';
  warehouseLocation?: string;
}

export interface ManufacturingItem {
  id: string;
  orderId: string;
  orderNumber: string;
  customerNote?: string;
  adminNote?: string;
  orderNotes?: string;
  sharedInstructions?: string;
  orderStatus?: OrderStatus;
  orderPaymentType?: 'cod' | 'prepaid';
  orderPriority?: Priority;
  productName: string;
  productType?: string;
  productImage?: string;
  productImages?: string[];
  measurementImage?: string;
  sku: string;
  displaySku?: string;
  parentSku?: string;
  childSku?: string;
  subItemLabel?: string;
  size: string;
  // Custom stitching size entered by the admin in the web Inventory tab. For KS (set) items it is a
  // "top:::bottom" pair; otherwise a single value. Surfaced as "Measurements" in the app.
  customSize?: string;
  quantity: number;
  bundleIndex?: number;
  bundleCount?: number;
  bundleLabel?: string;
  fabricConsumptionMeters?: number;
  barcode: string;
  legacyBarcodes?: string[];
  currentStage: ManufacturingStage;
  workflowStatus?: ManufacturingStage;
  nextStage?: ManufacturingStage;
  handworkRequired?: boolean;
  inventoryAvailable: boolean;
  inventoryReviewed?: boolean;
  inventoryQuantityUsed?: number;
  inventorySource?: string;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  priority: Priority;
  customer: string;
  customerPhone?: string;
  customerEmail?: string;
  dueDate: string;
  createdAt: string;
  stageTimeline: StageTimestamp[];
  qrQueueRemovedAt?: string;
  qcQueueRemovedAt?: string;
  qcDecision?: QcDecision;
  rejectionReason?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customer: string;
  customerNote?: string;
  customerEmail?: string;
  phone: string;
  address?: string;
  pincode?: string;
  shippingAddress1?: string;
  shippingAddress2?: string;
  shippingCity?: string;
  shippingProvince?: string;
  shippingCountry?: string;
  shippingPostalCode?: string;
  orderValue: number;
  paymentType: 'cod' | 'prepaid';
  status: OrderStatus;
  adminNote?: string;
  orderNotes?: string;
  priority?: Priority;
  items: ManufacturingItem[];
  totalItems: number;
  createdAt: string;
  dueDate: string;
  shippingMethod?: string;
  awbNumber?: string;
  sizeVerified?: boolean;
  timelineComments?: OrderTimelineComment[];
}

export interface OrderTimelineComment {
  id: string;
  authorName: string;
  authorRole?: string;
  message: string;
  createdAt: string;
}

export interface FabricInventory {
  id: string;
  fabricName: string;
  code?: string;
  amountLeft?: number;
  sku?: string;
  color?: string;
  stockMeters: number;
  reservedMeters?: number;
  lowStockThreshold: number;
  unit?: 'meters';
}

export interface ProductFabricRule {
  id: string;
  skuPrefix?: string;
  sku?: string;
  productName?: string;
  amountPerUnit?: number;
  fabricId?: string;
  metersPerUnit?: number;
  updatedAt: string;
}

export interface FactoryNotification {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'warning' | 'critical';
  createdAt: string;
  read?: boolean;
  relatedItemId?: string;
  relatedOrderId?: string;
}

export interface WorkerPerformance {
  workerId: number;
  workerName: string;
  role: UserRole;
  activeItems: number;
  completedItems: number;
  delayedItems: number;
  onTimeItems: number;
  averageLeadHours: number;
}

export interface WorkerDailyMetric {
  date: string;
  completedItems: number;
  earnings: number;
}

export interface FactoryStats {
  totalOrders: number;
  totalItems: number;
  dailyOrders: number;
  ordersInProduction: number;
  dailyEarnings: number;
  urgent: number;
  bottlenecks: number;
  inCutting: number;
  readyForCutting: number;
  inStitching: number;
  readyForStitching: number;
  readyForRework: number;
  inRework: number;
  readyForHandwork: number;
  readyForQc: number;
  rework: number;
  readyForPackaging: number;
  readyForShipping: number;
  workers: number;
  delayedOrders: number;
  delayedItems: number;
  qcRejectionRate: number;
  tailorProductivity: number;
  handworkProductivity: number;
  packingProductivity: number;
  inventoryUsage: number;
  fabricLowStockCount: number;
  completedOrders: number;
  completedItems: number;
  workerPerformance: WorkerPerformance[];
}

export interface Worker {
  id: number;
  name: string;
  role: UserRole;
  phone: string;
  email?: string;
  activeItems: number;
  completedToday: number;
  earningsToday?: number;
  earningsWeek?: number;
  earningsMonth?: number;
  earningsPrevMonth?: number;
  completedMonth?: number;
  completedPrevMonth?: number;
  productivityScore?: number;
  totalCompleted?: number;
  averageLeadHours?: number;
  dailySeries?: WorkerDailyMetric[];
}

export interface ApiError {
  message: string;
  code?: string;
  statusCode?: number;
}
