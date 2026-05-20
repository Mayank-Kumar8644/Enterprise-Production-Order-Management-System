import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { Colors } from '../../theme';

interface OtpInputProps {
  length?: number;
  onOtpComplete: (code: string) => void;
  disabled?: boolean;
}

export const OtpInput = ({ length = 6, onOtpComplete, disabled = false }: OtpInputProps) => {
  const [otp, setOtp] = useState('');
  const inputRef = useRef<TextInput>(null);

  const otpDigits = useMemo(() => {
    const digits = otp.split('');
    while (digits.length < length) digits.push('');
    return digits;
  }, [otp, length]);

  useEffect(() => {
    // Focus the input on mount
    const timer = setTimeout(() => {
      if (!disabled) {
        inputRef.current?.focus();
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [disabled]);

  const handleTextChange = (text: string) => {
    if (disabled) return;
    const cleanText = text.replace(/[^0-9]/g, '').slice(0, length);
    setOtp(cleanText);
    if (cleanText.length === length) {
      onOtpComplete(cleanText);
    }
  };

  const focusInput = () => {
    if (!disabled) {
      inputRef.current?.focus();
    }
  };

  return (
    <View style={styles.container}>
      <TextInput
        ref={inputRef}
        style={styles.visibleInput}
        value={otp}
        onChangeText={handleTextChange}
        keyboardType="number-pad"
        maxLength={length}
        textContentType="oneTimeCode"
        autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
        placeholder="Enter OTP"
        placeholderTextColor={Colors.textTertiary || '#94a3b8'}
        editable={!disabled}
        selectTextOnFocus
      />
      <View style={styles.boxesRow}>
        {otpDigits.map((digit, index) => {
          const isActive = index === Math.min(otp.length, length - 1);
          return (
            <TouchableOpacity
              key={index}
              activeOpacity={0.9}
              onPress={focusInput}
              style={[
                styles.box,
                digit ? styles.boxFilled : null,
                isActive && !disabled && styles.boxActive,
                disabled && styles.boxDisabled
              ]}
            >
              <Text style={[styles.boxText, !digit && styles.boxPlaceholder]}>
                {digit || '•'}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingVertical: 10,
  },
  visibleInput: {
    width: '100%',
    minHeight: 54,
    borderWidth: 1,
    borderColor: Colors.border || '#e2e8f0',
    borderRadius: 12,
    backgroundColor: Colors.bg0 || '#f8fafc',
    paddingHorizontal: 16,
    marginBottom: 12,
    fontSize: 18,
    color: Colors.textPrimary || '#1e293b',
    fontWeight: '700',
    letterSpacing: 6,
  },
  boxesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  box: {
    flex: 1,
    height: 64,
    borderWidth: 2,
    borderColor: Colors.border || '#e2e8f0',
    borderRadius: 12,
    backgroundColor: Colors.bg0 || '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  boxFilled: {
    borderColor: Colors.brand || '#6366f1',
    backgroundColor: '#fff',
  },
  boxActive: {
    borderColor: Colors.brand || '#6366f1',
    backgroundColor: '#f5f3ff',
    borderWidth: 2,
  },
  boxDisabled: {
    opacity: 0.5,
    backgroundColor: Colors.bg1 || '#f1f5f9',
  },
  boxText: {
    fontSize: 24,
    color: Colors.textPrimary || '#1e293b',
    fontWeight: '800',
  },
  boxPlaceholder: {
    color: Colors.textTertiary || '#94a3b8',
    opacity: 0.3,
  },
});
