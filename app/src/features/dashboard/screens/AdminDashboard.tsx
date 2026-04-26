import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator,
  Image, StyleSheet, RefreshControl, Alert, Platform, Modal, TextInput, Linking
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuthStore } from '../../../store/useAuthStore';
import { APP_NAME } from '../../../constants/appConfig';
import { apiClient } from '../../../api/client';
import { Colors, Spacing, Radius, Typography, ROLE_LABELS } from '../../../theme';
import type { FactoryStats, Order, Worker, InventoryMatch, ManufacturingItem, UserRole } from '../../../types';
import { getPrimaryItemImage } from '../../../utils/itemMedia';
import { prefetchItemsMedia, prefetchOrdersMedia } from '../../../utils/imageCache';
import { refreshActiveDatabase } from '../../../mock/mockBackend';
import { getDataMode, useDataModeStore } from '../../../store/useDataModeStore';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';

type ManagementTab = 'overview' | 'orders' | 'items' | 'review' | 'cod' | 'prepaid' | 'inventory' | 'team';

type ProductFabricRule = {
  id: string;
  sku?: string;
  productName?: string;
  fabricId: string;
  metersPerUnit: number;
  updatedAt: string;
};

const PRIORITY_SCORE: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const PAYMENT_SCORE: Record<string, number> = { prepaid: 0, cod: 1 };
const ADD_USER_ROLE_OPTIONS_BY_ROLE: Record<'admin' | 'manager', UserRole[]> = {
  admin: ['manager', 'manufacturing_manager', 'customer_support', 'cutting', 'tailor', 'handwork', 'qc', 'packing'],
  manager: ['customer_support', 'cutting', 'tailor', 'handwork', 'qc', 'packing'],
};
const INITIAL_ORDER_RENDER = 80;
const INITIAL_ITEM_RENDER = 120;
const INITIAL_REVIEW_RENDER = 80;
const INITIAL_TEAM_RENDER = 40;
const INITIAL_INVENTORY_RENDER = 80;
const LIST_RENDER_STEP = 80;

