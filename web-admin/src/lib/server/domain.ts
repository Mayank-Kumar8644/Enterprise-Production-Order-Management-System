export type UserRole =
  | 'admin'
  | 'manager'
  | 'cutting'
  | 'tailor'
  | 'handwork'
  | 'qc'
  | 'packing';

export type PaymentType = 'cod' | 'prepaid';

export type OrderStatus =
  | 'pendingConfirmation'
  | 'confirmed'
  | 'inManufacturing'
  | 'readyForShipping'
  | 'shipped'
  | 'delivered'
  | 'onHold'
  | 'cancelled';

export type WorkflowStage =
  | 'pendingConfirmation'
  | 'confirmed'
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
  | 'noFabric'
  | 'removed'
  | 'cancelled';

export type Priority = 'urgent' | 'high' | 'medium' | 'low';

export type StageTimelineEntry = {
  stage: WorkflowStage;
  startedAt?: string;
  completedAt?: string;
  workerId?: number;
  workerName?: string;
  // On inQualityCheck entries: the QC outcome of THAT pass, so Product Status History can show
  // "(Accepted)"/"(Rejected)" per pass (a reworked item is QC'd more than once). Older entries may
  // lack this — the UI falls back to the item's qcDecision for the latest QC pass.
  qcApproved?: boolean;
  qcRejectionReason?: string;
  // Hold/resume markers for Product Status History.
  heldDuringWork?: boolean;   // the active stage entry that was closed when the order was put on hold
  resumedFromHold?: boolean;  // the ready-stage entry created when the order was resumed
};

export type OrderTimelineComment = {
  id: string;
  authorId?: string;
  authorName: string;
  authorRole?: string;
  message: string;
  createdAt: string;
};

export type MetaFieldEntry = {
  namespace?: string;
  key: string;
  value: string;
  type?: string;
};

export type User = {
  id: number;
  name: string;
  role: UserRole;
  phone?: string;
  email?: string;
  employeeId?: string;
  bankId?: string;
  isActive?: boolean;
};

export type InventorySource = 'rto' | 'exchange' | 'cancelled' | 'readyStock' | 'shopify';

export type ReadyInventory = {
  id: string;
  sku: string;
  size: string;
  quantity: number;
  source: InventorySource;
  customSize?: string;
  warehouseLocation?: string;
  isManualQuantity?: boolean;
  productId?: string;
  productHandle?: string;
  productTitle?: string;
  productVendor?: string;
  productType?: string;
  productTags?: string[];
  variantTitle?: string;
  variantPrice?: number;
  variantBarcode?: string;
  imageUrl?: string;
  descriptionHtml?: string;
  onlineStoreUrl?: string;
};

export type FabricInventory = {
  id: string;
  fabricName: string;
  code: string;
  amountLeft: number;
};

export type ProductFabricRule = {
  id: string;
  skuPrefix?: string;
  productName?: string;
  amountPerUnit: number;
  updatedAt: string;
};

// Fabric Inventory (see fabric.md v2). The live stock row plus its read-computed aggregates.
export type FabricStock = {
  code: string;
  imageUrl: string;
  total: number;          // cumulative meters added (monotonic)
  current: number;        // live balance (may be negative)
  threshold: number;      // low-stock alert level
  unit: string;
  totalOrders: number;    // active orders that have already consumed this fabric
  usedByCount: number;    // distinct products that require this fabric
};

// One row of the "Used By" products page for a fabric.
export type FabricUsedByProduct = {
  productCode: string;
  productTitle: string;
  imageUrl: string;
  productId?: string; // Shopify product numeric id (for the admin product link); '' for older rows
};

export type QcDecision = {
  approved: boolean;
  rejectionReason?: string;
  inspectedAt: string;
  inspectorId?: number;
};

export type InventoryStatus = 'pending' | 'in_stock' | 'out_of_stock';

