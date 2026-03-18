import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator,
  Image, StyleSheet, RefreshControl, Alert, Platform, Modal, TextInput
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useAuthStore } from '../../../store/useAuthStore';
import { APP_NAME } from '../../../constants/appConfig';
import { apiClient } from '../../../api/client';
import { Colors, Spacing, Radius, Typography, ROLE_LABELS } from '../../../theme';
import type { FactoryStats, Order, Worker, InventoryMatch } from '../../../types';
import { getPrimaryItemImage } from '../../../utils/itemMedia';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';

type ManagementTab = 'overview' | 'orders' | 'items' | 'cod' | 'prepaid' | 'inventory' | 'team';

const PRIORITY_SCORE: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const PAYMENT_SCORE: Record<string, number> = { prepaid: 0, cod: 1 };

const getOrderPriority = (order: Order) => {
  if (order.priority) return order.priority;
  const best = order.items?.reduce((current, item) => {
    const currentScore = PRIORITY_SCORE[current || 'low'];
    const itemScore = PRIORITY_SCORE[item.priority || 'low'];
    return itemScore < currentScore ? item.priority : current;
  }, 'low' as any);
  return best || 'low';
};

const sortOrders = (list: Order[]) => [...list].sort((a, b) => {
  const ap = PRIORITY_SCORE[getOrderPriority(a) || 'low'];
  const bp = PRIORITY_SCORE[getOrderPriority(b) || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.paymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.paymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
});

const sortItems = (list: any[]) => [...list].sort((a, b) => {
  const ap = PRIORITY_SCORE[a.priority || 'low'];
  const bp = PRIORITY_SCORE[b.priority || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.orderPaymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.orderPaymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
});

export const AdminDashboard = () => {
  const { user, logout } = useAuthStore();
  const navigation = useNavigation<any>();
  
  const [tab, setTab] = useState<ManagementTab>('overview');
  const [stats, setStats] = useState<any>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [inventory, setInventory] = useState<InventoryMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // Add User Modal State
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState('tailor');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [stageFilter, setStageFilter] = useState<string>('all');

  const isAdmin = user?.role === 'admin';
  const isManager = user?.role === 'manager';

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, oRes, itRes, wRes, iRes] = await Promise.all([
        apiClient.get('/stats').catch(() => ({ data: {} })),
        apiClient.get('/orders').catch(() => ({ data: [] })),
        apiClient.get('/items').catch(() => ({ data: [] })),
        apiClient.get('/workers').catch(() => ({ data: [] })),
        apiClient.get('/inventory/all').catch(() => ({ data: [] })),
      ]);
      setStats(sRes.data);
      setOrders(sortOrders(oRes.data || []));
      setItems(sortItems(itRes.data || []));
      setWorkers(wRes.data || []);
      setInventory(iRes.data || []);
    } catch (e: any) {
      // Non-blocking fetch
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);
  const onRefresh = () => { setRefreshing(true); fetchData(); };

  const handleConfirmOrder = (id: string) => {
    Alert.alert('Confirm Order', 'Approve this order for manufacturing? SKU will be generated and item sent to Cutting.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', onPress: async () => {
        setActionLoading(true);
        try {
          await apiClient.post(`/orders/${id}/confirm`);
          await fetchData();
        } catch { /* error */ } finally { setActionLoading(false); }
      }}
    ]);
  };

  const handleRemoveUser = (id: number) => {
    Alert.alert('Remove User', 'Are you sure you want to remove this worker?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        try {
          await apiClient.delete(`/admin/users/${id}`);
          fetchData();
        } catch { /* err */ }
      }}
    ]);
  };

  const handleAddUser = async () => {
    if (!newUserName || !newUserPhone) {
      Alert.alert('Error', 'Please fill in all fields.');
      return;
    }
    setActionLoading(true);
    try {
      await apiClient.post('/admin/users', {
        name: newUserName,
        phone: newUserPhone,
        role: newUserRole,
        employeeId: `${newUserRole.substring(0, 3).toUpperCase()}-${Math.floor(Math.random() * 1000)}`
      });
      setShowAddUser(false);
      setNewUserName('');
      setNewUserPhone('');
      fetchData();
    } catch (e) {
      Alert.alert('Error', 'Could not add user.');
    } finally {
      setActionLoading(false);
    }
  };

  const openScanner = () => navigation.navigate('ScannerScreen');

  const openStageFilter = (stage: string) => {
    setTab('items');
    setStageFilter(stage);
    setSearch('');
  };

  const handleExportXlsx = async () => {
    try {
      setExporting(true);
      const workbook = XLSX.utils.book_new();
      const ordersSheet = XLSX.utils.json_to_sheet(orders.map(o => ({
        orderNumber: o.orderNumber,
        customer: o.customer,
        phone: o.phone,
        paymentType: o.paymentType,
        status: o.status,
        totalItems: o.totalItems,
        orderValue: o.orderValue,
        dueDate: o.dueDate,
        shippingMethod: o.shippingMethod,
      })));
      const itemsSheet = XLSX.utils.json_to_sheet(items.map(i => ({
        barcode: i.barcode,
        orderNumber: i.orderNumber,
        productName: i.productName,
        stage: i.currentStage,
        priority: i.priority,
        assignedWorker: i.assignedWorkerName || '',
        dueDate: i.dueDate,
        handworkRequired: i.handworkRequired ? 'yes' : 'no',
      })));
      const workersSheet = XLSX.utils.json_to_sheet(workers.map(w => ({
        name: w.name,
        role: w.role,
        activeItems: w.activeItems,
        completedToday: w.completedToday,
      })));
      XLSX.utils.book_append_sheet(workbook, ordersSheet, 'Orders');
      XLSX.utils.book_append_sheet(workbook, itemsSheet, 'Items');
      XLSX.utils.book_append_sheet(workbook, workersSheet, 'Workers');

      const binary = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });
      const fileUri = `${FileSystem.documentDirectory || FileSystem.cacheDirectory}indubindu-export-${Date.now()}.xlsx`;
      await FileSystem.writeAsStringAsync(fileUri, binary, { encoding: FileSystem.EncodingType.Base64 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      } else {
        Alert.alert('Export ready', fileUri);
      }
    } catch (error) {
      Alert.alert('Export failed', 'Could not generate the XLSX file.');
    } finally {
      setExporting(false);
    }
  };

  const filteredOrders = sortOrders(orders.filter(o => {
    if (tab === 'cod') return o.status === 'pendingConfirmation' && o.paymentType === 'cod';
    if (tab === 'prepaid') return o.status === 'confirmed' && o.paymentType === 'prepaid';
    return false;
  }));

  const visibleOrders = sortOrders(orders.filter(o => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [o.orderNumber, o.customer, o.phone, o.address, o.pincode, o.status, o.paymentType]
      .filter(Boolean)
      .some(v => String(v).toLowerCase().includes(q));
  }));

  const visibleItems = sortItems(items.filter(i => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [i.productName, i.orderNumber, i.sku, i.barcode, i.currentStage, i.assignedWorkerName, i.customer]
      .filter(Boolean)
      .some(v => String(v).toLowerCase().includes(q));
  }));

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <View style={s.header}>
        <View>
          <Text style={s.brandTitle}>{APP_NAME.toUpperCase()}</Text>
          <Text style={s.userName}>{user?.name} · {ROLE_LABELS[user?.role || '']}</Text>
        </View>
        <View style={s.headerActions}>
          <TouchableOpacity style={s.scanBtn} onPress={openScanner}>
            <Text style={s.scanBtnText}>Scan QR</Text>
          </TouchableOpacity>
          {isAdmin && (
            <TouchableOpacity style={[s.scanBtn, s.exportBtn]} onPress={handleExportXlsx} disabled={exporting}>
              <Text style={s.scanBtnText}>{exporting ? 'Exporting…' : 'Export XLSX'}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={s.logoutBtn} onPress={logout}>
            <Text style={s.logoutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={s.tabScrollContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabBar}>
          <TabItem label="Overview" active={tab === 'overview'} onPress={() => setTab('overview')} />
          <TabItem label="All Orders" active={tab === 'orders'} onPress={() => setTab('orders')} badge={orders.length} />
          <TabItem label="All Items" active={tab === 'items'} onPress={() => setTab('items')} badge={items.length} />
          {isManager && <TabItem label="COD Approvals" active={tab === 'cod'} onPress={() => setTab('cod')} badge={orders.filter(o => o.status === 'pendingConfirmation' && o.paymentType === 'cod').length} />}
          {isManager && <TabItem label="Prepaid Queue" active={tab === 'prepaid'} onPress={() => setTab('prepaid')} badge={orders.filter(o => o.status === 'confirmed' && o.paymentType === 'prepaid').length} />}
          {isAdmin && <TabItem label="Inventory"     active={tab === 'inventory'} onPress={() => setTab('inventory')} />}
          {isAdmin && <TabItem label="Team & Productivity" active={tab === 'team'} onPress={() => setTab('team')} />}
        </ScrollView>
      </View>

      <View style={s.searchWrap}>
        <TextInput
          style={s.searchInput}
          placeholder={tab === 'items' ? 'Search item, barcode, worker, stage…' : 'Search order, customer, phone…'}
          placeholderTextColor={Colors.textMuted}
          value={search}
          onChangeText={setSearch}
        />
      </View>

      {loading && !refreshing ? (
        <View style={s.centered}><ActivityIndicator color={Colors.brand} size="large" /></View>
      ) : (
        <ScrollView 
          style={s.content} 
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
          showsVerticalScrollIndicator={false}
        >
          {tab === 'overview' && <ManufacturingOverview stats={stats} isAdmin={isAdmin} onOpenStage={openStageFilter} />}

          {tab === 'orders' && (
            <View style={s.listContainer}>
              {visibleOrders.length === 0 && <Text style={s.emptyText}>No orders found.</Text>}
              {visibleOrders.map(o => (
                <TouchableOpacity key={o.id} style={s.oCard} onPress={() => navigation.navigate('OrderDetailScreen', { orderId: o.id })}>
                  <View style={s.oHeader}>
                    <Text style={s.oNum}>{o.orderNumber}</Text>
                    <View style={[s.payChip, { backgroundColor: o.paymentType === 'cod' ? Colors.warningDim : Colors.successDim }]}>
                      <Text style={[s.payText, { color: o.paymentType === 'cod' ? Colors.warning : Colors.success }]}>{o.paymentType.toUpperCase()}</Text>
                    </View>
                  </View>
                  <Text style={s.oName}>{o.customer}</Text>
                  <Text style={s.oMeta}>{o.totalItems} items · {o.status} · Due {o.dueDate}</Text>
                  <Text style={s.oMeta}>{o.address}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {tab === 'items' && (
            <View style={s.listContainer}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 12 }}>
                {['all', 'readyForCutting', 'inCutting', 'readyForStitching', 'inStitching', 'readyForHandwork', 'inHandwork', 'readyForQc', 'rework', 'readyForPackaging', 'readyForShipping'].map(stage => (
                  <TouchableOpacity
                    key={stage}
                    style={[s.stageChip, stageFilter === stage && s.stageChipActive]}
                    onPress={() => setStageFilter(stage)}
                  >
                    <Text style={[s.stageChipText, stageFilter === stage && s.stageChipTextActive]}>
                      {stage === 'all' ? 'All Stages' : stage.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {visibleItems.length === 0 && <Text style={s.emptyText}>No items found.</Text>}
              {visibleItems.filter(item => stageFilter === 'all' || item.currentStage === stageFilter).map(item => {
                const image = getPrimaryItemImage(item);
                return (
                  <TouchableOpacity key={item.id} style={s.itemCard} onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id })}>
                    <Image source={{ uri: image }} style={s.itemThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.itemName}>{item.productName}</Text>
                      <Text style={s.itemMeta}>{item.barcode} · {item.orderNumber} · {item.currentStage}</Text>
                      <Text style={s.itemMeta}>{item.assignedWorkerName ? `Assigned: ${item.assignedWorkerName}` : 'Unassigned'} · {item.priority}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {(tab === 'cod' || tab === 'prepaid') && (
            <View style={s.listContainer}>
              {filteredOrders.length === 0 && <Empty tab={tab} />}
              {filteredOrders.map(o => (
                <OrderCard 
                  key={o.id} 
                  order={o} 
                  type={tab}
                  onConfirm={() => handleConfirmOrder(o.id)}
                  onView={() => navigation.navigate('OrderDetailScreen', { orderId: o.id })}
                />
              ))}
            </View>
          )}

          {tab === 'inventory' && (
            <View style={s.listContainer}>
              <View style={s.sectionHeaderRow}>
                <Text style={s.sectionTitle}>Stock Overview</Text>
              </View>
              {inventory.length === 0 ? <Text style={s.emptyText}>No inventory found.</Text> : inventory.map(inv => (
                <View key={inv.id} style={s.invCard}>
                  <View style={s.invInfo}>
                    <Text style={s.invSku}>{inv.sku}</Text>
                    <Text style={s.invSize}>Size: {inv.size}</Text>
                    <View style={s.invSourceBadge}>
                      <Text style={s.invSourceText}>{inv.source.toUpperCase()}</Text>
                    </View>
                  </View>
                  <View style={s.invQtyBox}>
                    <Text style={s.invQty}>{inv.quantity}</Text>
                    <Text style={s.invQtyLabel}>Qty</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          {tab === 'team' && (
            <View style={s.listContainer}>
              <View style={s.sectionHeaderRow}>
                <Text style={s.sectionTitle}>Manage Workers</Text>
                <TouchableOpacity style={s.addBtn} onPress={() => setShowAddUser(true)}>
                  <Text style={s.addBtnText}>+ Add User</Text>
                </TouchableOpacity>
              </View>
              {workers.length === 0 ? <Text style={s.emptyText}>No workers active.</Text> : workers.map(w => (
                <View key={w.id} style={s.wCard}>
                  <Image source={{ uri: `https://i.pravatar.cc/100?u=${w.id}` }} style={s.wAvatar} />
                  <View style={s.wInfo}>
                    <Text style={s.wName}>{w.name}</Text>
                    <Text style={s.wRole}>{ROLE_LABELS[w.role] || w.role}</Text>
                    <Text style={s.wRole}>Completed Today: {w.completedToday}</Text>
                  </View>
                  <View style={s.wLoad}>
                    <Text style={s.wLoadVal}>{w.activeItems}</Text>
                    <Text style={s.wLoadLabel}>Active Tasks</Text>
                  </View>
                  <TouchableOpacity style={s.removeBtn} onPress={() => handleRemoveUser(w.id)}>
                    <Text style={s.removeBtnText}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          <View style={{ height: 60 }} />
        </ScrollView>
      )}

      {/* Add User Modal */}
      <Modal visible={showAddUser} transparent animationType="slide">
        <View style={s.modalBackdrop}>
          <View style={s.modalContent}>
            <Text style={s.modalTitle}>Add New Worker</Text>
            
            <TextInput style={s.input} placeholder="Full Name" placeholderTextColor={Colors.textMuted} value={newUserName} onChangeText={setNewUserName} />
            <TextInput style={s.input} placeholder="Phone Number (10 digits)" placeholderTextColor={Colors.textMuted} value={newUserPhone} onChangeText={setNewUserPhone} keyboardType="phone-pad" maxLength={10} />
            
            <Text style={s.label}>Select Role:</Text>
            <View style={s.roleGrid}>
              {['cutting', 'tailor', 'handwork', 'qc', 'packing'].map(role => (
                <TouchableOpacity 
                  key={role} 
                  style={[s.roleChip, newUserRole === role && s.roleChipActive]}
                  onPress={() => setNewUserRole(role)}
                >
                  <Text style={[s.roleText, newUserRole === role && s.roleTextActive]}>{ROLE_LABELS[role]}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={s.modalActions}>
              <TouchableOpacity style={[s.mBtn, s.mCancelBtn]} onPress={() => setShowAddUser(false)}>
                <Text style={s.mCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.mBtn, s.mSaveBtn]} onPress={handleAddUser} disabled={actionLoading}>
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.mSaveText}>Add User</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const TabItem = ({ label, active, onPress, badge }: any) => (
  <TouchableOpacity style={[s.tabItem, active && s.tabItemActive]} onPress={onPress}>
    <Text style={[s.tabText, active && s.tabTextActive]}>{label}</Text>
    {badge > 0 && <View style={s.tabBadge}><Text style={s.tabBadgeText}>{badge}</Text></View>}
  </TouchableOpacity>
);

const ManufacturingOverview = ({ stats, isAdmin, onOpenStage }: { stats: any, isAdmin: boolean, onOpenStage: (stage: string) => void }) => (
  <View style={s.overviewContainer}>
    {isAdmin && (
      <View style={{marginBottom: 20}}>
        <Text style={s.sectionTitle}>Reports & Analytics</Text>
        <View style={s.grid}>
          <StatCard label="Daily Orders" value={stats?.dailyOrders} color={Colors.brand} />
          <StatCard label="Orders in Prod" value={stats?.ordersInProduction} color={Colors.brand} />
          <StatCard label="Completed Orders" value={stats?.completedOrders} color={Colors.success} />
          <StatCard label="Delayed Orders" value={stats?.ordersDelayed} color={Colors.danger} />
          <StatCard label="Delayed Items" value={stats?.delayedItems} color={Colors.danger} />
          <StatCard label="Tailor Prod." value={`${stats?.tailorProductivity}%`} color={Colors.success} />
          <StatCard label="Handwork Prod." value={`${stats?.handworkProductivity}%`} color={Colors.info} />
          <StatCard label="QC Rejections" value={`${stats?.qcRejectionRate}%`} color={Colors.warning} />
          <StatCard label="Inv. Usage" value={`${stats?.inventoryUsage}%`} color={Colors.info} />
        </View>
      </View>
    )}

    <Text style={s.sectionTitle}>Factory Floor Summary</Text>
    <View style={s.grid}>
      <StatCard label="Cutting" value={stats?.inCutting} color={Colors.info} onPress={() => onOpenStage('inCutting')} />
      <StatCard label="Stitching" value={stats?.inStitching} color={Colors.warning} onPress={() => onOpenStage('inStitching')} />
      <StatCard label="Handwork" value={stats?.inHandwork} color={Colors.warning} onPress={() => onOpenStage('inHandwork')} />
      <StatCard label="QC" value={stats?.readyForQc} color={Colors.success} onPress={() => onOpenStage('readyForQc')} />
      <StatCard label="Rework" value={stats?.rework} color={Colors.danger} onPress={() => onOpenStage('rework')} />
      <StatCard label="Pack Ready" value={stats?.readyForPackaging} color={Colors.info} onPress={() => onOpenStage('readyForPackaging')} />
    </View>
    <View style={s.summaryCard}>
      <Text style={s.summaryLabel}>Total Items in Flow</Text>
      <Text style={s.summaryVal}>{stats?.totalItems || 0}</Text>
    </View>
  </View>
);

const StatCard = ({ label, value, color, onPress }: any) => (
  <TouchableOpacity style={[s.statCard, onPress && s.statCardClickable]} activeOpacity={0.85} onPress={onPress} disabled={!onPress}>
    <Text style={[s.statVal, { color }]}>{value || 0}</Text>
    <Text style={s.statLabel}>{label}</Text>
  </TouchableOpacity>
);

const OrderCard = ({ order, type, onConfirm, onView }: any) => (
  <TouchableOpacity style={s.oCard} onPress={onView} activeOpacity={0.8}>
    <View style={s.oHeader}>
      <Text style={s.oNum}>{order.orderNumber}</Text>
      <View style={[s.payChip, { backgroundColor: type === 'cod' ? Colors.warningDim : Colors.successDim }]}>
        <Text style={[s.payText, { color: type === 'cod' ? Colors.warning : Colors.success }]}>{order.paymentType.toUpperCase()}</Text>
      </View>
    </View>
    <Text style={s.oName}>{order.customer}</Text>
    <Text style={s.oMeta}>{order.totalItems} Items · {order.address}</Text>
    <View style={s.oActions}>
      <TouchableOpacity style={[s.oBtn, s.btnConfirm]} onPress={onConfirm}>
        <Text style={s.btnTextConfirm}>{type === 'cod' ? 'Confirm COD' : 'Generate SKU & Send to Production'}</Text>
      </TouchableOpacity>
    </View>
  </TouchableOpacity>
);

const Empty = ({ tab }: any) => (
  <View style={s.empty}><Text style={s.emptyText}>No {tab} orders pending.</Text></View>
);

const shadow = Platform.select({
  ios: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8 },
  android: { elevation: 3 },
});

const s = StyleSheet.create({
  safe:          { flex: 1, backgroundColor: Colors.bg0 },
  header:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.xl, paddingVertical: Spacing.lg, backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandTitle:    { ...Typography.xl, fontWeight: '900', color: Colors.brand, letterSpacing: 2, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif' },
  userName:      { ...Typography.sm, color: Colors.textSecondary, marginTop: 4 },
  logoutBtn:     { paddingVertical: 6, paddingHorizontal: 12, borderRadius: Radius.md, backgroundColor: Colors.bg0 },
  logoutText:    { ...Typography.sm, color: Colors.brand, fontWeight: '700' },
  scanBtn:       { paddingVertical: 8, paddingHorizontal: 12, borderRadius: Radius.md, backgroundColor: Colors.brand },
  exportBtn:     { backgroundColor: Colors.info },
  scanBtnText:   { color: Colors.white, ...Typography.sm, fontWeight: '800' },
  
  tabScrollContainer: { backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border },
  tabBar:        { paddingHorizontal: Spacing.md, paddingVertical: 4 },
  tabItem:       { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16, marginHorizontal: 4, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabItemActive: { borderBottomColor: Colors.brand },
  tabText:       { ...Typography.base, color: Colors.textMuted, fontWeight: '600' },
  tabTextActive: { color: Colors.brand, fontWeight: '800' },
  tabBadge:      { backgroundColor: Colors.danger, borderRadius: Radius.full, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 },
  tabBadgeText:  { color: Colors.white, fontSize: 10, fontWeight: '900' },

  centered:      { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content:       { flex: 1 },
  searchWrap:    { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, paddingBottom: Spacing.sm, backgroundColor: Colors.bg0 },
  searchInput:   { backgroundColor: Colors.bg1, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: 14, ...Typography.base, color: Colors.textPrimary, ...shadow },
  
  overviewContainer: { padding: Spacing.xl },
  sectionTitle:  { ...Typography.lg, color: Colors.textPrimary, fontWeight: '800', marginBottom: 16 },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  addBtn:        { paddingHorizontal: 12, paddingVertical: 6, backgroundColor: Colors.brandDim, borderRadius: Radius.sm },
  addBtnText:    { color: Colors.brand, fontWeight: '700', ...Typography.sm },
  
  grid:          { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  statCard:      { width: '48%', backgroundColor: Colors.bg1, padding: Spacing.lg, borderRadius: Radius.lg, marginBottom: 16, ...shadow },
  statCardClickable: { opacity: 0.95, borderWidth: 1, borderColor: Colors.brandBorder },
  statVal:       { ...Typography.xxl, fontWeight: '900' },
  statLabel:     { ...Typography.sm, color: Colors.textSecondary, marginTop: 4 },

  stageChip:     { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border, marginRight: 8 },
  stageChipActive:{ backgroundColor: Colors.brand, borderColor: Colors.brand },
  stageChipText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  stageChipTextActive: { color: Colors.white },
  
  summaryCard:   { backgroundColor: Colors.brand, padding: Spacing.lg, borderRadius: Radius.lg, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  summaryLabel:  { ...Typography.base, color: Colors.white, fontWeight: '600' },
  summaryVal:    { ...Typography.xxl, color: Colors.white, fontWeight: '900' },

  listContainer: { padding: Spacing.xl },
  oCard:         { backgroundColor: Colors.bg1, padding: Spacing.lg, borderRadius: Radius.lg, marginBottom: 16, ...shadow },
  oHeader:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  oNum:          { ...Typography.sm, color: Colors.textSecondary, fontWeight: '700' },
  payChip:       { paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm },
  payText:       { ...Typography.xs, fontWeight: '800' },
  oName:         { ...Typography.lg, color: Colors.textPrimary, fontWeight: '800' },
  oMeta:         { ...Typography.sm, color: Colors.textMuted, marginTop: 6 },
  oActions:      { marginTop: 16 },
  oBtn:          { paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  btnConfirm:    { backgroundColor: Colors.brand },
  btnTextConfirm:{ color: Colors.white, fontWeight: '800', ...Typography.sm },

  itemCard:      { flexDirection: 'row', backgroundColor: Colors.bg1, padding: Spacing.md, borderRadius: Radius.lg, marginBottom: 12, alignItems: 'center', gap: 12, ...shadow },
  itemThumb:     { width: 64, height: 64, borderRadius: Radius.md, backgroundColor: Colors.bg2 },
  itemName:      { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  itemMeta:      { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },

  invCard:       { flexDirection: 'row', backgroundColor: Colors.bg1, padding: Spacing.lg, borderRadius: Radius.lg, marginBottom: 12, alignItems: 'center', ...shadow },
  invInfo:       { flex: 1 },
  invSku:        { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  invSize:       { ...Typography.sm, color: Colors.textSecondary, marginTop: 4 },
  invSourceBadge:{ alignSelf: 'flex-start', backgroundColor: Colors.bg2, paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm, marginTop: 8 },
  invSourceText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  invQtyBox:     { alignItems: 'center', backgroundColor: Colors.brandDim, paddingHorizontal: 16, paddingVertical: 12, borderRadius: Radius.md },
  invQty:        { ...Typography.xl, color: Colors.brand, fontWeight: '900' },
  invQtyLabel:   { ...Typography.xs, color: Colors.brand, fontWeight: '700', marginTop: 2 },

  wCard:         { flexDirection: 'row', backgroundColor: Colors.bg1, padding: Spacing.md, borderRadius: Radius.lg, marginBottom: 12, alignItems: 'center', ...shadow },
  wAvatar:       { width: 50, height: 50, borderRadius: 25, marginRight: 12 },
  wInfo:         { flex: 1 },
  wName:         { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  wRole:         { ...Typography.sm, color: Colors.textSecondary, marginTop: 2 },
  wLoad:         { alignItems: 'center', paddingHorizontal: 8 },
  wLoadVal:      { ...Typography.lg, color: Colors.info, fontWeight: '900' },
  wLoadLabel:    { ...Typography.xs, color: Colors.textMuted },
  removeBtn:     { padding: 8, backgroundColor: Colors.dangerDim, borderRadius: Radius.sm, marginLeft: 8 },
  removeBtnText: { color: Colors.danger, fontWeight: '700', ...Typography.xs },

  empty:         { paddingVertical: 40, alignItems: 'center' },
  emptyText:     { color: Colors.textMuted, ...Typography.base, fontStyle: 'italic' },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: Spacing.xl },
  modalContent:  { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.xl, ...shadow },
  modalTitle:    { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900', marginBottom: 16 },
  input:         { backgroundColor: Colors.bg0, borderRadius: Radius.md, padding: 14, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.border, marginBottom: 12 },
  label:         { ...Typography.sm, color: Colors.textSecondary, fontWeight: '700', marginBottom: 8, marginTop: 8 },
  roleGrid:      { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 },
  roleChip:      { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border },
  roleChipActive:{ backgroundColor: Colors.brand, borderColor: Colors.brand },
  roleText:      { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  roleTextActive:{ color: Colors.white },
  modalActions:  { flexDirection: 'row', gap: 12, marginTop: 10 },
  mBtn:          { flex: 1, paddingVertical: 14, borderRadius: Radius.md, alignItems: 'center' },
  mCancelBtn:    { backgroundColor: Colors.bg2 },
  mSaveBtn:      { backgroundColor: Colors.brand },
  mCancelText:   { color: Colors.textPrimary, fontWeight: '700', ...Typography.base },
  mSaveText:     { color: Colors.white, fontWeight: '800', ...Typography.base },
});