type BannerState = {
  type: 'info' | 'success' | 'error';
  message: string;
};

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
  const aTime = Date.parse(String(a.createdAt || '')) || Date.parse(String(a.dueDate || '')) || 0;
  const bTime = Date.parse(String(b.createdAt || '')) || Date.parse(String(b.dueDate || '')) || 0;
  if (aTime !== bTime) return bTime - aTime;

  const ap = PRIORITY_SCORE[getOrderPriority(a) || 'low'];
  const bp = PRIORITY_SCORE[getOrderPriority(b) || 'low'];
  if (ap !== bp) return ap - bp;
  const apm = PAYMENT_SCORE[a.paymentType || 'prepaid'];
  const bpm = PAYMENT_SCORE[b.paymentType || 'prepaid'];
  if (apm !== bpm) return apm - bpm;
  return String(b.id || '').localeCompare(String(a.id || ''));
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
  const [fabricInventory, setFabricInventory] = useState<any[]>([]);
  const [fabricRules, setFabricRules] = useState<ProductFabricRule[]>([]);
  const [ruleSku, setRuleSku] = useState('');
  const [ruleProductName, setRuleProductName] = useState('');
  const [ruleFabricId, setRuleFabricId] = useState('');
  const [ruleMetersPerUnit, setRuleMetersPerUnit] = useState('');
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'queue' | 'all' | 'cod' | 'prepaid' | 'inventory' | 'not-inventory'>('queue');
  const [orderRenderLimit, setOrderRenderLimit] = useState(INITIAL_ORDER_RENDER);
  const [itemRenderLimit, setItemRenderLimit] = useState(INITIAL_ITEM_RENDER);
  const [reviewRenderLimit, setReviewRenderLimit] = useState(INITIAL_REVIEW_RENDER);
  const [teamRenderLimit, setTeamRenderLimit] = useState(INITIAL_TEAM_RENDER);
  const [inventoryRenderLimit, setInventoryRenderLimit] = useState(INITIAL_INVENTORY_RENDER);

  // Add User Modal State
  const [showAddUser, setShowAddUser] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [newUserName, setNewUserName] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState('tailor');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSyncDoneRef = useRef(false);
  const { mode, setMode } = useDataModeStore();

  const isAdmin = user?.role === 'admin';
  const isManager = user?.role === 'manager';
  const canManageUsers = isAdmin || isManager;
  const canReviewQueue = isAdmin || isManager;
  const availableRoleOptions = useMemo<UserRole[]>(() => {
    if (isAdmin) return ADD_USER_ROLE_OPTIONS_BY_ROLE.admin;
    if (isManager) return ADD_USER_ROLE_OPTIONS_BY_ROLE.manager;
    return [];
  }, [isAdmin, isManager]);

  const showBanner = useCallback((type: BannerState['type'], message: string, options?: { persist?: boolean; durationMs?: number }) => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setBanner({ type, message });
    if (options?.persist) return;
    const duration = Math.max(1500, Number(options?.durationMs || 3000));
    bannerTimerRef.current = setTimeout(() => {
      setBanner(null);
      bannerTimerRef.current = null;
    }, duration);
  }, []);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const fetchData = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setLoading(true);
    }
    try {
      const [sRes, oRes, itRes, wRes, iRes, fRes, cRes, nRes] = await Promise.all([
        apiClient.get('/stats').catch(() => ({ data: {} })),
        apiClient.get('/orders').catch(() => ({ data: [] })),
        apiClient.get('/items').catch(() => ({ data: [] })),
        apiClient.get('/workers').catch(() => ({ data: [] })),
        apiClient.get('/inventory/all').catch(() => ({ data: [] })),
        apiClient.get('/fabric').catch(() => ({ data: [] })),
        apiClient.get('/fabric/config').catch(() => ({ data: [] })),
        apiClient.get('/notifications').catch(() => ({ data: [] })),
      ]);
      const activeMode = getDataMode();
      const fetchedOrders = sortOrders(oRes.data || []);
      const modeOrders = fetchedOrders;
      const modeOrderIds = new Set(modeOrders.map((order) => order.id));
      const fetchedItems = sortItems(itRes.data || []);
      const modeItems = activeMode === 'shopify'
        ? fetchedItems.filter((item) => modeOrderIds.has(String(item.orderId || '')))
        : fetchedItems;

      setStats(sRes.data);
      setOrders(modeOrders);
      setItems(modeItems);
      setWorkers(wRes.data || []);
      setInventory(iRes.data || []);
      setFabricInventory(fRes.data || []);
      setFabricRules(Array.isArray(cRes.data) ? cRes.data : []);
      setNotifications(nRes.data || []);
      void prefetchOrdersMedia(modeOrders.slice(0, 120));
      void prefetchItemsMedia(modeItems.slice(0, 160));
      return { orders: modeOrders };
    } catch (e: any) {
      // Non-blocking fetch
      return { orders: [] as Order[] };
    } finally {
      if (!options?.silent) {
        setLoading(false);
      }
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);
  useFocusEffect(
    useCallback(() => {
      void fetchData();
      return undefined;
    }, [fetchData])
  );

  const syncOrdersInBackground = useCallback(async () => {
    if (mode !== 'shopify' || syncingOrders) return;

    const previousById = new Map(orders.map((order) => [String(order.id), order] as const));

    setSyncingOrders(true);
    showBanner('info', 'Syncing latest Shopify orders...', { persist: true });
    try {
      await refreshActiveDatabase().catch(() => undefined);
      const refreshed = await fetchData({ silent: true });
      const nextOrders = refreshed?.orders || [];

      let added = 0;
      let updated = 0;
      nextOrders.forEach((order) => {
        const previous = previousById.get(String(order.id));
        if (!previous) {
          added += 1;
          return;
        }
        const previousSig = [previous.customer, previous.phone, previous.customerEmail, previous.address, previous.status, previous.totalItems, previous.createdAt].join('|');
        const nextSig = [order.customer, order.phone, order.customerEmail, order.address, order.status, order.totalItems, order.createdAt].join('|');
        if (previousSig !== nextSig) updated += 1;
      });

      if (!added && !updated) {
        showBanner('success', 'Sync complete. No new order changes.');
      } else {
        const parts = [];
        if (added) parts.push(`${added} new`);
        if (updated) parts.push(`${updated} updated`);
        showBanner('success', `Sync complete. ${parts.join(' • ')} orders.`);
      }
    } catch {
      showBanner('error', 'Sync failed. Showing cached orders.', { durationMs: 5000 });
    } finally {
      setSyncingOrders(false);
    }
  }, [mode, syncingOrders, orders, showBanner, fetchData]);

  useEffect(() => {
    if (mode !== 'shopify') {
      autoSyncDoneRef.current = false;
      return;
    }
    if (loading || autoSyncDoneRef.current) return;
    autoSyncDoneRef.current = true;
    void syncOrdersInBackground();
  }, [mode, loading, syncOrdersInBackground]);

  const onRefresh = async () => {
    setRefreshing(true);
    if (mode === 'shopify') {
      await syncOrdersInBackground();
      setRefreshing(false);
      return;
    }
    await refreshActiveDatabase().catch(() => undefined);
    await fetchData();
    showBanner('success', 'Data refreshed.');
  };

  const fabricHealth = (fabric: any) => {
    const stock = Number(fabric?.stockMeters || 0);
    const threshold = Number(fabric?.lowStockThreshold || 0);
    if (stock <= threshold) return 'red';
    if (stock <= threshold * 1.5) return 'yellow';
    return 'green';
  };

  const switchDataMode = async (nextMode: 'factory' | 'shopify') => {
    if (mode === nextMode) return;
    setMode(nextMode);
    setLoading(true);
    await refreshActiveDatabase().catch(() => undefined);
    await fetchData();
  };

  const saveFabricRule = async () => {
    const sku = String(ruleSku || '').trim();
    const productName = String(ruleProductName || '').trim();
    const fabricId = String(ruleFabricId || '').trim();
    const metersPerUnit = Number(ruleMetersPerUnit || 0);

    if ((!sku && !productName) || !fabricId || metersPerUnit <= 0) {
      Alert.alert('Invalid rule', 'Add SKU or product name, choose a fabric, and enter meters per unit.');
      return;
    }

    setActionLoading(true);
    try {
      const nextRules = [
        ...fabricRules,
        {
          id: `rule-${Date.now()}`,
          sku: sku || undefined,
          productName: productName || undefined,
          fabricId,
          metersPerUnit,
          updatedAt: new Date().toISOString(),
        },
      ];
      const response = await apiClient.put('/fabric/config', { rules: nextRules });
      setFabricRules(Array.isArray(response.data) ? response.data : nextRules);
      setRuleSku('');
      setRuleProductName('');
      setRuleFabricId('');
      setRuleMetersPerUnit('');
    } catch (error: any) {
      Alert.alert('Save failed', error?.response?.data?.message || error?.message || 'Could not save fabric rule.');
    } finally {
      setActionLoading(false);
    }
  };

  const removeFabricRule = async (ruleId: string) => {
    setActionLoading(true);
    try {
      const nextRules = fabricRules.filter((rule) => rule.id !== ruleId);
      const response = await apiClient.put('/fabric/config', { rules: nextRules });
      setFabricRules(Array.isArray(response.data) ? response.data : nextRules);
    } catch (error: any) {
      Alert.alert('Remove failed', error?.response?.data?.message || error?.message || 'Could not remove fabric rule.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmOrder = (id: string) => {
    Alert.alert('Accept COD Order', 'Approve this COD order so manufacturing can begin?', [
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

  const handleRejectOrder = (id: string) => {
    Alert.alert('Reject COD Order', 'Reject this COD order and mark it as cancelled?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reject', style: 'destructive', onPress: async () => {
        setActionLoading(true);
        try {
          await apiClient.post(`/orders/${id}/cancel`);
          await fetchData();
        } catch { /* error */ } finally { setActionLoading(false); }
      }}
    ]);
  };

  const handleVerifySize = async (orderId: string) => {
    setActionLoading(true);
    try {
      await apiClient.post(`/orders/${orderId}/verify-size`);
      await fetchData();
    } catch {
      Alert.alert('Blocked', 'Could not confirm the size for this order.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReviewInventory = async (item: ManufacturingItem, useInventory: boolean) => {
    setActionLoading(true);
    try {
      await apiClient.post(`/items/${item.id}/inventory-decision`, {
        useInventory,
        actorRole: user?.role,
        scanBarcode: item.barcode,
      });
      await fetchData();
    } catch (error: any) {
      Alert.alert('Blocked', error?.response?.data?.message || 'Could not update inventory status.');
    } finally {
      setActionLoading(false);
    }
  };

  const reviewItems = useMemo(() => {
    return orders.flatMap((order) => (order.items || []).map((item) => ({
      ...item,
      reviewOrderId: order.id,
      reviewOrderNumber: order.orderNumber,
      reviewCustomer: order.customer,
      reviewPaymentType: order.paymentType,
      reviewStatus: order.status,
      reviewSizeVerified: !!order.sizeVerified,
      reviewInventoryReviewed: !!item.inventoryReviewed,
      reviewAddress: order.address,
    } as ManufacturingItem & {
      reviewOrderId: string;
      reviewOrderNumber: string;
      reviewCustomer: string;
      reviewPaymentType: 'cod' | 'prepaid';
      reviewStatus: Order['status'];
      reviewSizeVerified: boolean;
      reviewInventoryReviewed: boolean;
      reviewAddress?: string;
    }))).filter((item) => {
      const eligible =
        (item.reviewPaymentType === 'cod' && item.reviewStatus === 'confirmed') ||
        (item.reviewPaymentType === 'prepaid' && item.reviewStatus === 'confirmed' && item.reviewSizeVerified);
      if (!eligible) return false;
      if (reviewFilter === 'queue') return !item.reviewInventoryReviewed;
      if (reviewFilter === 'cod') return item.reviewPaymentType === 'cod';
      if (reviewFilter === 'prepaid') return item.reviewPaymentType === 'prepaid';
      if (reviewFilter === 'inventory') return !!item.inventoryAvailable;
      if (reviewFilter === 'not-inventory') return !item.inventoryAvailable;
      return true;
    });
  }, [orders, reviewFilter]);

  const reviewCount = orders
    .flatMap(order =>
      ((order.paymentType === 'cod' && order.status === 'confirmed') ||
      (order.paymentType === 'prepaid' && order.status === 'confirmed' && !!order.sizeVerified))
        ? (order.items || [])
        : []
    )
    .filter(item => !item.inventoryReviewed).length;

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

  const handleEditUser = (worker: Worker) => {
    setEditingUserId(worker.id);
    setNewUserName(worker.name);
    setNewUserPhone(worker.phone.slice(-10));
    setNewUserEmail(worker.email || '');
    setNewUserRole(worker.role);
    setShowAddUser(true);
  };

  const handleSaveUser = async () => {
    const normalizedName = String(newUserName || '').trim();
    const normalizedPhone = String(newUserPhone || '').replace(/\D/g, '').slice(-10);
    const normalizedEmail = String(newUserEmail || '').trim().toLowerCase();

    if (!normalizedName || !normalizedPhone) {
      Alert.alert('Error', 'Please fill in all fields.');
      return;
    }

    if (normalizedPhone.length !== 10) {
      Alert.alert('Invalid phone', 'Enter a valid 10-digit phone number.');
      return;
    }

    setActionLoading(true);
    try {
      const payload = {
        name: normalizedName,
        phone: normalizedPhone,
        email: normalizedEmail,
        role: newUserRole,
        ...(editingUserId ? {} : {
          employeeId: `${newUserRole.substring(0, 3).toUpperCase()}-${Math.floor(Math.random() * 1000)}`,
        }),
      };
      if (editingUserId) {
        await apiClient.put(`/admin/users/${editingUserId}`, payload);
      } else {
        await apiClient.post('/admin/users', payload);
      }
      setShowAddUser(false);
      setEditingUserId(null);
      setNewUserName('');
      setNewUserPhone('');
      setNewUserEmail('');
      setNewUserRole('tailor');
      fetchData();
    } catch (e: any) {
      const message = e?.response?.data?.message || e?.message || (editingUserId ? 'Could not update user.' : 'Could not add user.');
      Alert.alert('Error', message);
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
        earningsToday: Number(w.earningsToday || 0),
        earningsWeek: Number(w.earningsWeek || 0),
        productivityScore: Number(w.productivityScore || 0),
        totalCompleted: Number(w.totalCompleted || 0),
        averageLeadHours: Number(w.averageLeadHours || 0),
      })));
      const workerTrendSheet = XLSX.utils.json_to_sheet(
        workers.flatMap((worker) => (worker.dailySeries || []).map((entry) => ({
          workerId: worker.id,
          workerName: worker.name,
          role: worker.role,
          date: entry.date,
          completedItems: Number(entry.completedItems || 0),
          earnings: Number(entry.earnings || 0),
        })))
      );
      XLSX.utils.book_append_sheet(workbook, ordersSheet, 'Orders');
      XLSX.utils.book_append_sheet(workbook, itemsSheet, 'Items');
      XLSX.utils.book_append_sheet(workbook, workersSheet, 'Workers');
      XLSX.utils.book_append_sheet(workbook, workerTrendSheet, 'WorkerTrends');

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

  const stageFilteredItems = visibleItems.filter(item => stageFilter === 'all' || item.currentStage === stageFilter);

  useEffect(() => {
    setOrderRenderLimit(INITIAL_ORDER_RENDER);
  }, [tab, search, mode, orders.length]);

  useEffect(() => {
    setItemRenderLimit(INITIAL_ITEM_RENDER);
  }, [tab, search, stageFilter, mode, items.length]);

  useEffect(() => {
    setReviewRenderLimit(INITIAL_REVIEW_RENDER);
  }, [tab, reviewFilter, mode, reviewItems.length]);

  useEffect(() => {
    setTeamRenderLimit(INITIAL_TEAM_RENDER);
  }, [tab, mode, workers.length]);

  useEffect(() => {
    setInventoryRenderLimit(INITIAL_INVENTORY_RENDER);
  }, [tab, mode, inventory.length, fabricInventory.length]);

  const pagedVisibleOrders = useMemo(
    () => visibleOrders.slice(0, orderRenderLimit),
    [visibleOrders, orderRenderLimit],
  );

  const pagedStageFilteredItems = useMemo(
    () => stageFilteredItems.slice(0, itemRenderLimit),
    [stageFilteredItems, itemRenderLimit],
  );

  const pagedReviewItems = useMemo(
    () => reviewItems.slice(0, reviewRenderLimit),
    [reviewItems, reviewRenderLimit],
  );

  const pagedWorkers = useMemo(
    () => workers.slice(0, teamRenderLimit),
    [workers, teamRenderLimit],
  );

  const pagedFabricInventory = useMemo(
    () => fabricInventory.slice(0, inventoryRenderLimit),
    [fabricInventory, inventoryRenderLimit],
  );

  const pagedInventory = useMemo(
    () => inventory.slice(0, inventoryRenderLimit),
    [inventory, inventoryRenderLimit],
  );

  const selectedWorkerItems = useMemo(() => {
    if (!selectedWorker) return [];
    return [...items]
      .filter((item) => item.assignedWorkerId === selectedWorker.id || (item.stageTimeline || []).some((entry: any) => entry.workerId === selectedWorker.id))
      .sort((a, b) => {
        const ad = new Date(a.dueDate || a.createdAt || 0).getTime();
        const bd = new Date(b.dueDate || b.createdAt || 0).getTime();
        return bd - ad;
      })
      .slice(0, 8);
  }, [items, selectedWorker]);

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <View style={s.header}>
          <View style={s.headerLeft}>
            <Text style={s.brandTitle}>{APP_NAME.toUpperCase()}</Text>
            <Text style={s.userName}>{user?.name} · {ROLE_LABELS[user?.role || '']}</Text>
          </View>
          <View style={s.headerActions}>
            <TouchableOpacity style={s.scanBtn} onPress={openScanner}>
              <Text style={s.scanBtnText}>Scan QR</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.logoutBtn} onPress={logout}>
              <Text style={s.logoutText}>Sign Out</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={s.subHeader}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.subHeaderScroll}>
            <View style={s.modeSwitchRow}>
              <TouchableOpacity
                style={[s.modeChip, mode === 'factory' && s.modeChipActive]}
                onPress={() => { void switchDataMode('factory'); }}
                disabled={loading || actionLoading}
              >
                <Text style={[s.modeChipText, mode === 'factory' && s.modeChipTextActive]}>Factory DB</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.modeChip, mode === 'shopify' && s.modeChipActive]}
                onPress={() => { void switchDataMode('shopify'); }}
                disabled={loading || actionLoading}
              >
                <Text style={[s.modeChipText, mode === 'shopify' && s.modeChipTextActive]}>Shopify DB</Text>
              </TouchableOpacity>
            </View>
            {isAdmin && (
              <TouchableOpacity style={[s.scanBtn, s.exportBtn]} onPress={handleExportXlsx} disabled={exporting}>
                <Text style={s.scanBtnText}>{exporting ? 'Exporting…' : 'Export XLSX'}</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>

        <View style={s.tabScrollContainer}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabBar}>
            <TabItem label="Overview" active={tab === 'overview'} onPress={() => setTab('overview')} />
            <TabItem label="All Orders" active={tab === 'orders'} onPress={() => setTab('orders')} badge={orders.length} />
            <TabItem label="All Items" active={tab === 'items'} onPress={() => setTab('items')} badge={items.length} />
            {canReviewQueue && <TabItem label="Inventory Queue" active={tab === 'review'} onPress={() => setTab('review')} badge={reviewCount} />}
            {canReviewQueue && <TabItem label="COD Approvals" active={tab === 'cod'} onPress={() => setTab('cod')} badge={orders.filter(o => o.status === 'pendingConfirmation' && o.paymentType === 'cod').length} />}
            {canReviewQueue && <TabItem label="Prepaid Queue" active={tab === 'prepaid'} onPress={() => setTab('prepaid')} badge={orders.filter(o => o.status === 'confirmed' && o.paymentType === 'prepaid').length} />}
            {canManageUsers && <TabItem label="Inventory" active={tab === 'inventory'} onPress={() => setTab('inventory')} />}
            {canManageUsers && <TabItem label="Team" active={tab === 'team'} onPress={() => setTab('team')} badge={workers.length} />}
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
          {tab === 'overview' && notifications.length > 0 && (
            <View style={s.alertCard}>
              <Text style={s.alertTitle}>Fabric Alert</Text>
              {notifications.slice(0, 3).map(note => (
                <Text key={note.id} style={s.alertText}>{note.title}: {note.message}</Text>
              ))}
            </View>
          )}

          {tab === 'overview' && <ManufacturingOverview stats={stats} isAdmin={isAdmin || isManager} onOpenStage={openStageFilter} />}

          {tab === 'orders' && (
            <View style={s.listContainer}>
              {visibleOrders.length === 0 && <Text style={s.emptyText}>No orders found.</Text>}
              {pagedVisibleOrders.map(o => (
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
              {visibleOrders.length > pagedVisibleOrders.length ? (
                <TouchableOpacity
                  style={s.loadMoreBtn}
                  onPress={() => setOrderRenderLimit((prev) => prev + LIST_RENDER_STEP)}
                >
                  <Text style={s.loadMoreText}>Load more orders ({visibleOrders.length - pagedVisibleOrders.length} remaining)</Text>
                </TouchableOpacity>
              ) : null}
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
              {stageFilteredItems.length === 0 && <Text style={s.emptyText}>No items found for this stage.</Text>}
              {pagedStageFilteredItems.map(item => {
                const image = getPrimaryItemImage(item);
                return (
                  <TouchableOpacity key={item.id} style={s.itemCard} onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id })}>
                    <Image source={{ uri: image }} style={s.itemThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.itemName}>{item.productName}</Text>
                      <Text style={s.itemMeta}>{item.barcode} · {item.orderNumber} · {item.currentStage}{item.bundleLabel ? ` · Piece ${item.bundleLabel}` : ''}</Text>
                      <Text style={s.itemMeta}>{item.assignedWorkerName ? `Assigned: ${item.assignedWorkerName}` : 'Unassigned'} · {item.priority}</Text>
                      {(item.customerNote || item.adminNote || item.sharedInstructions) ? (
                        <View style={s.itemNoteWrap}>
                          <Text style={s.itemNoteText} numberOfLines={1}>Customer: {item.customerNote || 'No note'}</Text>
                          <Text style={s.itemNoteText} numberOfLines={1}>Manager: {item.adminNote || item.sharedInstructions || 'No note'}</Text>
                        </View>
                      ) : null}
                      {isAdmin && (
                        <Text style={s.itemMeta}>
                          Inventory: {!item.inventoryReviewed ? 'Pending review' : (item.inventoryAvailable ? 'In stock' : 'Not in stock')}
                        </Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })}
              {stageFilteredItems.length > pagedStageFilteredItems.length ? (
                <TouchableOpacity
                  style={s.loadMoreBtn}
                  onPress={() => setItemRenderLimit((prev) => prev + LIST_RENDER_STEP)}
                >
                  <Text style={s.loadMoreText}>Load more items ({stageFilteredItems.length - pagedStageFilteredItems.length} remaining)</Text>
                </TouchableOpacity>
              ) : null}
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
                  onReject={() => handleRejectOrder(o.id)}
                  onView={() => navigation.navigate('OrderDetailScreen', { orderId: o.id })}
                  onSizeConfirm={() => handleVerifySize(o.id)}
                  onCall={() => Linking.openURL(`tel:${o.phone}`).catch(() => Alert.alert('Call failed', 'Could not open the dialer.'))}
                />
              ))}
            </View>
          )}

          {tab === 'review' && (
            <View style={s.listContainer}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.reviewFilterRow}>
                {[
                  ['queue', 'To Review'],
                  ['all', 'All'],
                  ['cod', 'COD'],
                  ['prepaid', 'Prepaid'],
                  ['inventory', 'In Inventory'],
                  ['not-inventory', 'Not In Inventory'],
                ].map(([value, label]) => (
                  <TouchableOpacity
                    key={value}
                    style={[s.reviewChip, reviewFilter === value && s.reviewChipActive]}
                    onPress={() => setReviewFilter(value as any)}
                  >
                    <Text style={[s.reviewChipText, reviewFilter === value && s.reviewChipTextActive]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {reviewItems.length === 0 ? <Text style={s.emptyText}>No review items found.</Text> : pagedReviewItems.map(item => (
                <View key={item.id} style={s.reviewCard}>
                  <View style={s.reviewHeader}>
                    <View>
                      <Text style={s.reviewOrder}>{item.reviewOrderNumber}</Text>
                      <Text style={s.reviewCustomer}>{item.reviewCustomer}</Text>
                    </View>
                    <View style={[s.payChip, { backgroundColor: item.reviewPaymentType === 'cod' ? Colors.warningDim : Colors.successDim }]}>
                      <Text style={[s.payText, { color: item.reviewPaymentType === 'cod' ? Colors.warning : Colors.success }]}>{item.reviewPaymentType.toUpperCase()}</Text>
                    </View>
                  </View>

                  <Text style={s.reviewName}>{item.productName}</Text>
                  <Text style={s.reviewMeta}>Size {item.size} · {item.sku} · {item.currentStage}</Text>
                  <Text style={s.reviewMeta}>
                    Inventory Decision: {item.reviewInventoryReviewed ? (item.inventoryAvailable ? 'In Inventory' : 'Not In Inventory') : 'Pending'} · Size Verified: {item.reviewSizeVerified ? 'Yes' : 'No'}
                  </Text>
                  <View style={s.reviewNotesRow}>
                    <View style={s.reviewNoteCard}>
                      <Text style={s.reviewNoteLabel}>Customer Note</Text>
                      <Text style={s.reviewNoteValue}>{item.customerNote || 'No customer note.'}</Text>
                    </View>
                    <View style={s.reviewNoteCard}>
                      <Text style={s.reviewNoteLabel}>Manager / Admin Note</Text>
                      <Text style={s.reviewNoteValue}>{item.adminNote || item.sharedInstructions || 'No manager note.'}</Text>
                    </View>
                  </View>
                  <View style={s.reviewActionRow}>
                    <TouchableOpacity
                      style={[s.reviewActionBtn, s.reviewOkBtn]}
                      onPress={() => handleReviewInventory(item, true)}
                      disabled={actionLoading || item.reviewInventoryReviewed}
                    >
                      <Text style={s.reviewOkText}>In Inventory</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[s.reviewActionBtn, s.reviewNoBtn]}
                      onPress={() => handleReviewInventory(item, false)}
                      disabled={actionLoading || item.reviewInventoryReviewed}
                    >
                      <Text style={s.reviewNoText}>Not In Inventory</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity style={s.reviewLinkBtn} onPress={() => navigation.navigate('OrderDetailScreen', { orderId: item.reviewOrderId })}>
                    <Text style={s.reviewLinkText}>Open Order</Text>
                  </TouchableOpacity>
                </View>
              ))}
              {reviewItems.length > pagedReviewItems.length ? (
                <TouchableOpacity
                  style={s.loadMoreBtn}
                  onPress={() => setReviewRenderLimit((prev) => prev + LIST_RENDER_STEP)}
                >
                  <Text style={s.loadMoreText}>Load more review items ({reviewItems.length - pagedReviewItems.length} remaining)</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}

          {tab === 'inventory' && (
            <View style={s.listContainer}>
              <View style={s.sectionHeaderRow}>
                <Text style={s.sectionTitle}>Fabric Inventory</Text>
              </View>
              {fabricInventory.length === 0 ? <Text style={s.emptyText}>No fabric inventory found.</Text> : pagedFabricInventory.map(fabric => (
                <View key={fabric.id} style={[
                  s.fabricCard,
                  fabricHealth(fabric) === 'red' ? s.fabricCardRed : fabricHealth(fabric) === 'yellow' ? s.fabricCardYellow : s.fabricCardGreen,
                ]}>
                  <View style={s.fabricInfo}>
                    <Text style={s.fabricName}>{fabric.fabricName}</Text>
                    <Text style={s.fabricMeta}>{fabric.color} · {fabric.sku}</Text>
                    <Text style={s.fabricMeta}>Low stock at {fabric.lowStockThreshold} meters</Text>
                  </View>
                  <View style={s.invQtyBox}>
                    <Text style={[s.invQty, fabric.stockMeters <= fabric.lowStockThreshold && { color: Colors.danger }]}>{fabric.stockMeters.toFixed(1)}</Text>
                    <Text style={s.invQtyLabel}>M</Text>
                  </View>
                </View>
              ))}

              {canReviewQueue ? (
                <>
                  <View style={s.sectionHeaderRow}>
                    <Text style={s.sectionTitle}>Product Fabric Usage Rules</Text>
                  </View>
                  <View style={s.ruleFormCard}>
                    <TextInput style={s.input} placeholder="SKU (preferred)" placeholderTextColor={Colors.textMuted} value={ruleSku} onChangeText={setRuleSku} />
                    <TextInput style={s.input} placeholder="Product Name (fallback)" placeholderTextColor={Colors.textMuted} value={ruleProductName} onChangeText={setRuleProductName} />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.roleGrid}>
                      {fabricInventory.map((fabric) => (
                        <TouchableOpacity
                          key={fabric.id}
                          style={[s.roleChip, ruleFabricId === fabric.id && s.roleChipActive]}
                          onPress={() => setRuleFabricId(fabric.id)}
                        >
                          <Text style={[s.roleText, ruleFabricId === fabric.id && s.roleTextActive]}>{fabric.fabricName}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                    <TextInput style={s.input} placeholder="Meters per unit" placeholderTextColor={Colors.textMuted} value={ruleMetersPerUnit} onChangeText={setRuleMetersPerUnit} keyboardType="decimal-pad" />
                    <TouchableOpacity style={[s.mBtn, s.mSaveBtn]} onPress={saveFabricRule} disabled={actionLoading}>
                      <Text style={s.mSaveText}>Add Fabric Rule</Text>
                    </TouchableOpacity>
                  </View>

                  {fabricRules.length === 0 ? <Text style={s.emptyText}>No fabric rules configured.</Text> : fabricRules.map((rule) => {
                    const ruleFabric = fabricInventory.find((fabric) => fabric.id === rule.fabricId);
                    return (
                      <View key={rule.id} style={s.fabricRuleCard}>
                        <View style={s.fabricInfo}>
                          <Text style={s.fabricName}>{rule.sku || rule.productName}</Text>
                          <Text style={s.fabricMeta}>{ruleFabric?.fabricName || rule.fabricId} · {rule.metersPerUnit}m per unit</Text>
                        </View>
                        <TouchableOpacity style={s.removeBtn} onPress={() => removeFabricRule(rule.id)}>
                          <Text style={s.removeBtnText}>Remove</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </>
              ) : null}

              <View style={s.sectionHeaderRow}>
                <Text style={s.sectionTitle}>Stock Overview</Text>
              </View>
              {inventory.length === 0 ? <Text style={s.emptyText}>No inventory found.</Text> : pagedInventory.map(inv => (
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
              {(fabricInventory.length > pagedFabricInventory.length || inventory.length > pagedInventory.length) ? (
                <TouchableOpacity
                  style={s.loadMoreBtn}
                  onPress={() => setInventoryRenderLimit((prev) => prev + LIST_RENDER_STEP)}
                >
                  <Text style={s.loadMoreText}>Load more inventory rows</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}

          {tab === 'team' && canManageUsers && (
            <View style={s.listContainer}>
              <View style={s.sectionHeaderRow}>
                <Text style={s.sectionTitle}>Manage Workers</Text>
                <TouchableOpacity
                  style={s.addBtn}
                  onPress={() => {
                    setEditingUserId(null);
                    setNewUserName('');
                    setNewUserPhone('');
                    setNewUserEmail('');
                    setNewUserRole(isAdmin ? 'customer_support' : 'tailor');
                    setShowAddUser(true);
                  }}
                >
                  <Text style={s.addBtnText}>+ Add User</Text>
                </TouchableOpacity>
              </View>
              {workers.length === 0 ? <Text style={s.emptyText}>No workers active.</Text> : pagedWorkers.map(w => (
                <View key={w.id} style={s.wCard}>
                  <View style={s.wInfo}>
                    <Text style={s.wName}>{w.name}</Text>
                    <Text style={s.wRole}>{ROLE_LABELS[w.role] || w.role}</Text>
                    <Text style={s.wRole}>{w.phone}</Text>
                    {w.email ? <Text style={s.wRole}>{w.email}</Text> : null}
                    <Text style={s.wRole}>Completed Today: {w.completedToday}</Text>
                    <Text style={s.wRole}>Earnings Today: ₹{w.earningsToday || 0}</Text>
                    <Text style={s.wRole}>Weekly Earnings: ₹{Math.round(Number(w.earningsWeek || 0))}</Text>
                    <Text style={s.wRole}>Productivity: {Math.round(Number(w.productivityScore || 0))}% · Avg lead {Number(w.averageLeadHours || 0).toFixed(1)}h</Text>
                    <WorkerTrendChart series={w.dailySeries || []} />
                  </View>
                  <View style={s.wActions}>
                    <View style={s.wLoad}>
                      <Text style={s.wLoadVal}>{w.activeItems}</Text>
                      <Text style={s.wLoadLabel}>Active Tasks</Text>
                    </View>
                    <TouchableOpacity style={s.profileBtn} onPress={() => setSelectedWorker(w)}>
                      <Text style={s.profileBtnText}>Profile</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={s.callBtn}
                      onPress={() => Linking.openURL(`tel:${w.phone}`).catch(() => Alert.alert('Call failed', 'Could not open the dialer.'))}
                    >
                      <Text style={s.callBtnText}>Call</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.editBtn} onPress={() => handleEditUser(w)}>
                      <Text style={s.editBtnText}>Edit</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.removeBtn} onPress={() => handleRemoveUser(w.id)}>
                      <Text style={s.removeBtnText}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
              {workers.length > pagedWorkers.length ? (
                <TouchableOpacity
                  style={s.loadMoreBtn}
                  onPress={() => setTeamRenderLimit((prev) => prev + LIST_RENDER_STEP)}
                >
                  <Text style={s.loadMoreText}>Load more team members ({workers.length - pagedWorkers.length} remaining)</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
          <View style={{ height: 60 }} />
        </ScrollView>
      )}

      {/* Add User Modal */}
      <Modal visible={showAddUser} transparent animationType="slide">
        <View style={s.modalBackdrop}>
          <View style={s.modalContent}>
            <Text style={s.modalTitle}>{editingUserId ? 'Edit Worker' : 'Add New Worker'}</Text>
            
            <TextInput style={s.input} placeholder="Full Name" placeholderTextColor={Colors.textMuted} value={newUserName} onChangeText={setNewUserName} />
            <TextInput style={s.input} placeholder="Phone Number (10 digits)" placeholderTextColor={Colors.textMuted} value={newUserPhone} onChangeText={setNewUserPhone} keyboardType="phone-pad" maxLength={10} />
            <TextInput style={s.input} placeholder="Email Address (optional)" placeholderTextColor={Colors.textMuted} value={newUserEmail} onChangeText={setNewUserEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
            
            <Text style={s.label}>Select Role:</Text>
            <View style={s.roleGrid}>
              {availableRoleOptions.map(role => (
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
              <TouchableOpacity style={[s.mBtn, s.mCancelBtn]} onPress={() => { setShowAddUser(false); setEditingUserId(null); setNewUserName(''); setNewUserPhone(''); setNewUserEmail(''); setNewUserRole(isAdmin ? 'customer_support' : 'tailor'); }}>
                <Text style={s.mCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.mBtn, s.mSaveBtn]} onPress={handleSaveUser} disabled={actionLoading}>
                {actionLoading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.mSaveText}>{editingUserId ? 'Save Changes' : 'Add User'}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!selectedWorker}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedWorker(null)}
      >
        <View style={s.modalBackdrop}>
          <View style={s.profileModalContent}>
            {!selectedWorker ? null : (
              <>
                <Text style={s.modalTitle}>Worker Profile</Text>
                <Text style={s.profileName}>{selectedWorker.name}</Text>
                <Text style={s.profileMeta}>{ROLE_LABELS[selectedWorker.role] || selectedWorker.role}</Text>
                <Text style={s.profileMeta}>{selectedWorker.phone}</Text>
                {selectedWorker.email ? <Text style={s.profileMeta}>{selectedWorker.email}</Text> : null}

                <View style={s.profileStatsGrid}>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Active</Text><Text style={s.profileStatValue}>{selectedWorker.activeItems}</Text></View>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Done Today</Text><Text style={s.profileStatValue}>{selectedWorker.completedToday}</Text></View>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Today Earn</Text><Text style={s.profileStatValue}>Rs {Math.round(Number(selectedWorker.earningsToday || 0))}</Text></View>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Week Earn</Text><Text style={s.profileStatValue}>Rs {Math.round(Number(selectedWorker.earningsWeek || 0))}</Text></View>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Productivity</Text><Text style={s.profileStatValue}>{Math.round(Number(selectedWorker.productivityScore || 0))}%</Text></View>
                  <View style={s.profileStatCard}><Text style={s.profileStatLabel}>Avg Lead</Text><Text style={s.profileStatValue}>{Number(selectedWorker.averageLeadHours || 0).toFixed(1)}h</Text></View>
                </View>

                <Text style={s.profileSectionTitle}>7-Day Earnings Trend</Text>
                <WorkerTrendChart series={selectedWorker.dailySeries || []} />

                <Text style={s.profileSectionTitle}>Recent Items</Text>
                <ScrollView style={s.profileItemsList} contentContainerStyle={{ gap: 8 }}>
                  {selectedWorkerItems.length ? selectedWorkerItems.map((item) => (
                    <View key={item.id} style={s.profileItemRow}>
                      <Text style={s.profileItemTitle}>{item.productName}</Text>
                      <Text style={s.profileItemMeta}>{item.orderNumber} • {item.currentStage}</Text>
                      <Text style={s.profileItemMeta}>Due {item.dueDate || 'n/a'} • SKU {item.sku}</Text>
                    </View>
                  )) : <Text style={s.wTrendEmpty}>No recent item activity found.</Text>}
                </ScrollView>

                <TouchableOpacity style={[s.mBtn, s.mCancelBtn]} onPress={() => setSelectedWorker(null)}>
                  <Text style={s.mCancelText}>Close Profile</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      {banner ? (
        <View pointerEvents="none" style={s.bannerWrap}>
          <View
            style={[
              s.bannerCard,
              banner.type === 'success' ? s.bannerSuccess : null,
              banner.type === 'error' ? s.bannerError : null,
              banner.type === 'info' ? s.bannerInfo : null,
            ]}
          >
            {syncingOrders && banner.type === 'info' ? <ActivityIndicator color={Colors.info} size="small" /> : null}
            <Text
              style={[
                s.bannerText,
                banner.type === 'success' ? s.bannerTextSuccess : null,
                banner.type === 'error' ? s.bannerTextError : null,
                banner.type === 'info' ? s.bannerTextInfo : null,
              ]}
            >
              {banner.message}
            </Text>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
};

const TabItem = ({ label, active, onPress, badge }: any) => (
  <TouchableOpacity style={[s.tabItem, active && s.tabItemActive]} onPress={onPress}>
    <Text style={[s.tabText, active && s.tabTextActive]}>{label}</Text>
    {badge > 0 && <View style={s.tabBadge}><Text style={s.tabBadgeText}>{badge}</Text></View>}
  </TouchableOpacity>
);

const WorkerTrendChart = ({ series }: { series: Array<{ date: string; completedItems: number; earnings: number }> }) => {
  if (!series.length) return <Text style={s.wTrendEmpty}>No trend yet</Text>;
  const max = Math.max(1, ...series.map(row => row.earnings));
  return (
    <View style={s.wTrendWrap}>
      {series.map((row) => {
        const height = Math.max(6, Math.round((row.earnings / max) * 32));
        return (
          <View key={row.date} style={s.wTrendCol}>
            <View style={[s.wTrendBar, { height }]} />
            <Text style={s.wTrendLabel}>{row.date.slice(5)}</Text>
          </View>
        );
      })}
    </View>
  );
};

const ManufacturingOverview = ({ stats, isAdmin, onOpenStage }: { stats: any, isAdmin: boolean, onOpenStage: (stage: string) => void }) => (
  <View style={s.overviewContainer}>
    {isAdmin && (
      <View style={{marginBottom: 20}}>
        <Text style={s.sectionTitle}>Reports & Analytics</Text>
        <View style={s.grid}>
          <StatCard label="Daily Orders" value={stats?.dailyOrders} color={Colors.brand} />
          <StatCard label="Orders in Prod" value={stats?.ordersInProduction} color={Colors.brand} />
          <StatCard label="Daily Earnings" value={`₹${stats?.dailyEarnings || 0}`} color={Colors.success} />
          <StatCard label="Completed Orders" value={stats?.completedOrders} color={Colors.success} />
          <StatCard label="Completed Items" value={stats?.completedItems} color={Colors.success} onPress={() => onOpenStage('readyForShipping')} />
          <StatCard label="Ready to Ship" value={stats?.readyForShipping} color={Colors.info} onPress={() => onOpenStage('readyForShipping')} />
          <StatCard label="Delayed Orders" value={stats?.delayedOrders} color={Colors.danger} />
          <StatCard label="Delayed Items" value={stats?.delayedItems} color={Colors.danger} />
          <StatCard label="Urgent Items" value={stats?.urgent} color={Colors.warning} />
          <StatCard label="Team Size" value={stats?.workers} color={Colors.info} />
          <StatCard label="Tailor Prod." value={`${stats?.tailorProductivity}%`} color={Colors.success} />
          <StatCard label="Handwork Prod." value={`${stats?.handworkProductivity}%`} color={Colors.info} />
          <StatCard label="QC Rejections" value={`${stats?.qcRejectionRate}%`} color={Colors.warning} />
          <StatCard label="Inv. Usage" value={`${stats?.inventoryUsage}%`} color={Colors.info} />
          <StatCard label="Low Fabric" value={stats?.fabricLowStockCount} color={Colors.warning} />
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

const OrderCard = ({ order, type, onConfirm, onReject, onView, onCall, onSizeConfirm }: any) => (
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
      {type === 'cod' ? (
        <View style={s.cardButtonRow}>
          <TouchableOpacity style={[s.oBtn, s.btnReject]} onPress={onReject}>
            <Text style={s.btnTextReject}>Reject</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.oBtn, s.btnConfirm]} onPress={onConfirm}>
            <Text style={s.btnTextConfirm}>Accept</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={s.cardButtonRow}>
          {order.sizeVerified ? null : (
            <TouchableOpacity style={[s.oBtn, s.btnReview]} onPress={onSizeConfirm}>
              <Text style={s.btnTextReview}>Confirm Size</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[s.oBtn, s.btnReview]} onPress={onView}>
            <Text style={s.btnTextReview}>Review & Edit</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.oBtn, s.btnConfirm]} onPress={onCall}>
            <Text style={s.btnTextConfirm}>Call Customer</Text>
          </TouchableOpacity>
        </View>
      )}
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
  header:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.md, backgroundColor: Colors.bg1 },
  headerLeft:    { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  subHeader:     { backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border, paddingBottom: Spacing.sm },
  subHeaderScroll: { paddingHorizontal: Spacing.xl, flexDirection: 'row', gap: 12, alignItems: 'center' },
  modeSwitchRow: { flexDirection: 'row', gap: 8 },
  modeChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border },
  modeChipActive: { backgroundColor: Colors.brandDim, borderColor: Colors.brand },
  modeChipText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  modeChipTextActive: { color: Colors.brand, fontWeight: '800' },
  headerPrimaryActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginBottom: 8 },
  brandTitle:    { ...Typography.xl, fontWeight: '900', color: Colors.brand, letterSpacing: 2, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif' },
  userName:      { ...Typography.sm, color: Colors.textSecondary, marginTop: 4 },
  logoutBtn:     { paddingVertical: 8, paddingHorizontal: 14, borderRadius: Radius.md, backgroundColor: Colors.bg0 },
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
  alertCard:     { marginHorizontal: Spacing.xl, marginTop: Spacing.lg, marginBottom: Spacing.sm, padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: Colors.warningDim, borderWidth: 1, borderColor: Colors.warning + '30' },
  alertTitle:    { ...Typography.base, color: Colors.warning, fontWeight: '900', marginBottom: 8 },
  alertText:     { ...Typography.sm, color: Colors.textPrimary, marginTop: 4 },
  fabricCard:    { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', ...shadow },
  fabricCardGreen: { borderLeftWidth: 4, borderLeftColor: '#2f7d4a' },
  fabricCardYellow: { borderLeftWidth: 4, borderLeftColor: '#b86000' },
  fabricCardRed: { borderLeftWidth: 4, borderLeftColor: '#a01f2e' },
  fabricInfo:    { flex: 1 },
  fabricName:    { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  fabricMeta:    { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  ruleFormCard:  { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: 12, ...shadow },
  fabricRuleCard: { flexDirection: 'row', backgroundColor: Colors.bg1, padding: Spacing.md, borderRadius: Radius.lg, marginBottom: 10, alignItems: 'center', ...shadow },
  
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
  cardButtonRow: { flexDirection: 'row', gap: 10 },
  oBtn:          { paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  btnConfirm:    { backgroundColor: Colors.brand },
  btnReject:     { backgroundColor: Colors.dangerDim, flex: 1 },
  btnReview:     { backgroundColor: Colors.bg2, flex: 1 },
  btnTextConfirm:{ color: Colors.white, fontWeight: '800', ...Typography.sm },
  btnTextReject: { color: Colors.danger, fontWeight: '800', ...Typography.sm },
  btnTextReview: { color: Colors.textPrimary, fontWeight: '800', ...Typography.sm },

  reviewFilterRow: { paddingBottom: 12 },
  reviewChip:      { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border, marginRight: 8 },
  reviewChipActive:{ backgroundColor: Colors.brand, borderColor: Colors.brand },
  reviewChipText:  { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  reviewChipTextActive: { color: Colors.white },
  reviewCard:      { backgroundColor: Colors.bg1, padding: Spacing.lg, borderRadius: Radius.lg, marginBottom: 14, ...shadow },
  reviewHeader:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  reviewOrder:     { ...Typography.sm, color: Colors.textSecondary, fontWeight: '800' },
  reviewCustomer:  { ...Typography.base, color: Colors.textPrimary, fontWeight: '900', marginTop: 2 },
  reviewName:      { ...Typography.lg, color: Colors.textPrimary, fontWeight: '800' },
  reviewMeta:      { ...Typography.sm, color: Colors.textMuted, marginTop: 6 },
  reviewNote:      { ...Typography.sm, color: Colors.info, marginTop: 8, fontWeight: '700' },
  reviewNotesRow:  { flexDirection: 'row', gap: 10, marginTop: 8 },
  reviewNoteCard:  { flex: 1, backgroundColor: Colors.bg0, borderRadius: Radius.md, padding: 10, borderWidth: 1, borderColor: Colors.border },
  reviewNoteLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4, fontWeight: '800' },
  reviewNoteValue: { ...Typography.xs, color: Colors.textPrimary, lineHeight: 18, fontWeight: '600' },
  reviewActionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  reviewActionBtn: { flex: 1, paddingVertical: 12, borderRadius: Radius.md, alignItems: 'center' },
  reviewOkBtn:    { backgroundColor: Colors.successDim },
  reviewOkText:    { color: Colors.success, fontWeight: '800', ...Typography.sm },
  reviewNoBtn:    { backgroundColor: Colors.dangerDim },
  reviewNoText:    { color: Colors.danger, fontWeight: '800', ...Typography.sm },
  reviewLinkBtn:   { marginTop: 12, alignItems: 'center', paddingVertical: 10, borderRadius: Radius.md, backgroundColor: Colors.bg2 },
  reviewLinkText:  { color: Colors.textPrimary, fontWeight: '800', ...Typography.sm },

  itemCard:      { flexDirection: 'row', backgroundColor: Colors.bg1, padding: Spacing.md, borderRadius: Radius.lg, marginBottom: 12, alignItems: 'center', gap: 12, ...shadow },
  itemThumb:     { width: 64, height: 64, borderRadius: Radius.md, backgroundColor: Colors.bg2 },
  itemName:      { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  itemMeta:      { ...Typography.sm, color: Colors.textMuted, marginTop: 4 },
  itemNoteWrap:  { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.border },
  itemNoteText:  { ...Typography.xs, color: Colors.textSecondary, fontWeight: '600' },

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
  wInfo:         { flex: 1 },
  wName:         { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  wRole:         { ...Typography.sm, color: Colors.textSecondary, marginTop: 2 },
  wTrendWrap:    { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 10, paddingVertical: 6, paddingHorizontal: 8, backgroundColor: Colors.bg0, borderRadius: Radius.md },
  wTrendCol:     { flex: 1, alignItems: 'center' },
  wTrendBar:     { width: '75%', borderRadius: Radius.sm, backgroundColor: Colors.brand },
  wTrendLabel:   { ...Typography.xs, color: Colors.textMuted, marginTop: 3 },
  wTrendEmpty:   { ...Typography.xs, color: Colors.textMuted, marginTop: 8 },
  wActions:      { alignItems: 'flex-end', gap: 6, paddingLeft: 8 },
  wLoad:         { alignItems: 'flex-end' },
  wLoadVal:      { ...Typography.lg, color: Colors.info, fontWeight: '900' },
  wLoadLabel:    { ...Typography.xs, color: Colors.textMuted },
  profileBtn:    { paddingVertical: 8, paddingHorizontal: 12, backgroundColor: Colors.bg2, borderRadius: Radius.sm },
  profileBtnText:{ color: Colors.textPrimary, fontWeight: '700', ...Typography.xs },
  callBtn:       { paddingVertical: 8, paddingHorizontal: 12, backgroundColor: Colors.successDim, borderRadius: Radius.sm },
  callBtnText:   { color: Colors.success, fontWeight: '800', ...Typography.xs },
  editBtn:       { padding: 8, backgroundColor: Colors.infoDim, borderRadius: Radius.sm },
  editBtnText:   { color: Colors.info, fontWeight: '700', ...Typography.xs },
  removeBtn:     { padding: 8, backgroundColor: Colors.dangerDim, borderRadius: Radius.sm },
  removeBtnText: { color: Colors.danger, fontWeight: '700', ...Typography.xs },

  empty:         { paddingVertical: 40, alignItems: 'center' },
  emptyText:     { color: Colors.textMuted, ...Typography.base, fontStyle: 'italic' },
  loadMoreBtn:   { alignSelf: 'center', marginTop: 6, marginBottom: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: Radius.md, backgroundColor: Colors.bg1, borderWidth: 1, borderColor: Colors.border },
  loadMoreText:  { ...Typography.sm, color: Colors.brand, fontWeight: '800' },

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
  profileModalContent: { backgroundColor: Colors.bg1, borderRadius: Radius.lg, padding: Spacing.xl, maxHeight: '88%', ...shadow },
  profileName: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900' },
  profileMeta: { ...Typography.sm, color: Colors.textSecondary, marginTop: 2 },
  profileStatsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 14, marginBottom: 10 },
  profileStatCard: { width: '48%', backgroundColor: Colors.bg0, borderRadius: Radius.md, padding: 10, marginBottom: 8 },
  profileStatLabel: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  profileStatValue: { ...Typography.base, color: Colors.textPrimary, fontWeight: '900', marginTop: 4 },
  profileSectionTitle: { ...Typography.base, color: Colors.textPrimary, fontWeight: '800', marginTop: 8, marginBottom: 6 },
  profileItemsList: { maxHeight: 180, marginBottom: 10 },
  profileItemRow: { backgroundColor: Colors.bg0, borderRadius: Radius.md, padding: 10 },
  profileItemTitle: { ...Typography.sm, color: Colors.textPrimary, fontWeight: '800' },
  profileItemMeta: { ...Typography.xs, color: Colors.textSecondary, marginTop: 2 },
  bannerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    alignItems: 'center',
  },
  bannerCard: {
    width: '100%',
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    ...shadow,
  },
  bannerInfo: {
    backgroundColor: Colors.infoDim,
    borderColor: Colors.info + '44',
  },
  bannerSuccess: {
    backgroundColor: Colors.successDim,
    borderColor: Colors.success + '44',
  },
  bannerError: {
    backgroundColor: Colors.dangerDim,
    borderColor: Colors.danger + '44',
  },
  bannerText: {
    ...Typography.sm,
    fontWeight: '800',
    flexShrink: 1,
  },
  bannerTextInfo: {
    color: Colors.info,
  },
  bannerTextSuccess: {
    color: Colors.success,
  },
  bannerTextError: {
    color: Colors.danger,
  },
});
