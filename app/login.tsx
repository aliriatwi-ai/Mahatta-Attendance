import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';

import InputField from '../src/components/InputField';
import PrimaryButton from '../src/components/PrimaryButton';
import Checkbox from '../src/components/Checkbox';
import ProgressOverlay from '../src/components/ProgressOverlay';
import OfflineNotice from '../src/components/OfflineNotice';
import { COLORS, SPACING } from '../src/constants/theme';
import { useAuth } from '../src/context/AuthContext';

export default function Login() {
  const { login, rememberedCode, logoutReason, clearLogoutReason } = useAuth();

  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; kind?: string; code?: string } | null>(null);

  // "Remember my employee code": fill it in again next time (the password is never saved).
  useEffect(() => {
    if (rememberedCode) { setCode(rememberedCode); setRemember(true); }
  }, [rememberedCode]);

  const submit = async () => {
    setError(null);
    clearLogoutReason();
    setLoading(true);

    try {
      await login(code, pw, remember);
      setPw('');
      router.replace('/dashboard');
    } catch (e: any) {
      setError({ message: e?.message || 'Login failed.', kind: e?.kind, code: e?.code });
    } finally {
      setLoading(false);
    }
  };

  const connectionProblem = error && ['offline', 'server', 'timeout'].includes(error.kind || '');

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={s.page}
    >
      <View style={s.box}>
        <Text style={s.logo}>MAHATTA</Text>

        <Text style={s.title}>Attendance</Text>

        <Text style={s.subtitle}>Employee login</Text>

        {logoutReason ? (
          <View style={s.reason}>
            <Text style={s.reasonText}>{logoutReason}</Text>
          </View>
        ) : null}

        <InputField
          label="Employee Code"
          value={code}
          onChangeText={setCode}
          placeholder="Enter employee code"
          keyboardType="numeric"
        />

        <InputField
          label="Password"
          value={pw}
          onChangeText={setPw}
          placeholder="Enter password"
          secureTextEntry
        />

        <View style={s.row}>
          <Checkbox
            checked={remember}
            onChange={setRemember}
            label="Remember my employee code"
          />

          <Pressable
            onPress={() => router.push('/forgot-password')}
            style={s.forgot}
          >
            <Text style={s.link}>Forgot password?</Text>
          </Pressable>
        </View>

        {error && connectionProblem ? (
          <OfflineNotice kind={error.kind} message={error.message} onRetry={submit} busy={loading} />
        ) : error ? (
          <Text style={s.error}>{error.message}</Text>
        ) : null}

        <PrimaryButton
          title="LOGIN"
          onPress={submit}
          loading={loading}
        />
      </View>

      <ProgressOverlay
        visible={loading}
        title="Signing in"
        message="Checking your employee code and password..."
        slowHint="This is taking longer than usual. Please keep the app open."
      />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  reason: {
    backgroundColor: '#FFF4E5',
    borderColor: '#F5C27A',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  reasonText: {
    color: '#8A4B00',
    lineHeight: 20,
  },
  error: {
    color: COLORS.danger,
    marginBottom: 14,
    lineHeight: 20,
  },

  page: {
    flex: 1,
    backgroundColor: COLORS.background,
    justifyContent: 'center',
    padding: SPACING.lg,
  },

  box: {
    backgroundColor: '#fff',
    padding: 24,
    borderRadius: 18,
  },

  logo: {
    color: COLORS.primary,
    fontSize: 26,
    fontWeight: '900',
    textAlign: 'center',
  },

  title: {
    fontSize: 25,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 5,
  },

  subtitle: {
    textAlign: 'center',
    color: COLORS.muted,
    marginBottom: 25,
    marginTop: 5,
  },

  // The checkbox and "Forgot password?" are on two lines, so a long label can never push the link out of line.
  row: {
    marginBottom: 24,
    gap: 16,
  },

  forgot: {
    alignSelf: 'flex-end',   // use 'flex-start' to put the link under the checkbox instead
    paddingVertical: 4,      // a slightly bigger area to tap
  },

  link: {
    color: COLORS.primary,
    fontWeight: '700',
  },
});