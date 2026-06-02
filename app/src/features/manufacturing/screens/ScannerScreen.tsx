import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Linking } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, Radius, Typography } from '../../../theme';
import { useScanStore } from '../../../store/useScanStore';
import { apiClient } from '../../../api/client';
import { refreshActiveDatabase } from '../../../mock/mockBackend';
import { useAuthStore } from '../../../store/useAuthStore';
import { stripPieceSuffix } from '../../../utils/itemIdentity';
import { cancelledOrderMessage, isOrderCancelled } from '../../../utils/orderCancellation';

export const ScannerScreen = () => {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [blockedNotice, setBlockedNotice] = useState<{ title: string; message: string } | null>(null);
  const navigation = useNavigation<any>();
  const markScan = useScanStore(state => state.markScan);
  const closeScanner = () => {
    if (navigation.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation.replace('DashboardRoot');
  };
  const resumeBlockedScan = () => {
    setBlockedNotice(null);
    setScanned(false);
  };

  useEffect(() => {
    if (!permission) return;
    if (permission.status === 'undetermined') {
      requestPermission();
    }
  }, [permission, requestPermission]);

  const toOrderId = (value: string) => {
    const token = String(value || '').trim().toUpperCase();
    if (!token) return null;
    if (/^O-\d+$/.test(token)) return token;
    if (/^#\d+$/.test(token)) return `O-${token.slice(1)}`;
    if (/^\d+$/.test(token)) return `O-${token}`;
    return null;
  };

  const decodeSafe = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };

  const extractScanTokens = (value: string) => {
    const tokens = new Set<string>();

    const pushToken = (entry: string | null | undefined) => {
      const token = String(entry || '').trim();
      if (!token) return;

      const compact = token.replace(/\s+/g, '');
      const decoded = decodeSafe(token);
      const decodedCompact = decoded.replace(/\s+/g, '');
      const stripped = stripPieceSuffix(token);
      const strippedCompact = stripped.replace(/\s+/g, '');
      const decodedStripped = stripPieceSuffix(decoded);
      const decodedStrippedCompact = decodedStripped.replace(/\s+/g, '');

      [
        token,
        compact,
        token.toUpperCase(),
        compact.toUpperCase(),
        decoded,
        decodedCompact,
        decoded.toUpperCase(),
        decodedCompact.toUpperCase(),
        stripped,
        strippedCompact,
        stripped.toUpperCase(),
        strippedCompact.toUpperCase(),
        decodedStripped,
        decodedStrippedCompact,
        decodedStripped.toUpperCase(),
        decodedStrippedCompact.toUpperCase(),
      ]
        .filter(Boolean)
        .forEach((candidate) => tokens.add(candidate));
    };

    pushToken(value);

    try {
      const url = new URL(String(value || '').trim());
      const scanParamKeys = ['barcode', 'code', 'item', 'itemId', 'id', 'token', 'qr', 'value'];
      scanParamKeys.forEach((key) => pushToken(url.searchParams.get(key)));

      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        pushToken(parts[parts.length - 1]);
      }
      if (parts.length > 1) {
        pushToken(parts[parts.length - 2]);
      }
    } catch {
      // not a URL payload, fall through to direct token lookups
    }

    return Array.from(tokens);
  };

  const parseOrderItemScan = (value: string) => {
    const compact = String(value || '').trim().replace(/\s+/g, '').toUpperCase();
    const match = compact.match(/^([A-Z0-9#-]+)[\-_|:/]+(MI-[A-Z0-9-]+)$/i);
    if (!match) return null;

    const orderId = toOrderId(match[1]) || match[1];
    const itemId = String(match[2] || '').toUpperCase();
    if (!orderId || !itemId) return null;
    return {
      orderId,
      itemId,
      canonicalBarcode: `${orderId}-${itemId}`,
    };
  };

  const handleBarCodeScanned = async ({ data }: { data: string }) => {
    setScanned(true);
    const raw = String(data || '').trim();
    const extractedTokens = extractScanTokens(raw);
    const compact = raw.replace(/\s+/g, '');
    const upper = compact.toUpperCase();
    
    const { user } = useAuthStore.getState();
    const resumeScan = () => {
      setBlockedNotice(null);
      setScanned(false);
    };
    const alertAndResume = (title: string, message: string) => {
      Alert.alert(title, message, [{ text: 'OK', onPress: resumeScan }]);
    };
    const showBlockedNotice = (title: string, message: string) => {
      setBlockedNotice({ title, message });
    };

    const validateAndProcessItem = async (resolvedItem: any, resolvedBarcode: string) => {
      if (!user) {
        Alert.alert('Not logged in', 'Please log in to continue.', [
          { text: 'OK', onPress: () => { resumeScan(); navigation.replace('LoginScreen'); } },
        ]);
        return true;
      }
      const role = user.role;
      if (isOrderCancelled(resolvedItem)) {
        showBlockedNotice('Order cancelled', cancelledOrderMessage(resolvedItem));
        return true;
      }
      // If user is a manager/admin, bypass production validation rules
      if (role === 'admin' || role === 'manager') {
        markScan(resolvedBarcode, 'scanner');
        navigation.replace('ItemDetailScreen', { itemId: resolvedItem.id });
        return true;
      }

      const stage = String(resolvedItem.currentStage || resolvedItem.workflowStatus || '').trim();

      const STAGE_ROLES: Record<string, string[]> = {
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
      };

      const allowedRoles = STAGE_ROLES[stage] || [];
      if (!allowedRoles.includes(role)) {
        alertAndResume(
          'Not eligible',
          `You are not eligible to scan this item. It is currently in the '${stage}' stage, which does not match your role '${role}'.`
        );
        return true;
      }

      // 2. Already assigned to another worker check
      if (resolvedItem.assignedWorkerId && resolvedItem.assignedWorkerId !== user.id) {
        alertAndResume(
          'Not eligible',
          'You are not eligible to scan this item as it is already assigned to another worker.'
        );
        return true;
      }

      // 3. Busy with another item check
      try {
        const assignedRes = await apiClient.get<any[]>('/items', { params: { assignedTo: user.id } });
        const activeAssigned = (assignedRes.data || []).find((entry) => {
          const entryStage = String(entry.currentStage || entry.workflowStatus || '').trim();
          const isActive = ['inCutting', 'inStitching', 'inHandwork', 'inRework', 'readyForRework', 'rework'].includes(entryStage);
          return entry.id !== resolvedItem.id && isActive;
        });
        if (activeAssigned) {
          const activeStage = String(activeAssigned.currentStage || activeAssigned.workflowStatus || '').trim();
          if (['readyForRework', 'inRework', 'rework'].includes(activeStage)) {
            alertAndResume(
              'Rework pending',
              `You have pending rework on item #${activeAssigned.id.split('-').pop() || activeAssigned.id}. Complete that rework before starting new work.`
            );
          } else if (['readyForRework', 'inRework', 'rework'].includes(stage)) {
            // Worker is scanning their own rework item, but still has an active stitching job.
            // They must finish stitching first, then come back to scan the rework.
            alertAndResume(
              'Finish stitching first',
              `You still have an active item '${activeAssigned.orderNumber || activeAssigned.id}' in progress. Please complete it and send it to QC before starting rework.`
            );
          } else {
            alertAndResume(
              'Not eligible',
              `You are not eligible to scan this. Finish your currently active assigned garment '${activeAssigned.orderNumber || activeAssigned.id}' first.`
            );
          }
          return true;
        }
      } catch (e) {
        // Fall through on API error
      }

      // 4. Auto-assignment and transition stage on match
      try {
        let nextStage = '';
        if (stage === 'readyForCutting') nextStage = 'inCutting';
        else if (stage === 'readyForStitching') nextStage = 'inStitching';
        else if (['readyForRework', 'rework'].includes(stage)) nextStage = 'inRework';
        else if (stage === 'readyForHandwork') nextStage = 'inHandwork';
        else if (stage === 'readyForQc') nextStage = 'inQualityCheck';

        if (nextStage) {
          await apiClient.post(`/items/${resolvedItem.id}/transition`, {
            nextStage,
            actorRole: user.role,
            scanBarcode: resolvedBarcode,
            workerId: user.id,
            workerName: user.name,
          });
        } else if (resolvedItem.assignedWorkerId !== user.id) {
          await apiClient.post(`/items/${resolvedItem.id}/assign`, {
            workerId: user.id,
            workerName: user.name,
            actorRole: user.role,
            scanBarcode: resolvedBarcode,
          });
        }
      } catch (err) {
        const serverMsg = (err as any).response?.data?.message;
        const isNetworkErr = !(err as any).response;
        alertAndResume(
          isNetworkErr ? 'Network issue' : 'Could not start work',
          isNetworkErr
            ? 'Could not connect to the server. Please check your internet connection and try again.'
            : (serverMsg || 'An error occurred. Please try again or contact your manager.')
        );
        return true;
      }

      markScan(resolvedBarcode, 'scanner');
      navigation.replace('ItemDetailScreen', { itemId: resolvedItem.id });
      return true;
    };

    const runLookup = async () => {
      const parsedPair = extractedTokens
        .map((token) => parseOrderItemScan(token))
        .find((value) => !!value) || null;

      if (!compact && extractedTokens.length === 0) {
        return true;
      }

      const itemCandidates = Array.from(new Set([
        ...extractedTokens,
        parsedPair?.itemId,
        parsedPair?.canonicalBarcode,
      ].filter(Boolean) as string[]));
      const orderCandidates = new Set<string>();
      extractedTokens.forEach((token) => {
        const orderToken = toOrderId(token);
        if (orderToken) orderCandidates.add(orderToken);
      });
      const directOrder = toOrderId(upper);
      if (directOrder) orderCandidates.add(directOrder);
      if (parsedPair?.orderId) orderCandidates.add(parsedPair.orderId);

      const tryOrderCandidates = async () => {
        for (const orderId of orderCandidates) {
          try {
            const orderResponse = await apiClient.get(`/orders/${encodeURIComponent(orderId)}`);
            const resolvedOrder = orderResponse.data?.order || orderResponse.data;
            if (isOrderCancelled(resolvedOrder)) {
              showBlockedNotice('Order cancelled', cancelledOrderMessage(resolvedOrder));
              return true;
            }
            markScan(orderId, 'scanner');
            navigation.replace('OrderDetailScreen', { orderId });
            return true;
          } catch {
            // continue until exhausted
          }
        }
        return false;
      };

      if (!parsedPair && orderCandidates.size > 0) {
        const orderFound = await tryOrderCandidates();
        if (orderFound) return true;
      }

      for (const candidate of itemCandidates) {
        try {
          const response = await apiClient.get(`/items/${encodeURIComponent(candidate)}`);
          const resolvedItem = response.data?.item || response.data;
          const resolvedBarcode = String(resolvedItem?.barcode || candidate).trim();
          if (resolvedItem?.id) {
            return await validateAndProcessItem(resolvedItem, resolvedBarcode);
          }
        } catch {
          // continue to fallback checks
        }

        try {
          const response = await apiClient.get('/items', { params: { barcode: candidate } });
          const firstMatch = Array.isArray(response.data) ? response.data[0] : undefined;
          if (firstMatch?.id) {
            return await validateAndProcessItem(firstMatch, String(firstMatch.barcode || parsedPair?.canonicalBarcode || candidate).trim());
          }
        } catch {
          // continue to fallback checks
        }
      }

      if (await tryOrderCandidates()) return true;

      return false;
    };

    const found = await runLookup();
    if (found) return;

    await refreshActiveDatabase().catch(() => undefined);
    const refreshedFound = await runLookup();
    if (refreshedFound) return;

    Alert.alert('Not found', 'No matching item or order was found for this code.');
    setScanned(false);
  };

  if (!permission) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}>
          <ActivityIndicator size="large" color={Colors.brand} />
          <Text style={s.loadingText}>Requesting camera permission...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    const isPermanentlyDenied = !permission.canAskAgain;
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}>
          <Text style={s.errorText}>
            {isPermanentlyDenied 
              ? 'Camera permission is permanently denied. Please enable it in system settings to scan barcodes.' 
              : 'No access to camera. Please grant camera permission to scan barcodes.'}
          </Text>
          
          {isPermanentlyDenied ? (
            <TouchableOpacity style={[s.backBtn, { marginBottom: 16 }]} onPress={() => Linking.openSettings()}>
              <Text style={s.backBtnText}>Open Settings</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[s.backBtn, { marginBottom: 16 }]} onPress={() => requestPermission()}>
              <Text style={s.backBtnText}>Grant Permission</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity style={[s.backBtn, { backgroundColor: Colors.bg3 }]} onPress={closeScanner}>
            <Text style={[s.backBtnText, { color: Colors.textPrimary }]}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={s.container}>
      <CameraView
        style={StyleSheet.absoluteFillObject}
        facing="back"
        onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
        barcodeScannerSettings={{
          barcodeTypes: ['qr', 'code128'],
        }}
      />
      
      <View style={s.overlay}>
        <SafeAreaView style={s.topBar} edges={['top']}>
          <TouchableOpacity onPress={closeScanner} style={s.closeBtn}>
            <Text style={s.closeText}>✕</Text>
          </TouchableOpacity>
          <Text style={s.title}>Scan Garment Label</Text>
          <View style={{ width: 44 }} />
        </SafeAreaView>

        <View style={s.scannerFrame}>
          <View style={s.cornerTL} />
          <View style={s.cornerTR} />
          <View style={s.cornerBL} />
          <View style={s.cornerBR} />
        </View>

        <Text style={s.hint}>Align barcode/QR code within the frame</Text>

        {blockedNotice ? (
          <View style={s.blockedCard}>
            <Text style={s.blockedTitle}>{blockedNotice.title}</Text>
            <Text style={s.blockedText}>{blockedNotice.message}</Text>
            <View style={s.blockedActions}>
              <TouchableOpacity style={s.blockedSecondaryBtn} onPress={() => navigation.navigate('DashboardRoot')}>
                <Text style={s.blockedSecondaryText}>Back to queue</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.blockedPrimaryBtn} onPress={resumeBlockedScan}>
                <Text style={s.blockedPrimaryText}>Scan another</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg0 },
  safe:      { flex: 1, backgroundColor: Colors.bg0 },
  centered:  { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  loadingText: { color: Colors.textMuted, marginTop: 12, ...Typography.sm },
  errorText: { color: Colors.danger, textAlign: 'center', ...Typography.base, marginBottom: 20 },
  backBtn:   { paddingHorizontal: 20, paddingVertical: 10, borderRadius: Radius.md, backgroundColor: Colors.brand },
  backBtnText: { color: Colors.white, fontWeight: '700' },
  
  overlay:   { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  topBar:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.xl, paddingTop: 16 },
  closeBtn:  { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: Colors.white, fontSize: 20, fontWeight: 'bold' },
  title:     { color: Colors.white, ...Typography.lg, fontWeight: '800' },
  
  scannerFrame: {
    width: 250,
    height: 250,
    alignSelf: 'center',
    marginTop: '30%',
    position: 'relative',
  },
  cornerTL: { position: 'absolute', top: 0, left: 0, width: 40, height: 40, borderTopWidth: 5, borderLeftWidth: 5, borderColor: Colors.brand, borderTopLeftRadius: Radius.md },
  cornerTR: { position: 'absolute', top: 0, right: 0, width: 40, height: 40, borderTopWidth: 5, borderRightWidth: 5, borderColor: Colors.brand, borderTopRightRadius: Radius.md },
  cornerBL: { position: 'absolute', bottom: 0, left: 0, width: 40, height: 40, borderBottomWidth: 5, borderLeftWidth: 5, borderColor: Colors.brand, borderBottomLeftRadius: Radius.md },
  cornerBR: { position: 'absolute', bottom: 0, right: 0, width: 40, height: 40, borderBottomWidth: 5, borderRightWidth: 5, borderColor: Colors.brand, borderBottomRightRadius: Radius.md },
  
  hint: { color: Colors.textPrimary, textAlign: 'center', marginTop: 40, ...Typography.sm, backgroundColor: Colors.bg1, alignSelf: 'center', paddingHorizontal: 24, paddingVertical: 12, borderRadius: Radius.full, fontWeight: '700', overflow: 'hidden' },
  blockedCard: { marginHorizontal: Spacing.xl, marginTop: 24, backgroundColor: Colors.bg1, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.danger + '55', padding: Spacing.lg },
  blockedTitle: { ...Typography.lg, color: Colors.danger, fontWeight: '900' },
  blockedText: { ...Typography.sm, color: Colors.textSecondary, lineHeight: 20, marginTop: 8 },
  blockedActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  blockedPrimaryBtn: { flex: 1, backgroundColor: Colors.brand, borderRadius: Radius.md, paddingVertical: 12, alignItems: 'center' },
  blockedPrimaryText: { color: Colors.white, fontWeight: '900' },
  blockedSecondaryBtn: { flex: 1, backgroundColor: Colors.bg2, borderRadius: Radius.md, paddingVertical: 12, alignItems: 'center' },
  blockedSecondaryText: { color: Colors.textPrimary, fontWeight: '900' },
});
