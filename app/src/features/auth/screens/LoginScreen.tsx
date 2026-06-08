import React, { useEffect, useState } from 'react';
import {
  View, Text, TouchableOpacity, ActivityIndicator, Image,
  Alert, KeyboardAvoidingView, Platform, StyleSheet,
  ScrollView,
  NativeModules,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabaseClient } from '../../../lib/supabase';
import { useAuthStore } from '../../../store/useAuthStore';
import { APP_NAME, APP_TAGLINE } from '../../../constants/appConfig';
import { Colors, Radius, Typography } from '../../../theme';
import auth, { GoogleAuthProvider } from '@react-native-firebase/auth';
import { refreshActiveDatabase } from '../../../mock/mockBackend';

import { apiRuntimeMode } from '../../../api/client';

const DEFAULT_GOOGLE_WEB_CLIENT_ID = '910019532940-iledprjjihuv9v07u96top2v421h5jec.apps.googleusercontent.com';
const googleWebClientId = String(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || process.env.EXPO_PUBLIC_CLIENT_ID || DEFAULT_GOOGLE_WEB_CLIENT_ID).trim();
const getNativeGoogleAuth = () => NativeModules.InduGoogleAuth as undefined | {
  signIn: (webClientId: string) => Promise<{ idToken?: string; email?: string; name?: string }>;
  signOut: () => Promise<boolean>;
};
const googleSignInEnabled = Boolean(googleWebClientId);
// Only production workers get the full app. Admins/managers and unregistered Google accounts are
// signed in as read-only viewers (scan a QR → see the product image, nothing else).
const WORKER_ROLES = new Set(['cutting', 'tailor', 'qc']);
const isTransientSignInDataError = (message: string) => /timeout|network|network request failed|failed to fetch|connect/i.test(message);
const readableSignInError = (error: any, fallback: string) => {
  const status = error?.response?.status ? ` (${error.response.status})` : '';
  const serverMessage = String(error?.response?.data?.message || '').trim();
  const rawMessage = String(error?.message || fallback).trim();
  if (serverMessage) return `${serverMessage}${status}`;
  if (isTransientSignInDataError(rawMessage)) return `Cannot reach backend. Check internet and retry.${status}`;
  return `${rawMessage || fallback}${status}`;
};

const resetGoogleAuthSession = async () => {
  try { await getNativeGoogleAuth()?.signOut(); } catch { /* ignore */ }
  try { await auth().signOut(); } catch { /* ignore */ }
};

type TeamUserRow = {
  id: number;
  name: string;
  role: string;
  phone?: string | null;
  email?: string | null;
  employee_id?: string | null;
  is_active?: boolean | null;
};

const normalizeEmail = (value: unknown) => String(value || '').trim().toLowerCase();
const REQUEST_TIMEOUT_MS = 12000;

async function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out. Please try again.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const mapTeamUser = (row: TeamUserRow) => ({
  id: Number(row.id),
  name: String(row.name || '').trim(),
  role: String(row.role || '').trim(),
  phone: String(row.phone || '').trim(),
  email: String(row.email || '').trim() || undefined,
  employeeId: String(row.employee_id || '').trim() || undefined,
  isActive: row.is_active !== false,
});

const loadTeamUsers = async () => {
  if (!supabaseClient) {
    console.warn('supabaseClient is not initialized! Check EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.');
    throw new Error('Database connection is not initialized. Please ensure environment variables are configured correctly.');
  }
  const { data, error } = await withTimeout<{
    data: TeamUserRow[] | null;
    error: { message?: string } | null;
  }>(
    supabaseClient
      .from('indubindu_team_users')
      .select('id, name, role, phone, email, employee_id, is_active') as any,
    'Team list lookup',
  );

  if (error) throw error;
  return (data || []).map((row: TeamUserRow) => mapTeamUser(row));
};

const toLoginUser = (teamUser: ReturnType<typeof mapTeamUser>) => ({
  id: teamUser.id,
  name: teamUser.name,
  role: teamUser.role as any,
  phone: teamUser.phone,
  email: teamUser.email,
  employeeId: teamUser.employeeId,
});

const loadTeamUserByEmail = async (email: string) => {
  const clean = normalizeEmail(email);
  if (!clean) return null;

  const users = await loadTeamUsers();
  if (!users) return null;
  return users.find((user: ReturnType<typeof mapTeamUser>) => normalizeEmail(user.email) === clean) || null;
};

