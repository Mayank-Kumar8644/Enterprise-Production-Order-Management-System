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

const ASSIGNABLE_ROLES_BY_STAGE: Record<string, Array<'cutting' | 'tailor' | 'handwork' | 'qc'>> = {
  readyForCutting: ['cutting'],
  inCutting: ['cutting'],
  readyForStitching: ['tailor'],
  inStitching: ['tailor'],
  readyForRework: ['tailor'],
  inRework: ['tailor'],
  rework: ['tailor'],
  readyForHandwork: ['handwork'],
  inHandwork: ['handwork'],
  readyForQc: ['qc'],
  inQualityCheck: ['qc'],
  inPackaging: [],
  readyForShipping: [],
};

type ActionButton = {
  label: string;
  kind: 'transition' | 'unassign' | 'qcStart' | 'qcApprove' | 'qcReject';
  nextStage?: string;
  requiresConfirm?: boolean;
};

const WORKER_ACTIONS: Record<string, Record<string, ActionButton[]>> = {
  cutting: {
    readyForCutting: [
      { label: 'Start Cutting', kind: 'transition', nextStage: 'inCutting' },
      { label: 'Unassign', kind: 'unassign' },
    ],
    inCutting: [
      { label: 'Send to Stitching', kind: 'transition', nextStage: 'readyForStitching', requiresConfirm: true },
      { label: 'Unassign', kind: 'unassign' },
    ],
  },
  tailor: {
    readyForStitching: [
      { label: 'Start Stitching', kind: 'transition', nextStage: 'inStitching' },
      { label: 'Unassign', kind: 'unassign' },
    ],
    inStitching: [
      { label: 'Send to Handwork', kind: 'transition', nextStage: 'readyForHandwork', requiresConfirm: true },
      { label: 'Send to QC', kind: 'transition', nextStage: 'readyForQc', requiresConfirm: true },
    ],
    // readyForRework & rework: auto-started on scan/load — no manual button needed.
    readyForRework: [],
    inRework: [
      { label: 'Rework Done → Send to QC', kind: 'transition', nextStage: 'readyForQc', requiresConfirm: true },
    ],
    rework: [],
  },
  handwork: {
    readyForHandwork: [
      { label: 'Start Handwork', kind: 'transition', nextStage: 'inHandwork' },
      { label: 'Unassign', kind: 'unassign' },
    ],
    inHandwork: [
      { label: 'Send to QC', kind: 'transition', nextStage: 'readyForQc', requiresConfirm: true },
      { label: 'Unassign', kind: 'unassign' },
    ],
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
      stageLabel: STAGE_LABELS[entry.stage] || entry.stage,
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
  const pinchStartDistanceRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const panStartPointRef = useRef<{ x: number; y: number } | null>(null);
  const panStartOffsetRef = useRef({ x: 0, y: 0 });
  const [workerFilter, setWorkerFilter] = useState<'all' | 'admin' | 'manager' | 'cutting' | 'tailor' | 'handwork' | 'qc'>('all');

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
      const activeAssigned = user?.id
        ? assignedList.find((entry: ManufacturingItem) => {
            const stage = resolveEffectiveStage(entry);
            const isActiveState = ['inCutting', 'inStitching', 'inHandwork', 'inPackaging', 'inRework'].includes(stage);
            return entry.id !== nextItem?.id && isActiveState;
          }) || null
        : null;
      setActiveAssignedItem(activeAssigned);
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
  const busyWithAnotherItem = !!activeAssignedItem && activeAssignedItem.id !== item?.id;
  const orderCancelled = isOrderCancelled(item);
  const canAct = !!item && !orderCancelled && !assignedToAnother && !busyWithAnotherItem;
  const itemStage = resolveDisplayStage(item);
  
  const orderConfirmed = !orderCancelled && item?.orderStatus !== 'pendingConfirmation';
  const qcReady = itemStage === 'readyForQc' || itemStage === 'inQualityCheck';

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
  const assignableRoles = ASSIGNABLE_ROLES_BY_STAGE[itemStage || ''] || [];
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
        setItem(res.data?.item || res.data);
        setActionLoading(false);
        Alert.alert('Success', `Item moved to ${STAGE_LABELS[nextStage] || nextStage}`);
        void fetchData();
      } catch (err: any) {
        setActionLoading(false);
        // On a network/timeout error the write may actually have landed server-side (slow Wi-Fi
        // ack). Re-check before alarming the worker: if the item already advanced to the target
        // stage, it succeeded — show success instead of a scary error that makes them retry (and
        // then hit a confusing "action blocked" from the forward-only guard).
        if (!err.response) {
          try {
            const check = await apiClient.get<any>(`/items/${itemId}`);
            const latest = check.data?.item || check.data;
            if (latest && resolveEffectiveStage(latest) === nextStage) {
              setItem(latest);
              Alert.alert('Success', `Item moved to ${STAGE_LABELS[nextStage] || nextStage}`);
              return;
            }
          } catch {
            // still offline — fall through to the network-issue message below
          }
        }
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
        Alert.alert(approved ? 'Approved' : 'Rejected', approved ? 'QC completed.' : 'Sent to rework queue.');
        void fetchData();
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
        <View style={s.heroWrapper}>
          <TouchableOpacity activeOpacity={0.85} onPress={() => openImage(primaryImage)}>
            <Image source={{ uri: primaryImage }} style={s.hero} />
          </TouchableOpacity>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.thumbStrip}>
            {images.map(uri => (
              <TouchableOpacity key={uri} onPress={() => openImage(uri)}>
                <Image source={{ uri }} style={s.thumb} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={s.infoSection}>
          <View style={s.titleRow}>
            <View style={{ flex: 1, marginRight: 16 }}>
              <Text style={s.prodName}>{item.productName}</Text>
              <Text style={s.skuSize}>Order: {item.orderNumber}</Text>
              <Text style={s.skuSize}>{formatDualSku(item.displaySku || item.sku)} · Size {item.size} · Qty {item.quantity}</Text>
            </View>
            <View style={[s.stageBadge, { backgroundColor: (Colors.stages as any)[itemStage]?.bg || Colors.bg2 }]}> 
              <Text style={[s.stageText, { color: (Colors.stages as any)[itemStage]?.text || Colors.textSecondary }]}> {STAGE_LABELS[itemStage as any] || itemStage}</Text>
            </View>
          </View>

          <View style={s.divider} />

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

          {busyWithAnotherItem && orderConfirmed && (
            <View style={s.scanWarning}>
              <Text style={s.scanWarningTitle}>Finish assigned item first</Text>
              <Text style={s.scanWarningText}>
                Actions are locked because {activeAssignedItem?.orderNumber || 'another item'} is already assigned to you.
              </Text>
            </View>
          )}

          <View style={s.assignmentBanner}>
            <Text style={s.assignmentBannerTitle}>Assignment</Text>
            <Text style={s.assignmentBannerText}>{assignmentLabel}</Text>
            {assignedToAnother && <Text style={s.assignmentBannerLock}>Another worker owns this item</Text>}
          </View>



          <View style={s.noteGrid}>
            <View style={s.noteCard}>
              <Text style={s.noteLabel}>Order Note</Text>
              <Text style={s.noteText}>{item.orderNotes || orderNote || item.customerNote || 'No order note provided.'}</Text>
            </View>
            <View style={s.noteCard}>
              <Text style={s.noteLabel}>Item Note</Text>
              <Text style={s.noteText}>{item.adminNote || 'No item note provided.'}</Text>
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

          <View style={s.metaGrid}>
            <Meta label="Customer" value={item.customer || '—'} />
            <Meta label="Order Date" value={new Date(item.createdAt).toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} />
            <Meta label="Priority" value={String(item.priority || 'medium').toUpperCase()} color={(Colors.priority as any)[item.priority || 'medium']} />
            <Meta label="Handwork" value={item.handworkRequired ? 'REQUIRED' : 'NO'} />
          </View>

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
        </View>

        {canManageAssignment && (
          <View style={s.actionSection}>
            <Text style={s.sectionTitle}>Assignment</Text>
            <Text style={s.helperText}>Assign only after scanning the item. Unassign first if someone else is holding it.</Text>
            {assignableRoles.length === 0 ? (
              <Text style={s.helperText}>No worker assignment is allowed at this stage.</Text>
            ) : null}
            <View style={s.assignmentMeta}>
              <Text style={s.assignmentText}>Current: {item.assignedWorkerName || 'Unassigned'}</Text>
              {item.assignedWorkerId && <Text style={s.assignmentBadge}>Locked</Text>}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.roleStrip}>
              {(['all', 'cutting', 'tailor', 'handwork', 'qc'] as const).map(role => (
                <TouchableOpacity key={role} style={[s.roleChip, workerFilter === role && s.roleChipActive]} onPress={() => setWorkerFilter(role)}>
                  <Text style={[s.roleChipText, workerFilter === role && s.roleChipTextActive]}>{role === 'all' ? 'All' : ROLE_LABELS[role] || role}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={s.workerList}>
              {assignedToAnother ? (
                <Text style={s.helperText}>This item is already assigned. Unassign it first before selecting another worker.</Text>
              ) : availableWorkers.length === 0 ? (
                <Text style={s.helperText}>No compatible workers for this stage.</Text>
              ) : availableWorkers.map(w => (
                <TouchableOpacity
                  key={w.id}
                  style={s.workerCard}
                  onPress={() => handleAssign(w)}
                  onLongPress={() => Linking.openURL(`tel:${w.phone}`).catch(() => Alert.alert('Call failed', 'Could not open the dialer.'))}
                  disabled={actionLoading || !canAssignWorkers}
                >
                  <View>
                    <Text style={s.workerName}>{item.assignedWorkerId === w.id ? `Assigned: ${w.name}` : w.name}</Text>
                    <Text style={s.workerRole}>{ROLE_LABELS[w.role] || w.role} · {w.phone}</Text>
                    <Text style={s.workerRole}>Active {w.activeItems} · Done {w.completedToday}</Text>
                  </View>
                  <Text style={s.workerAssign}>{item.assignedWorkerId === w.id ? 'Assigned' : 'Assign (hold to call)'}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {canUnassign && item.assignedWorkerId && (
              <TouchableOpacity style={s.unassignBtn} onPress={handleUnassign} disabled={actionLoading}>
                <Text style={s.unassignText}>Unassign Item</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {canReviewInventoryDecision && (
          <View style={s.actionSection}>
            <Text style={s.sectionTitle}>Inventory Decision</Text>
            <Text style={s.helperText}>Mark this individual item as inventory or non-inventory.</Text>
            <View style={s.inventoryDecisionRow}>
              <TouchableOpacity
                style={[s.actionBtn, s.inventoryDecisionBtn, s.actionBtnSuccess, !canAct && s.actionBtnDisabled]}
                onPress={() => handleInventoryUse(true)}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>In Inventory</Text>}
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.actionBtn, s.inventoryDecisionBtn, s.actionBtnDanger, !canAct && s.actionBtnDisabled]}
                onPress={() => handleInventoryUse(false)}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>Not In Inventory</Text>}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {(orderConfirmed || qcReady) && (
        <View style={s.actionSection}>
          <Text style={s.sectionTitle}>Status Update</Text>
          {actions.length === 0 ? (
            <Text style={s.helperText}>No workflow action available for your role and current stage.</Text>
          ) : assignedToAnother ? (
            <Text style={s.helperText}>This item is assigned to another worker, so actions are locked.</Text>
          ) : actions.map((a, i) => (
            'kind' in a && a.kind === 'unassign' ? (
              canUnassign ? (
              <TouchableOpacity
                key={i}
                style={[s.actionBtn, s.actionBtnSecondary, !canAct && s.actionBtnDisabled]}
                onPress={handleUnassign}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
              </TouchableOpacity>
              ) : null
            ) : 'kind' in a && a.kind === 'qcApprove' ? (
              <TouchableOpacity
                key={i}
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
            ) : 'kind' in a && a.kind === 'qcReject' ? (
              <TouchableOpacity
                key={i}
                style={[s.actionBtn, s.actionBtnDanger, !canAct && s.actionBtnDisabled]}
                onPress={() => {
                  setQcReason('');
                  setShowQcModal(true);
                }}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                key={i}
                style={[s.actionBtn, !canAct && s.actionBtnDisabled]}
                onPress={() => handleAction(a.nextStage || '', a.label)}
                disabled={actionLoading || !canAct}
              >
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.actionBtnText}>{a.label}</Text>}
              </TouchableOpacity>
            )
          ))}
        </View>
        )}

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
