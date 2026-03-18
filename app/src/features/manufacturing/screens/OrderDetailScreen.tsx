import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator,
  Image, StyleSheet, Alert, RefreshControl, Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { apiClient } from '../../../api/client';
import { Colors, Spacing, Radius, Typography, STAGE_LABELS } from '../../../theme';
import type { Order, ManufacturingItem } from '../../../types';

export const OrderDetailScreen = () => {
  const navigation = useNavigation<any>();
  const route      = useRoute<any>();
  const orderId    = route.params?.orderId;

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchOrder = useCallback(async () => {
    try {
      const res = await apiClient.get<Order>(`/orders/${orderId}`);
      setOrder(res.data);
    } catch {
      Alert.alert('Error', 'Could not load order details.');
      navigation.goBack();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orderId]);

  useEffect(() => { fetchOrder(); }, [fetchOrder]);

  const onRefresh = () => { setRefreshing(true); fetchOrder(); };

  // ---- Section 14 PDF: Shipping Actions ----
  const handleGenerateLabel = () => {
    Alert.alert('Generate Label', 'Create AWB and Shipping Label via Shiprocket?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Generate', onPress: async () => {
        setActionLoading(true);
        // Mock shipping API call
        setTimeout(() => {
          setActionLoading(false);
          Alert.alert('Success', 'AWB Created: SR-55291. Label sent to printer.');
          fetchOrder();
        }, 1500);
      }}
    ]);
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
    i.currentStage === 'readyForShipping' || i.currentStage === 'shipped' || i.currentStage === 'readyForPackaging'
  );

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn}>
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
          <View style={s.infoBlock}>
            <Text style={s.label}>Shipping Address</Text>
            <Text style={s.value}>{order.address}, {order.pincode}</Text>
          </View>
        </View>

        {/* Section 14: Shipping Controls */}
        {allItemsReady && order.status !== 'shipped' && (
          <View style={[s.card, s.shippingCard]}>
            <Text style={s.shippingTitle}>Ready for Shipping</Text>
            <Text style={s.shippingText}>All items have cleared QC and are packed. You can now generate the shipping label.</Text>
            <TouchableOpacity 
              style={s.shippingBtn} 
              onPress={handleGenerateLabel}
              disabled={actionLoading}
            >
              {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.shippingBtnText}>Generate Shipping Label</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/* Section 5: Order Items */}
        <View style={s.itemsHeader}>
          <Text style={s.sectionTitle}>Garments ({order.items?.length || 0})</Text>
        </View>

        {order.items?.map((item: ManufacturingItem) => (
          <TouchableOpacity 
            key={item.id} 
            style={s.itemRow} 
            onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id })}
          >
            <View style={s.itemThumbWrapper}>
              {item.productImage ? (
                <Image source={{ uri: item.productImage }} style={s.itemThumb} />
              ) : (
                <View style={[s.itemThumb, s.itemThumbEmpty]} />
              )}
            </View>
            <View style={s.itemInfo}>
              <Text style={s.itemName}>{item.productName}</Text>
              <Text style={s.itemMeta}>{item.sku} · Size {item.size}</Text>
              <Text style={s.itemMeta}>{item.assignedWorkerName ? `Assigned: ${item.assignedWorkerName}` : 'Unassigned'}</Text>
              <View style={s.itemStageRow}>
                <View style={[s.itemStageBadge, (Colors.stages as any)[item.currentStage] ? { backgroundColor: (Colors.stages as any)[item.currentStage].bg } : {}]}>
                  <Text style={[s.itemStageText, (Colors.stages as any)[item.currentStage] ? { color: (Colors.stages as any)[item.currentStage].text } : {}]}>
                    {STAGE_LABELS[item.currentStage] || item.currentStage}
                  </Text>
                </View>
                {item.priority === 'urgent' && <Text style={s.urgentTag}>URGENT</Text>}
              </View>
            </View>
            <Text style={s.chevron}>›</Text>
          </TouchableOpacity>
        ))}

        <View style={{ height: 40 }} />
      </ScrollView>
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

  shippingCard:  { backgroundColor: Colors.successDim, borderWidth: 1, borderColor: Colors.success + '30' },
  shippingTitle: { ...Typography.xl, color: Colors.success, fontWeight: '800', marginBottom: 8 },
  shippingText:  { ...Typography.sm, color: Colors.textSecondary, marginBottom: 20 },
  shippingBtn:   { backgroundColor: Colors.success, borderRadius: Radius.md, paddingVertical: 14, alignItems: 'center' },
  shippingBtnText: { ...Typography.base, color: Colors.white, fontWeight: '800' },

  itemsHeader:   { marginBottom: 12 },
  itemRow:       { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.md, marginBottom: 12, ...shadow },
  itemThumbWrapper: { shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  itemThumb:     { width: 70, height: 70, borderRadius: Radius.md, marginRight: 16 },
  itemThumbEmpty:{ backgroundColor: Colors.bg2 },
  itemInfo:      { flex: 1 },
  itemName:      { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  itemMeta:      { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  itemStageRow:  { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 8 },
  itemStageBadge:{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm },
  itemStageText: { ...Typography.xs, fontWeight: '800' },
  urgentTag:     { ...Typography.xs, color: Colors.danger, fontWeight: '800' },
  chevron:       { ...Typography.xl, color: Colors.textDisabled, marginLeft: 10 },
});