export type OrderItem = {
  id: string;
  orderId: string;
  orderNumber: string;
  customerNote?: string;
  adminNote?: string;
  productName: string;
  productType?: string;
  sku: string;
  displaySku?: string;
  parentSku?: string;
  childSku?: string;
  subItemLabel?: string;
  size: string;
  quantity: number;
  productImage?: string;
  variantId?: string;
  barcode: string;
  workflowStatus: WorkflowStage;
  assignedCuttingMaster?: number;
  assignedTailor?: number;
  assignedWorkerId?: number;
  assignedWorkerName?: string;
  inventoryUsed?: boolean;
  inventoryQuantityUsed?: number;
  inventorySource?: InventorySource;
  inventoryStatus?: InventoryStatus;
  qrGeneratedAt?: string;
  qrGeneratedBy?: number;
  qrDownloadedAt?: string;
  qrQueueRemovedAt?: string;
  qcQueueRemovedAt?: string;
  itemNotes?: string;
  customer?: string;
  customerPhone?: string;
  customerEmail?: string;
  unitPrice?: number;
  linePrice?: number;
  currencyCode?: string;
  metafields?: MetaFieldEntry[];
  dueDate: string;
  createdAt: string;
  currentStage?: WorkflowStage;
  handworkRequired?: boolean;
  priority?: Priority;
  stageTimeline: StageTimelineEntry[];
  qcDecision?: QcDecision;
  // Set when a no-tailor item was QC-rejected and bounced back to inventory check. Drives a
  // "Rejected" tag in the inventory-check section only; the permanent record is in qcDecision +
  // stageTimeline. Stays set so the tag survives until the item is processed forward again.
  previouslyRejected?: boolean;
  // --- No Fabric handling (item flagged by the view-only app user when there is no fabric) ---
  // Set when the item is flagged "No Fabric"; keeps it visible in the No Fabric tab even after it is
  // resolved (removed/replaced) until a manager clears it from the list.
  noFabricAt?: string;
  noFabricBy?: string;
  // When the item is removed (or replaced) it is excluded from manufacturing/worker/QR/wage flows and
  // only shown on the order detail page tagged "Removed". removedReason distinguishes the two cases.
  removed?: boolean;
  removedReason?: 'noFabric' | 'replaced';
  removedAt?: string;
  // Links between an original (removed) item and the replacement item created for it.
  replacedByItemId?: string;   // on the OLD item → the new item that replaced it
  replacedFromItemId?: string; // on the NEW item → the old item it replaced
  // Set when a manager clears a resolved row from the No Fabric tab (view-level only; the underlying
  // removed/replaced record still shows on the order detail page).
  noFabricListDismissedAt?: string;
};

export type Order = {
  id: string;
  shopifyOrderId?: string;
  orderNumber: string;
  customer: string;
  customerNote?: string;
  phone?: string;
  customerEmail?: string;
  address?: string;
  pincode?: string;
  paymentType: PaymentType;
  financialStatus?: string;
  fulfillmentStatus?: string;
  orderValue: number;
  status: OrderStatus;
  orderNotes?: string;
  adminNote?: string;
  timelineComments?: OrderTimelineComment[];
  metafields?: MetaFieldEntry[];
  totalItems?: number;
  createdAt: string;
  updatedAt: string;
  dueDate: string;
  sizeVerified?: boolean;
  shippingMethod?: string;
  awbNumber?: string;
  cancelReason?: string;
  cancelledAt?: string;
};

export type Notification = {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'warning' | 'critical';
  createdAt: string;
};

export type AppState = {
  users: User[];
  inventory: ReadyInventory[];
  fabricInventory: FabricInventory[];
  productFabricRules: ProductFabricRule[];
  items: OrderItem[];
  orders: Order[];
  notifications: Notification[];
  otps: Record<string, string>;
  shopifyInternalAudit?: {
    lastEditedAt: string;
    mutationCount: number;
    source?: string;
  };
  archivedMetrics?: {
    archivedOrderCount: number;
    archivedShippedCount: number;
    archivedCancelledCount: number;
    archivedDeliveredCount: number;
    productCounts: Record<string, number>;
    qcDecisionCount: number;
    qcRejectedCount: number;
    workerCompletedById?: Record<string, number>;
    workerDailyById?: Record<string, Record<string, { completedItems: number; earnings: number }>>;
  };
};

export type DashboardStats = {
  totalOrders: number;
  codPending: number;
  prepaidPending: number;
  inManufacturing: number;
  readyToShip: number;
  shipped: number;
  delivered: number;
  cancelled: number;
  delayedOrders: number;
  lowFabricAlerts: number;
};
