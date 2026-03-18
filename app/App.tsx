import { StatusBar } from 'expo-status-bar';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAuthStore } from './src/store/useAuthStore';
import { Colors, Typography } from './src/theme';

const queryClient = new QueryClient();

const LoadingScreen = () => (
  <View style={styles.loadingRoot}>
    <View style={styles.loadingCard}>
      <Text style={styles.loadingBrand}>INDUBINDU</Text>
      <Text style={styles.loadingSubtitle}>Production & Workflow Manager</Text>
      <ActivityIndicator size="large" color={Colors.brand} style={{ marginTop: 28 }} />
      <Text style={styles.loadingText}>Restoring session…</Text>
    </View>
  </View>
);

export default function App() {
  const { hasHydrated } = useAuthStore();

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
  loadingCard: { width: '100%', maxWidth: 380, backgroundColor: Colors.bg1, borderRadius: 24, padding: 28, alignItems: 'center', borderWidth: 1, borderColor: Colors.border },
  loadingBrand: { ...Typography.h1, color: Colors.brand, fontWeight: '900', letterSpacing: 5 },
  loadingSubtitle: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, textTransform: 'uppercase', letterSpacing: 1, textAlign: 'center' },
  loadingText: { ...Typography.base, color: Colors.textSecondary, marginTop: 16, fontWeight: '700' },
});
