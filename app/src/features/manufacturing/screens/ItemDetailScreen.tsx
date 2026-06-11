import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, ActivityIndicator, Alert,
  ScrollView, Image, StyleSheet, TextInput, Modal, RefreshControl, Platform,
  Linking, BackHandler,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { useScanStore } from '../../../store/useScanStore';
import { Colors, Spacing, Radius, Typography, STAGE_LABELS, ROLE_LABELS } from '../../../theme';
import type { ManufacturingItem, InventoryMatch, Order, StageTimestamp, Worker, UserRole } from '../../../types';
import { getItemImages, getPrimaryItemImage } from '../../../utils/itemMedia';
import { prefetchItemMedia } from '../../../utils/imageCache';
import { cancelledOrderMessage, isOrderCancelled } from '../../../utils/orderCancellation';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

type ActionButton = {
  label: string;
  kind: 'transition' | 'qcApprove' | 'qcReject';
  nextStage?: string;
  requiresConfirm?: boolean;
};

// Workers see a single "Finish" button per stage (rendered twice — above and below the details — for
// ease). Handwork is removed: a tailor finishing stitching goes straight to QC. QC keeps Accept/Reject.
const WORKER_ACTIONS: Record<string, Record<string, ActionButton[]>> = {
  cutting: {
    readyForCutting: [{ label: 'Finish', kind: 'transition', nextStage: 'inCutting' }],
    inCutting: [{ label: 'Finish', kind: 'transition', nextStage: 'readyForStitching', requiresConfirm: true }],
  },
  tailor: {
    readyForStitching: [{ label: 'Finish', kind: 'transition', nextStage: 'inStitching' }],
    inStitching: [{ label: 'Finish', kind: 'transition', nextStage: 'readyForQc', requiresConfirm: true }],
    // readyForRework & rework: auto-started on scan/load — no manual button needed.
    readyForRework: [],
    inRework: [{ label: 'Finish', kind: 'transition', nextStage: 'readyForQc', requiresConfirm: true }],
    rework: [],
  },
  qc: {
    readyForQc: [
      { label: 'Accept', kind: 'qcApprove' },
      { label: 'Reject', kind: 'qcReject' },
    ],
    inQualityCheck: [
      { label: 'Accept', kind: 'qcApprove' },
      { label: 'Reject', kind: 'qcReject' },
    ],
  },
};

// custom_size is stored by the web as a single string: "top:::bottom" for KS sets, otherwise a plain
// value. Split it for display. (Mirrors the web dashboard's parseCustomSize.)
const CUSTOM_SIZE_SEP = ':::';
const parseCustomSize = (value?: string) => {
  const str = String(value || '').trim();
  if (str.includes(CUSTOM_SIZE_SEP)) {
    const [top, btm = ''] = str.split(CUSTOM_SIZE_SEP);
    return { top: top.trim(), btm: btm.trim() };
  }
  return { top: str, btm: '' };
};
const isKsItem = (item: ManufacturingItem | null) =>
  /(KS\d{1,3}[A-Z]\d{2,5}D)/.test(String(item?.displaySku || item?.sku || item?.parentSku || '').toUpperCase());

// The stages each role keeps in its own queue. A Finish whose target stage is NOT in this list moves
// the item out of the worker's queue, so we optimistically hide it on the dashboard right away.
// (Mirrors ROLE_STAGES in WorkerDashboard.)
const ROLE_QUEUE_STAGES: Record<string, string[]> = {
  cutting: ['readyForCutting', 'inCutting'],
  tailor: ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'],
  qc: ['readyForQc', 'inQualityCheck'],
};
const REWORK_STAGES = ['readyForRework', 'inRework', 'rework'];

const timelineStamp = (entry: StageTimestamp) => entry.completedAt || entry.startedAt || '';

const formatTimelineStamp = (entry: StageTimestamp) => {
  const started = entry.startedAt ? new Date(entry.startedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : null;
  const completed = entry.completedAt ? new Date(entry.completedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : null;
  if (started && completed) return `${started} to ${completed}`;
  return completed || started || 'Time unavailable';
};

const normalizeLookupToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/\s+/g, '');

const normalizeImageUri = (value: string) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw;
};

const toDialNumber = (value: string) => String(value || '').replace(/[^\d+]/g, '').trim();

const formatPhoneDisplay = (value: string) => {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10) return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return String(value || '').trim();
};

const resolveItemFromList = (items: ManufacturingItem[], lookup: string) => {
  const token = normalizeLookupToken(lookup);
  if (!token) return null;

  return items.find((item) => {
    const itemId = normalizeLookupToken(item.id);
    const barcode = normalizeLookupToken(item.barcode);
    const legacyBarcodes = (item.legacyBarcodes || []).map(normalizeLookupToken);
    const orderId = normalizeLookupToken(item.orderId);
    return itemId === token || barcode === token || legacyBarcodes.includes(token) || orderId === token;
  }) || null;
};

const mapTimelineRows = (item: ManufacturingItem) => {
  return [...(item.stageTimeline || [])]
    .sort((a, b) => new Date(timelineStamp(a)).getTime() - new Date(timelineStamp(b)).getTime())
    .map((entry) => ({
      ...entry,
      stageLabel: (entry as any).resumedFromHold
        ? `Resumed → ${STAGE_LABELS[entry.stage] || entry.stage}`
        : (STAGE_LABELS[entry.stage] || entry.stage),
      timeLabel: formatTimelineStamp(entry),
      actorLabel: entry.workerName
        || (entry.workerId && Number(entry.workerId) === Number(item.assignedWorkerId || 0) ? item.assignedWorkerName : '')
        || (entry.workerId ? `Worker #${entry.workerId}` : 'System'),
    }));
};

const clampZoom = (value: number) => Math.min(4, Math.max(1, value));

const clampPan = (value: number, zoom: number, axisSize: number) => {
  if (zoom <= 1) return 0;
  const maxOffset = ((zoom - 1) * axisSize) / 2;
  return Math.max(-maxOffset, Math.min(maxOffset, value));
};

const getTouchDistance = (touches: Array<{ pageX: number; pageY: number }>) => {
  if (!touches || touches.length < 2) return null;
  const [a, b] = touches;
  const dx = b.pageX - a.pageX;
  const dy = b.pageY - a.pageY;
  return Math.sqrt(dx * dx + dy * dy);
};

const resolveEffectiveStage = (item: ManufacturingItem | null) => String(item?.currentStage || item?.workflowStatus || '').trim();

const resolveDisplayStage = (item: ManufacturingItem | null) => {
  return resolveEffectiveStage(item);
};

const formatDualSku = (value: string) => {
  const token = String(value || '').trim().toUpperCase();
  const match = token.match(/(KS\d{1,3}[A-Z]\d{2,5}D)/);
  if (match) return match[1];
  return token.replace(/\s*-\s*/g, '-');
};