export const LoginScreen = () => {
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');

  const { login } = useAuthStore();

  useEffect(() => {
    if (apiRuntimeMode === 'blocked') {
      Alert.alert(
        'Configuration Block',
        'Live API is not configured and this release build is blocked from using offline mock data. Please contact your manager.',
        [],
        { cancelable: false }
      );
    }
  }, []);

  const handleGoogleSignIn = async () => {
    if (apiRuntimeMode === 'blocked') {
      Alert.alert('Configuration Blocked', 'This build cannot run because the API URL is missing and mock data is disabled.');
      return;
    }
    if (!googleSignInEnabled) {
      Alert.alert('Google sign-in unavailable', 'Google client ID is missing from the build.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Signing in with Google...');
    try {
      const nativeGoogleAuth = getNativeGoogleAuth();
      if (!nativeGoogleAuth) {
        throw new Error('Native Google sign-in module is missing from this build.');
      }
      await resetGoogleAuthSession();

      const googleUser = await nativeGoogleAuth.signIn(googleWebClientId);
      const idToken = googleUser.idToken;
      if (!idToken) {
        throw new Error('Google sign-in did not return an ID token.');
      }

      const googleCredential = GoogleAuthProvider.credential(idToken);
      await auth().signInWithCredential(googleCredential);
      const firebaseUser = auth().currentUser;
      const signedInEmail = googleUser.email || firebaseUser?.email || '';
      const teamUser = await loadTeamUserByEmail(signedInEmail);
      const token = firebaseUser ? await firebaseUser.getIdToken(true).catch(() => '') : '';

      // Production worker → full app.
      if (teamUser && teamUser.isActive && WORKER_ROLES.has(String(teamUser.role || '').toLowerCase())) {
        setLoadingMessage('Refreshing team list...');
        await refreshActiveDatabase().catch(() => undefined);
        login(toLoginUser(teamUser), token || `firebase-${teamUser.id}`);
        return;
      }

      // Everyone else (admin/manager or an unregistered Google account) → read-only viewer mode.
      // No data prefetch here — viewers only fetch an image when they scan a QR (minimal egress).
      const viewerUser = teamUser
        ? { ...toLoginUser(teamUser), viewOnly: true }
        : {
            id: 0,
            name: signedInEmail || 'Viewer',
            role: 'viewer' as const,
            phone: '',
            email: normalizeEmail(signedInEmail) || undefined,
            viewOnly: true,
          };
      login(viewerUser, token || `firebase-viewer-${normalizeEmail(signedInEmail) || 'anon'}`);
    } catch (error: any) {
      const code = String(error?.code || '');
      if (code === 'SIGN_IN_CANCELLED' || code === '12501' || /cancel/i.test(code)) return;
      if (code === 'PLAY_SERVICES_NOT_AVAILABLE' || code === '7' || /play services/i.test(String(error?.message || ''))) {
        Alert.alert('Google Play Services required', 'Please update Google Play Services and try again.');
        return;
      }

      await resetGoogleAuthSession();
      Alert.alert('Google sign-in failed', readableSignInError(error, 'Unable to sign in with Google.'));
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.flex}>
        <ScrollView
          contentContainerStyle={s.scroll}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'none'}
          showsVerticalScrollIndicator={false}
        >
          <View style={s.container}>
            <View style={s.brandBox}>
              <Text style={s.brandLogo}>{APP_NAME.toUpperCase()}</Text>
              <Text style={s.brandTag}>{APP_TAGLINE}</Text>
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Sign In</Text>
              <Text style={s.cardSubtitle}>Use your registered Google account to access the app.</Text>

              <TouchableOpacity
                style={[s.googlePrimaryBtn, loading && s.btnLoading]}
                onPress={handleGoogleSignIn}
                disabled={loading || apiRuntimeMode === 'blocked'}
                activeOpacity={0.9}
              >
                <GoogleMark />
                <Text style={s.googlePrimaryText}>Sign in with Google</Text>
              </TouchableOpacity>
            </View>

            <View style={s.footer}>
              <Text style={s.footerText}>Version 2.4.1</Text>
              <Text style={s.footerSub}>
                {apiRuntimeMode === 'remote'
                  ? 'Server: ' + (process.env.EXPO_PUBLIC_API_URL || 'Live Production')
                  : 'Live API Missing - BLOCKED'}
              </Text>
            </View>

            {loading ? (
              <View style={s.loadingOverlay} pointerEvents="auto">
                <View style={s.loadingCard}>
                  <ActivityIndicator size="large" color={Colors.brand} />
                  <Text style={s.loadingTitle}>InduBindu</Text>
                  <Text style={s.loadingText}>{loadingMessage || 'Please wait...'}</Text>
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const GoogleMark = () => (
  <View style={s.googleMark}>
    <Image source={require('../../../../assets/google.png')} style={s.googleLogo} resizeMode="contain" />
  </View>
);

const s = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.bg0 },
  flex:      { flex: 1 },
  scroll:    { flexGrow: 1 },
  container: { flex: 1, padding: 24, justifyContent: 'center' },
  brandBox:  { alignItems: 'center', marginBottom: 24 },
  brandLogo: { ...Typography.h1, color: Colors.brand, fontWeight: '900', letterSpacing: 5 },
  brandTag:  { ...Typography.xs, color: Colors.textMuted, marginTop: 10, letterSpacing: 1, textTransform: 'uppercase' },

  card:      { backgroundColor: Colors.bg1, padding: 24, borderRadius: Radius.xl, borderWidth: 1, borderColor: Colors.border },
  cardTitle: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '800' },
  cardSubtitle: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, marginBottom: 18, lineHeight: 22 },

  btnLoading:{ opacity: 0.7 },
  googlePrimaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: Colors.white, paddingVertical: 16, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, marginTop: 8 },
  googleMark: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  googleLogo: { width: 24, height: 24 },
  googlePrimaryText: { color: Colors.textPrimary, ...Typography.base, fontWeight: '800' },

  footer:    { marginTop: 28, alignItems: 'center' },
  footerText:{ ...Typography.xs, color: Colors.textDisabled, fontWeight: '600' },
  footerSub: { ...Typography.xs, color: Colors.textDisabled, marginTop: 4 },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#F7E6E6F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingCard: {
    backgroundColor: Colors.bg1,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingVertical: 28,
    paddingHorizontal: 26,
    minWidth: 220,
    alignItems: 'center',
  },
  loadingTitle: { ...Typography.lg, color: Colors.brand, fontWeight: '900', marginTop: 14 },
  loadingText: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, textAlign: 'center' },
});
