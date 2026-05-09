import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator, Image,
  Alert, KeyboardAvoidingView, Platform, StyleSheet,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabaseClient } from '../../../lib/supabase';
import { useAuthStore } from '../../../store/useAuthStore';
import { APP_NAME, APP_TAGLINE } from '../../../constants/appConfig';
import { Colors, Radius, Typography } from '../../../theme';
import auth, { FirebaseAuthTypes } from '@react-native-firebase/auth';

const normalizePhone = (phone: string) => `+91${phone.replace(/\D/g, '').slice(-10)}`;
const DEFAULT_GOOGLE_WEB_CLIENT_ID = '910019532940-iledprjjihuv9v07u96top2v421h5jec.apps.googleusercontent.com';
const googleWebClientId = String(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || process.env.EXPO_PUBLIC_CLIENT_ID || DEFAULT_GOOGLE_WEB_CLIENT_ID).trim();
const googleSignInEnabled = Boolean(googleWebClientId);
const APP_ALLOWED_ROLES = new Set(['cutting', 'tailor', 'handwork', 'qc', 'packing']);
const isTransientSignInDataError = (message: string) => /timeout|network|network request failed|failed to fetch|connect/i.test(message);
const readableSignInError = (error: any, fallback: string) => {
  const status = error?.response?.status ? ` (${error.response.status})` : '';
  const serverMessage = String(error?.response?.data?.message || '').trim();
  const rawMessage = String(error?.message || fallback).trim();
  if (serverMessage) return `${serverMessage}${status}`;
  if (isTransientSignInDataError(rawMessage)) return `Cannot reach backend. Check internet and retry.${status}`;
  return `${rawMessage || fallback}${status}`;
};

type GoogleSigninModule = {
  configure?: (options: { webClientId: string; scopes?: string[] }) => void;
  signOut?: () => Promise<void>;
  hasPlayServices?: (options?: { showPlayServicesUpdateDialog?: boolean }) => Promise<void>;
  signIn?: () => Promise<any>;
  getTokens?: () => Promise<{ idToken?: string | null }>;
};

const loadGoogleSignin = (): GoogleSigninModule | null => {
  try {
    const mod = require('@react-native-google-signin/google-signin');
    return mod.GoogleSignin || mod;
  } catch (error) {
    console.log('Google Sign-In native module is unavailable.', error);
    return null;
  }
};

const resetGoogleAuthSession = async () => {
  const GoogleSignin = loadGoogleSignin();
  try {
    await GoogleSignin?.signOut?.();
  } catch {
    // ignore if no existing Google session
  }

  try {
    await auth().signOut();
  } catch {
    // ignore if no Firebase session
  }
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
const normalizePhoneLast10 = (value: unknown) => String(value || '').replace(/\D/g, '').slice(-10);
const normalizePhoneDigits = (value: unknown) => String(value || '').replace(/\D/g, '');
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
  if (!supabaseClient) return null;
  const { data, error } = await withTimeout<{
    data: TeamUserRow[] | null;
    error: { message?: string } | null;
  }>(
    supabaseClient
      .from('indubindu_team_users')
      .select('id, name, role, phone, email, employee_id, is_active'),
    'Team list lookup',
  );

  if (error) throw error;
  return (data || []).map((row: TeamUserRow) => mapTeamUser(row));
};

const matchesPhone = (rowPhone: string, phone: string) => {
  const rowDigits = normalizePhoneDigits(rowPhone).slice(-10);
  const targetDigits = normalizePhoneDigits(phone).slice(-10);
  if (!rowDigits || !targetDigits) return false;
  return rowDigits === targetDigits;
};

const toLoginUser = (teamUser: ReturnType<typeof mapTeamUser>) => ({
  id: teamUser.id,
  name: teamUser.name,
  role: teamUser.role as any,
  phone: teamUser.phone,
  email: teamUser.email,
  employeeId: teamUser.employeeId,
});

const loadTeamUserByPhone = async (phone: string) => {
  const clean = normalizePhoneLast10(phone);
  if (!clean) return null;

  const users = await loadTeamUsers();
  if (!users) return null;
  return users.find((user: ReturnType<typeof mapTeamUser>) => matchesPhone(user.phone, clean)) || null;
};

