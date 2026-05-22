import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, ActivityIndicator, ScrollView,
  Image, StyleSheet, RefreshControl, TextInput, Platform, InteractionManager
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuthStore } from '../../../store/useAuthStore';
import { useScanStore } from '../../../store/useScanStore';
import { APP_NAME } from '../../../constants/appConfig';
import { apiClient } from '../../../api/client';
import { Colors, Spacing, Radius, Typography, STAGE_LABELS, ROLE_LABELS } from '../../../theme';
import type { ManufacturingItem, Worker } from '../../../types';
import { prefetchItemsMedia } from '../../../utils/imageCache';
import { getPrimaryItemImage } from '../../../utils/itemMedia';
import { refreshActiveDatabase } from '../../../mock/mockBackend';

// Which stages each role sees in their queue
const ROLE_STAGES: Record<string, string[]> = {
  cutting:  ['readyForCutting', 'inCutting'],
  tailor:   ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'],
  handwork: ['readyForHandwork', 'inHandwork'],
  qc:       ['readyForQc'],
  packing:  ['readyForPackaging'],
};

const getEffectiveStage = (item: ManufacturingItem) => String(item.currentStage || item.workflowStatus || '').trim();

const formatDualSku = (value: string) => {
  const token = String(value || '').trim().toUpperCase();
  const match = token.match(/(KS\d{1,3}[A-Z]\d{2,5}D)/);
  if (match) return match[1];
  return token.replace(/\s*-\s*/g, '-');
};

const getTimelineWorker = (item: ManufacturingItem, stageName: string) => {
  const entry = [...(item.stageTimeline || [])].reverse().find((row) => row.stage === stageName);
  return entry?.workerName || '';
};

function StageBadge({ stage }: { stage: string }) {
  const sc = (Colors.stages as any)[stage] || Colors.stages.default;
  return (
    <View style={[s.stageBadge, { backgroundColor: sc.bg, borderColor: sc.border }]}>
      <Text style={[s.stageBadgeText, { color: sc.text }]}>{STAGE_LABELS[stage] || stage}</Text>
    </View>
  );
}

function PriorityBar({ priority }: { priority: string }) {
  const color = (Colors.priority as any)[priority] || Colors.textMuted;
  return <View style={[s.priorityBar, { backgroundColor: color }]} />;
}

function TrendBars({ dailySeries }: { dailySeries: Array<{ date: string; completedItems: number; earnings: number }> }) {
  if (!dailySeries.length) {
    return <Text style={s.trendEmpty}>No earnings trend yet.</Text>;
  }

  const maxEarnings = Math.max(1, ...dailySeries.map((row) => row.earnings));
  return (
    <View style={s.trendWrap}>
      {dailySeries.map((row) => {
        const barHeight = Math.max(6, Math.round((row.earnings / maxEarnings) * 52));
        return (
          <View key={row.date} style={s.trendCol}>
            <View style={[s.trendBar, { height: barHeight }]} />
            <Text style={s.trendValue}>₹{row.earnings}</Text>
            <Text style={s.trendLabel}>{row.date.slice(5)}</Text>
          </View>
        );
      })}
    </View>
  );
}

