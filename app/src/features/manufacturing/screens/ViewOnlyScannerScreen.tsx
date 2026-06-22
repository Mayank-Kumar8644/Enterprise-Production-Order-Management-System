import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Linking, Image,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { Colors, Spacing, Radius, Typography } from '../../../theme';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';

// Read-only screen for non-worker logins (admins/managers/unregistered Google accounts). It does
// ONE thing: scan a QR/barcode and show the product image (zoom + download). No order details,
// no actions, no earnings — and it fetches only when a code is scanned (minimal egress).

const normalizeImageUri = (value: string) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw;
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

export const ViewOnlyScannerScreen = () => {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const scanningRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [image, setImage] = useState<string>('');
  const [lastToken, setLastToken] = useState<string>('');
  const [marking, setMarking] = useState(false);
  const logout = useAuthStore((state) => state.logout);

  // Zoom / pan state for the shown image.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pinchStartDistanceRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const panStartPointRef = useRef<{ x: number; y: number } | null>(null);
  const panStartOffsetRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!permission) return;
    if (permission.status === 'undetermined') requestPermission();
  }, [permission, requestPermission]);

  const resetViewer = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    pinchStartDistanceRef.current = null;
    pinchStartZoomRef.current = 1;
    panStartPointRef.current = null;
    panStartOffsetRef.current = { x: 0, y: 0 };
  };

  const scanAnother = () => {
    setImage('');
    setLastToken('');
    resetViewer();
    scanningRef.current = false;
    setScanned(false);
  };

  // Flag the scanned item "No Fabric": it leaves the QR/cutting flow and lands in the web No Fabric
  // tab for a manager to remove or replace. Available to this view-only user (the person who only sees
  // the product picture), exactly as the client intends. No worker is paid by this action.
  const markNoFabric = () => {
    const token = String(lastToken || '').trim();
    if (!token || marking) return;
    Alert.alert(
      'No Fabric?',
      'Mark this item as having no fabric? It will be removed from the cutting queue and sent to the No Fabric list for the office to handle.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Yes, No Fabric',
          style: 'destructive',
          onPress: async () => {
            setMarking(true);
            try {
              await apiClient.post('/no-fabric', { token });
              Alert.alert('Marked No Fabric', 'The item has been sent to the No Fabric list.', [{ text: 'OK', onPress: scanAnother }]);
            } catch (err: any) {
              const msg = err?.response?.data?.message || 'Could not mark this item. Please try again.';
              Alert.alert('Failed', msg);
            } finally {
              setMarking(false);
            }
          },
        },
      ],
    );
  };

  const handleBarCodeScanned = async ({ data }: { data: string }) => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanned(true);
    const raw = String(data || '').trim();
    if (!raw) {
      scanningRef.current = false;
      setScanned(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.get<any>('/lookup-image', { params: { token: raw } });
      const found = normalizeImageUri(res.data?.image || (res.data?.images || [])[0] || '');
      if (!found) {
        Alert.alert('No image', 'No product image was found for this code.', [{ text: 'OK', onPress: scanAnother }]);
        return;
      }
      resetViewer();
      setLastToken(raw);
      setImage(found);
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Could not load the image. Please try again.';
      Alert.alert('Lookup failed', msg, [{ text: 'OK', onPress: scanAnother }]);
    } finally {
      setLoading(false);
    }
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
      if (fallback) await Linking.openURL(fallback).catch(() => undefined);
      Alert.alert('Error', 'Could not download the image. Opened the image URL instead.');
    }
  };

  // ---- Image view mode ----
  if (image) {
    return (
      <View style={s.viewerBackdrop}>
        <SafeAreaView edges={['top']}>
          <View style={s.viewerHeader}>
            <TouchableOpacity onPress={scanAnother} style={s.viewerBtn}>
              <Text style={s.viewerBtnText}>Scan another</Text>
            </TouchableOpacity>
            <Text style={s.viewerZoom}>{Math.round(zoom * 100)}%</Text>
            <TouchableOpacity onPress={() => downloadImage(image)} style={s.viewerBtn}>
              <Text style={s.viewerBtnText}>Download</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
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
              setPan({
                x: clampPan(panStartOffsetRef.current.x + dx, zoom, 320),
                y: clampPan(panStartOffsetRef.current.y + dy, zoom, 540),
              });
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
            if (nextZoom <= 1.02) setPan({ x: 0, y: 0 });
            else setPan((prev) => ({ x: clampPan(prev.x, nextZoom, 320), y: clampPan(prev.y, nextZoom, 540) }));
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
            <Image source={{ uri: image }} style={[s.viewerImage, { transform: [{ scale: zoom }, { translateX: pan.x }, { translateY: pan.y }] }]} resizeMode="contain" />
          </View>
        </View>
        <SafeAreaView edges={['bottom']} style={s.viewerFooter}>
          <TouchableOpacity onPress={markNoFabric} disabled={marking} style={[s.noFabricBtn, marking && { opacity: 0.6 }]}>
            {marking ? <ActivityIndicator color={Colors.white} /> : <Text style={s.noFabricBtnText}>No Fabric</Text>}
          </TouchableOpacity>
        </SafeAreaView>
      </View>
    );
  }

  // ---- Camera / permission states ----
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
              ? 'Camera permission is permanently denied. Please enable it in system settings to scan codes.'
              : 'No access to camera. Please grant camera permission to scan codes.'}
          </Text>
          {isPermanentlyDenied ? (
            <TouchableOpacity style={[s.actionBtn, { marginBottom: 16 }]} onPress={() => Linking.openSettings()}>
              <Text style={s.actionBtnText}>Open Settings</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[s.actionBtn, { marginBottom: 16 }]} onPress={() => requestPermission()}>
              <Text style={s.actionBtnText}>Grant Permission</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[s.actionBtn, { backgroundColor: Colors.bg2 }]} onPress={logout}>
            <Text style={[s.actionBtnText, { color: Colors.textPrimary }]}>Log out</Text>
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
        barcodeScannerSettings={{ barcodeTypes: ['qr', 'code128'] }}
      />
      <View style={s.overlay}>
        <SafeAreaView style={s.topBar} edges={['top']}>
          <View style={{ width: 70 }} />
          <Text style={s.title}>Scan to view image</Text>
          <TouchableOpacity onPress={logout} style={s.logoutBtn}>
            <Text style={s.logoutText}>Log out</Text>
          </TouchableOpacity>
        </SafeAreaView>

        <View style={s.scannerFrame}>
          <View style={s.cornerTL} />
          <View style={s.cornerTR} />
          <View style={s.cornerBL} />
          <View style={s.cornerBR} />
        </View>

        <Text style={s.hint}>Align the QR / barcode within the frame</Text>

        {loading ? (
          <View style={s.loadingCard}>
            <ActivityIndicator color={Colors.brand} />
            <Text style={s.loadingCardText}>Loading image…</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
};

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg0 },
  safe: { flex: 1, backgroundColor: Colors.bg0 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  loadingText: { color: Colors.textMuted, marginTop: 12, ...Typography.sm },
  errorText: { color: Colors.danger, textAlign: 'center', ...Typography.base, marginBottom: 20 },
  actionBtn: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: Radius.md, backgroundColor: Colors.brand, alignItems: 'center' },
  actionBtnText: { color: Colors.white, fontWeight: '800', ...Typography.base },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.xl, paddingTop: 16 },
  title: { color: Colors.white, ...Typography.lg, fontWeight: '800' },
  logoutBtn: { width: 70, alignItems: 'flex-end' },
  logoutText: { color: Colors.white, fontWeight: '800', ...Typography.sm },

  scannerFrame: { width: 250, height: 250, alignSelf: 'center', marginTop: '30%', position: 'relative' },
  cornerTL: { position: 'absolute', top: 0, left: 0, width: 40, height: 40, borderTopWidth: 5, borderLeftWidth: 5, borderColor: Colors.brand, borderTopLeftRadius: Radius.md },
  cornerTR: { position: 'absolute', top: 0, right: 0, width: 40, height: 40, borderTopWidth: 5, borderRightWidth: 5, borderColor: Colors.brand, borderTopRightRadius: Radius.md },
  cornerBL: { position: 'absolute', bottom: 0, left: 0, width: 40, height: 40, borderBottomWidth: 5, borderLeftWidth: 5, borderColor: Colors.brand, borderBottomLeftRadius: Radius.md },
  cornerBR: { position: 'absolute', bottom: 0, right: 0, width: 40, height: 40, borderBottomWidth: 5, borderRightWidth: 5, borderColor: Colors.brand, borderBottomRightRadius: Radius.md },
  hint: { color: Colors.textPrimary, textAlign: 'center', marginTop: 40, ...Typography.sm, backgroundColor: Colors.bg1, alignSelf: 'center', paddingHorizontal: 24, paddingVertical: 12, borderRadius: Radius.full, fontWeight: '700', overflow: 'hidden' },
  loadingCard: { marginTop: 24, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: Colors.bg1, paddingHorizontal: 20, paddingVertical: 12, borderRadius: Radius.full },
  loadingCardText: { color: Colors.textPrimary, fontWeight: '700', ...Typography.sm },

  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)' },
  viewerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: Spacing.md, gap: 8 },
  viewerBtn: { backgroundColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 12, paddingVertical: 10, borderRadius: Radius.md },
  viewerBtnText: { color: Colors.white, fontWeight: '800' },
  viewerZoom: { color: Colors.white, fontWeight: '900' },
  viewerGestureArea: { flex: 1 },
  viewerScroll: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.xl },
  viewerImage: { width: '100%', height: '100%' },
  viewerFooter: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md },
  noFabricBtn: { backgroundColor: Colors.danger, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center' },
  noFabricBtnText: { color: Colors.white, fontWeight: '900', ...Typography.base },
});