export const ItemDetailScreen = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { user } = useAuthStore();
  const hasValidScanFor = useScanStore(state => state.hasValidScanFor);
  const markItemExiting = useScanStore(state => state.markItemExiting);
  const itemId = String(route.params?.itemId || route.params?.id || route.params?.barcode || '').trim();
  // The scanner already resolved the full item (customer, order number, image, stage) via
  // /lookup. Use it to render the screen instantly, then refresh details in the background.
  const prefetchedItem = (route.params?.prefetchedItem as ManufacturingItem | undefined) || null;

  const [item, setItem] = useState<ManufacturingItem | null>(prefetchedItem);
  const [orderTimeline, setOrderTimeline] = useState<Order['timelineComments']>([]);
  // The human "order note" (Shopify order.note) lives at the order level (order.orderNotes), not on the
  // line item. The item-level customerNote is almost always empty, so the Order Note card must read this.
  const [orderNote, setOrderNote] = useState<string | undefined>(undefined);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [inventory, setInventory] = useState<InventoryMatch[]>([]);
  // If the scanner handed us the item, render immediately — no full-screen spinner.
  const [loading, setLoading] = useState(!prefetchedItem);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [showQcModal, setShowQcModal] = useState(false);
  const [qcReason, setQcReason] = useState('');
  const [showImageViewer, setShowImageViewer] = useState(false);
  const [selectedImage, setSelectedImage] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [activeAssignedItem, setActiveAssignedItem] = useState<ManufacturingItem | null>(null);
  // Rework items still assigned to this worker (other than the one on screen). Rework has priority:
  // a tailor must clear these before picking up a NEW normal order — but can do them in any order.
  const [reworkPendingItems, setReworkPendingItems] = useState<ManufacturingItem[]>([]);
  const pinchStartDistanceRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const panStartPointRef = useRef<{ x: number; y: number } | null>(null);
  const panStartOffsetRef = useRef({ x: 0, y: 0 });
  const [workerFilter, setWorkerFilter] = useState<'all' | 'admin' | 'manager' | 'cutting' | 'tailor' | 'qc'>('all');

  const fetchData = useCallback(async () => {
    if (!itemId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      // Fire the independent lookups in parallel instead of sequentially — the item, the
      // worker list and the current user's assigned items don't depend on each other. This
      // is the main scan-speed win: ~4 serial round trips collapse into ~2.
      const [itemRes, workerRes, assignedRes] = await Promise.all([
        apiClient.get<any>(`/items/${itemId}`).catch(() => ({ data: null })),
        apiClient.get<Worker[]>('/workers').catch(() => ({ data: [] })),
        user?.id
          ? apiClient.get<any>('/items', { params: { assignedTo: user.id } }).catch(() => ({ data: [] }))
          : Promise.resolve({ data: [] }),
      ]);

      const nextItem: ManufacturingItem | null = itemRes.data?.item || itemRes.data || prefetchedItem;
      if (!nextItem) {
        // No prefetched item and the lookup failed — genuinely not found.
        Alert.alert('Error', 'Item not found.');
        navigation.goBack();
        return;
      }

      setItem(nextItem);
      setWorkers(workerRes.data || []);

      const assignedList = Array.isArray(assignedRes.data) ? assignedRes.data : [];
      // An active NORMAL in-progress item (NOT rework). Rework is intentionally excluded: a worker may
      // have several rework items going at once, and none of them should lock the others — or block a
      // different rework. The single-active gate only applies to normal cutting/stitching work.
      const activeAssigned = user?.id
        ? assignedList.find((entry: ManufacturingItem) => {
            const stage = resolveEffectiveStage(entry);
            const isActiveState = ['inCutting', 'inStitching', 'inPackaging'].includes(stage);
            return entry.id !== nextItem?.id && isActiveState;
          }) || null
        : null;
      setActiveAssignedItem(activeAssigned);
      // Pending rework owned by this worker (excluding the one on screen) — must be cleared before a
      // new normal order, but workable in any order among themselves.
      const reworkPending = user?.id
        ? assignedList.filter((entry: ManufacturingItem) =>
            entry.id !== nextItem?.id && REWORK_STAGES.includes(resolveEffectiveStage(entry)))
        : [];
      setReworkPendingItems(reworkPending);
      void prefetchItemMedia(nextItem);

      // Order timeline depends on the resolved item's orderId — fetch after.
      const orderRes = await apiClient.get<any>(`/orders/${nextItem.orderId}`).catch(() => ({ data: null }));
      const orderData = orderRes.data?.order || orderRes.data;
      setOrderTimeline(orderData?.timelineComments || []);
      setOrderNote(orderData?.orderNotes || orderData?.customerNote || undefined);

      setInventory([]);
    } catch {
      // Keep any prefetched item on screen rather than bouncing back; only error out if we
      // have nothing to show.
      if (!prefetchedItem) {
        Alert.alert('Error', 'Item not found.');
        navigation.goBack();
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [itemId, navigation, user?.role, user?.id]);

  useEffect(() => {
    if (!itemId) {
      Alert.alert('Invalid item', 'Item details could not be opened. Please scan again.');
      navigation.goBack();
      return;
    }
    fetchData();
  }, [fetchData, itemId, navigation]);

  // Auto-start rework when the item is in readyForRework/rework and is assigned to the
  // current tailor. This mirrors what the scanner already does on scan, covering the case
  // where the tailor navigates directly to this screen without scanning.
  const autoStartReworkRef = useRef(false);
  useEffect(() => {
    if (!item || !user) return;
    const stage = resolveEffectiveStage(item);
    const isReworkStage = ['readyForRework', 'rework'].includes(stage);
    const isAssignedToMe = item.assignedWorkerId != null && Number(item.assignedWorkerId) === Number(user.id);
    const hasScan = hasValidScanFor(item.barcode || item.id);
    // Only auto-start if: correct stage, assigned to this worker, scan verified, and not already triggered.
    if (!isReworkStage || !isAssignedToMe || !hasScan || autoStartReworkRef.current) return;
    autoStartReworkRef.current = true;
    const autoStart = async () => {
      try {
        const res = await apiClient.post<any>(`/items/${item.id}/transition`, {
          nextStage: 'inRework',
          workerId: user.id,
          workerName: user.name,
          actorRole: user.role,
          scanBarcode: item.barcode,
        });
        setItem(res.data?.item || res.data);
      } catch {
        // Silently ignore — may have already transitioned. Re-fetch to sync.
        await fetchData();
      }
    };
    autoStart();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.currentStage, item?.assignedWorkerId, user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchData();
  };

  // Single source of truth for leaving this screen. If a modal is open we only close the modal
  // (so back dismisses the overlay first); otherwise we pop back to the queue. Falling back to an
  // explicit navigate to DashboardRoot guarantees the user can ALWAYS get home even if, for any
  // reason, this screen is the only entry on the stack (canGoBack() === false).
  const leaveScreen = useCallback(() => {
    if (showImageViewer) { setShowImageViewer(false); return true; }
    if (showQcModal) { setShowQcModal(false); return true; }
    if (navigation.canGoBack?.()) {
      navigation.goBack();
    } else {
      navigation.navigate('DashboardRoot');
    }
    return true;
  }, [navigation, showImageViewer, showQcModal]);

  // After a Finish / QC action (or a Cancel-state), return all the way to the home queue
  // (DashboardRoot) — that's where the worker scans the next item. popToTop unwinds the
  // Scanner → ItemDetail push stack so Back doesn't return to the finished item.
  const goHome = useCallback(() => {
    if (navigation.canGoBack?.()) {
      navigation.popToTop?.();
      if (!navigation.popToTop) navigation.goBack();
    } else {
      navigation.navigate('DashboardRoot');
    }
  }, [navigation]);

  // Android hardware back button. Without an explicit handler, an open Modal that lacks
  // onRequestClose swallows the back press and the screen feels "locked" — the reported bug.
  // Returning true from leaveScreen marks the event handled so default behavior never double-fires.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', leaveScreen);
      return () => sub.remove();
    }, [leaveScreen])
  );

  const images = useMemo(() => (item ? getItemImages(item) : []), [item]);
  const assignedToMe = !!item?.assignedWorkerId && item.assignedWorkerId === user?.id;
  const assignedToAnother = !!item?.assignedWorkerId && item.assignedWorkerId !== user?.id;
  const orderCancelled = isOrderCancelled(item);
  const itemStage = resolveDisplayStage(item);
  // A rework item is never blocked by the worker's other work — any rework can be picked up freely.
  const isReworkItem = REWORK_STAGES.includes(itemStage);
  // Single-active gate (normal flow only): can't start a new normal item while one is in progress.
  const busyWithAnotherItem = !isReworkItem && !!activeAssignedItem && activeAssignedItem.id !== item?.id;
  // Rework priority: a worker with pending rework can't take a NEW normal order until it's cleared.
  const reworkBlocked = !isReworkItem && reworkPendingItems.length > 0;
  const canAct = !!item && !orderCancelled && !assignedToAnother && !busyWithAnotherItem && !reworkBlocked;

  const orderConfirmed = !orderCancelled && item?.orderStatus !== 'pendingConfirmation';
  const qcReady = itemStage === 'readyForQc' || itemStage === 'inQualityCheck';
  // A worker can "cancel" (undo) a task they scanned into an active in* stage — it releases the
  // item back to its ready queue and unassigns them. Only shown for the worker actually on it.
  const canCancelState = canAct && ['inCutting', 'inStitching', 'inRework', 'inQualityCheck', 'inHandwork'].includes(itemStage);

  const actions = useMemo(() => {
    if (!item) return [];
    if (!orderConfirmed && !qcReady) return [];
    if (assignedToAnother) return [];
    return WORKER_ACTIONS[user?.role || '']?.[itemStage] || [];
  }, [assignedToAnother, item, itemStage, orderConfirmed, qcReady, user?.role]);

  const canManageAssignment = false;
  const canAssignWorkers = canManageAssignment && !assignedToAnother;
  const canUnassign =
    canManageAssignment &&
    !!itemStage &&
    !['readyForShipping', 'shipped', 'delivered'].includes(itemStage);
  const canReviewInventoryDecision = false;
  const assignableRoles: string[] = [];
  const qcRejectionReason = item?.rejectionReason || item?.qcDecision?.rejectionReason || '';
  const availableWorkers = workers.filter(w => {
    const roleMatch = workerFilter === 'all' ? true : w.role === workerFilter;
    const stageMatch = assignableRoles.length ? assignableRoles.includes(w.role as any) : true;
    return roleMatch && stageMatch;
  });
  const currentItem = item;
  const assignedWorkerRole = currentItem?.assignedWorkerId
    ? workers.find(w => w.id === currentItem.assignedWorkerId)?.role
    : undefined;
  const assignmentLabel = !currentItem?.assignedWorkerId
    ? 'Unassigned'
    : assignedToMe
      ? 'Assigned to me'
      : `Assigned: ${currentItem?.assignedWorkerName || 'Unknown'} (${ROLE_LABELS[assignedWorkerRole || ''] || 'Worker'})`;
  const scanModeLabel = canAct ? 'Scan verified' : 'Scan required';
  const customerPhone = String(item?.customerPhone || '').trim();
  const customerDialNumber = toDialNumber(customerPhone);

  const callCustomer = async () => {
    if (!customerDialNumber) {
      Alert.alert('No phone', 'Customer phone number is not available for this item.');
      return;
    }
    await Linking.openURL(`tel:${customerDialNumber}`).catch(() => Alert.alert('Call failed', 'Could not open the dialer.'));
  };

  const openImage = (uri: string) => {
    setSelectedImage(uri);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    pinchStartDistanceRef.current = null;
    pinchStartZoomRef.current = 1;
    panStartPointRef.current = null;
    panStartOffsetRef.current = { x: 0, y: 0 };
    setShowImageViewer(true);
  };

  const downloadImage = async (uri: string) => {
    try {
      const normalizedUri = normalizeImageUri(uri);
      if (!normalizedUri) throw new Error('No image URL');
      const ext = normalizedUri.split('.').pop()?.split('?')[0] || 'jpg';
      const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
      if (!baseDir) throw new Error('No writable directory');
      const fileUri = `${baseDir}indubindu-${Date.now()}.${ext}`;
      const downloaded = await FileSystem.downloadAsync(normalizedUri, fileUri);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(downloaded.uri, { mimeType: 'image/*' });
      } else {
        Alert.alert('Downloaded', downloaded.uri);
      }
    } catch {
      const fallback = normalizeImageUri(uri);
      if (fallback) {
        await Linking.openURL(fallback).catch(() => undefined);
      }
      Alert.alert('Error', 'Could not download the image. Opened the image URL instead.');
    }
  };

  const handleAction = async (nextStage: string, actionLabel?: string) => {
    if (orderCancelled) {
      Alert.alert('Order cancelled', cancelledOrderMessage(item));
      return;
    }
    if (busyWithAnotherItem) {
      Alert.alert('Action locked', `Finish ${activeAssignedItem?.orderNumber || 'your assigned item'} before starting another item.`);
      return;
    }
    if (!item || !(orderConfirmed || qcReady) || !canAct) {
      Alert.alert('Action locked', 'This action is currently locked or unavailable.');
      return;
    }

    const run = async () => {
      setActionLoading(true);
      try {
        const res = await apiClient.post<any>(`/items/${itemId}/transition`, {
          nextStage,
          workerId: user?.id,
          workerName: user?.name,
          actorRole: user?.role,
          scanBarcode: item.barcode,
        }, { timeout: 20000 }); // writes get a longer window than the 10s default — slow shop Wi-Fi
        // The transition is committed the instant this POST resolves. Confirm immediately and
        // refresh the screen in the background — previously we awaited fetchData() (4 more API
        // calls) before showing "Success", so the worker stared at a spinner and often pressed
        // Back before the popup ever rendered ("the OK only shows when I go back").
        setActionLoading(false);
        // If this Finish moves the item out of the worker's queue (e.g. inStitching → readyForQc),
        // optimistically hide it on the dashboard so the card vanishes instantly instead of lingering
        // through the refresh round trip.
        if (!(ROLE_QUEUE_STAGES[user?.role || ''] || []).includes(nextStage)) markItemExiting(itemId);
        // No success popup (client request). Send the worker straight back to the home queue so
        // they can scan the next item; the dashboard refreshes its queue on focus.
        goHome();
      } catch (err: any) {
        // A network/timeout error has two causes: (a) the write landed but the ack was lost on slow
        // Wi-Fi, or (b) the request never reached the server — the dropped FIRST write behind the
        // "I finished it but it stayed in stitching, had to do it again" report. The forward
        // transition is idempotent server-side (re-finishing an item already at the target stage is
        // a safe no-op that returns the same stage), so we can re-check and, if it truly didn't
        // advance, retry ONCE automatically — turning the worker's manual redo into an invisible
        // self-heal. A real server rejection (err.response present, e.g. a 400 from the forward-only
        // guard) is NOT retried; it falls straight through to the message below.
        const didAdvance = async () => {
          try {
            const check = await apiClient.get<any>(`/items/${itemId}`);
            const latest = check.data?.item || check.data;
            return !!(latest && resolveEffectiveStage(latest) === nextStage);
          } catch {
            return false;
          }
        };
        const finishSucceeded = () => {
          setActionLoading(false);
          if (!(ROLE_QUEUE_STAGES[user?.role || ''] || []).includes(nextStage)) markItemExiting(itemId);
          goHome();
        };
        if (!err.response) {
          // (a) Did the first write land despite the lost ack?
          if (await didAdvance()) { finishSucceeded(); return; }
          // (b) It never landed — retry the idempotent transition once, then confirm.
          try {
            await apiClient.post<any>(`/items/${itemId}/transition`, {
              nextStage,
              workerId: user?.id,
              workerName: user?.name,
              actorRole: user?.role,
              scanBarcode: item.barcode,
            }, { timeout: 20000 });
            finishSucceeded();
            return;
          } catch {
            // Retry also failed. It may still have landed (another lost ack) — confirm once more.
            if (await didAdvance()) { finishSucceeded(); return; }
          }
        }
        setActionLoading(false);
        const serverMsg = err.response?.data?.message;
        const isNetworkErr = !err.response;
        Alert.alert(
          isNetworkErr ? 'Network issue' : 'Action blocked',
          isNetworkErr
            ? 'Could not connect to the server. Please check your internet connection and try again.'
            : (serverMsg || 'Could not update item. Please try again.')
        );
      }
    };

    Alert.alert('Confirm Status Change', `${actionLabel || 'Proceed with this stage action'}?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Yes', onPress: run },
      ]);
  };

  const handleQc = async (approved: boolean) => {
    if (orderCancelled) {
      Alert.alert('Order cancelled', cancelledOrderMessage(item));
      return;
    }
    if (!item || !(orderConfirmed || qcReady) || !canAct) {
      Alert.alert('Action locked', 'QC actions are currently locked or unavailable.');
      return;
    }
    const trimmedReason = qcReason.trim();
    if (!approved && !trimmedReason) {
      Alert.alert('Required', 'Rejection reason is required before rejecting.');
      return;
    }

    const run = async () => {
      setActionLoading(true);
      try {
        const res = await apiClient.post<any>(`/items/${itemId}/qc`, {
          approved,
          rejectionReason: trimmedReason,
          inspectorId: user?.id,
          inspectorName: user?.name,
          actorRole: user?.role,
          scanBarcode: item.barcode,
        }, { timeout: 20000 }); // slow shop Wi-Fi — give writes a longer window than the 10s default
        const nextItem = res.data?.item || res.data;
        setItem({
          ...nextItem,
          currentStage: approved ? 'readyForShipping' : 'readyForRework',
          workflowStatus: approved ? 'readyForShipping' : 'readyForRework',
          qcDecision: {
            ...(nextItem?.qcDecision || {}),
            approved,
            rejectionReason: approved ? undefined : trimmedReason,
          },
        });
        setShowQcModal(false);
        setActionLoading(false);
        // A QC decision (approve → readyForShipping, reject → readyForRework) always leaves the QC
        // queue — hide it immediately so the card vanishes the instant the decision is made.
        markItemExiting(itemId);
        // No success popup (client request) — go home so QC can scan the next item.
        goHome();
      } catch (err: any) {
        setActionLoading(false);
        const serverMsg = err.response?.data?.message;
        const isNetworkErr = !err.response;
        Alert.alert(
          isNetworkErr ? 'Network issue' : 'QC blocked',
          isNetworkErr
            ? 'Could not connect to the server. Please check your internet connection and try again.'
            : (serverMsg || 'Could not complete QC. Please try again.')
        );
      }
    };

    await run();
  };

  // "Cancel" — undo the scan that pulled this item into its current active (in*) stage. It deletes
  // the open in* status-history entry, unassigns the worker, and returns the item to the preceding
  // ready queue (ReadyForCutting/Stitching/Qc/Rework). Use case: a master/tailor/QC picked up a
  // task and now wants to change it. No wage is affected (the removed entry was never completed).
  const handleCancelState = () => {
    if (!item || !canCancelState) {
      Alert.alert('Cannot cancel', 'There is no in-progress task to cancel on this item.');
      return;
    }
    const run = async () => {
      setActionLoading(true);
      try {
        await apiClient.post<any>(`/items/${itemId}/undo-scan`, {
          workerId: user?.id,
          workerName: user?.name,
          actorRole: user?.role,
          scanBarcode: item.barcode,
        }, { timeout: 20000 });
        setActionLoading(false);
        // Released back to the queue — go home so the worker can pick/scan something else.
        goHome();
      } catch (err: any) {
        setActionLoading(false);
        // Like Finish, a network error may mean the undo actually landed. Re-check before alarming.
        if (!err.response) {
          try {
            const check = await apiClient.get<any>(`/items/${itemId}`);
            const latest = check.data?.item || check.data;
            if (latest && !resolveEffectiveStage(latest).startsWith('in')) {
              goHome();
              return;
            }
          } catch {
            // still offline — fall through to the message below
          }
        }
        const serverMsg = err.response?.data?.message;
        const isNetworkErr = !err.response;
        Alert.alert(
          isNetworkErr ? 'Network issue' : 'Cannot cancel',
          isNetworkErr
            ? 'Could not connect to the server. Please check your internet connection and try again.'
            : (serverMsg || 'Could not cancel this task. Please try again.')
        );
      }
    };
    Alert.alert(
      'Cancel this task?',
      'This undoes your scan: the item goes back to its previous queue and is unassigned from you.',
      [
        { text: 'No', style: 'cancel' },
        { text: 'Yes, cancel', style: 'destructive', onPress: run },
      ],
    );
  };

  const handleInventoryUse = async (useInventory: boolean) => {
    if (orderCancelled) {
      Alert.alert('Order cancelled', cancelledOrderMessage(item));
      return;
    }
    if (!item || !(orderConfirmed || qcReady) || !canAct) {
      Alert.alert('Action locked', 'Inventory decisions are currently locked or unavailable.');
      return;
    }

    const firstInventoryMatch = inventory[0];
    if (useInventory && firstInventoryMatch && Number(firstInventoryMatch.quantity || 0) <= 0) {
      Alert.alert('Inventory unavailable', 'Matching inventory exists but quantity is zero.');
      return;
    }

    const totalQty = Math.max(1, Math.floor(Number(item.quantity || 1)));
    const availableQty = firstInventoryMatch
      ? Math.max(0, Math.floor(Number(firstInventoryMatch.quantity || 0)))
      : totalQty;
    const inventoryQuantityUsed = useInventory
      ? Math.min(totalQty, Math.max(1, availableQty || totalQty))
      : undefined;

    setActionLoading(true);
    try {
      const res = await apiClient.post<any>(`/items/${itemId}/inventory-decision`, {
        useInventory,
        inventoryId: firstInventoryMatch?.id,
        inventoryQuantityUsed,
        actorRole: user?.role,
        scanBarcode: item.barcode,
      });
      setItem(res.data?.item || res.data);
      await fetchData();
      Alert.alert('Confirmed', useInventory ? 'Marked as inventory item.' : 'Marked as not in inventory.');
    } catch (err: any) {
      Alert.alert('Blocked', err.response?.data?.message || 'Could not apply inventory decision.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleAssign = async (worker: Worker) => {
    if (orderCancelled) {
      Alert.alert('Order cancelled', cancelledOrderMessage(item));
      return;
    }
    if (!item || !canManageAssignment) {
      Alert.alert('Not allowed', 'Assignments are only available after the order is confirmed.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await apiClient.post<any>(`/items/${itemId}/assign`, {
        workerId: worker.id,
        workerName: worker.name,
        actorRole: user?.role,
        scanBarcode: item.barcode,
      });
      setItem(res.data?.item || res.data);
      await fetchData();
      Alert.alert('Assigned', `${worker.name} is now handling this item.`);
    } catch (err: any) {
      Alert.alert('Assignment blocked', err.response?.data?.message || 'Could not assign worker.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUnassign = async () => {
    if (orderCancelled) {
      Alert.alert('Order cancelled', cancelledOrderMessage(item));
      return;
    }
    if (!item || !canManageAssignment) {
      Alert.alert('Not allowed', 'Assignments are only available after the order is confirmed.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await apiClient.post<any>(`/items/${itemId}/unassign`, { actorRole: user?.role, scanBarcode: item.barcode });
      setItem(res.data?.item || res.data);
      await fetchData();
      Alert.alert('Unassigned', 'The item can now be assigned to someone else.');
    } catch (err: any) {
      Alert.alert('Blocked', err.response?.data?.message || 'Could not unassign.');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading || !item) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}><ActivityIndicator color={Colors.brand} size="large" /></View>
      </SafeAreaView>
    );
  }

  const primaryImage = getPrimaryItemImage(item);
  const { top: measurementTop, btm: measurementBottom } = parseCustomSize(item.customSize);
  const hasMeasurement = !!String(item.customSize || '').trim();
  // Show the Top/Bottom split for KS sets — or whenever the stored value carries the separator, so a
  // "top:::bottom" value can never leak onto the screen as a raw string.
  const showDualMeasurement = isKsItem(item) || String(item.customSize || '').includes(CUSTOM_SIZE_SEP);
  const itemNote = String(item.adminNote || '').trim();

  // The worker's single forward action ("Finish"), rendered both above and below the details so an
  // uneducated worker never has to scroll to find it. QC keeps Accept/Reject.
  const renderActionButtons = (keyPrefix: string) => {
    if (!item || orderCancelled || !(orderConfirmed || qcReady)) return null;
    if (assignedToAnother) return <Text style={s.lockNote}>This item is assigned to another worker.</Text>;
    if (reworkBlocked) return <Text style={s.lockNote}>Complete your pending rework first.</Text>;
    if (busyWithAnotherItem) return <Text style={s.lockNote}>Finish your current item first.</Text>;
    if (!actions.length) return <Text style={s.lockNote}>No action available right now.</Text>;
    return (
      <View style={s.actionStack}>
        {actions.map((a, i) => {
          const key = `${keyPrefix}-${i}`;
          if (a.kind === 'qcApprove') {
            return (
              <TouchableOpacity
                key={key}
                style={[s.actionBtn, s.actionBtnSuccess, !canAct && s.actionBtnDisabled]}
                onPress={() => {
                  Alert.alert('Confirm QC Approval', 'Approve this item and finish QC?', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Accept', onPress: () => { void handleQc(true); } },
                  ]);
                }}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
              </TouchableOpacity>
            );
          }
          if (a.kind === 'qcReject') {
            return (
              <TouchableOpacity
                key={key}
                style={[s.actionBtn, s.actionBtnDanger, !canAct && s.actionBtnDisabled]}
                onPress={() => { setQcReason(''); setShowQcModal(true); }}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
              </TouchableOpacity>
            );
          }
          return (
            <TouchableOpacity
              key={key}
              style={[s.actionBtn, !canAct && s.actionBtnDisabled]}
              onPress={() => handleAction(a.nextStage || '', a.label)}
              disabled={actionLoading || !canAct}
            >
              {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <View style={s.header}>
        <TouchableOpacity onPress={leaveScreen} style={s.backBtn} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Text style={s.backText}>←  Back</Text>
        </TouchableOpacity>
        <View style={s.headerRight} />
      </View>

      <ScrollView
        style={s.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Big product photo (no thumbnail strip) */}
        <View style={s.heroWrapper}>
          <TouchableOpacity activeOpacity={0.85} onPress={() => openImage(primaryImage)}>
            <Image source={{ uri: primaryImage }} style={s.hero} />
          </TouchableOpacity>
        </View>

        <View style={s.infoSection}>
          {orderCancelled && (
            <View style={s.cancelledCard}>
              <Text style={s.cancelledTitle}>Order cancelled</Text>
              <Text style={s.cancelledText}>{cancelledOrderMessage(item)}</Text>
              <View style={s.cancelledActions}>
                <TouchableOpacity style={s.cancelledSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                  <Text style={s.cancelledSecondaryText}>Back to queue</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.cancelledPrimaryBtn} onPress={() => navigation.replace('ScannerScreen')}>
                  <Text style={s.cancelledPrimaryText}>Scan another</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {itemStage === 'onHold' && (
            <View style={s.cancelledCard}>
              <Text style={s.cancelledTitle}>Order on hold</Text>
              <Text style={s.cancelledText}>This order is on hold. You can scan another.</Text>
              <View style={s.cancelledActions}>
                <TouchableOpacity style={s.cancelledSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                  <Text style={s.cancelledSecondaryText}>Back to queue</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.cancelledPrimaryBtn} onPress={() => navigation.replace('ScannerScreen')}>
                  <Text style={s.cancelledPrimaryText}>Scan another</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {reworkBlocked && (
            <View style={s.cancelledCard}>
              <Text style={s.cancelledTitle}>Complete your rework first</Text>
              <Text style={s.cancelledText}>
                You have {reworkPendingItems.length} rework item{reworkPendingItems.length !== 1 ? 's' : ''} to finish before taking a new order. Complete your rework, then come back to this one.
              </Text>
              <View style={s.cancelledActions}>
                <TouchableOpacity style={s.cancelledSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                  <Text style={s.cancelledSecondaryText}>Back to queue</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.cancelledPrimaryBtn} onPress={() => navigation.replace('ScannerScreen')}>
                  <Text style={s.cancelledPrimaryText}>Scan another</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {busyWithAnotherItem && !reworkBlocked && orderConfirmed && (
            <View style={s.cancelledCard}>
              <Text style={s.cancelledTitle}>Finish your current item first</Text>
              <Text style={s.cancelledText}>
                Actions are locked because {activeAssignedItem?.orderNumber || 'another item'} is already in progress and assigned to you. Finish it, then come back to this one.
              </Text>
              <View style={s.cancelledActions}>
                <TouchableOpacity style={s.cancelledSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                  <Text style={s.cancelledSecondaryText}>Back to queue</Text>
                </TouchableOpacity>
                <TouchableOpacity style={s.cancelledPrimaryBtn} onPress={() => navigation.replace('ScannerScreen')}>
                  <Text style={s.cancelledPrimaryText}>Scan another</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* 2. Size & measurements */}
          <View style={s.block}>
            <Text style={s.blockTitle}>Size & Measurements</Text>
            <View style={s.sizeRow}>
              <Text style={s.sizeLabel}>Size</Text>
              <Text style={s.sizeValue}>{item.size || '—'}</Text>
            </View>
            {hasMeasurement ? (
              showDualMeasurement ? (
                <>
                  <View style={s.sizeRow}>
                    <Text style={s.sizeLabel}>Top</Text>
                    <Text style={s.sizeValue}>{measurementTop || '—'}</Text>
                  </View>
                  <View style={s.sizeRow}>
                    <Text style={s.sizeLabel}>Bottom</Text>
                    <Text style={s.sizeValue}>{measurementBottom || '—'}</Text>
                  </View>
                </>
              ) : (
                <View style={s.sizeRow}>
                  <Text style={s.sizeLabel}>Measurements</Text>
                  <Text style={s.sizeValue}>{measurementTop || '—'}</Text>
                </View>
              )
            ) : null}
          </View>

          {/* 3. Item note — only shown when present */}
          {!!itemNote && (
            <View style={s.block}>
              <Text style={s.blockTitle}>Item Note</Text>
              <Text style={s.noteText}>{itemNote}</Text>
            </View>
          )}

          {/* 4. Finish (top) */}
          {renderActionButtons('top')}

          {/* 5. Product name + key details */}
          <View style={s.block}>
            <Text style={s.prodName}>{item.productName}</Text>
            <View style={s.detailRow}>
              <Text style={s.detailLabel}>Order</Text>
              <Text style={s.detailValue}>{item.orderNumber}</Text>
            </View>
            <View style={s.detailRow}>
              <Text style={s.detailLabel}>SKU</Text>
              <Text style={s.detailValue}>{formatDualSku(item.displaySku || item.sku)}</Text>
            </View>
            <View style={s.detailRow}>
              <Text style={s.detailLabel}>Order Date</Text>
              <Text style={s.detailValue}>{new Date(item.createdAt).toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</Text>
            </View>
            <View style={s.detailRow}>
              <Text style={s.detailLabel}>Status</Text>
              <View style={[s.stageBadge, { backgroundColor: (Colors.stages as any)[itemStage]?.bg || Colors.bg2 }]}>
                <Text style={[s.stageText, { color: (Colors.stages as any)[itemStage]?.text || Colors.textSecondary }]}>{STAGE_LABELS[itemStage as any] || itemStage}</Text>
              </View>
            </View>
          </View>

          {!!item.qcDecision && (
            <View style={s.qcSummaryCard}>
              <Text style={s.qcSummaryLabel}>QC Decision</Text>
              <Text style={[s.qcSummaryValue, item.qcDecision.approved ? s.qcApproved : s.qcRejected]}>
                {item.qcDecision.approved ? 'Approved' : 'Rejected'}
              </Text>
              <Text style={s.qcSummaryMeta}>Inspected {new Date(item.qcDecision.inspectedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</Text>
              {!item.qcDecision.approved && qcRejectionReason ? (
                <Text style={s.qcSummaryReason}>Reason: {qcRejectionReason}</Text>
              ) : null}
            </View>
          )}

          {/* 6. Product status history */}
          <View style={s.timelineCard}>
            <Text style={s.timelineTitle}>Product Status History</Text>
            <Text style={s.timelineSubtitle}>Every stage transition with date/time and actor.</Text>
            {mapTimelineRows(item).map((entry, index) => (
              <View key={`${entry.stage}-${index}`} style={s.timelineRow}>
                <View style={s.timelineDot} />
                <View style={s.timelineContent}>
                  <Text style={s.timelineStage}>{entry.stageLabel}</Text>
                  <Text style={s.timelineMeta}>{entry.timeLabel}</Text>
                  <Text style={s.timelineActor}>{entry.actorLabel}</Text>
                </View>
              </View>
            ))}
            {(orderTimeline || []).length ? (
              <>
                <Text style={s.timelineTitle}>Order Timeline</Text>
                {(orderTimeline || []).map((comment) => (
                  <View key={comment.id} style={s.timelineRow}>
                    <View style={[s.timelineDot, { backgroundColor: Colors.info }]} />
                    <View style={s.timelineContent}>
                      <Text style={s.timelineStage}>{comment.authorName}{comment.authorRole ? ` · ${comment.authorRole}` : ''}</Text>
                      <Text style={s.timelineMeta}>{new Date(comment.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</Text>
                      <Text style={s.timelineActor}>{comment.message}</Text>
                    </View>
                  </View>
                ))}
              </>
            ) : null}
          </View>

          {/* 7. Finish (bottom) */}
          {renderActionButtons('bottom')}

          {/* 8. Cancel state — undo the scan, release the item back to its queue */}
          {canCancelState ? (
            <TouchableOpacity
              style={[s.cancelStateBtn, actionLoading && s.actionBtnDisabled]}
              onPress={handleCancelState}
              disabled={actionLoading}
            >
              <Text style={s.cancelStateBtnText}>Cancel</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={{ height: 60 }} />
      </ScrollView>

      <Modal visible={showImageViewer} transparent animationType="fade" onRequestClose={() => setShowImageViewer(false)}>
        <View style={s.viewerBackdrop}>
          <View style={s.viewerHeader}>
            <TouchableOpacity onPress={() => setShowImageViewer(false)} style={s.viewerBtn}><Text style={s.viewerBtnText}>Close</Text></TouchableOpacity>
            <View style={s.viewerActions}>
              <Text style={s.viewerZoom}>{Math.round(zoom * 100)}%</Text>
            </View>
            <TouchableOpacity onPress={() => downloadImage(selectedImage)} style={s.viewerBtn}><Text style={s.viewerBtnText}>Download</Text></TouchableOpacity>
          </View>
          <View
            style={s.viewerGestureArea}
            onStartShouldSetResponderCapture={() => true}
            onMoveShouldSetResponderCapture={() => true}
            onTouchStart={(event) => {
              const touches = (event.nativeEvent.touches || event.nativeEvent.changedTouches || []) as Array<{ pageX: number; pageY: number }>;
              if (touches.length === 1) {
                panStartPointRef.current = { x: touches[0].pageX, y: touches[0].pageY };
                panStartOffsetRef.current = { ...pan };
              }
              const distance = getTouchDistance(touches);
              if (distance) {
                pinchStartDistanceRef.current = distance;
                pinchStartZoomRef.current = zoom;
                panStartPointRef.current = null;
              }
            }}
            onTouchMove={(event) => {
              const touches = (event.nativeEvent.touches || event.nativeEvent.changedTouches || []) as Array<{ pageX: number; pageY: number }>;
              if (touches.length === 1 && zoom > 1 && panStartPointRef.current) {
                const dx = touches[0].pageX - panStartPointRef.current.x;
                const dy = touches[0].pageY - panStartPointRef.current.y;
                const nextX = clampPan(panStartOffsetRef.current.x + dx, zoom, 320);
                const nextY = clampPan(panStartOffsetRef.current.y + dy, zoom, 540);
                setPan({ x: nextX, y: nextY });
                return;
              }

              const distance = getTouchDistance(touches);
              if (!distance) return;

              if (!pinchStartDistanceRef.current) {
                pinchStartDistanceRef.current = distance;
                pinchStartZoomRef.current = zoom;
                return;
              }

              const ratio = distance / pinchStartDistanceRef.current;
              const nextZoom = clampZoom(Math.round((pinchStartZoomRef.current * ratio) * 100) / 100);
              setZoom(nextZoom);
              if (nextZoom <= 1.02) {
                setPan({ x: 0, y: 0 });
              } else {
                setPan((prev) => ({
                  x: clampPan(prev.x, nextZoom, 320),
                  y: clampPan(prev.y, nextZoom, 540),
                }));
              }
            }}
            onTouchEnd={() => {
              pinchStartDistanceRef.current = null;
              pinchStartZoomRef.current = zoom;
              panStartPointRef.current = null;
              panStartOffsetRef.current = pan;
            }}
            onTouchCancel={() => {
              pinchStartDistanceRef.current = null;
              pinchStartZoomRef.current = zoom;
              panStartPointRef.current = null;
              panStartOffsetRef.current = pan;
            }}
          >
            <View style={s.viewerScroll}>
              <Image source={{ uri: selectedImage }} style={[s.viewerImage, { transform: [{ scale: zoom }, { translateX: pan.x }, { translateY: pan.y }] }]} resizeMode="contain" />
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showQcModal} transparent animationType="fade" onRequestClose={() => setShowQcModal(false)}>
        <View style={s.modalBackdrop}>
          <View style={s.modalContent}>
            <Text style={s.modalTitle}>QC DECISION</Text>
            <Text style={s.modalDesc}>Inspect garment for defects, stitching quality, and measurements.</Text>

            <TextInput
              style={s.qcInput}
              placeholder="Rejection reason *"
              placeholderTextColor={Colors.textMuted}
              value={qcReason}
              onChangeText={setQcReason}
              multiline
            />

            <View style={s.modalActions}>
              <TouchableOpacity
                style={[s.mBtn, s.mBtnReject, { width: '100%' }, !qcReason.trim() && s.mBtnDisabled]}
                onPress={() => {
                  if (!qcReason.trim()) return;
                  Alert.alert('Confirm QC Rejection', 'Reject this item and send it to rework?', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Reject', style: 'destructive', onPress: () => { void handleQc(false); } },
                  ]);
                }}
                disabled={!qcReason.trim() || actionLoading}
              >
                <Text style={s.mBtnText}>Reject</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={s.mCancel} onPress={() => setShowQcModal(false)}><Text style={s.mCancelText}>Cancel</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const Meta = ({ label, value, color }: any) => (
  <View style={s.metaCell}>
    <Text style={s.metaLabel}>{label}</Text>
    <Text style={[s.metaValue, color ? { color } : {}]}>{value}</Text>
  </View>
);

const shadow = Platform.select({
  ios: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8 },
  android: { elevation: 3 },
});

const s = StyleSheet.create({
  safe:          { flex: 1, backgroundColor: Colors.bg0 },
  centered:      { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.xl, paddingVertical: Spacing.lg, backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border },
  backBtn:       { paddingVertical: 4 },
  backText:      { ...Typography.lg, color: Colors.brand, fontWeight: '800' },
  headerRight:   { alignItems: 'flex-end', gap: 8 },
  scanChip:      { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.full },
  scanChipOn:    { backgroundColor: Colors.successDim },
  scanChipOff:   { backgroundColor: Colors.warningDim },
  scanChipOptional: { backgroundColor: Colors.infoDim },
  scanChipText:  { ...Typography.xs, fontWeight: '800' },
  scanChipTextOn:{ color: Colors.success },
  scanChipTextOff:{ color: Colors.warning },
  scanChipTextOptional:{ color: Colors.info },
  scroll:        { flex: 1 },
  heroWrapper:   { backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border },
  hero:          { width: '100%', height: 320 },
  thumbStrip:    { padding: Spacing.md, gap: 10, alignItems: 'center' },
  thumb:         { width: 76, height: 76, borderRadius: Radius.md, backgroundColor: Colors.bg2 },
  measureThumbWrap: { width: 76, height: 76, borderRadius: Radius.md, backgroundColor: Colors.brandDim, alignItems: 'center', justifyContent: 'center', padding: 8 },
  measureThumbText: { ...Typography.xs, color: Colors.brand, fontWeight: '900', textAlign: 'center' },
  infoSection:   { padding: Spacing.xl, backgroundColor: Colors.bg1, marginBottom: Spacing.lg, ...shadow },
  block:         { backgroundColor: Colors.bg0, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.border },
  blockTitle:    { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10, fontWeight: '800' },
  sizeRow:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: 6, gap: 16 },
  sizeLabel:     { ...Typography.base, color: Colors.textSecondary, fontWeight: '700' },
  sizeValue:     { ...Typography.lg, color: Colors.textPrimary, fontWeight: '900', flexShrink: 1, textAlign: 'right' },
  detailRow:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: 16, marginTop: 4 },
  detailLabel:   { ...Typography.sm, color: Colors.textMuted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  detailValue:   { ...Typography.base, color: Colors.textPrimary, fontWeight: '800', flexShrink: 1, textAlign: 'right' },
  actionStack:   { gap: 12, marginBottom: Spacing.lg },
  lockNote:      { ...Typography.sm, color: Colors.textMuted, marginBottom: Spacing.lg, lineHeight: 20, fontWeight: '600' },
  titleRow:      { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 },
  prodName:      { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900' },
  skuSize:       { ...Typography.base, color: Colors.textSecondary, marginTop: 6, fontWeight: '600' },
  stageBadge:    { paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radius.sm },
  stageText:     { ...Typography.sm, fontWeight: '900' },
  divider:       { height: 1, backgroundColor: Colors.border, marginVertical: 20 },
  scanWarning:   { backgroundColor: Colors.warningDim, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.warning + '33' },
  scanWarningTitle: { ...Typography.base, color: Colors.warning, fontWeight: '900' },
  scanWarningText:  { ...Typography.sm, color: Colors.textSecondary, marginTop: 6, lineHeight: 20 },
  scanAgainBtn:  { marginTop: 12, alignSelf: 'flex-start', backgroundColor: Colors.warning, paddingHorizontal: 14, paddingVertical: 10, borderRadius: Radius.md },
  scanAgainText: { color: Colors.white, fontWeight: '800' },
  cancelledCard: { backgroundColor: Colors.danger + '14', borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.danger + '55' },
  cancelledTitle: { ...Typography.lg, color: Colors.danger, fontWeight: '900' },
  cancelledText: { ...Typography.sm, color: Colors.textSecondary, marginTop: 8, lineHeight: 20 },
  cancelledActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  cancelledPrimaryBtn: { flex: 1, backgroundColor: Colors.brand, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  cancelledPrimaryText: { color: Colors.white, fontWeight: '900' },
  cancelledSecondaryBtn: { flex: 1, backgroundColor: Colors.bg2, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  cancelledSecondaryText: { color: Colors.textPrimary, fontWeight: '900' },
  scanHintBox:   { backgroundColor: Colors.infoDim, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.info + '30' },
  assignmentBanner: { backgroundColor: Colors.bg0, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.border },
  assignmentBannerTitle: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, fontWeight: '800' },
  assignmentBannerText: { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  assignmentBannerLock: { ...Typography.sm, color: Colors.warning, marginTop: 6, fontWeight: '700' },
  contactCard: { backgroundColor: Colors.bg0, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.border },
  contactLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, fontWeight: '800' },
  contactNumber: { ...Typography.xxl, color: Colors.textPrimary, fontWeight: '900' },
  callBtn: { marginTop: 10, backgroundColor: Colors.brandDim, borderRadius: Radius.md, paddingVertical: 12, alignItems: 'center' },
  callBtnDisabled: { opacity: 0.45 },
  callBtnText: { ...Typography.sm, color: Colors.brand, fontWeight: '800' },
  noteGrid: { flexDirection: 'row', gap: 12, marginBottom: 18 },
  noteCard: { flex: 1, backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.lg, borderWidth: 1, borderColor: Colors.border, ...shadow },
  noteLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, fontWeight: '800' },
  noteText: { ...Typography.sm, color: Colors.textPrimary, lineHeight: 20, fontWeight: '600' },
  qcSummaryCard: { backgroundColor: Colors.bg0, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.border, gap: 6 },
  qcSummaryLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '800' },
  qcSummaryValue: { ...Typography.lg, fontWeight: '900' },
  qcApproved: { color: Colors.success },
  qcRejected: { color: Colors.danger },
  qcSummaryMeta: { ...Typography.sm, color: Colors.textSecondary, fontWeight: '600' },
  qcSummaryReason: { ...Typography.sm, color: Colors.danger, fontWeight: '700', lineHeight: 20 },
  metaGrid:      { flexDirection: 'row', flexWrap: 'wrap', gap: 20 },
  metaCell:      { width: '45%' },
  metaLabel:     { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 },
  metaValue:     { ...Typography.lg, color: Colors.textPrimary, fontWeight: '700' },
  timelineCard:  { marginTop: Spacing.lg, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.lg, padding: Spacing.md, gap: 8 },
  timelineTitle: { ...Typography.sm, color: Colors.textPrimary, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1 },
  timelineSubtitle: { ...Typography.xs, color: Colors.textMuted, marginBottom: 2 },
  timelineRow:   { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  timelineDot:   { width: 10, height: 10, borderRadius: Radius.full, backgroundColor: Colors.brand, marginTop: 6 },
  timelineContent: { flex: 1, borderLeftWidth: 1, borderLeftColor: Colors.border, paddingLeft: 10, paddingBottom: 8 },
  timelineStage: { ...Typography.sm, color: Colors.textPrimary, fontWeight: '800' },
  timelineMeta:  { ...Typography.xs, color: Colors.textMuted, marginTop: 2 },
  timelineActor: { ...Typography.xs, color: Colors.info, marginTop: 2, fontWeight: '700' },
  actionSection: { padding: Spacing.xl, backgroundColor: Colors.bg1, marginBottom: Spacing.lg, ...shadow },
  sectionTitle:  { ...Typography.sm, color: Colors.textSecondary, fontWeight: '800', textTransform: 'uppercase', marginBottom: 12, letterSpacing: 1 },
  helperText:    { ...Typography.sm, color: Colors.textMuted, marginBottom: 16, lineHeight: 20 },
  actionBtn:     { backgroundColor: Colors.brand, paddingVertical: 16, borderRadius: Radius.lg, alignItems: 'center', marginBottom: 12 },
  actionBtnSecondary: { backgroundColor: Colors.info },
  actionBtnSuccess: { backgroundColor: Colors.success },
  actionBtnDanger: { backgroundColor: Colors.danger },
  actionBtnDisabled: { opacity: 0.45 },
  actionBtnText: { color: Colors.white, fontWeight: '900', ...Typography.lg },
  // Cancel-state button: secondary/outlined look so it never competes with Finish.
  cancelStateBtn: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: Colors.danger, paddingVertical: 14, borderRadius: Radius.lg, alignItems: 'center', marginTop: 4, marginBottom: 12 },
  cancelStateBtnText: { color: Colors.danger, fontWeight: '800', ...Typography.base },
  inventoryDecisionRow: { flexDirection: 'row', gap: 12 },
  inventoryDecisionBtn: { flex: 1, minWidth: 140 },
  assignmentMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  assignmentText: { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  assignmentBadge:{ ...Typography.xs, color: Colors.warning, fontWeight: '900', backgroundColor: Colors.warningDim, paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.full },
  roleStrip:     { gap: 8, paddingBottom: 12 },
  roleChip:      { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border },
  roleChipActive:{ backgroundColor: Colors.brand, borderColor: Colors.brand },
  roleChipText:  { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  roleChipTextActive:{ color: Colors.white },
  workerList:    { gap: 10, marginTop: 4 },
  workerCard:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: Colors.bg0, padding: 14, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border },
  workerName:    { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  workerRole:    { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  workerAssign:  { ...Typography.sm, color: Colors.brand, fontWeight: '900' },
  unassignBtn:   { marginTop: 14, backgroundColor: Colors.dangerDim, borderRadius: Radius.md, paddingVertical: 14, alignItems: 'center' },
  unassignText:  { color: Colors.danger, fontWeight: '900' },
  invOption:     { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.bg0, padding: 20, borderRadius: Radius.lg, marginBottom: 12, borderWidth: 1, borderColor: Colors.success + '40' },
  invTitle:      { ...Typography.base, color: Colors.success, fontWeight: '800' },
  invMeta:       { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  useBtn:        { color: Colors.success, fontWeight: '900', ...Typography.base },
  ignoreBtn:     { paddingVertical: 16, alignItems: 'center' },
  ignoreText:    { color: Colors.textMuted, ...Typography.base, fontWeight: '700' },
  qcInspectBtn:  { backgroundColor: Colors.info, paddingVertical: 16, borderRadius: Radius.lg, alignItems: 'center' },
  qcInspectText: { color: Colors.white, fontWeight: '900', ...Typography.lg },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: Spacing.xl },
  modalContent:  { backgroundColor: Colors.bg1, borderRadius: Radius.xl, padding: Spacing.xl, ...shadow },
  modalTitle:    { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900', textAlign: 'center' },
  modalDesc:     { ...Typography.base, color: Colors.textSecondary, textAlign: 'center', marginTop: 12, marginBottom: 24 },
  qcInput:       { backgroundColor: Colors.bg0, borderRadius: Radius.md, padding: 16, height: 100, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.border, marginBottom: 24, textAlignVertical: 'top' },
  modalActions:  { flexDirection: 'row', gap: 16 },
  mBtn:          { flex: 1, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center' },
  mBtnReject:    { backgroundColor: Colors.danger },
  mBtnApprove:   { backgroundColor: Colors.success },
  mBtnDisabled:  { opacity: 0.45 },
  mBtnText:      { color: Colors.white, fontWeight: '900', ...Typography.base },
  mCancel:       { marginTop: 20, alignItems: 'center', paddingVertical: 10 },
  mCancelText:   { color: Colors.textMuted, ...Typography.base, fontWeight: '700' },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)' },
  viewerHeader:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.md, gap: 8 },
  viewerActions:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  viewerBtn:      { backgroundColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 12, paddingVertical: 10, borderRadius: Radius.md },
  viewerBtnText:  { color: Colors.white, fontWeight: '800' },
  viewerZoom:     { color: Colors.white, fontWeight: '900' },
  viewerGestureArea: { flex: 1 },
  viewerScroll:   { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.xl },
  viewerImage:    { width: '100%', height: '100%' },
});
