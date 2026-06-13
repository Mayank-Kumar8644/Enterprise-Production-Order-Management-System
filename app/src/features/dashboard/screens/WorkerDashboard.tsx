import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, ActivityIndicator, ScrollView,
  Image, StyleSheet, RefreshControl, TextInput, Platform, InteractionManager, Alert, AppState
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
import { refreshActiveDatabase, getWorkerItemEarningRate, syncMockWagesRates, fetchWorkerCancellationNotices, dismissCancellationNotice, fetchWorkerHoldNotices, dismissHoldNotice, type WorkerCancellationNotice, type WorkerHoldNotice } from '../../../mock/mockBackend';

// Which stages each role sees in their queue
const ROLE_STAGES: Record<string, string[]> = {
  cutting:  ['readyForCutting', 'inCutting'],
  tailor:   ['readyForStitching', 'inStitching', 'readyForRework', 'inRework', 'rework'],
  qc:       ['readyForQc', 'inQualityCheck'],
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


export const WorkerDashboard = () => {
  const { user, logout, updateUser } = useAuthStore();
  const { scannedBarcode, exitingItemIds, pruneExitingItems } = useScanStore();
  const navigation = useNavigation<any>();
  const [allItems, setAllItems] = useState<ManufacturingItem[]>([]);
  const [filtered, setFiltered]   = useState<ManufacturingItem[]>([]);
  const [myEarnings, setMyEarnings] = useState(0);
  const [myProfile, setMyProfile] = useState<Worker | null>(null);
  const [search, setSearch]       = useState('');
  const [loading, setLoading]     = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<'queue' | 'insights'>('queue');
  const [completedItems, setCompletedItems] = useState<ManufacturingItem[]>([]);
  const [completedLoading, setCompletedLoading] = useState(false);
  const [periodFilter, setPeriodFilter] = useState<'today' | 'week' | 'month' | 'prevMonth'>('today');
  const [completedSearch, setCompletedSearch] = useState('');
  const [completedPage, setCompletedPage] = useState(1);
  const [cancellationNotices, setCancellationNotices] = useState<WorkerCancellationNotice[]>([]);
  const [cancellationHistory, setCancellationHistory] = useState<WorkerCancellationNotice[]>([]);

  const effectiveWorkerId = myProfile?.id || user?.id;
  const stagesForRole = useMemo(() => ROLE_STAGES[user?.role || ''] || [], [user?.role]);

  const fetchQueue = useCallback(async () => {
    try {
      // The queue only ever DISPLAYS items assigned to this worker (see `visibleItems`, which filters
      // on assignedWorkerId === effectiveWorkerId), so pull only those instead of the entire stage
      // pool. Previously each role fetched every item in its stages (e.g. a cutter pulled all ~250+
      // readyForCutting items, ~500KB) and discarded ~99% client-side. The whole app keys worker
      // identity off user.id (scanner assigns with workerId:user.id; login sets user.id = team id),
      // and the server ANDs stage+assignedTo, so this returns exactly the set the display already
      // showed — same items, same count, same search source — just without the wasted egress.
      const assignedToQuery = user?.id ? `&assignedTo=${user.id}` : '';
      const results = await Promise.all(
        stagesForRole.map(stage => apiClient.get<ManufacturingItem[]>(`/items?stage=${stage}${assignedToQuery}`).catch(() => ({ data: [] })))
      );
      let workerRow = null;
      try {
        const detailRes = await apiClient.get<any>(`/workers/${user?.id}`);
        workerRow = detailRes.data?.worker || null;
      } catch (err) {
        console.warn('Failed to fetch worker profile details:', err);
      }

      const merged = results.flatMap(r => r.data);
      const unique = merged.filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
      
      const priorityOrder = ['urgent', 'high', 'medium', 'low'];
      unique.sort((a, b) => {
        // Rule 1: Mine first
        const aMe = a.assignedWorkerId === effectiveWorkerId ? -1 : 1;
        const bMe = b.assignedWorkerId === effectiveWorkerId ? -1 : 1;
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
      // Reconcile the optimistic "just finished" hide-list against this fresh result: drop any id the
      // server no longer returns (confirmed gone). Items the server still reports stay hidden until the
      // write lands, then fall off on a later refresh.
      pruneExitingItems(unique.map((i) => i.id));
      InteractionManager.runAfterInteractions(() => {
        // Warm the first screenful+ of thumbnails so scrolling feels instant. Capped at 24 to avoid
        // a download storm on mobile data; the OS image cache (Fresco/NSURLCache) keeps them on disk
        // afterwards, so repeat views of any item load from cache regardless of this prefetch window.
        void prefetchItemsMedia(unique.slice(0, 24));
      });
      const normalizePhone = (value?: string) => String(value || '').replace(/\D/g, '').slice(-10);
      const normalizeEmail = (value?: string) => String(value || '').trim().toLowerCase();

      if (!workerRow) {
        const workerRes = await apiClient.get<Worker[]>('/workers').catch(() => ({ data: [] as Worker[] }));
        const workerRows = workerRes.data || [];
        workerRow = workerRows.find((entry) => entry.id === user?.id)
          || workerRows.find((entry) => normalizePhone(entry.phone) && normalizePhone(entry.phone) === normalizePhone(user?.phone))
          || workerRows.find((entry) => normalizeEmail(entry.email) && normalizeEmail(entry.email) === normalizeEmail(user?.email))
          || null;
      }
      if (workerRow && user && (
        workerRow.id !== user.id
        || workerRow.name !== user.name
        || workerRow.role !== user.role
        || normalizePhone(workerRow.phone) !== normalizePhone(user.phone)
        || normalizeEmail(workerRow.email) !== normalizeEmail(user.email)
      )) {
        updateUser({
          ...user,
          id: workerRow.id,
          name: workerRow.name,
          role: workerRow.role,
          phone: workerRow.phone,
          email: workerRow.email,
        });
      }
      const activeWorkerId = workerRow?.id || user?.id;
      setMyEarnings(Number(workerRow?.earningsToday || 0));
      setMyProfile(workerRow);

      // NOTE: completed items (`/items?completedBy`) are consumed ONLY by the Insights ("My
      // Performance") tab — the Queue tab uses none of them (verified: every completed*/earnings
      // memo renders under `activeTab === 'insights'`). They used to be re-fetched here on every
      // queue refresh (~200 items each time, even when Insights was never opened). That fetch now
      // lives in a dedicated effect that runs only when Insights is open (see fetchCompletedItems
      // below). Cancellation notices/history stay here, unchanged.

      // Fetch cancellation notices and show popup alerts for any new ones
      if (activeWorkerId) {
        const notices = await fetchWorkerCancellationNotices(activeWorkerId, false, workerRow?.role || user?.role).catch(() => [] as WorkerCancellationNotice[]);
        if (notices.length > 0) {
          setCancellationNotices(notices);
          // Show alert for each notice sequentially
          let noticesProcessed = 0;
          const showNextAlert = () => {
            const notice = notices[noticesProcessed];
            if (!notice) return;
            const earningText = notice.compensationEarnings > 0
              ? `\n\nYou will be paid ₹${notice.compensationEarnings} for your effort.`
              : '';
            Alert.alert(
              'Order Cancelled',
              `The order for "${notice.productName || 'an item'}" (${notice.orderNumber || notice.orderId}) was cancelled while you were working on it.${earningText}`,
              [{
                text: 'OK',
                onPress: () => {
                  dismissCancellationNotice(notice.id).catch(() => undefined);
                  noticesProcessed += 1;
                  showNextAlert();
                },
              }],
              { cancelable: false }
            );
          };
          showNextAlert();
        }

        // Fetch cancellation history (including dismissed ones) for display in insights tab
        const history = await fetchWorkerCancellationNotices(activeWorkerId, true, workerRow?.role || user?.role).catch(() => [] as WorkerCancellationNotice[]);
        setCancellationHistory(history);

        // Hold notices: one-time popup when the worker's active item was put on hold. The pay is
        // already in their normal earnings (the wage ledger), so this is purely a notification —
        // we do NOT fold it into earnings totals.
        const holdNotices = await fetchWorkerHoldNotices(activeWorkerId, workerRow?.role || user?.role).catch(() => [] as WorkerHoldNotice[]);
        if (holdNotices.length > 0) {
          let holdProcessed = 0;
          const showNextHold = () => {
            const notice = holdNotices[holdProcessed];
            if (!notice) return;
            const earningText = notice.compensationEarnings > 0
              ? `\n\nYou have been paid ₹${notice.compensationEarnings} for the work done.`
              : '';
            Alert.alert(
              'Order On Hold',
              `The order for "${notice.productName || 'an item'}" (${notice.orderNumber || notice.orderId}) was put on hold while you were working on it.${earningText}`,
              [{
                text: 'OK',
                onPress: () => {
                  dismissHoldNotice(notice.id).catch(() => undefined);
                  holdProcessed += 1;
                  showNextHold();
                },
              }],
              { cancelable: false }
            );
          };
          showNextHold();
        }
      }
    } catch (e) {
      console.log('Queue fetch error', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setCompletedLoading(false);
    }
  }, [user, stagesForRole, effectiveWorkerId, updateUser, pruneExitingItems]);


  // Lazy-loaded completed items for the Insights tab. Only pulled when Insights is actually shown,
  // not on every queue refresh. A short freshness window de-dupes redundant re-fetches when the
  // worker rapidly toggles Queue<->Insights; pull-to-refresh forces a fresh pull.
  const activeTabRef = useRef(activeTab);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);
  const completedFetchedAtRef = useRef(0);
  const fetchCompletedItems = useCallback(async (opts?: { force?: boolean }) => {
    const wid = myProfile?.id || user?.id;
    if (!wid) return;
    if (!opts?.force && completedItems.length > 0 && Date.now() - completedFetchedAtRef.current < 15000) return;
    setCompletedLoading(true);
    try {
      const res = await apiClient.get<ManufacturingItem[]>(`/items?completedBy=${wid}`).catch(() => ({ data: [] }));
      setCompletedItems(res.data || []);
      completedFetchedAtRef.current = Date.now();
    } finally {
      setCompletedLoading(false);
    }
  }, [myProfile?.id, user?.id, completedItems.length]);

  // Fetch when the worker opens Insights (and refresh on re-open past the freshness window).
  useEffect(() => {
    if (activeTab === 'insights') void fetchCompletedItems();
  }, [activeTab, fetchCompletedItems]);

  useFocusEffect(
    useCallback(() => {
      // Refresh the queue IMMEDIATELY on focus — don't wait on refreshActiveDatabase (wage-rate sync),
      // which only feeds the Insights earnings display, not the queue. Awaiting it previously added a
      // round trip before a just-finished item could disappear; the rates refresh in the background.
      void fetchQueue();
      void refreshActiveDatabase().catch(() => undefined);
      // Keep Insights fresh on navigation-back too, but only if it's the tab being shown.
      // Force here so a just-completed item always appears (matches the old always-fresh-on-focus
      // behavior); the freshness window only de-dupes rapid Queue<->Insights toggles.
      if (activeTabRef.current === 'insights') void fetchCompletedItems({ force: true });
      return undefined;
    }, [fetchQueue, fetchCompletedItems])
  );

  // useFocusEffect above already refreshes the queue whenever the worker navigates back to it.
  // This handles the other case the client reported — re-opening the app from the background
  // (the screen keeps focus, so useFocusEffect does NOT re-fire) should also refresh once.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refreshActiveDatabase().catch(() => undefined).finally(() => {
          void fetchQueue();
        });
      }
    });
    return () => sub.remove();
  }, [fetchQueue]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshActiveDatabase({ force: true }).catch(() => undefined); // pull-to-refresh = always fresh
    await fetchQueue();
    if (activeTabRef.current === 'insights') await fetchCompletedItems({ force: true });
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
    let base = filtered.filter(i => {
      const effStage = getEffectiveStage(i);
      // readyForRework items are kept visible (was hidden): a tailor should see their rework
      // items in the queue, as ReadyForRework, alongside any currently-assigned order — for clarity.
      return effStage !== 'confirmed';
    });
    // Only show items assigned to the current worker
    base = base.filter((i) => i.assignedWorkerId === effectiveWorkerId);
    // Optimistic removal: hide items the worker just finished (they leave this queue) so the card
    // vanishes instantly on Finish, rather than lingering through the refresh round trip.
    if (exitingItemIds.length) {
      const exiting = new Set(exitingItemIds);
      base = base.filter((i) => !exiting.has(i.id));
    }

    if (scannedBarcode) {
      const token = String(scannedBarcode || '').trim().toLowerCase();
      return [...base].sort((a, b) => {
        const aMatch = String(a.barcode || '').trim().toLowerCase() === token || String(a.id || '').trim().toLowerCase() === token;
        const bMatch = String(b.barcode || '').trim().toLowerCase() === token || String(b.id || '').trim().toLowerCase() === token;
        return Number(bMatch) - Number(aMatch);
      });
    }
    return base;
  }, [filtered, getEffectiveStage, effectiveWorkerId, scannedBarcode, exitingItemIds]);

  // Kolkata timezone-aware helpers for completed items filtering
  const getKolkataLocalDateString = (dateInput: Date | string) => {
    const date = new Date(dateInput);
    if (isNaN(date.getTime())) return '';
    const kolkataTime = new Date(date.getTime() + 19800000);
    return kolkataTime.toISOString().slice(0, 10);
  };

  const getStartOfWeekKolkata = () => {
    const now = new Date();
    const kolkataTime = new Date(now.getTime() + 19800000);
    const day = kolkataTime.getUTCDay();
    const diff = kolkataTime.getUTCDate() - day + (day === 0 ? -6 : 1);
    // Use setUTCDate (not setDate) to stay consistent with the getUTC* accessors above. setDate
    // mutates in the device's LOCAL timezone, so on a real IST phone (local ≠ UTC) it shifted the
    // computed Monday by up to a day — pulling Sunday's orders into "this week". The server uses
    // setUTCDate for the same reason; this now matches it.
    const startOfWeek = new Date(kolkataTime.setUTCDate(diff));
    return startOfWeek.toISOString().slice(0, 10);
  };

  const getKolkataMonthParts = () => {
    const now = new Date();
    const kolkataTime = new Date(now.getTime() + 19800000);
    const year = kolkataTime.getUTCFullYear();
    const month = kolkataTime.getUTCMonth();
    const monthNames = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
    const currentMonthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    const prevMonthDate = new Date(Date.UTC(year, month - 1, 1));
    const previousMonthPrefix = `${prevMonthDate.getUTCFullYear()}-${String(prevMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;
    return {
      currentMonthPrefix,
      previousMonthPrefix,
      currentMonthLabel: monthNames[month] || 'MONTH',
      previousMonthLabel: monthNames[prevMonthDate.getUTCMonth()] || 'PREV',
      startOfCurrentMonth: `${currentMonthPrefix}-01`,
      startOfPreviousMonth: `${previousMonthPrefix}-01`,
      endOfPreviousMonth: `${currentMonthPrefix}-01`,
    };
  };

  const getStartOfMonthKolkata = () => getKolkataMonthParts().startOfCurrentMonth;

  const todayStamp = () => {
    const now = new Date();
    const kolkataTime = new Date(now.getTime() + 19800000);
    return kolkataTime.toISOString().slice(0, 10);
  };

  const getItemWorkerCompletionDate = (item: ManufacturingItem, workerId: number) => {
    const ledgerWorkDate = String((item as any).ledgerWorkDate || '').trim();
    if (ledgerWorkDate) return ledgerWorkDate.slice(0, 10);
    const completionEntry = [...(item.stageTimeline || [])].reverse().find(t => t.workerId === workerId && !!t.completedAt && t.stage !== 'inRework' && t.stage !== 'rework' && t.stage !== 'readyForRework');
    return completionEntry?.completedAt ? getKolkataLocalDateString(completionEntry.completedAt) : '';
  };

  // Direct productType lookup via mockBackend.
  const getMobileItemEarning = (item: ManufacturingItem) => {
    const role = user?.role;
    // Rejection-wage adjustment entries arrive from the server as their own rows (a QC
    // "+rejection bonus" or a tailor "-rework penalty"), each carrying its signed ledgerEarnings.
    // They are shown as separate entries (not folded into the item), so use the signed value
    // directly — it may be negative for a penalty.
    const wageKind = (item as any).wageKind;
    if (wageKind === 'rejectionBonus' || wageKind === 'reworkPenalty') {
      return Number((item as any).ledgerEarnings || 0);
    }
    const base = getWorkerItemEarningRate(role as any, item);
    return base < 0 ? 0 : base;
  };
  // Rejection bonus / rework penalty rows are earnings entries, not completed items, so they must
  // not inflate the "items completed" period counts (they DO count toward earnings).
  const isAdjustmentEntry = (item: ManufacturingItem) => {
    const wk = (item as any).wageKind;
    return wk === 'rejectionBonus' || wk === 'reworkPenalty';
  };
  const showWages = true;

  const completedTodayItems = useMemo(() => {
    const todayStr = todayStamp();
    return completedItems.filter(item => {
      const compDate = getItemWorkerCompletionDate(item, effectiveWorkerId || 0);
      return compDate === todayStr;
    });
  }, [completedItems, effectiveWorkerId]);

  const completedWeekItems = useMemo(() => {
    const startOfWeek = getStartOfWeekKolkata();
    return completedItems.filter(item => {
      const compDate = getItemWorkerCompletionDate(item, effectiveWorkerId || 0);
      return compDate && compDate >= startOfWeek;
    });
  }, [completedItems, effectiveWorkerId]);

  const completedMonthItems = useMemo(() => {
    const startOfMonth = getStartOfMonthKolkata();
    return completedItems.filter(item => {
      const compDate = getItemWorkerCompletionDate(item, effectiveWorkerId || 0);
      return compDate && compDate >= startOfMonth;
    });
  }, [completedItems, effectiveWorkerId]);

  const monthParts = useMemo(() => getKolkataMonthParts(), []);
  const todayStampStr = todayStamp();
  const startOfWeekStr = getStartOfWeekKolkata();
  const startOfMonthStr = monthParts.startOfCurrentMonth;
  const startOfPrevMonthStr = monthParts.startOfPreviousMonth;
  const endOfPrevMonthStr = monthParts.endOfPreviousMonth;

  const completedPrevMonthItems = useMemo(() => {
    return completedItems.filter(item => {
      const compDate = getItemWorkerCompletionDate(item, effectiveWorkerId || 0);
      return compDate && compDate >= startOfPrevMonthStr && compDate < endOfPrevMonthStr;
    });
  }, [completedItems, effectiveWorkerId, startOfPrevMonthStr, endOfPrevMonthStr]);

  const getKolkataDateFromIso = (iso: string) => {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return new Date(date.getTime() + 19800000).toISOString().slice(0, 10);
  };

  const summarizeEarnings = useCallback((
    items: ManufacturingItem[],
    periodStart: string,
    periodEnd?: string,
    exactDay = false,
  ) => {
    const completedItemIds = new Set(items.map((item) => item.id));
    const normal = items.reduce((sum, item) => sum + getMobileItemEarning(item), 0);
    const cancelled = cancellationHistory
      .filter(n => !completedItemIds.has(n.itemId))
      .filter(n => {
        const d = getKolkataDateFromIso(n.cancelledAt);
        if (!d) return false;
        if (periodEnd) return d >= periodStart && d < periodEnd;
        if (exactDay) return d === periodStart;
        return d >= periodStart;
      })
      .reduce((sum, n) => sum + n.compensationEarnings, 0);
    return normal + cancelled;
  }, [cancellationHistory]);

  const todayEarnings = useMemo(() => {
    const fromProfile = Number(myProfile?.earningsToday || 0);
    const computed = summarizeEarnings(completedTodayItems, todayStampStr, undefined, true);
    return Math.max(fromProfile, computed);
  }, [completedTodayItems, myProfile?.earningsToday, summarizeEarnings, todayStampStr]);

  const weekEarnings = useMemo(() => {
    const fromProfile = Number(myProfile?.earningsWeek || 0);
    const computed = summarizeEarnings(completedWeekItems, startOfWeekStr);
    return Math.max(fromProfile, computed);
  }, [completedWeekItems, myProfile?.earningsWeek, summarizeEarnings, startOfWeekStr]);

  const monthEarnings = useMemo(() => {
    const fromProfile = Number(myProfile?.earningsMonth || 0);
    const computed = summarizeEarnings(completedMonthItems, startOfMonthStr);
    return Math.max(fromProfile, computed);
  }, [completedMonthItems, myProfile?.earningsMonth, summarizeEarnings, startOfMonthStr]);

  const prevMonthEarnings = useMemo(() => {
    const fromProfile = Number(myProfile?.earningsPrevMonth || 0);
    const computed = summarizeEarnings(completedPrevMonthItems, startOfPrevMonthStr, endOfPrevMonthStr);
    return Math.max(fromProfile, computed);
  }, [completedPrevMonthItems, myProfile?.earningsPrevMonth, summarizeEarnings, startOfPrevMonthStr, endOfPrevMonthStr]);

  // When the locally-computed today total is ahead of the server ledger, the worker
  // has completed items the server hasn't recorded yet. We still SHOW the higher
  // (local) number via Math.max above — never hiding earned work — but flag it as
  // "syncing" so a worker mid-sync understands the office copy is catching up, instead
  // of fearing their finished items were lost. Clears itself once the ledger catches up.
  const earningsSyncing = useMemo(() => {
    const fromProfile = Number(myProfile?.earningsToday || 0);
    const computed = summarizeEarnings(completedTodayItems, todayStampStr, undefined, true);
    return computed > fromProfile + 0.5;
  }, [completedTodayItems, myProfile?.earningsToday, summarizeEarnings, todayStampStr]);

  const activeCompletedPeriodItems = useMemo(() => {
    if (periodFilter === 'today') return completedTodayItems;
    if (periodFilter === 'week') return completedWeekItems;
    if (periodFilter === 'prevMonth') return completedPrevMonthItems;
    return completedMonthItems;
  }, [periodFilter, completedTodayItems, completedWeekItems, completedMonthItems, completedPrevMonthItems]);

  const searchedCompletedItems = useMemo(() => {
    if (!completedSearch.trim()) return activeCompletedPeriodItems;
    const q = completedSearch.toLowerCase().trim();
    return activeCompletedPeriodItems.filter(item =>
      item.productName.toLowerCase().includes(q) ||
      item.sku.toLowerCase().includes(q) ||
      item.orderId.toLowerCase().includes(q) ||
      String(item.orderNumber || '').toLowerCase().includes(q) ||
      String(item.size || '').toLowerCase().includes(q)
    );
  }, [activeCompletedPeriodItems, completedSearch]);

  const cancellationNoticesForPeriod = useMemo(() => {
    const completedItemIds = new Set(activeCompletedPeriodItems.map((item) => item.id));
    return cancellationHistory.filter(notice => {
      if (completedItemIds.has(notice.itemId)) return false;
      const noticeDate = getKolkataDateFromIso(notice.cancelledAt);
      if (!noticeDate) return false;
      if (periodFilter === 'today') return noticeDate === todayStampStr;
      if (periodFilter === 'week') return noticeDate >= startOfWeekStr;
      if (periodFilter === 'prevMonth') return noticeDate >= startOfPrevMonthStr && noticeDate < endOfPrevMonthStr;
      return noticeDate >= startOfMonthStr;
    });
  }, [activeCompletedPeriodItems, cancellationHistory, periodFilter, todayStampStr, startOfWeekStr, startOfMonthStr, startOfPrevMonthStr, endOfPrevMonthStr]);

  type InsightsListEntry =
    | { key: string; kind: 'item'; item: ManufacturingItem; sortAt: number }
    | { key: string; kind: 'cancelled'; notice: WorkerCancellationNotice; sortAt: number };

  const mergedInsightsList = useMemo(() => {
    const itemEntries: InsightsListEntry[] = searchedCompletedItems.map((item) => {
      const compDate = getItemWorkerCompletionDate(item, effectiveWorkerId || 0);
      // Prefer the exact wage-event completion timestamp (ledgerCompletedAt) so the heavy
      // stageTimeline no longer needs to ship in the completed-items payload; fall back to the
      // timeline scan for any older/partial payload that still carries it.
      const ledgerCompletedAt = String((item as any).ledgerCompletedAt || '').trim();
      const timelineEntry = ledgerCompletedAt
        ? null
        : [...(item.stageTimeline || [])].reverse().find(t => t.workerId === effectiveWorkerId && !!t.completedAt);
      const sortAt = Date.parse(String(ledgerCompletedAt || timelineEntry?.completedAt || compDate || '')) || 0;
      return { key: `item-${item.id}`, kind: 'item' as const, item, sortAt };
    });
    const cancelEntries: InsightsListEntry[] = cancellationNoticesForPeriod.map((notice) => ({
      key: `cancel-${notice.id}`,
      kind: 'cancelled' as const,
      notice,
      sortAt: Date.parse(String(notice.cancelledAt || '')) || 0,
    }));
    return [...itemEntries, ...cancelEntries].sort((a, b) => b.sortAt - a.sortAt);
  }, [searchedCompletedItems, cancellationNoticesForPeriod, effectiveWorkerId]);

  const filteredInsightsList = useMemo(() => {
    if (!completedSearch.trim()) return mergedInsightsList;
    const q = completedSearch.toLowerCase().trim();
    return mergedInsightsList.filter((entry) => {
      if (entry.kind === 'item') {
        const item = entry.item;
        return item.productName.toLowerCase().includes(q)
          || item.sku.toLowerCase().includes(q)
          || item.orderId.toLowerCase().includes(q)
          || String(item.orderNumber || '').toLowerCase().includes(q)
          || String(item.size || '').toLowerCase().includes(q);
      }
      const notice = entry.notice;
      return String(notice.productName || '').toLowerCase().includes(q)
        || String(notice.orderNumber || '').toLowerCase().includes(q)
        || String(notice.orderId || '').toLowerCase().includes(q);
    });
  }, [mergedInsightsList, completedSearch]);

  const pagedInsightsList = useMemo(() => {
    const startIndex = (completedPage - 1) * 10;
    return filteredInsightsList.slice(startIndex, startIndex + 10);
  }, [filteredInsightsList, completedPage]);

  const totalPages = Math.ceil(filteredInsightsList.length / 10) || 1;

  const countCancellationNotices = useCallback((completedIds: Set<string>, match: (noticeDate: string) => boolean) => (
    cancellationHistory.filter((notice) => {
      if (completedIds.has(notice.itemId)) return false;
      const noticeDate = getKolkataDateFromIso(notice.cancelledAt);
      return !!noticeDate && match(noticeDate);
    }).length
  ), [cancellationHistory]);

  const todayPeriodCount = useMemo(() => {
    const completedIds = new Set(completedTodayItems.map((item) => item.id));
    return completedTodayItems.filter((i) => !isAdjustmentEntry(i)).length + countCancellationNotices(completedIds, (d) => d === todayStampStr);
  }, [completedTodayItems, countCancellationNotices, todayStampStr]);

  const weekPeriodCount = useMemo(() => {
    const completedIds = new Set(completedWeekItems.map((item) => item.id));
    return completedWeekItems.filter((i) => !isAdjustmentEntry(i)).length + countCancellationNotices(completedIds, (d) => d >= startOfWeekStr);
  }, [completedWeekItems, countCancellationNotices, startOfWeekStr]);

  const monthPeriodCount = useMemo(() => {
    const completedIds = new Set(completedMonthItems.map((item) => item.id));
    return completedMonthItems.filter((i) => !isAdjustmentEntry(i)).length + countCancellationNotices(completedIds, (d) => d >= startOfMonthStr);
  }, [completedMonthItems, countCancellationNotices, startOfMonthStr]);

  const prevMonthPeriodCount = useMemo(() => {
    const completedIds = new Set(completedPrevMonthItems.map((item) => item.id));
    return completedPrevMonthItems.filter((i) => !isAdjustmentEntry(i)).length + countCancellationNotices(
      completedIds,
      (d) => d >= startOfPrevMonthStr && d < endOfPrevMonthStr,
    );
  }, [completedPrevMonthItems, countCancellationNotices, startOfPrevMonthStr, endOfPrevMonthStr]);

  const renderInsightsEntry = ({ item: entry }: { item: InsightsListEntry }) => {
    if (entry.kind === 'cancelled') {
      const notice = entry.notice;
      const earningAmount = Math.max(0, Number(notice.compensationEarnings || 0));
      const cancelImage = String(notice.productImage || '').trim();
      const cancelDateStr = notice.cancelledAt
        ? new Date(notice.cancelledAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' })
        : '';
      const cancelTimeStr = notice.cancelledAt
        ? new Date(notice.cancelledAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
        : '';
      return (
        <View style={s.card}>
          <View style={[s.priorityBar, { backgroundColor: '#10b981' }]} />
          <View style={s.cardInner}>
            {cancelImage ? (
              <Image source={{ uri: cancelImage }} style={s.thumb} resizeMode="cover" />
            ) : (
              <View style={[s.thumb, s.thumbEmpty]}>
                <Text style={s.thumbEmptyText}>No image</Text>
              </View>
            )}
            <View style={s.info}>
              <View style={s.infoTop}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={s.productName} numberOfLines={1}>{notice.productName || 'Item'}</Text>
                  <Text style={s.orderId}>
                    {notice.orderNumber || notice.orderId}
                    {notice.sku ? ` · ${formatDualSku(notice.sku)}` : ''}
                    {notice.size ? ` · ${notice.size}` : ''}
                  </Text>
                </View>
                <View style={[s.stageBadge, { backgroundColor: '#fef2f2', borderColor: '#fca5a5' }]}>
                  <Text style={[s.stageBadgeText, { color: '#dc2626' }]}>CANCELLED</Text>
                </View>
              </View>
              <Text style={s.customer}>Order cancelled  ·  {cancelDateStr} {cancelTimeStr}</Text>
              {showWages && earningAmount > 0 ? (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                  <View style={[s.assignedTag, { backgroundColor: '#e6f4ea' }]}>
                    <Text style={[s.assignedTagText, { color: '#137333' }]}>Earned: ₹{earningAmount}</Text>
                  </View>
                  <Text style={{ ...Typography.sm, color: '#10b981', fontWeight: '800' }}>+ ₹{earningAmount}</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      );
    }

    const item = entry.item;
    const primaryImage = getPrimaryItemImage(item);
    const earningAmount = getMobileItemEarning(item);

    // Rejection-wage adjustment entries (QC incentive / tailor rework penalty) render as their own
    // compact signed row with a coloured tag, so every rejection a QC does — or rework a tailor does —
    // is a distinct line, the normal completion entry staying separate and single.
    const wageKind = (item as any).wageKind;
    if (wageKind === 'rejectionBonus' || wageKind === 'reworkPenalty') {
      const isPenalty = wageKind === 'reworkPenalty';
      const adjStamp = String((item as any).ledgerCompletedAt || '').trim();
      const adjDate = adjStamp ? new Date(adjStamp).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
      const adjTime = adjStamp ? new Date(adjStamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
      const color = isPenalty ? '#dc2626' : '#137333';
      const bg = isPenalty ? '#fef2f2' : '#e6f4ea';
      return (
        <View style={s.card}>
          <View style={[s.priorityBar, { backgroundColor: color }]} />
          <View style={s.cardInner}>
            {primaryImage ? (
              <Image source={{ uri: primaryImage }} style={s.thumb} resizeMode="cover" />
            ) : (
              <View style={[s.thumb, s.thumbEmpty]}><Text style={s.thumbEmptyText}>No image</Text></View>
            )}
            <View style={s.info}>
              <View style={s.infoTop}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={s.productName} numberOfLines={1}>{item.productName}</Text>
                  <Text style={s.orderId}>{item.orderNumber} · {formatDualSku(item.displaySku || item.sku)} · {item.size}</Text>
                </View>
                <View style={[s.stageBadge, { backgroundColor: bg, borderColor: color }]}>
                  <Text style={[s.stageBadgeText, { color }]}>{isPenalty ? 'REWORK PENALTY' : 'REJECTION BONUS'}</Text>
                </View>
              </View>
              <Text style={s.customer}>{item.customer}  ·  {adjDate} {adjTime}</Text>
              {showWages ? (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                  <View style={[s.assignedTag, { backgroundColor: bg }]}>
                    <Text style={[s.assignedTagText, { color }]}>{isPenalty ? 'Penalty' : 'Bonus'}: ₹{Math.abs(earningAmount)}</Text>
                  </View>
                  <Text style={{ ...Typography.sm, color, fontWeight: '800' }}>
                    {isPenalty ? `– ₹${Math.abs(earningAmount)}` : `+ ₹${Math.abs(earningAmount)}`}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      );
    }

    const isCancelledCompletion = getEffectiveStage(item) === 'cancelled' || item.orderStatus === 'cancelled';
    // Prefer the exact wage-event completion timestamp (ledgerCompletedAt); fall back to the
    // stageTimeline scan for older/partial payloads that still include it.
    const ledgerCompletedAt = String((item as any).ledgerCompletedAt || '').trim();
    const timelineEntry = ledgerCompletedAt
      ? null
      : [...(item.stageTimeline || [])].reverse().find(t => t.workerId === effectiveWorkerId && !!t.completedAt && t.stage !== 'inRework' && t.stage !== 'rework' && t.stage !== 'readyForRework');
    const completionStamp = ledgerCompletedAt || timelineEntry?.completedAt || '';
    const completionTimeStr = completionStamp
      ? new Date(completionStamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
      : '';
    const completionDateStr = completionStamp
      ? new Date(completionStamp).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' })
      : '';

    return (
      <View style={s.card}>
        <View style={[s.priorityBar, { backgroundColor: '#10b981' }]} />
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
              </View>
              <View style={[s.stageBadge, { backgroundColor: isCancelledCompletion ? '#fef2f2' : '#e6f4ea', borderColor: isCancelledCompletion ? '#fca5a5' : '#34a853' }]}>
                <Text style={[s.stageBadgeText, { color: isCancelledCompletion ? '#dc2626' : '#137333' }]}>{isCancelledCompletion ? 'CANCELLED' : 'DONE'}</Text>
              </View>
            </View>
            <Text style={s.customer}>{item.customer}  ·  {completionDateStr} {completionTimeStr}</Text>
            {showWages ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                <View style={[s.assignedTag, { backgroundColor: earningAmount < 0 ? '#fef2f2' : '#e6f4ea' }]}>
                  <Text style={[s.assignedTagText, { color: earningAmount < 0 ? '#dc2626' : '#137333' }]}>Earned: ₹{earningAmount}</Text>
                </View>
                <Text style={{ ...Typography.sm, color: earningAmount < 0 ? '#dc2626' : '#10b981', fontWeight: '800' }}>
                  {earningAmount < 0 ? `– ₹${Math.abs(earningAmount)}` : `+ ₹${earningAmount}`}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    );
  };

  const emptyTitle = useMemo(() => {
    if (search) return 'No matches';
    return 'No active assignment';
  }, [search]);

  const emptyText = useMemo(() => {
    if (search) return 'No items match your search.';
    return 'You do not have any items assigned to your queue at the moment. Scan a QR code to assign and start work.';
  }, [search]);

  const renderItem = ({ item }: { item: ManufacturingItem }) => {
    const isAssigned = item.assignedWorkerId === effectiveWorkerId;
    const primaryImage = getPrimaryItemImage(item);
    return (
      <TouchableOpacity
        style={[s.card, isAssigned && s.cardAssigned]}
        onPress={() => navigation.navigate('ItemDetailScreen', { itemId: item.id, prefetchedItem: item })}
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
              </View>
              <StageBadge stage={getEffectiveStage(item)} />
            </View>
            <Text style={s.customer}>{item.customer}  ·  Order date: {new Date(item.createdAt).toLocaleString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</Text>
            {isAssigned && (
              <View style={s.assignedTag}>
                <Text style={s.assignedTagText}>Assigned to me</Text>
              </View>
            )}
            {item.rejectionReason && (
              <Text style={s.reworkReason} numberOfLines={1}>Rework: {item.rejectionReason}</Text>
            )}
            {(item.orderNotes || item.customerNote || item.adminNote || item.sharedInstructions) ? (
              <View style={s.notePreviewWrap}>
                <Text style={s.notePreviewText} numberOfLines={1}>Order: {item.orderNotes || item.customerNote || 'No order note'}</Text>
                <Text style={s.notePreviewText} numberOfLines={1}>Item: {item.adminNote || item.sharedInstructions || 'No item note'}</Text>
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
          <Text style={[s.viewSwitchText, activeTab === 'insights' && s.viewSwitchTextActive]}>
            {showWages ? 'Earnings' : 'My Orders'}
          </Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'insights' ? (
        <View style={{ flex: 1 }}>
          {/* Earnings summary cards */}
          {showWages ? (
            <>
              <View style={s.insightsSummaryRow}>
                <View style={[s.insightsSummaryCard, s.insightsSummaryCardToday]}>
                  <Text style={s.insightsSummaryCardLabel}>TODAY</Text>
                  <Text style={s.insightsSummaryCardValue}>₹{todayEarnings}</Text>
                  {earningsSyncing ? (
                    <Text style={{ fontSize: 10, fontWeight: '700', color: '#b45309', marginTop: 2 }}>⟳ syncing…</Text>
                  ) : null}
                </View>
                <View style={[s.insightsSummaryCard, s.insightsSummaryCardWeek]}>
                  <Text style={s.insightsSummaryCardLabel}>THIS WEEK</Text>
                  <Text style={s.insightsSummaryCardValue}>₹{weekEarnings}</Text>
                </View>
              </View>
              <View style={s.insightsSummaryRow}>
                <View style={[s.insightsSummaryCard, s.insightsSummaryCardMonth]}>
                  <Text style={s.insightsSummaryCardLabel}>{monthParts.currentMonthLabel}</Text>
                  <Text style={s.insightsSummaryCardValue}>₹{monthEarnings}</Text>
                </View>
                <View style={[s.insightsSummaryCard, s.insightsSummaryCardMonth]}>
                  <Text style={s.insightsSummaryCardLabel}>{monthParts.previousMonthLabel}</Text>
                  <Text style={s.insightsSummaryCardValue}>₹{prevMonthEarnings}</Text>
                </View>
              </View>
            </>
          ) : (
            <View style={[s.insightsSummaryRow, { justifyContent: 'center', paddingVertical: 12 }]}>
              <Text style={{ color: '#6b7280', fontSize: 13, textAlign: 'center' }}>Wages are managed separately for hand workers.</Text>
            </View>
          )}

          {/* Period Selection Buttons */}
          <View style={s.periodSelectionRow}>
            <TouchableOpacity
              style={[s.periodBtn, periodFilter === 'today' && s.periodBtnActive]}
              onPress={() => { setPeriodFilter('today'); setCompletedPage(1); }}
            >
              <Text style={[s.periodBtnText, periodFilter === 'today' && s.periodBtnTextActive]}>TODAY</Text>
              <View style={[s.periodBadge, periodFilter === 'today' && s.periodBadgeActive]}>
                <Text style={[s.periodBadgeText, periodFilter === 'today' && s.periodBadgeTextActive]}>{todayPeriodCount}</Text>
              </View>
            </TouchableOpacity>
            
            <TouchableOpacity
              style={[s.periodBtn, periodFilter === 'week' && s.periodBtnActive]}
              onPress={() => { setPeriodFilter('week'); setCompletedPage(1); }}
            >
              <Text style={[s.periodBtnText, periodFilter === 'week' && s.periodBtnTextActive]}>WEEK</Text>
              <View style={[s.periodBadge, periodFilter === 'week' && s.periodBadgeActive]}>
                <Text style={[s.periodBadgeText, periodFilter === 'week' && s.periodBadgeTextActive]}>{weekPeriodCount}</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.periodBtn, periodFilter === 'month' && s.periodBtnActive]}
              onPress={() => { setPeriodFilter('month'); setCompletedPage(1); }}
            >
              <Text style={[s.periodBtnText, periodFilter === 'month' && s.periodBtnTextActive]}>{monthParts.currentMonthLabel.slice(0, 3)}</Text>
              <View style={[s.periodBadge, periodFilter === 'month' && s.periodBadgeActive]}>
                <Text style={[s.periodBadgeText, periodFilter === 'month' && s.periodBadgeTextActive]}>{monthPeriodCount}</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.periodBtn, periodFilter === 'prevMonth' && s.periodBtnActive]}
              onPress={() => { setPeriodFilter('prevMonth'); setCompletedPage(1); }}
            >
              <Text style={[s.periodBtnText, periodFilter === 'prevMonth' && s.periodBtnTextActive]}>{monthParts.previousMonthLabel.slice(0, 3)}</Text>
              <View style={[s.periodBadge, periodFilter === 'prevMonth' && s.periodBadgeActive]}>
                <Text style={[s.periodBadgeText, periodFilter === 'prevMonth' && s.periodBadgeTextActive]}>{prevMonthPeriodCount}</Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Search bar */}
          <View style={s.searchBar}>
            <TextInput
              style={s.searchInput}
              value={completedSearch}
              onChangeText={(text) => { setCompletedSearch(text); setCompletedPage(1); }}
              placeholder="Search completed items..."
              placeholderTextColor={Colors.textMuted}
            />
          </View>

          {completedLoading ? (
            <View style={s.centered}>
              <ActivityIndicator size="large" color={Colors.brand} />
              <Text style={s.loadingText}>Loading completed orders...</Text>
            </View>
          ) : filteredInsightsList.length === 0 ? (
            <ScrollView
              contentContainerStyle={s.empty}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
            >
              <Text style={s.emptyTitle}>No completed orders</Text>
              <Text style={s.emptyText}>You haven't completed any items matching this filter in this period.</Text>
            </ScrollView>
          ) : (
            <FlatList
              data={pagedInsightsList}
              keyExtractor={(entry) => entry.key}
              renderItem={renderInsightsEntry}
              contentContainerStyle={s.list}
              showsVerticalScrollIndicator={false}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />}
              ListFooterComponent={
                totalPages > 1 ? (
                  <View style={s.mobilePagerRow}>
                    <TouchableOpacity
                      style={[s.mobilePagerBtn, completedPage <= 1 && s.mobilePagerBtnDisabled]}
                      disabled={completedPage <= 1}
                      onPress={() => setCompletedPage(prev => Math.max(1, prev - 1))}
                    >
                      <Text style={s.mobilePagerBtnText}>Previous</Text>
                    </TouchableOpacity>
                    <Text style={s.mobilePagerInfo}>Page {completedPage} / {totalPages}</Text>
                    <TouchableOpacity
                      style={[s.mobilePagerBtn, completedPage >= totalPages && s.mobilePagerBtnDisabled]}
                      disabled={completedPage >= totalPages}
                      onPress={() => setCompletedPage(prev => Math.min(totalPages, prev + 1))}
                    >
                      <Text style={s.mobilePagerBtnText}>Next</Text>
                    </TouchableOpacity>
                  </View>
                ) : null
              }
            />
          )}
        </View>
      ) : (
        <>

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


  searchBar:     { marginHorizontal: Spacing.xl, marginBottom: Spacing.md },
  searchInput:   { backgroundColor: Colors.bg1, borderRadius: Radius.lg, paddingHorizontal: Spacing.lg, paddingVertical: 14, ...Typography.base, color: Colors.textPrimary, ...shadow },
  pullHint:      { ...Typography.xs, color: Colors.textMuted, marginTop: 8, paddingHorizontal: 4 },

  insightsSummaryRow: { flexDirection: 'row', gap: 8, marginHorizontal: Spacing.xl, marginBottom: Spacing.md, marginTop: Spacing.xs },
  insightsSummaryCard: { flex: 1, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1, ...shadow },
  insightsSummaryCardToday: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' },
  insightsSummaryCardWeek: { backgroundColor: '#f0f9ff', borderColor: '#bae6fd' },
  insightsSummaryCardMonth: { backgroundColor: '#faf5ff', borderColor: '#e9d5ff' },
  insightsSummaryCardLabel: { ...Typography.xs, color: Colors.textSecondary, fontWeight: '800', lineHeight: 15, textTransform: 'uppercase' },
  insightsSummaryCardValue: { ...Typography.lg, color: Colors.textPrimary, fontWeight: '900', marginTop: 4 },

  periodSelectionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginHorizontal: Spacing.xl, marginBottom: Spacing.md },
  periodBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 4, borderRadius: Radius.lg, backgroundColor: Colors.bg1, borderWidth: 1, borderColor: Colors.border, ...shadow },
  periodBtnActive: { backgroundColor: Colors.brand, borderColor: Colors.brand },
  periodBtnText: { fontSize: 10, color: Colors.textMuted, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.2 },
  periodBtnTextActive: { color: Colors.white },
  periodBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: Radius.sm, backgroundColor: Colors.bg0 },
  periodBadgeActive: { backgroundColor: Colors.white },
  periodBadgeText: { fontSize: 10, fontWeight: '800', color: Colors.textMuted },
  periodBadgeTextActive: { color: Colors.brand },

  mobilePagerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Spacing.lg, borderTopWidth: 1, borderTopColor: Colors.border },
  mobilePagerBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: Radius.md, backgroundColor: Colors.brandDim },
  mobilePagerBtnDisabled: { backgroundColor: Colors.bg2, opacity: 0.5 },
  mobilePagerBtnText: { ...Typography.xs, color: Colors.brand, fontWeight: '800' },
  mobilePagerInfo: { ...Typography.xs, color: Colors.textMuted, fontWeight: '700' },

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
