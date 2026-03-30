import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, Animated, Easing, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAuthStore } from './src/store/useAuthStore';
import { useShopifyAutoSync } from './src/hooks/useShopifyAutoSync';
import { Colors, Typography } from './src/theme';

const queryClient = new QueryClient();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const requestNotificationPermission = async () => {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: Colors.brand,
      vibrationPattern: [0, 250, 160, 250],
    });
  }

  if (!Device.isDevice) return;
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted) {
    await Notifications.requestPermissionsAsync();
  }
};

const LoadingScreen = () => {
  const ballX = useRef(new Animated.Value(230)).current;
  const ballY = useRef(new Animated.Value(-20)).current;
  const ballScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    ballX.setValue(230);
    ballY.setValue(-20);
    ballScale.setValue(1);

    Animated.parallel([
      Animated.timing(ballX, {
        toValue: 0,
        duration: 1800,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(ballY, {
          toValue: -96,
          duration: 430,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(ballY, {
          toValue: 0,
          duration: 330,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(ballY, {
          toValue: -40,
          duration: 230,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(ballY, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.bounce),
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.delay(760),
        Animated.timing(ballScale, { toValue: 1.14, duration: 120, useNativeDriver: true }),
        Animated.timing(ballScale, { toValue: 1.0, duration: 160, useNativeDriver: true }),
        Animated.delay(220),
        Animated.timing(ballScale, { toValue: 1.08, duration: 110, useNativeDriver: true }),
        Animated.timing(ballScale, { toValue: 1.0, duration: 130, useNativeDriver: true }),
      ]),
    ]).start();
  }, [ballScale, ballX, ballY]);

  return (
    <View style={styles.loadingRoot}>
      <View style={styles.loadingCard}>
        <View style={styles.wordRow}>
          <Text style={styles.loadingBrand}>Indub</Text>
          <View style={styles.dotlessIWrap}>
            <View style={styles.dotlessIStem} />
            <Animated.View
              style={[
                styles.dotBall,
                {
                  transform: [{ translateX: ballX }, { translateY: ballY }, { scale: ballScale }],
                },
              ]}
            />
          </View>
          <Text style={styles.loadingBrand}>ndu</Text>
        </View>
        <Text style={styles.loadingSubtitle}>Production & Workflow Manager</Text>
        <ActivityIndicator size="large" color={Colors.brand} style={{ marginTop: 28 }} />
        <Text style={styles.loadingText}>Restoring session...</Text>
      </View>
    </View>
  );
};

export default function App() {
  const { hasHydrated } = useAuthStore();
  useShopifyAutoSync(hasHydrated);

  useEffect(() => {
    requestNotificationPermission().catch(() => undefined);
  }, []);

  if (!hasHydrated) {
    return (
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <LoadingScreen />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="light" />
        <RootNavigator />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loadingRoot: { flex: 1, backgroundColor: Colors.bg0, alignItems: 'center', justifyContent: 'center', padding: 28 },
  loadingCard: { width: '100%', maxWidth: 380, backgroundColor: Colors.bg1, borderRadius: 28, padding: 28, alignItems: 'center', borderWidth: 1, borderColor: Colors.border, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 20, shadowOffset: { width: 0, height: 12 }, elevation: 6 },
  wordRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', position: 'relative' },
  loadingBrand: { ...Typography.h1, color: Colors.brand, fontWeight: '900', letterSpacing: 0.8, fontSize: 44, lineHeight: 48 },
  dotlessIWrap: { width: 18, height: 52, marginHorizontal: 1, alignItems: 'center', justifyContent: 'flex-end', position: 'relative' },
  dotlessIStem: { width: 8, height: 28, borderRadius: 4, backgroundColor: Colors.brand, marginBottom: 4 },
  dotBall: { width: 16, height: 16, borderRadius: 8, backgroundColor: Colors.brand, position: 'absolute', top: 2 },
  loadingSubtitle: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, textTransform: 'uppercase', letterSpacing: 1, textAlign: 'center' },
  loadingText: { ...Typography.base, color: Colors.textSecondary, marginTop: 16, fontWeight: '700' },
});
