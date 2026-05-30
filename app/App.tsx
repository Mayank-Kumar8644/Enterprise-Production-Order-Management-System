import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Easing, Platform, Image } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Device from 'expo-device';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAuthStore } from './src/store/useAuthStore';
import { useShopifyAutoSync } from './src/hooks/useShopifyAutoSync';
import { Colors } from './src/theme';

const queryClient = new QueryClient();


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
        <Image
          source={require('./assets/Indubindu.gif')}
          style={styles.loadingVideo}
          resizeMode="contain"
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
