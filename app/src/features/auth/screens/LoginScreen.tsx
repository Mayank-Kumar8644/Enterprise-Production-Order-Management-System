import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform, StyleSheet, Switch,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { useDataModeStore } from '../../../store/useDataModeStore';
import { APP_NAME, APP_TAGLINE } from '../../../constants/appConfig';
import { Colors, Radius, Typography } from '../../../theme';
import { refreshActiveDatabase } from '../../../mock/mockBackend';
import auth, { FirebaseAuthTypes } from '@react-native-firebase/auth';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';

const normalizePhone = (phone: string) => `+91${phone.replace(/\D/g, '').slice(-10)}`;
const googleWebClientId = String(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || process.env.EXPO_PUBLIC_CLIENT_ID || '').trim();

const resetGoogleAuthSession = async () => {
  try {
    await GoogleSignin.signOut();
  } catch {
    // ignore if no existing Google session
  }

  try {
    await auth().signOut();
  } catch {
    // ignore if no Firebase session
  }
};

export const LoginScreen = () => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmation, setConfirmation] = useState<FirebaseAuthTypes.ConfirmationResult | null>(null);
  const [step, setStep] = useState<'choice' | 'phone' | 'otp'>('choice');
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [dataModeLoading, setDataModeLoading] = useState(false);
  const otpInputRef = useRef<TextInput>(null);

  const { login } = useAuthStore();
  const { mode: dataMode, setMode: setDataMode } = useDataModeStore();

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

  useEffect(() => {
    if (!googleWebClientId) return;
    GoogleSignin.configure({
      webClientId: googleWebClientId,
      scopes: ['email', 'profile'],
    });
  }, []);

  const focusOtpInput = () => {
    setTimeout(() => otpInputRef.current?.focus(), 80);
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

  const handleDataModeChange = async (enabled: boolean) => {
    if (!enabled) {
      setDataMode('factory');
      return;
    }

    setDataModeLoading(true);
    try {
      setDataMode('shopify');
      await refreshActiveDatabase();
      Alert.alert('Snapshot loaded', 'Loaded the latest Supabase-backed Shopify snapshot.');
    } catch (e: any) {
      Alert.alert('Load failed', e?.message || 'Could not load the Supabase snapshot.');
    } finally {
      setDataModeLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    if (phoneNumber.length !== 10) {
      Alert.alert('Invalid Number', 'Please enter a valid 10-digit Indian phone number.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Sending verification code...');
    try {
      const nextConfirmation = await auth().signInWithPhoneNumber(normalizePhone(phoneNumber));
      setConfirmation(nextConfirmation);
      Alert.alert('OTP sent', 'Firebase OTP has been sent.');
      setOtp('');
      setStep('otp');
      focusOtpInput();
    } catch (error: any) {
      const code = String(error?.code || '');
      const message = String(error?.message || 'Unable to send OTP.');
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
        await (confirmation as FirebaseAuthTypes.ConfirmationResult).confirm(otp);
        const res = await apiClient.post('/auth/firebase-login', { phone: normalizePhone(phoneNumber) });
        login(res.data.user, res.data.token);
      } else {
        throw new Error('OTP session expired. Please request a new code.');
      }
    } catch (e: any) {
      Alert.alert('Sign In Failed', e?.response?.data?.message || e?.message || 'Invalid code');
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  const handleGoogleSignIn = async () => {
    if (!googleWebClientId) {
      Alert.alert('Google sign-in unavailable', 'Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID or EXPO_PUBLIC_CLIENT_ID to enable Google login.');
      return;
    }

    setLoading(true);
    setLoadingMessage('Signing in with Google...');
    try {
      await resetGoogleAuthSession();

      if (Platform.OS === 'android') {
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      }
      const response = await GoogleSignin.signIn();
      if (response.type !== 'success') return;

      const googleUser = response.data;
      const idToken = googleUser.idToken || (await GoogleSignin.getTokens()).idToken;
      if (!idToken) {
        throw new Error('Google sign-in did not return an ID token.');
      }

      await auth().signInWithCredential(auth.GoogleAuthProvider.credential(idToken));

      const loginResponse = await apiClient.post('/auth/google-login', {
        email: googleUser.user.email,
        name: googleUser.user.name || googleUser.user.givenName || googleUser.user.familyName || googleUser.user.email,
        phone: '',
        photo: googleUser.user.photo,
        googleId: googleUser.user.id,
      });

      login(loginResponse.data.user, loginResponse.data.token);
    } catch (error: any) {
      const code = String(error?.code || '');
      if (code === statusCodes.SIGN_IN_CANCELLED) return;
      if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        Alert.alert('Google Play Services required', 'Please update Google Play Services and try again.');
        return;
      }

      await resetGoogleAuthSession();
      Alert.alert('Google sign-in failed', error?.response?.data?.message || error?.message || 'Unable to sign in with Google.');
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.flex}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
                    <TouchableOpacity activeOpacity={1} onPress={focusOtpInput} style={s.otpWrap}>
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
                            <View key={index} style={[s.otpBox, isActive && s.otpBoxActive]}>
                              <Text style={[s.otpBoxText, !digit && s.otpBoxPlaceholderText]}>{digit || '•'}</Text>
                            </View>
                          );
                        })}
                      </View>
                    </TouchableOpacity>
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

            {step !== 'choice' ? (
              <View style={s.modeRow}>
                <View>
                  <Text style={s.modeLabel}>Data Source</Text>
                  <Text style={s.modeHint}>
                    {dataMode === 'factory'
                      ? 'Current factory mock database'
                      : 'Shopify snapshot stored separately'}
                  </Text>
                </View>
                <Switch
                  value={dataMode === 'shopify'}
                  onValueChange={handleDataModeChange}
                  disabled={dataModeLoading}
                  trackColor={{ false: Colors.border, true: Colors.brandDim }}
                  thumbColor={dataMode === 'shopify' ? Colors.brand : Colors.white}
                />
              </View>
            ) : null}

            <View style={s.footer}>
              <Text style={s.footerText}>Version 2.4.1 (Factory Build)</Text>
              <Text style={s.footerSub}>{dataMode === 'factory' ? 'Factory data active' : 'Shopify snapshot active'}</Text>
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
    <View style={s.googleMarkTop} />
    <View style={s.googleMarkRight} />
    <View style={s.googleMarkBottom} />
    <View style={s.googleMarkLeft} />
    <View style={s.googleMarkCenter} />
    <View style={s.googleMarkBar} />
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
  otpWrap:   { marginBottom: 0 },
  otpHiddenInput: { position: 'absolute', opacity: 0.01, width: 1, height: 1 },
  otpBoxesRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, padding: 10, minHeight: 76, alignItems: 'center' },
  otpBox:    { flex: 1, minWidth: 42, height: 52, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center', marginHorizontal: 3 },
  otpBoxActive: { borderColor: Colors.brand, backgroundColor: Colors.brandDim },
  otpBoxText: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900' },
  otpBoxPlaceholderText: { color: Colors.textDisabled },

  btn:       { backgroundColor: Colors.brand, marginTop: 14, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center' },
  btnLoading:{ opacity: 0.7 },
  btnText:   { color: Colors.white, ...Typography.base, fontWeight: '800' },
  googlePrimaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: Colors.white, paddingVertical: 16, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, marginTop: 8 },
  googleMark: { width: 28, height: 28, position: 'relative' },
  googleMarkTop: { position: 'absolute', top: 0, left: 7, right: 7, height: 6, backgroundColor: '#EA4335', borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  googleMarkRight: { position: 'absolute', top: 7, right: 0, width: 6, height: 14, backgroundColor: '#4285F4', borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  googleMarkBottom: { position: 'absolute', bottom: 0, left: 7, right: 7, height: 6, backgroundColor: '#FBBC05', borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  googleMarkLeft: { position: 'absolute', top: 7, left: 0, width: 6, height: 14, backgroundColor: '#34A853', borderTopLeftRadius: 3, borderBottomLeftRadius: 3 },
  googleMarkCenter: { position: 'absolute', top: 8, left: 8, width: 12, height: 12, borderRadius: 6, backgroundColor: Colors.white },
  googleMarkBar: { position: 'absolute', top: 11, right: 0, width: 10, height: 4, backgroundColor: '#4285F4', borderTopLeftRadius: 2, borderBottomLeftRadius: 2 },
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
