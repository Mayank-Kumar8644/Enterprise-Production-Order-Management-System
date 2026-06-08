import React from 'react';
import { ActivityIndicator, View, Text } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NavigationContainer } from '@react-navigation/native';
import { useAuthStore } from '../store/useAuthStore';
import { LoginScreen } from '../features/auth/screens/LoginScreen';
import { WorkerDashboard } from '../features/dashboard/screens/WorkerDashboard';
import { ScannerScreen } from '../features/manufacturing/screens/ScannerScreen';
import { ItemDetailScreen } from '../features/manufacturing/screens/ItemDetailScreen';
import { OrderDetailScreen } from '../features/manufacturing/screens/OrderDetailScreen';
import { ViewOnlyScannerScreen } from '../features/manufacturing/screens/ViewOnlyScannerScreen';
import { Colors } from '../theme';

const Stack = createNativeStackNavigator();

export const RootNavigator = () => {
  const { user, hasHydrated } = useAuthStore();

  if (!hasHydrated) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.bg0 }}>
        <ActivityIndicator size="large" color={Colors.brand} />
        <Text style={{ marginTop: 12, color: Colors.textSecondary, fontWeight: '600' }}>Restoring session…</Text>
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!user ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : user.viewOnly ? (
          // Non-worker login (admin/manager/unregistered): read-only scan-to-view-image only.
          <Stack.Screen name="ViewOnlyScanner" component={ViewOnlyScannerScreen} />
        ) : (
          <>
            <Stack.Screen name="DashboardRoot" component={WorkerDashboard} />
            <Stack.Group>
              <Stack.Screen name="ScannerScreen" component={ScannerScreen} />
              <Stack.Screen name="ItemDetailScreen" component={ItemDetailScreen} />
              <Stack.Screen name="OrderDetailScreen" component={OrderDetailScreen} />
            </Stack.Group>
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
};
