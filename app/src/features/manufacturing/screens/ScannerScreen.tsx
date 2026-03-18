import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { CameraView, Camera } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors, Spacing, Radius, Typography } from '../../../theme';
import { useScanStore } from '../../../store/useScanStore';

export const ScannerScreen = () => {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanned, setScanned] = useState(false);
  const navigation = useNavigation<any>();
  const markScan = useScanStore(state => state.markScan);

  useEffect(() => {
    const getCameraPermissions = async () => {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    };
    getCameraPermissions();
  }, []);

  const handleBarCodeScanned = ({ data }: { data: string }) => {
    setScanned(true);
    markScan(data, 'scanner');
    // Navigation to Item Detail using scanned barcode
    navigation.replace('ItemDetailScreen', { itemId: data });
  };

  if (hasPermission === null) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}>
          <ActivityIndicator size="large" color={Colors.brand} />
          <Text style={s.loadingText}>Requesting camera permission...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (hasPermission === false) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={s.centered}>
          <Text style={s.errorText}>No access to camera</Text>
          <TouchableOpacity style={s.backBtn} onPress={() => navigation.goBack()}>
            <Text style={s.backBtnText}>Go Back</Text>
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
      
      {/* HUD Overlay */}
      <View style={s.overlay}>
        <SafeAreaView style={s.topBar} edges={['top']}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={s.closeBtn}>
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
});