export const WorkerDashboard = () => {
  const { user, logout } = useAuthStore();
  const { scannedBarcode } = useScanStore();
  const navigation = useNavigation<any>();
  const [allItems, setAllItems] = useState<ManufacturingItem[]>([]);
  const [filtered, setFiltered]   = useState<ManufacturingItem[]>([]);
  const [myEarnings, setMyEarnings] = useState(0);
  const [myProfile, setMyProfile] = useState<Worker | null>(null);
  const [search, setSearch]       = useState('');
  const [loading, setLoading]     = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stageFilter, setStageFilter] = useState<'all' | 'readyForStitching' | 'inStitching' | 'readyForRework' | 'inRework'>('all');
  const [activeTab, setActiveTab] = useState<'queue' | 'insights'>('queue');

  const stagesForRole = ROLE_STAGES[user?.role || ''] || [];
  const stageFilterOptions = user?.role === 'tailor'
    ? ['all', 'readyForStitching', 'inStitching', 'readyForRework', 'inRework'] as const
    : ([] as const);

  const fetchQueue = useCallback(async () => {
    try {
      const results = await Promise.all(
        stagesForRole.map(stage => apiClient.get<ManufacturingItem[]>(`/items?stage=${stage}`).catch(() => ({ data: [] })))
      );
      const workerRes = await apiClient.get<Worker[]>('/workers').catch(() => ({ data: [] as Worker[] }));
      const merged = results.flatMap(r => r.data);
      const unique = merged.filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
      
      const priorityOrder = ['urgent', 'high', 'medium', 'low'];
      unique.sort((a, b) => {
        // Rule 1: Mine first
        const aMe = a.assignedWorkerId === user?.id ? -1 : 1;
        const bMe = b.assignedWorkerId === user?.id ? -1 : 1;
        if (aMe !== bMe) return aMe - bMe;

        // Rule 2: Priority
        const priorityScore = (p: string) => priorityOrder.indexOf(p);
        const aPrio = priorityScore(a.priority);
        const bPrio = priorityScore(b.priority);
        if (aPrio !== bPrio) return aPrio - bPrio;

        // Rule 3: Recently moved to current stage
        const getMoveTime = (item: ManufacturingItem) => {
          const currentStage = getEffectiveStage(item);
          const entry = [...(item.stageTimeline || [])].reverse().find(t => t.stage === currentStage);
          return entry?.startedAt ? new Date(entry.startedAt).getTime() : 0;
        };
        return getMoveTime(b) - getMoveTime(a);
      });
      setAllItems(unique);
      setFiltered(unique);
      InteractionManager.runAfterInteractions(() => {
        void prefetchItemsMedia(unique.slice(0, 8));
      });
      const workerRow = (workerRes.data || []).find((entry) => entry.id === user?.id) || null;
      setMyEarnings(Number(workerRow?.earningsToday || 0));
      setMyProfile(workerRow);
    } catch (e) {
      console.log('Queue fetch error', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, stagesForRole]);

  useEffect(() => {
    setStageFilter('all');
  }, [user?.role]);

  useFocusEffect(
    useCallback(() => {
      void refreshActiveDatabase().catch(() => undefined).finally(() => {
        void fetchQueue();
      });
      return undefined;
    }, [fetchQueue])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshActiveDatabase().catch(() => undefined);
    await fetchQueue();
  };

  const handleSearch = (text: string) => {
    setSearch(text);
    if (!text.trim()) { setFiltered(allItems); return; }
    const q = text.toLowerCase();
    setFiltered(allItems.filter(i =>
      i.productName.toLowerCase().includes(q) ||
      i.orderId.toLowerCase().includes(q) ||
      i.sku.toLowerCase().includes(q) ||
      i.customer.toLowerCase().includes(q) ||
      String(i.orderNumber || '').toLowerCase().includes(q)
    ));
  };

  const visibleItems = useMemo(() => {
    let base = stageFilter === 'all' ? filtered : filtered.filter((item) => getEffectiveStage(item) === stageFilter);
    // User Request: Hide confirmed orders from the "All" manufacturing view
    if (stageFilter === 'all') {
      base = base.filter(i => getEffectiveStage(i) !== 'confirmed');
    }
    // Only show items assigned to the current worker
    base = base.filter((i) => i.assignedWorkerId === user?.id);
    
    // Only show the item the worker scans and has been assigned to him
    if (scannedBarcode) {
      base = base.filter(i => 
        String(i.barcode || '').trim().toLowerCase() === String(scannedBarcode || '').trim().toLowerCase() ||
        String(i.id || '').trim().toLowerCase() === String(scannedBarcode || '').trim().toLowerCase()
      );
    } else {
      base = [];
    }
    return base;
  }, [filtered, stageFilter, getEffectiveStage, user?.id, scannedBarcode]);

  const emptyTitle = useMemo(() => {
    if (search) return 'No matches';
    if (!scannedBarcode) return 'No active item';
    return 'Not assigned to you';
  }, [search, scannedBarcode]);

  const emptyText = useMemo(() => {
    if (search) return 'No items match your search.';
    if (!scannedBarcode) return 'No items are currently scanned. Scan a barcode to view and start working.';
    return 'The scanned item is not currently assigned to you, or is not in a stage for your role.';
  }, [search, scannedBarcode]);

  const renderItem = ({ item }: { item: ManufacturingItem }) => {
    const isAssigned = item.assignedWorkerId === user?.id;
    const primaryImage = getPrimaryItemImage(item);
    const cutterName = getTimelineWorker(item, 'inCutting') || item.assignedWorkerName || '';
    const tailorName = getTimelineWorker(item, 'inStitching') || getTimelineWorker(item, 'readyForStitching') || '';
    const handworkName = getTimelineWorker(item, 'inHandwork') || (item.assignedWorkerName || '');
    return (
      <TouchableOpacity
        style={[s.card, isAssigned && s.cardAssigned]}
        onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id })}
        activeOpacity={0.75}
      >
        <PriorityBar priority={item.priority} />
        <View style={s.cardInner}>
          {primaryImage ? (
            <Image source={{ uri: primaryImage }} style={s.thumb} resizeMode="cover" />
          ) : (
            <View style={[s.thumb, s.thumbEmpty]}>
              <Text style={s.thumbEmptyText}>No image</Text>
            </View>
          )}
          <View style={s.info}>
            <View style={s.infoTop}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={s.productName} numberOfLines={1}>{item.productName}</Text>
                <Text style={s.orderId}>{item.orderNumber} · {formatDualSku(item.displaySku || item.sku)} · {item.size}{item.bundleLabel ? ` · Piece ${item.bundleLabel}` : ''}</Text>
                {item.subItemLabel ? <Text style={s.subItemTag}>{item.subItemLabel}</Text> : null}
              </View>
              <StageBadge stage={getEffectiveStage(item)} />
            </View>
            <Text style={s.customer}>{item.customer}  ·  Order date: {new Date(item.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</Text>
            {isAssigned && (
              <View style={s.assignedTag}>
                <Text style={s.assignedTagText}>Assigned to me</Text>
              </View>
            )}
            {user?.role === 'handwork' ? (
              <View style={s.roleMetaWrap}>
                <Text style={s.roleMetaText}>Cutter: {cutterName || 'Unassigned'}</Text>
                <Text style={s.roleMetaText}>Tailor: {tailorName || 'Unassigned'}</Text>
                <Text style={s.roleMetaText}>Assigned to (handwork): {handworkName || 'Unassigned'}</Text>
              </View>
            ) : null}
            {item.rejectionReason && (
              <Text style={s.reworkReason} numberOfLines={1}>Rework: {item.rejectionReason}</Text>
            )}
            {(item.customerNote || item.adminNote || item.sharedInstructions) ? (
              <View style={s.notePreviewWrap}>
                <Text style={s.notePreviewText} numberOfLines={1}>Customer: {item.customerNote || 'No note'}</Text>
                <Text style={s.notePreviewText} numberOfLines={1}>Manager: {item.adminNote || item.sharedInstructions || 'No note'}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={s.header}>
        <View style={s.headerLeft}>
          <Text style={s.brandTitle}>{APP_NAME.toUpperCase()}</Text>
          <Text style={s.userName}>{user?.name} · {ROLE_LABELS[user?.role || '']}</Text>
        </View>
        <View style={s.headerRight}>
          <TouchableOpacity style={s.scanBtn} onPress={() => navigation.navigate('ScannerScreen')}>
            <Text style={s.scanBtnText}>Scan Code</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.logoutBtn} onPress={logout}>
            <Text style={s.logoutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Queue info */}
      <View style={s.queueBar}>
        <Text style={s.queueTitle}>{activeTab === 'queue' ? 'My Queue' : 'My Performance'}</Text>
        <View style={s.countChip}>
          <Text style={s.countChipText}>
            {activeTab === 'queue'
              ? `${visibleItems.length} item${visibleItems.length !== 1 ? 's' : ''}`
              : 'Insights'}
          </Text>
        </View>
      </View>

      <View style={s.viewSwitchWrap}>
        <TouchableOpacity
          style={[s.viewSwitchBtn, activeTab === 'queue' && s.viewSwitchBtnActive]}
          onPress={() => setActiveTab('queue')}
          activeOpacity={0.85}
        >
          <Text style={[s.viewSwitchText, activeTab === 'queue' && s.viewSwitchTextActive]}>Queue</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.viewSwitchBtn, activeTab === 'insights' && s.viewSwitchBtnActive]}
          onPress={() => setActiveTab('insights')}
          activeOpacity={0.85}
        >
          <Text style={[s.viewSwitchText, activeTab === 'insights' && s.viewSwitchTextActive]}>Earnings & Productivity</Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'insights' ? (
        <ScrollView
          contentContainerStyle={s.insightsWrap}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
          showsVerticalScrollIndicator={false}
        >
          <View style={s.earningsCard}>
            <Text style={s.earningsLabel}>Today&apos;s Earnings</Text>
            <Text style={s.earningsValue}>₹{myEarnings.toFixed(0)}</Text>
          </View>

          <View style={s.profileCard}>
            <Text style={s.profileTitle}>My Productivity Profile</Text>
            <View style={s.profileStatsRow}>
              <View style={s.profileStat}>
                <Text style={s.profileStatLabel}>Weekly Earnings</Text>
                <Text style={s.profileStatValue}>₹{Number(myProfile?.earningsWeek || 0).toFixed(0)}</Text>
              </View>
              <View style={s.profileStat}>
                <Text style={s.profileStatLabel}>Productivity</Text>
                <Text style={s.profileStatValue}>{Math.round(Number(myProfile?.productivityScore || 0))}%</Text>
              </View>
              <View style={s.profileStat}>
                <Text style={s.profileStatLabel}>Completed</Text>
                <Text style={s.profileStatValue}>{Math.round(Number(myProfile?.totalCompleted || 0))}</Text>
              </View>
            </View>
            <TrendBars dailySeries={myProfile?.dailySeries || []} />
          </View>
        </ScrollView>
      ) : (
        <>
          {stageFilterOptions.length > 0 && (
            <View style={s.stageFilterWrap}>
              <Text style={s.stageFilterLabel}>Tailor queue filters</Text>
              <View style={s.stageFilterRow}>
                {stageFilterOptions.map((stage) => (
                  <TouchableOpacity
                    key={stage}
                    style={[s.stageFilterChip, stageFilter === stage && s.stageFilterChipActive]}
                    onPress={() => setStageFilter(stage)}
                  >
                    <Text style={[s.stageFilterChipText, stageFilter === stage && s.stageFilterChipTextActive]}>
                      {stage === 'all' ? 'All' : STAGE_LABELS[stage] || stage}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* Search */}
          <View style={s.searchBar}>
            <TextInput
              style={s.searchInput}
              value={search}
              onChangeText={handleSearch}
              placeholder="Search by name, order ID, SKU..."
              placeholderTextColor={Colors.textMuted}
            />
            <Text style={s.pullHint}>Pull down from the queue list below to refresh.</Text>
          </View>

          {loading && !refreshing ? (
            <ScrollView
              contentContainerStyle={s.centered}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
            >
              <ActivityIndicator size="large" color={Colors.brand} />
              <Text style={s.loadingText}>Loading queue</Text>
            </ScrollView>
          ) : visibleItems.length === 0 ? (
            <ScrollView
              contentContainerStyle={s.empty}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
            >
              <Text style={s.emptyTitle}>{emptyTitle}</Text>
              <Text style={s.emptyText}>{emptyText}</Text>
              <TouchableOpacity style={s.scanBtn2} onPress={() => navigation.navigate('ScannerScreen')}>
                <Text style={s.scanBtn2Text}>Scan a barcode</Text>
              </TouchableOpacity>
            </ScrollView>
          ) : (
            <FlatList
              data={visibleItems}
              keyExtractor={i => i.id}
              renderItem={renderItem}
              contentContainerStyle={s.list}
              showsVerticalScrollIndicator={false}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
            />
          )}
        </>
      )}
    </SafeAreaView>
  );
};

const shadow = Platform.select({
  ios: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8 },
  android: { elevation: 3 },
});

const s = StyleSheet.create({
  safe:          { flex: 1, backgroundColor: Colors.bg0 },
  header:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, paddingHorizontal: Spacing.xl, paddingVertical: Spacing.lg, backgroundColor: Colors.bg1, borderBottomWidth: 1, borderBottomColor: Colors.border },
  headerLeft:    { flex: 1 },
  brandTitle:    { ...Typography.xl, fontWeight: '900', color: Colors.brand, letterSpacing: 2, fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif' },
  userName:      { ...Typography.sm, color: Colors.textSecondary, marginTop: 4 },
  headerRight:   { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', alignItems: 'center' },
  scanBtn:       { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.md, backgroundColor: Colors.brand },
  scanBtnText:   { ...Typography.sm, color: Colors.white, fontWeight: '800' },
  logoutBtn:     { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.md, backgroundColor: Colors.bg0 },
  logoutText:    { ...Typography.sm, color: Colors.textMuted, fontWeight: '700' },

  queueBar:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.xl, paddingTop: Spacing.lg, paddingBottom: Spacing.sm },
  queueTitle:    { ...Typography.xl, color: Colors.textPrimary, fontWeight: '800' },
  countChip:     { paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radius.full, backgroundColor: Colors.brandDim },
  countChipText: { ...Typography.xs, color: Colors.brand, fontWeight: '800' },
  viewSwitchWrap: { marginHorizontal: Spacing.xl, marginBottom: Spacing.sm, flexDirection: 'row', gap: 8, backgroundColor: Colors.bg1, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, padding: 6 },
  viewSwitchBtn: { flex: 1, borderRadius: Radius.md, paddingVertical: 10, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  viewSwitchBtnActive: { backgroundColor: Colors.brand },
  viewSwitchText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  viewSwitchTextActive: { color: Colors.white },
  stageFilterWrap: { marginHorizontal: Spacing.xl, marginBottom: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: Colors.bg1, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  stageFilterLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '800' },
  stageFilterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stageFilterChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, backgroundColor: Colors.bg0, borderWidth: 1, borderColor: Colors.border },
  stageFilterChipActive: { backgroundColor: Colors.brand, borderColor: Colors.brand },
  stageFilterChipText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },
  stageFilterChipTextActive: { color: Colors.white },

  searchBar:     { marginHorizontal: Spacing.xl, marginBottom: Spacing.md },
  searchInput:   { backgroundColor: Colors.bg1, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: 14, ...Typography.base, color: Colors.textPrimary, ...shadow },
  pullHint:      { ...Typography.xs, color: Colors.textMuted, marginTop: 8, paddingHorizontal: 4 },

  earningsCard:  { marginHorizontal: Spacing.xl, marginBottom: Spacing.sm, padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: Colors.brandDim, borderWidth: 1, borderColor: Colors.brandBorder },
  earningsLabel: { ...Typography.xs, color: Colors.brand, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1 },
  earningsValue: { ...Typography.h1, color: Colors.textPrimary, fontWeight: '900', marginTop: 4 },
  profileCard:   { marginHorizontal: Spacing.xl, marginBottom: Spacing.md, padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: Colors.bg1, borderWidth: 1, borderColor: Colors.border, ...shadow },
  insightsWrap:  { paddingBottom: 30 },
  profileTitle:  { ...Typography.sm, color: Colors.textPrimary, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 },
  profileStatsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  profileStat:   { flex: 1, backgroundColor: Colors.bg0, borderRadius: Radius.md, paddingVertical: 10, paddingHorizontal: 8 },
  profileStatLabel: { ...Typography.xs, color: Colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.7, fontWeight: '700' },
  profileStatValue: { ...Typography.base, color: Colors.textPrimary, fontWeight: '900', marginTop: 4 },
  trendWrap:     { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6, paddingTop: 6 },
  trendCol:      { flex: 1, alignItems: 'center' },
  trendBar:      { width: '68%', borderRadius: Radius.sm, backgroundColor: Colors.info },
  trendValue:    { ...Typography.xs, color: Colors.textMuted, marginTop: 4 },
  trendLabel:    { ...Typography.xs, color: Colors.textDisabled, marginTop: 2 },
  trendEmpty:    { ...Typography.sm, color: Colors.textMuted },

  centered:      { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText:   { ...Typography.sm, color: Colors.textMuted },

  empty:         { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, paddingHorizontal: 40 },
  emptyTitle:    { ...Typography.xl, color: Colors.textPrimary, fontWeight: '800' },
  emptyText:     { ...Typography.sm, color: Colors.textMuted, textAlign: 'center', lineHeight: 22 },
  scanBtn2:      { marginTop: 16, paddingHorizontal: 24, paddingVertical: 14, borderRadius: Radius.md, backgroundColor: Colors.brand },
  scanBtn2Text:  { ...Typography.base, color: Colors.white, fontWeight: '800' },

  list:          { paddingHorizontal: Spacing.xl, paddingBottom: 40 },
  card:          { backgroundColor: Colors.bg1, borderRadius: Radius.lg, marginBottom: Spacing.md, overflow: 'hidden', flexDirection: 'row', ...shadow },
  cardAssigned:  { borderWidth: 2, borderColor: Colors.brand + '50' },
  priorityBar:   { width: 4 },
  cardInner:     { flex: 1, flexDirection: 'row', padding: Spacing.md },
  thumb:         { width: 85, height: 85, borderRadius: Radius.md, marginRight: Spacing.md, backgroundColor: Colors.bg0 },
  thumbEmpty:    { backgroundColor: Colors.bg2, justifyContent: 'center', alignItems: 'center' },
  thumbEmptyText:{ ...Typography.xs, color: Colors.textDisabled, fontWeight: '600' },
  info:          { flex: 1, justifyContent: 'center' },
  infoTop:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 },
  productName:   { ...Typography.base, color: Colors.textPrimary, fontWeight: '800' },
  orderId:       { ...Typography.xs, color: Colors.textMuted, marginTop: 4 },
  subItemTag:    { alignSelf: 'flex-start', marginTop: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.sm, backgroundColor: Colors.info + '18', color: Colors.info, ...Typography.xs, fontWeight: '900' },
  customer:      { ...Typography.xs, color: Colors.textSecondary, marginTop: 6, fontWeight: '500' },
  notePreviewWrap: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.border },
  notePreviewText: { ...Typography.xs, color: Colors.textMuted, fontWeight: '600' },
  assignedTag:   { alignSelf: 'flex-start', backgroundColor: Colors.brandDim, paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm, marginTop: 8 },
  assignedTagText: { ...Typography.xs, color: Colors.brand, fontWeight: '800' },
  reworkReason:  { ...Typography.xs, color: Colors.danger, marginTop: 6, fontWeight: '600' },
  roleMetaWrap:  { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.border, gap: 2 },
  roleMetaText:   { ...Typography.xs, color: Colors.textSecondary, fontWeight: '600' },

  stageBadge:    { paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radius.sm, borderWidth: 1 },
  stageBadgeText:{ ...Typography.xs, fontWeight: '800' },
});