const loadTeamUserByEmail = async (email: string) => {
  const clean = normalizeEmail(email);
  if (!clean) return null;

  const users = await loadTeamUsers();
  if (!users) return null;
  return users.find((user: ReturnType<typeof mapTeamUser>) => normalizeEmail(user.email) === clean) || null;
};

export const LoginScreen = () => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<FirebaseAuthTypes.ConfirmationResult | null>(null);
  const [step, setStep] = useState<'choice' | 'phone' | 'otp'>('choice');
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const otpInputRef = useRef<TextInput>(null);

  const { login } = useAuthStore();

  const otpDigits = useMemo(() => {
    const digits = otp.slice(0, 6).split('');
    while (digits.length < 6) digits.push('');
    return digits;
  }, [otp]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    try {
      auth().settings.appVerificationDisabledForTesting = false;
      auth().settings.forceRecaptchaFlowForTesting = false;
    } catch (e) {
      console.log('Firebase auth settings could not be applied.');
    }
  }, []);

  const focusOtpInput = () => {
    otpInputRef.current?.focus();
  };

  const resetOtpFlow = () => {
    setPhoneNumber('');
    setOtp('');
    setConfirmation(null);
  };

  const startOtpFlow = () => {
    resetOtpFlow();
    setStep('phone');
  };

  const returnToChoice = () => {
    resetOtpFlow();
    setStep('choice');
  };

  const returnToPhone = () => {
    setOtp('');
    setConfirmation(null);
    setStep('phone');
  };

  const handleRequestOtp = async () => {
    if (phoneNumber.length !== 10) {
      Alert.alert('Invalid Number', 'Please enter a valid 10-digit Indian phone number.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Validating phone number...');
    try {
      const normalizedPhone = normalizePhone(phoneNumber);
      if (!supabaseClient) {
        throw new Error('Backend connection is unavailable.');
      }
      const teamUser = await loadTeamUserByPhone(normalizedPhone);
      if (!teamUser) {
        throw new Error('Phone number is not registered in the production team list.');
      }
      if (!APP_ALLOWED_ROLES.has(String(teamUser.role || '').toLowerCase())) {
        throw new Error('This account is not allowed in the mobile app.');
      }

      setLoadingMessage('Sending verification code...');
      const nextConfirmation = await withTimeout(
        auth().signInWithPhoneNumber(normalizePhone(phoneNumber)),
        'Firebase OTP request',
      );
      setConfirmation(nextConfirmation);
      Alert.alert('OTP sent', 'Firebase OTP has been sent.');
      setOtp('');
      setStep('otp');
      focusOtpInput();
    } catch (error: any) {
      const code = String(error?.code || '');
      const backendMessage = String(error?.response?.data?.message || '').trim();
      const message = backendMessage || String(error?.message || 'Unable to send OTP.');
      if (code.includes('missing-activity-for-recaptcha') || message.toLowerCase().includes('recaptcha')) {
        Alert.alert('Verification required', 'Firebase needs to verify this device before sending the code.');
      } else {
        Alert.alert('OTP request failed', message);
      }
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  const handleVerifyOtp = async () => {
    if (otp.length !== 6) {
      Alert.alert('Invalid OTP', 'Please enter the 6-digit code.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Verifying code...');
    try {
      if (confirmation) {
        await withTimeout(
          (confirmation as FirebaseAuthTypes.ConfirmationResult).confirm(otp),
          'OTP verification',
        );
        const teamUser = await loadTeamUserByPhone(normalizePhone(phoneNumber));
        if (!teamUser) {
          throw new Error('Phone number is not registered in the production team list.');
        }
        if (!teamUser.isActive || !APP_ALLOWED_ROLES.has(String(teamUser.role || '').toLowerCase())) {
          throw new Error('This account is not allowed in the mobile app.');
        }
        const firebaseUser = auth().currentUser;
        const token = firebaseUser ? await firebaseUser.getIdToken(true).catch(() => '') : '';
        login(toLoginUser(teamUser), token || `firebase-${teamUser.id}`);
      } else {
        throw new Error('OTP session expired. Please request a new code.');
      }
    } catch (e: any) {
      Alert.alert('Sign In Failed', readableSignInError(e, 'Invalid code'));
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  const handleGoogleSignIn = async () => {
    const GoogleSignin = loadGoogleSignin();
    if (!GoogleSignin) {
      Alert.alert('Google sign-in unavailable', 'This build is missing the native Google module. Reinstall the latest APK.');
      return;
    }

    if (!googleSignInEnabled) {
      Alert.alert('Google sign-in unavailable', 'Google client ID is missing from the build.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Signing in with Google...');
    try {
      GoogleSignin.configure?.({
        webClientId: googleWebClientId,
        scopes: ['email', 'profile'],
      });
      await resetGoogleAuthSession();

      if (Platform.OS === 'android') {
        await GoogleSignin.hasPlayServices?.({ showPlayServicesUpdateDialog: true });
      }
      const response = await GoogleSignin.signIn?.();
      if (!response) {
        throw new Error('Google Sign-In is not available in this build.');
      }
      if (response.type !== 'success') return;

      const googleUser = response.data;
      const idToken = googleUser.idToken || (await GoogleSignin.getTokens?.())?.idToken;
      if (!idToken) {
        throw new Error('Google sign-in did not return an ID token.');
      }

      await auth().signInWithCredential(auth.GoogleAuthProvider.credential(idToken));
      const teamUser = await loadTeamUserByEmail(googleUser.user.email);
      if (!teamUser) {
        throw new Error('Google account is not registered in the production team list.');
      }
      if (!teamUser.isActive || !APP_ALLOWED_ROLES.has(String(teamUser.role || '').toLowerCase())) {
        throw new Error('This account is not allowed in the mobile app.');
      }
      const firebaseUser = auth().currentUser;
      const token = firebaseUser ? await firebaseUser.getIdToken(true).catch(() => '') : '';
      login(toLoginUser(teamUser), token || `firebase-${teamUser.id}`);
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
              {step === 'choice' ? (
                <>
                  <Text style={s.cardTitle}>Choose sign in method</Text>
                  <Text style={s.cardSubtitle}>Use Google for faster access or OTP with your registered phone number.</Text>

                  <TouchableOpacity
                    style={[s.googlePrimaryBtn, loading && s.btnLoading]}
                    onPress={handleGoogleSignIn}
                    disabled={loading}
                    activeOpacity={0.9}
                  >
                    <GoogleMark />
                    <Text style={s.googlePrimaryText}>Sign in with Google</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[s.otpPrimaryBtn, loading && s.btnLoading]}
                    onPress={startOtpFlow}
                    disabled={loading}
                    activeOpacity={0.9}
                  >
                    <Text style={s.otpPrimaryText}>Sign in with OTP</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={s.cardTitle}>{step === 'phone' ? 'Enter phone number' : 'Verify OTP'}</Text>
                  <Text style={s.cardSubtitle}>
                    {step === 'phone'
                      ? 'Enter your registered employee number to receive a Firebase OTP.'
                      : 'Enter the 6-digit code sent to your phone.'}
                  </Text>

                  {step === 'phone' ? (
                    <View style={s.inputWrapper}>
                      <View style={s.prefix}><Text style={s.prefixText}>+91</Text></View>
                      <TextInput
                        style={s.input}
                        placeholder="8791998458"
                        placeholderTextColor={Colors.textDisabled}
                        keyboardType="phone-pad"
                        maxLength={10}
                        value={phoneNumber}
                        onChangeText={setPhoneNumber}
                        autoFocus
                      />
                    </View>
                  ) : (
                    <View style={s.otpWrap}>
                      <TextInput
                        ref={otpInputRef}
                        style={s.otpHiddenInput}
                        placeholder="Enter OTP"
                        placeholderTextColor={Colors.textDisabled}
                        keyboardType="number-pad"
                        returnKeyType="done"
                        blurOnSubmit={false}
                        maxLength={6}
                        value={otp}
                        onChangeText={(text) => setOtp(text.replace(/\D/g, '').slice(0, 6))}
                        onSubmitEditing={focusOtpInput}
                        secureTextEntry={false}
                        textContentType="oneTimeCode"
                        autoComplete="sms-otp"
                        editable={!loading}
                        autoFocus
                      />
                      <View style={s.otpBoxesRow}>
                        {otpDigits.map((digit, index) => {
                          const isActive = index === Math.min(otp.length, 5);
                          return (
                            <TouchableOpacity
                              key={index}
                              activeOpacity={0.9}
                              onPress={focusOtpInput}
                              style={[s.otpBox, isActive && s.otpBoxActive]}
                            >
                              <Text style={[s.otpBoxText, !digit && s.otpBoxPlaceholderText]}>{digit || '•'}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[s.btn, loading && s.btnLoading]}
                    onPress={step === 'phone' ? handleRequestOtp : handleVerifyOtp}
                    disabled={loading}
                  >
                    {loading ? <ActivityIndicator color={Colors.white} /> : <Text style={s.btnText}>{step === 'phone' ? 'Send OTP' : 'Sign In'}</Text>}
                  </TouchableOpacity>

                  {step === 'phone' ? (
                    <TouchableOpacity onPress={returnToChoice} disabled={loading} style={s.backBtn}>
                      <Text style={s.backText}>Back to sign-in options</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity onPress={returnToPhone} disabled={loading} style={s.backBtn}>
                      <Text style={s.backText}>Change phone number</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </View>

            <View style={s.footer}>
              <Text style={s.footerText}>Version 2.4.1 (Production Build)</Text>
              <Text style={s.footerSub}>Shopify data active</Text>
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
  modeRow:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 18, paddingHorizontal: 16, paddingVertical: 14, borderRadius: Radius.lg, backgroundColor: Colors.bg1, borderWidth: 1, borderColor: Colors.border },
  modeLabel: { ...Typography.sm, color: Colors.textPrimary, fontWeight: '800' },
  modeHint:  { ...Typography.xs, color: Colors.textMuted, marginTop: 4 },
  cardTitle: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '800' },
  cardSubtitle: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, marginBottom: 18, lineHeight: 22 },
  inputWrapper: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border },
  prefix:    { paddingHorizontal: 15, borderRightWidth: 1, borderRightColor: Colors.border },
  prefixText:{ ...Typography.base, color: Colors.textSecondary, fontWeight: '700' },
  input:     { flex: 1, padding: 15, ...Typography.base, color: Colors.textPrimary },
  otpWrap:   { marginBottom: 0, width: '100%' },
  otpHiddenInput: { position: 'absolute', opacity: 0.01, width: 1, height: 1, left: 0, top: 0 },
  otpBoxesRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 8, paddingVertical: 10, minHeight: 76, alignItems: 'center', gap: 6 },
  otpBox:    { flex: 1, maxWidth: 52, height: 52, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  otpBoxActive: { borderColor: Colors.brand, backgroundColor: Colors.brandDim },
  otpBoxText: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900' },
  otpBoxPlaceholderText: { color: Colors.textDisabled },

  btn:       { backgroundColor: Colors.brand, marginTop: 14, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center' },
  btnLoading:{ opacity: 0.7 },
  btnText:   { color: Colors.white, ...Typography.base, fontWeight: '800' },
  googlePrimaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: Colors.white, paddingVertical: 16, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, marginTop: 8 },
  googleMark: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  googleLogo: { width: 24, height: 24 },
  googlePrimaryText: { color: Colors.textPrimary, ...Typography.base, fontWeight: '800' },
  otpPrimaryBtn: { backgroundColor: Colors.bg0, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center', borderWidth: 1, borderColor: Colors.border, marginTop: 14 },
  otpPrimaryText: { color: Colors.textPrimary, ...Typography.base, fontWeight: '800' },

  backBtn:   { marginTop: 20, alignItems: 'center' },
  backText:  { color: Colors.textMuted, ...Typography.sm },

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
