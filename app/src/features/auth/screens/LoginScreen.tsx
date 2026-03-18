import React, { useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform, StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiClient } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { APP_NAME, APP_TAGLINE } from '../../../constants/appConfig';
import { Colors, Spacing, Radius, Typography } from '../../../theme';

export const LoginScreen = () => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const otpInputRef = useRef<TextInput>(null);
  
  const { login } = useAuthStore();

  const otpDigits = useMemo(() => {
    const digits = otp.slice(0, 6).split('');
    while (digits.length < 6) digits.push('');
    return digits;
  }, [otp]);

  const handleRequestOtp = async () => {
    if (phoneNumber.length !== 10) {
      Alert.alert('Invalid Number', 'Please enter a valid 10-digit Indian phone number.');
      return;
    }
    setLoading(true);
    try {
      await apiClient.post('/auth/request-otp', { phone: `+91${phoneNumber}` });
      setStep('otp');
    } catch (e: any) {
      Alert.alert('Error', e.response?.data?.message || 'Connection failed');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (otp.length !== 6) {
      Alert.alert('Invalid OTP', 'Please enter the 6-digit code sent to your phone.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await apiClient.post('/auth/verify-otp', { phone: `+91${phoneNumber}`, otp });
      login(data.user, data.token);
    } catch (e: any) {
      Alert.alert('Auth Failed', e.response?.data?.message || 'Invalid code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={s.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.flex}>
        <View style={s.container}>
          <View style={s.brandBox}>
            <Text style={s.brandLogo}>{APP_NAME.toUpperCase()}</Text>
            <Text style={s.brandTag}>{APP_TAGLINE}</Text>
          </View>

          <View style={s.card}>
            <Text style={s.cardTitle}>{step === 'phone' ? 'Operator Sign In' : 'Verification'}</Text>
            <Text style={s.cardSubtitle}>
              {step === 'phone' 
                ? 'Enter your registered employee phone number' 
                : `Enter the code sent to +91 ${phoneNumber}`}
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
              <TouchableOpacity activeOpacity={1} onPress={() => otpInputRef.current?.focus()} style={s.otpWrap}>
                <TextInput
                  ref={otpInputRef}
                  style={s.otpHiddenInput}
                  placeholder="123456"
                  placeholderTextColor={Colors.textDisabled}
                  keyboardType="number-pad"
                  maxLength={6}
                  value={otp}
                  onChangeText={(text) => setOtp(text.replace(/\D/g, '').slice(0, 6))}
                  secureTextEntry={false}
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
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

            {step === 'otp' && (
              <TouchableOpacity onPress={() => setStep('phone')} disabled={loading} style={s.backBtn}>
                <Text style={s.backText}>Change Phone Number</Text>
              </TouchableOpacity>
            )}
          </View>
          
          <View style={s.footer}>
            <Text style={s.footerText}>Version 2.4.0 (Factory Build)</Text>
            <Text style={s.footerSub}>Authorized Access Only</Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const s = StyleSheet.create({
  safe:      { flex: 1, backgroundColor: Colors.bg0 },
  flex:      { flex: 1 },
  container: { flex: 1, padding: 30, justifyContent: 'center' },
  brandBox:  { alignItems: 'center', marginBottom: 50 },
  brandLogo: { ...Typography.h1, color: Colors.brand, fontWeight: '900', letterSpacing: 5 },
  brandTag:  { ...Typography.xs, color: Colors.textMuted, marginTop: 10, letterSpacing: 1, textTransform: 'uppercase' },
  
  card:      { backgroundColor: Colors.bg1, padding: 30, borderRadius: Radius.xl, borderWidth: 1, borderColor: Colors.border },
  cardTitle: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '800' },
  cardSubtitle: { ...Typography.sm, color: Colors.textMuted, marginTop: 8, marginBottom: 30 },
  
  inputWrapper: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border },
  prefix:    { paddingHorizontal: 15, borderRightWidth: 1, borderRightColor: Colors.border },
  prefixText:{ ...Typography.base, color: Colors.textSecondary, fontWeight: '700' },
  input:     { flex: 1, padding: 15, ...Typography.base, color: Colors.textPrimary },
  otpWrap:   { marginBottom: 0 },
  otpHiddenInput: { position: 'absolute', opacity: 0.01, width: 1, height: 1 },
  otpBoxesRow: { flexDirection: 'row', gap: 10, justifyContent: 'space-between', backgroundColor: Colors.bg0, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, padding: 12, minHeight: 72, alignItems: 'center' },
  otpBox:    { flex: 1, height: 48, borderRadius: Radius.md, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  otpBoxActive: { borderColor: Colors.brand, backgroundColor: Colors.brandDim },
  otpBoxText: { ...Typography.xl, color: Colors.textPrimary, fontWeight: '900' },
  otpBoxPlaceholderText: { color: Colors.textDisabled },
  
  btn:       { backgroundColor: Colors.brand, marginTop: 20, paddingVertical: 16, borderRadius: Radius.md, alignItems: 'center' },
  btnLoading:{ opacity: 0.7 },
  btnText:   { color: Colors.white, ...Typography.base, fontWeight: '800' },
  
  backBtn:   { marginTop: 20, alignItems: 'center' },
  backText:  { color: Colors.textMuted, ...Typography.sm },
  
  footer:    { position: 'absolute', bottom: 40, left: 0, right: 0, alignItems: 'center' },
  footerText:{ ...Typography.xs, color: Colors.textDisabled, fontWeight: '600' },
  footerSub: { ...Typography.xs, color: Colors.textDisabled, marginTop: 4 },
});
