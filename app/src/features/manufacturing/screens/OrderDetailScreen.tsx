import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator,
  Image, StyleSheet, Alert, RefreshControl, Platform, Modal, TextInput, Linking, KeyboardAvoidingView, BackHandler
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { apiClient } from '../../../api/client';
import { refreshActiveDatabase } from '../../../mock/mockBackend';
import { useAuthStore } from '../../../store/useAuthStore';
import { Colors, Spacing, Radius, Typography, STAGE_LABELS } from '../../../theme';
import type { Order, ManufacturingItem, InventoryMatch, StageTimestamp } from '../../../types';
import { prefetchItemsMedia } from '../../../utils/imageCache';
import { getPrimaryItemImage } from '../../../utils/itemMedia';
import { cancelledOrderMessage, isOrderCancelled } from '../../../utils/orderCancellation';

const timelineStamp = (entry: StageTimestamp) => entry.completedAt || entry.startedAt || '';

const formatTimeline = (entry: StageTimestamp) => {
  const started = entry.startedAt ? new Date(entry.startedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : null;
  const completed = entry.completedAt ? new Date(entry.completedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : null;
  if (started && completed) return `${started} to ${completed}`;
  return completed || started || 'Time unavailable';
};

const formatPhoneDisplay = (value: string) => {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return String(value || '').trim();
};

const toDialNumber = (value: string) => {
  return String(value || '').replace(/[^\d+]/g, '').trim();
};

const normalizeOrderLookupToken = (value: unknown) => String(value || '').trim().toUpperCase().replace(/\s+/g, '');

const resolveOrderFromList = (orders: Order[], lookup: string) => {
  const token = normalizeOrderLookupToken(lookup);
  if (!token) return null;

  const stripped = token.replace(/^#/, '');
  const idCandidates = new Set([token, stripped, stripped.startsWith('O-') ? stripped : `O-${stripped}`].filter(Boolean));
  const numberCandidates = new Set([token.replace(/^O-/, ''), stripped.replace(/^O-/, ''), stripped].filter(Boolean));

  return orders.find((order) => {
    const orderId = normalizeOrderLookupToken(order.id);
    const orderNumber = normalizeOrderLookupToken(order.orderNumber).replace(/^#/, '');
    return idCandidates.has(orderId) || numberCandidates.has(orderNumber);
  }) || null;
};

const getTimelineRows = (item: ManufacturingItem) => {
  return [...(item.stageTimeline || [])]
    .sort((a, b) => new Date(timelineStamp(a)).getTime() - new Date(timelineStamp(b)).getTime())
    .map((entry) => ({
      ...entry,
      label: STAGE_LABELS[entry.stage] || entry.stage,
      timeLabel: formatTimeline(entry),
      actor: entry.workerName
        || (entry.workerId && Number(entry.workerId) === Number(item.assignedWorkerId || 0) ? item.assignedWorkerName : '')
        || (entry.workerId ? `Worker #${entry.workerId}` : 'System'),
    }));
};

export const OrderDetailScreen = () => {
  const navigation = useNavigation<any>();
  const route      = useRoute<any>();
  const orderId    = String(route.params?.orderId || route.params?.id || '').trim();
  const { user } = useAuthStore();

  const [order, setOrder] = useState<Order | null>(null);
  const [inventoryMap, setInventoryMap] = useState<Record<string, InventoryMatch[]>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<ManufacturingItem | null>(null);
  const [editForm, setEditForm] = useState({
    size: '',
    productName: '',
    customerPhone: '',
    sharedInstructions: '',
  });

  const fetchOrder = useCallback(async () => {
    if (!orderId) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      let nextOrder: Order | null = null;

      try {
        const res = await apiClient.get<any>(`/orders/${orderId}`);
        nextOrder = res.data?.order || res.data;
      } catch {
        const ordersRes = await apiClient.get<any>('/orders').catch(() => ({ data: [] }));
        nextOrder = resolveOrderFromList(ordersRes.data?.orders || ordersRes.data || [], orderId);
      }

      if (!nextOrder) {
        throw new Error('Order not found');
      }

      setOrder(nextOrder);
      void prefetchItemsMedia(nextOrder.items || []);
      // Inventory matches are only consumed by the manager-only "prepaid route" UI (canEditItemDetails).
      // In the worker app that flag is always false, so the per-item /inventory calls below were pure
      // wasted latency — one extra round-trip per item on every order open. Skip them unless needed.
      if (canEditItemDetails) {
        const inventoryEntries = await Promise.all((nextOrder.items || []).map(async (item) => {
          const invRes = await apiClient.get<InventoryMatch[]>(`/inventory`, { params: { sku: item.childSku || item.sku, size: item.size } }).catch(() => ({ data: [] as InventoryMatch[] }));
          return [item.id, invRes.data || []] as const;
        }));
        setInventoryMap(Object.fromEntries(inventoryEntries));
      }
    } catch {
      Alert.alert('Error', 'Could not load order details.');
      navigation.goBack();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orderId, navigation]);

  useEffect(() => {
    if (!orderId) {
      Alert.alert('Invalid order', 'Order details could not be opened. Please scan again.');
      navigation.goBack();
      return;
    }
    fetchOrder();
  }, [fetchOrder, navigation, orderId]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshActiveDatabase({ force: true }).catch(() => undefined); // pull-to-refresh = always fresh
    await fetchOrder();
  };

  // Single source of truth for leaving this screen. Close the edit modal first if open, otherwise
  // pop back to the queue (with an explicit DashboardRoot fallback so the user can always get home).
  const leaveScreen = useCallback(() => {
    if (editingItem) { setEditingItem(null); return true; }
    if (navigation.canGoBack?.()) {
      navigation.goBack();
    } else {
      navigation.navigate('DashboardRoot');
    }
    return true;
  }, [navigation, editingItem]);

  // Android hardware back button — guarantees the screen never feels "locked".
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', leaveScreen);
      return () => sub.remove();
    }, [leaveScreen])
  );

  const canEditItemDetails = false;

  const openEditItem = (item: ManufacturingItem) => {
    setEditingItem(item);
    setEditForm({
      size: item.size || '',
      productName: item.productName || '',
      customerPhone: item.customerPhone || '',
      sharedInstructions: item.sharedInstructions || '',
  });
};

const formatOrderDate = (value?: string) => {
  if (!value) return 'N/A';
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return 'N/A';
  return stamp.toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
};

  const handleSaveItem = async () => {
    if (!editingItem) return;
    setActionLoading(editingItem.id);
    try {
      await apiClient.post(`/items/${editingItem.id}/update`, {
        size: editForm.size,
        productName: editForm.productName,
        customerPhone: editForm.customerPhone,
        sharedInstructions: editForm.sharedInstructions,
        actorRole: user?.role,
      });
      setEditingItem(null);
      await fetchOrder();
    } catch (error: any) {
      Alert.alert('Update failed', error?.response?.data?.message || 'Could not save item changes.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleRouteItem = async (item: ManufacturingItem) => {
    if (isOrderCancelled(order)) {
      Alert.alert('Order cancelled', cancelledOrderMessage(order));
      return;
    }
    setActionLoading(item.id);
    try {
      const matches = inventoryMap[item.id] || [];
      const useInventory = matches.length > 0 || item.inventoryAvailable;
      await apiClient.post(`/items/${item.id}/inventory-decision`, {
        useInventory,
        inventoryId: matches[0]?.id,
        actorRole: user?.role,
        scanBarcode: item.barcode,
      });
      await fetchOrder();
    } catch (error: any) {
      Alert.alert('Action failed', error?.response?.data?.message || 'Could not route item.');
    } finally {
      setActionLoading(null);
    }
  };

  const callCustomer = () => {
    const dialNumber = toDialNumber(order?.phone || '');
    if (!dialNumber) {
      Alert.alert('No phone', 'Customer phone number is not available for this order.');
      return;
    }
    Linking.openURL(`tel:${dialNumber}`).catch(() => Alert.alert('Call failed', 'Could not open the dialer.'));
  };

  // ---- Section 14 PDF: Shipping Actions ----
  const handleGenerateLabel = () => {
    if (isOrderCancelled(order)) {
      Alert.alert('Order cancelled', cancelledOrderMessage(order));
      return;
    }
    Alert.alert('Generate Label', 'Create AWB and update all ready items to shipped?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Generate',
        onPress: async () => {
          if (!order) return;
          setActionLoading('shipping');
          try {
            const response = await apiClient.post<any>(`/orders/${order.id}/ship-label`, {
              shippingMethod: order.shippingMethod || 'Shiprocket',
              workerId: user?.id,
              workerName: user?.name,
              actorRole: user?.role,
            });
            const updatedOrder = response.data?.order || response.data;
            setOrder(updatedOrder);
            Alert.alert('Success', `AWB created: ${updatedOrder.awbNumber || 'Generated'} (${updatedOrder.shippingMethod || 'Shiprocket'})`);
            await fetchOrder();
          } catch (error: any) {
            Alert.alert('Shipping failed', error?.response?.data?.message || 'Could not generate shipping label.');
          } finally {
            setActionLoading(null);
          }
        },
      },
    ]);
  };

  const handleMarkDelivered = async () => {
    if (!order) return;
    if (isOrderCancelled(order)) {
      Alert.alert('Order cancelled', cancelledOrderMessage(order));
      return;
    }
    setActionLoading('deliver');
    try {
      const response = await apiClient.post<any>(`/orders/${order.id}/deliver`, {
        workerId: user?.id,
        workerName: user?.name,
        actorRole: user?.role,
      });
      setOrder(response.data?.order || response.data);
      await fetchOrder();
      Alert.alert('Delivered', 'Order marked as delivered.');
    } catch (error: any) {
      Alert.alert('Update failed', error?.response?.data?.message || 'Could not mark this order as delivered.');
    } finally {
      setActionLoading(null);
    }
  };

  if (loading || !order) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}><ActivityIndicator color={Colors.brand} size="large" /></View>
      </SafeAreaView>
    );
  }

  // Section 13: Order Readiness Logic
  const allItemsReady = order.items && order.items.length > 0 && order.items.every(i => 
    i.currentStage === 'readyForShipping' || i.currentStage === 'shipped'
  );
  const orderCancelled = isOrderCancelled(order);

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity onPress={leaveScreen} style={s.backBtn} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Text style={s.backText}>←  Order {order.orderNumber}</Text>
        </TouchableOpacity>
        <View style={[s.statusChip, { backgroundColor: order.status === 'inManufacturing' ? Colors.infoDim : Colors.successDim }]}>
          <Text style={[s.statusText, { color: order.status === 'inManufacturing' ? Colors.info : Colors.success }]}>
            {order.status.toUpperCase()}
          </Text>
        </View>
      </View>

      <ScrollView 
        style={s.scroll} 
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
        showsVerticalScrollIndicator={false}
      >
        <View style={s.card}>
          <Text style={s.sectionTitle}>Order Summary</Text>
          <View style={s.customerRow}>
            <View style={s.infoBlock}>
              <Text style={s.label}>Order Number</Text>
              <Text style={s.value}>{order.orderNumber}</Text>
            </View>
            <View style={s.infoBlock}>
              <Text style={s.label}>Order Date</Text>
              <Text style={s.value}>{formatOrderDate(order.createdAt)}</Text>
            </View>
          </View>
          <View style={s.customerRow}>
            <View style={s.infoBlock}>
              <Text style={s.label}>Payment</Text>
              <Text style={s.value}>{order.paymentType.toUpperCase()}</Text>
            </View>
            <View style={s.infoBlock}>
              <Text style={s.label}>Status</Text>
              <Text style={s.value}>{order.status}</Text>
            </View>
          </View>
        </View>

        {orderCancelled ? (
          <View style={s.cancelledCard}>
            <Text style={s.cancelledTitle}>Order cancelled</Text>
            <Text style={s.cancelledText}>{cancelledOrderMessage(order)}</Text>
            <View style={s.cancelledActions}>
              <TouchableOpacity style={s.cancelledSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                <Text style={s.cancelledSecondaryText}>Back to queue</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.cancelledPrimaryBtn} onPress={() => navigation.replace('ScannerScreen')}>
                <Text style={s.cancelledPrimaryText}>Scan another</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* Section 3.1: Customer Info */}
        <View style={s.card}>
          <Text style={s.sectionTitle}>Customer & Payment</Text>
          <View style={s.customerRow}>
            <View style={s.infoBlock}>
              <Text style={s.label}>Customer Name</Text>
              <Text style={s.value}>{order.customer}</Text>
            </View>
            <View style={s.infoBlock}>
              <Text style={s.label}>Payment Type</Text>
              <Text style={[s.value, { color: order.paymentType === 'cod' ? Colors.warning : Colors.success }]}>
                {order.paymentType.toUpperCase()}
              </Text>
            </View>
          </View>
          <View style={s.callCard}>
          </View>
        </View>

        <View style={s.noteRow}>
          <View style={s.noteCard}>
            <Text style={s.noteLabel}>Order Note</Text>
            <Text style={s.noteValue}>{order.customerNote || order.orderNotes || 'No order note provided.'}</Text>
          </View>
          <View style={s.noteCard}>
            <Text style={s.noteLabel}>Item Note</Text>
            <Text style={s.noteValue}>{order.adminNote || 'No item note provided.'}</Text>
          </View>
        </View>

        {/* Section 14: Shipping Controls */}
        {allItemsReady && order.status !== 'delivered' && (
          <View style={[s.card, s.shippingCard]}>
            <Text style={s.shippingTitle}>Ready for Shipping</Text>
            <Text style={s.shippingText}>All items have cleared QC and are packed. Generate label, then mark delivered after dispatch completion.</Text>
            <Text style={s.shippingMeta}>Carrier: {order.shippingMethod || 'Not set'} · AWB: {order.awbNumber || 'Pending'}</Text>
            <View style={s.shippingActionsRow}>
              <TouchableOpacity
                style={s.shippingBtn}
                onPress={handleGenerateLabel}
                disabled={!!actionLoading || order.status === 'shipped'}
              >
                {actionLoading === 'shipping' ? <ActivityIndicator color={Colors.white} /> : <Text style={s.shippingBtnText}>Generate Shipping Label</Text>}
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.shippingBtn, s.shippingBtnSecondary]}
                onPress={handleMarkDelivered}
                disabled={!!actionLoading || order.status !== 'shipped'}
              >
                {actionLoading === 'deliver' ? <ActivityIndicator color={Colors.white} /> : <Text style={s.shippingBtnText}>Mark Delivered</Text>}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Section 5: Order Items */}
        <View style={s.itemsHeader}>
          <Text style={s.sectionTitle}>Garments ({order.items?.length || 0})</Text>
        </View>

        {order.items?.map((item: ManufacturingItem) => {
          const primaryImage = getPrimaryItemImage(item);
          return (
            <View key={item.id} style={s.itemRow}>
              <TouchableOpacity
                style={s.itemMain}
                onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id })}
                activeOpacity={0.8}
              >
                <View style={s.itemThumbWrapper}>
                  {primaryImage ? (
                    <Image source={{ uri: primaryImage }} style={s.itemThumb} />
                  ) : (
                    <View style={[s.itemThumb, s.itemThumbEmpty]} />
                  )}
                </View>
                <View style={s.itemInfo}>
                  <Text style={s.itemName}>{item.productName}</Text>
                  <Text style={s.itemMeta}>{item.displaySku || item.sku} · Size {item.size}{item.bundleLabel ? ` · Piece ${item.bundleLabel}` : ''}</Text>
                  <Text style={s.itemMeta}>{item.assignedWorkerName ? `Assigned: ${item.assignedWorkerName}` : 'Unassigned'}</Text>
                  {(item.orderNotes || item.customerNote || item.adminNote || item.sharedInstructions) ? (
                    <View style={s.itemNotesWrap}>
                      <Text style={s.sharedInstructions} numberOfLines={2}>Order: {item.orderNotes || item.customerNote || 'No note'}</Text>
                      <Text style={s.sharedInstructions} numberOfLines={2}>Item: {item.adminNote || item.sharedInstructions || 'No note'}</Text>
                    </View>
                  ) : null}
                  <View style={s.itemStageRow}>
                    <View style={[s.itemStageBadge, (Colors.stages as any)[item.currentStage] ? { backgroundColor: (Colors.stages as any)[item.currentStage].bg } : {}]}>
                      <Text style={[s.itemStageText, (Colors.stages as any)[item.currentStage] ? { color: (Colors.stages as any)[item.currentStage].text } : {}]}>
                        {STAGE_LABELS[item.currentStage] || item.currentStage}
                      </Text>
                    </View>
                    {item.priority === 'urgent' && <Text style={s.urgentTag}>URGENT</Text>}
                  </View>
                  <View style={s.historyWrap}>
                    <Text style={s.historyTitle}>Status History</Text>
                    {getTimelineRows(item).map((entry, index) => (
                      <View key={`${item.id}-${entry.stage}-${index}`} style={s.historyRow}>
                        <Text style={s.historyStage}>{entry.label}</Text>
                        <Text style={s.historyText}>{entry.timeLabel}</Text>
                        <Text style={s.historyActor}>{entry.actor}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              </TouchableOpacity>

              {canEditItemDetails && order.paymentType === 'prepaid' && (
                <View style={s.managerActions}>
                  <TouchableOpacity style={[s.managerBtn, s.managerEditBtn]} onPress={() => openEditItem(item)} disabled={actionLoading === item.id}>
                    <Text style={s.managerEditText}>Edit Size / Info</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.managerBtn, s.managerRouteBtn]} onPress={() => handleRouteItem(item)} disabled={actionLoading === item.id}>
                    {actionLoading === item.id ? <ActivityIndicator color={Colors.white} /> : <Text style={s.managerRouteText}>{(inventoryMap[item.id] || []).length > 0 || item.inventoryAvailable ? 'Push to QC' : 'Push to Cutting'}</Text>}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })}

        <View style={{ height: 40 }} />
      </ScrollView>

      <Modal visible={!!editingItem} transparent animationType="slide" onRequestClose={() => setEditingItem(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.modalBackdrop}>
          <View style={s.modalContent}>
            <Text style={s.modalTitle}>Edit Item</Text>
            <Text style={s.modalLabel}>Size</Text>
            <TextInput style={s.modalInput} value={editForm.size} onChangeText={(text) => setEditForm(current => ({ ...current, size: text }))} />
            <Text style={s.modalLabel}>Item Name</Text>
            <TextInput style={s.modalInput} value={editForm.productName} onChangeText={(text) => setEditForm(current => ({ ...current, productName: text }))} />

            <Text style={s.modalLabel}>Shared Instructions</Text>
            <TextInput
              style={[s.modalInput, s.modalTextArea]}
              value={editForm.sharedInstructions}
              onChangeText={(text) => setEditForm(current => ({ ...current, sharedInstructions: text }))}
              multiline
            />
            <View style={s.modalActions}>
              <TouchableOpacity style={[s.modalBtn, s.modalCancelBtn]} onPress={() => setEditingItem(null)}>
                <Text style={s.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modalBtn, s.modalSaveBtn]} onPress={handleSaveItem} disabled={actionLoading === editingItem?.id}>
                {actionLoading === editingItem?.id ? <ActivityIndicator color={Colors.white} /> : <Text style={s.modalSaveText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
};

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
  statusChip:    { paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.sm },
  statusText:    { ...Typography.xs, fontWeight: '800' },

  scroll:        { flex: 1 },
  content:       { padding: Spacing.xl },
  card:          { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.xl, marginBottom: Spacing.xl, ...shadow },
  sectionTitle:  { ...Typography.lg, color: Colors.textPrimary, fontWeight: '800', marginBottom: 16 },
  customerRow:   { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  infoBlock:     { flex: 1, marginBottom: 8 },
  label:         { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 },
  value:         { ...Typography.base, color: Colors.textPrimary, fontWeight: '700' },
  noteRow:       { flexDirection: 'row', gap: 12, marginBottom: 16 },
  noteCard:      { flex: 1, backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.lg, borderWidth: 1, borderColor: Colors.border, ...shadow },
  noteLabel:     { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6, fontWeight: '800' },
  noteValue:     { ...Typography.sm, color: Colors.textPrimary, fontWeight: '600', lineHeight: 20 },

  shippingCard:  { backgroundColor: Colors.successDim, borderWidth: 1, borderColor: Colors.success + '30' },
  shippingTitle: { ...Typography.xl, color: Colors.success, fontWeight: '800', marginBottom: 8 },
  shippingText:  { ...Typography.sm, color: Colors.textSecondary, marginBottom: 20 },
  shippingMeta:  { ...Typography.xs, color: Colors.textMuted, fontWeight: '700', marginBottom: 12 },
  shippingActionsRow: { gap: 10 },
  shippingBtn:   { backgroundColor: Colors.success, borderRadius: Radius.md, paddingVertical: 14, alignItems: 'center' },
  shippingBtnSecondary: { backgroundColor: Colors.info },
  shippingBtnText: { ...Typography.base, color: Colors.white, fontWeight: '800' },

  itemsHeader:   { marginBottom: 12 },
  itemRow:       { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.md, marginBottom: 12, ...shadow },
  itemMain:      { flexDirection: 'row', alignItems: 'center', width: '100%' },
  itemThumbWrapper: { shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  itemThumb:     { width: 70, height: 70, borderRadius: Radius.md, marginRight: 16 },
  itemThumbEmpty:{ backgroundColor: Colors.bg2 },
  itemInfo:      { flex: 1 },
  itemName:      { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  itemMeta:      { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  itemNotesWrap: { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.border },
  sharedInstructions: { ...Typography.xs, color: Colors.info, marginTop: 6, fontWeight: '700' },
  itemStageRow:  { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 8 },
  itemStageBadge:{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm },
  itemStageText: { ...Typography.xs, fontWeight: '800' },
  urgentTag:     { ...Typography.xs, color: Colors.danger, fontWeight: '800' },
  historyWrap:   { marginTop: 10, borderTopWidth: 1, borderTopColor: Colors.border, paddingTop: 8, gap: 6 },
  historyTitle:  { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '700' },
  historyRow:    { backgroundColor: Colors.bg0, borderRadius: Radius.sm, padding: 8 },
  historyStage:  { ...Typography.xs, color: Colors.textPrimary, fontWeight: '800' },
  historyText:   { ...Typography.xs, color: Colors.textMuted, marginTop: 2 },
  historyActor:  { ...Typography.xs, color: Colors.info, marginTop: 2, fontWeight: '700' },
  chevron:       { ...Typography.xl, color: Colors.textDisabled, marginLeft: 10 },
  managerActions:{ width: '100%', marginTop: 14, flexDirection: 'row', gap: 10 },
  managerBtn:    { flex: 1, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  managerEditBtn:{ backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border },
  managerRouteBtn:{ backgroundColor: Colors.brand },
  managerEditText:{ ...Typography.xs, color: Colors.textPrimary, fontWeight: '800' },
  managerRouteText:{ ...Typography.xs, color: Colors.white, fontWeight: '800' },
  callCard:      { marginTop: 14, borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.lg, backgroundColor: Colors.bg0, padding: Spacing.md },
  callLabel:     { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '800' },
  callNumber:    { ...Typography.xxl, color: Colors.textPrimary, fontWeight: '900', marginTop: 6 },
  callBtn:       { marginTop: 10, backgroundColor: Colors.brandDim, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  callBtnText:   { ...Typography.sm, color: Colors.brand, fontWeight: '800' },
  cancelledCard: { backgroundColor: Colors.danger + '14', borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.xl, borderWidth: 1, borderColor: Colors.danger + '55', ...shadow },
  cancelledTitle: { ...Typography.lg, color: Colors.danger, fontWeight: '900' },
  cancelledText: { ...Typography.sm, color: Colors.textSecondary, marginTop: 8, lineHeight: 20 },
  cancelledActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  cancelledPrimaryBtn: { flex: 1, backgroundColor: Colors.brand, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  cancelledPrimaryText: { color: Colors.white, fontWeight: '900' },
  cancelledSecondaryBtn: { flex: 1, backgroundColor: Colors.bg2, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  cancelledSecondaryText: { color: Colors.textPrimary, fontWeight: '900' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: Spacing.xl },
  modalContent:  { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.xl, ...shadow },
  modalTitle:    { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900', marginBottom: 16 },
  modalLabel:    { ...Typography.xs, color: Colors.textMuted, fontWeight: '700', marginTop: 10, marginBottom: 6, textTransform: 'uppercase' },
  modalInput:    { backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, padding: 12, color: Colors.textPrimary },
  modalTextArea: { minHeight: 100, textAlignVertical: 'top' },
  modalActions:  { flexDirection: 'row', gap: 12, marginTop: 16 },
  modalBtn:      { flex: 1, borderRadius: Radius.md, paddingVertical: 14, alignItems: 'center' },
  modalCancelBtn:{ backgroundColor: Colors.bg2 },
  modalSaveBtn:  { backgroundColor: Colors.brand },
  modalCancelText:{ color: Colors.textPrimary, fontWeight: '800' },
  modalSaveText: { color: Colors.white, fontWeight: '800' },
});
