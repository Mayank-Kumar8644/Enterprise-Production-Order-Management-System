import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Easing, Platform } from 'react-native';
import { ResizeMode, Video } from 'expo-av';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAuthStore } from './src/store/useAuthStore';
import { useShopifyAutoSync } from './src/hooks/useShopifyAutoSync';
import { Colors } from './src/theme';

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

type LoadingScreenProps = {
  done: boolean;
  onFadeOutEnd: () => void;
};

const LOADING_MOTION_MS = 4300;
const LOADING_BG = '#F7E6E6';

const LoadingScreen = ({ done, onFadeOutEnd }: LoadingScreenProps) => {
  const stageOpacity = useRef(new Animated.Value(1)).current;
  const startTsRef = useRef<number>(Date.now());

  useEffect(() => {
    startTsRef.current = Date.now();
    stageOpacity.setValue(1);
  }, [stageOpacity]);

  useEffect(() => {
    if (!done) return;

    const elapsed = Date.now() - startTsRef.current;
    const remainingMotion = Math.max(0, LOADING_MOTION_MS - elapsed);

    const timer = setTimeout(() => {
      Animated.timing(stageOpacity, {
        toValue: 0,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          onFadeOutEnd();
        }
      });
    }, remainingMotion);

    return () => clearTimeout(timer);
  }, [done, onFadeOutEnd, stageOpacity]);

  return (
    <View style={styles.loadingRoot}>
      <Animated.View style={[styles.loadingStage, { opacity: stageOpacity }]}> 
        <Video
          source={require('./assets/Indubindu.mp4')}
          style={styles.loadingVideo}
          resizeMode={ResizeMode.CONTAIN}
          shouldPlay
          isLooping={false}
          isMuted
          useNativeControls={false}
        />
      </Animated.View>
    </View>
  );
};

export default function App() {
  const { hasHydrated } = useAuthStore();
  const [showLoading, setShowLoading] = useState(true);
  const handleLoadingEnd = useCallback(() => setShowLoading(false), []);
  useShopifyAutoSync(hasHydrated);

  useEffect(() => {
    requestNotificationPermission().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!hasHydrated) {
      setShowLoading(true);
    }
  }, [hasHydrated]);

  if (showLoading) {
    return (
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <LoadingScreen done={hasHydrated} onFadeOutEnd={handleLoadingEnd} />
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
  loadingRoot: { flex: 1, backgroundColor: LOADING_BG, alignItems: 'center', justifyContent: 'center' },
  loadingStage: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: LOADING_BG,
  },
  loadingVideo: { width: '100%', height: '100%', backgroundColor: LOADING_BG },
});
