import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  FlatList,
  RefreshControl,
} from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../../api/client';
import { Colors, Shadows, Spacing, Typography } from '../../../theme';
import { SafeAreaView } from 'react-native-safe-area-context';

type CustomerHistoryOrder = {
  id: string;
  orderNumber: string;
  createdAt?: string;
  status: string;
  fulfillmentStatus?: string;
  orderValue: number;
  totalItems: number;
  productNames: string[];
  paymentType?: string;
};

type CustomerHistoryPayload = {
  customer?: {
    id?: string;
    name?: string;
    email?: string;
    phone?: string;
  };
  totalOrders: number;
  deliveredOrders: number;
  rtoOrders: number;
  cancelledOrders: number;
  totalSpent?: number;
  previousProducts: string[];
  page: number;
  pageSize: number;
  pageCount: number;
  orders: CustomerHistoryOrder[];
};

export const CustomerHistoryScreen = () => {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { customerKey } = route.params || {};

  const [history, setHistory] = useState<CustomerHistoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchHistory = useCallback(async () => {
    if (!customerKey) return;
    setLoading(true);
    setError(null);
    try {
      const response = await apiClient.get<CustomerHistoryPayload>(
        `/customers/history?q=${encodeURIComponent(customerKey)}&page=1&pageSize=50`
      );
      setHistory(response.data);
    } catch (err: any) {
      setError(err.message || 'Unable to load customer history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [customerKey]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  const onRefresh = () => {
    setRefreshing(true);
    void fetchHistory();
  };

  const formatCurrency = (value: number) => {
    return `₹${value.toLocaleString('en-IN')}`;
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'N/A';
    return new Date(dateStr).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  if (loading && !history) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={Colors.brand} />
        <Text style={styles.loadingText}>Loading history...</Text>
      </View>
    );
  }

  const renderOrderCard = ({ item }: { item: CustomerHistoryOrder }) => (
    <TouchableOpacity
      style={styles.orderCard}
      onPress={() => navigation.navigate('OrderDetailScreen', { orderId: item.id })}
    >
      <View style={styles.orderHeader}>
        <Text style={styles.orderNumber}>#{item.orderNumber}</Text>
        <View style={[styles.statusPill, styles[`status_${item.status}` as any]]}>
          <Text style={styles.statusText}>{item.status.toUpperCase()}</Text>
        </View>
      </View>

      <View style={styles.orderDetails}>
        <View style={styles.detailRow}>
          <Ionicons name="cube-outline" size={14} color={Colors.textSecondary} />
          <Text style={styles.detailText}>{item.totalItems} Items</Text>
        </View>
        <View style={styles.detailRow}>
          <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
          <Text style={styles.detailText}>{formatDate(item.createdAt)}</Text>
        </View>
        <View style={styles.detailRow}>
          <Ionicons name="cash-outline" size={14} color={Colors.textSecondary} />
          <Text style={styles.detailText}>{formatCurrency(item.orderValue)}</Text>
        </View>
      </View>

      <View style={styles.productNamesContainer}>
        <Text style={styles.productNames} numberOfLines={2}>
          {item.productNames.join(', ')}
        </Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
          <Ionicons name="chevron-back" size={24} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View>
          <Text style={styles.headerTitle}>Customer History</Text>
          <Text style={styles.headerSubtitle}>{history?.customer?.name || customerKey}</Text>
        </View>
      </View>

      <FlatList
        data={history?.orders || []}
        keyExtractor={(item) => item.id}
        renderItem={renderOrderCard}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[Colors.brand]} />
        }
        ListHeaderComponent={
          <>
            <View style={styles.statsGrid}>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{history?.totalOrders || 0}</Text>
                <Text style={styles.statLabel}>Orders</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{history?.deliveredOrders || 0}</Text>
                <Text style={styles.statLabel}>Delivered</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{history?.rtoOrders || 0}</Text>
                <Text style={styles.statLabel}>RTO</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{formatCurrency(history?.totalSpent || 0)}</Text>
                <Text style={styles.statLabel}>Spent</Text>
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Previous Products</Text>
              <View style={styles.productsContainer}>
                {history?.previousProducts.length ? (
                  history.previousProducts.map((p, i) => (
                    <View key={i} style={styles.productTag}>
                      <Text style={styles.productTagText}>{p}</Text>
                    </View>
                  ))
                ) : (
                  <Text style={styles.emptyText}>No previous products found.</Text>
                )}
              </View>
            </View>

            <Text style={styles.sectionTitle}>Recent Orders</Text>
          </>
        }
        ListEmptyComponent={
          !loading ? <Text style={styles.emptyText}>No orders found for this customer.</Text> : null
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg0,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.bg0,
  },
  loadingText: {
    marginTop: 12,
    color: Colors.textSecondary,
    ...Typography.bodyMedium,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backButton: {
    padding: 8,
    marginRight: 8,
  },
  headerTitle: {
    ...Typography.h3,
    color: Colors.textPrimary,
  },
  headerSubtitle: {
    ...Typography.bodySmall,
    color: Colors.textSecondary,
  },
  listContent: {
    padding: Spacing.md,
    paddingBottom: 40,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: Spacing.lg,
  },
  statBox: {
    width: '48%',
    backgroundColor: Colors.bg1,
    padding: Spacing.md,
    borderRadius: 12,
    marginBottom: Spacing.md,
    ...Shadows.sm,
    alignItems: 'center',
  },
  statValue: {
    ...Typography.h3,
    color: Colors.brand,
  },
  statLabel: {
    ...Typography.caption,
    color: Colors.textSecondary,
    marginTop: 4,
  },
  section: {
    marginBottom: Spacing.lg,
  },
  sectionTitle: {
    ...Typography.h4,
    color: Colors.textPrimary,
    marginBottom: Spacing.sm,
  },
  productsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  productTag: {
    backgroundColor: Colors.bg2,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  productTagText: {
    ...Typography.caption,
    color: Colors.textPrimary,
  },
  orderCard: {
    backgroundColor: Colors.bg1,
    borderRadius: 12,
    padding: Spacing.md,
    marginBottom: Spacing.md,
    ...Shadows.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  orderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  orderNumber: {
    ...Typography.h4,
    color: Colors.textPrimary,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.bg1,
  },
  orderDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: Spacing.sm,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  detailText: {
    ...Typography.caption,
    color: Colors.textSecondary,
  },
  productNamesContainer: {
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    paddingTop: Spacing.sm,
  },
  productNames: {
    ...Typography.caption,
    color: Colors.textSecondary,
    fontStyle: 'italic',
  },
  emptyText: {
    ...Typography.bodyMedium,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 20,
  },
  // Status Pill Colors
  status_confirmed: { backgroundColor: '#3b82f6' },
  status_inManufacturing: { backgroundColor: '#f59e0b' },
  status_shipped: { backgroundColor: '#10b981' },
  status_delivered: { backgroundColor: '#059669' },
  status_cancelled: { backgroundColor: '#ef4444' },
  status_pendingConfirmation: { backgroundColor: '#6b7280' },
} as any);
