import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import InputField from '../src/components/InputField';
import PrimaryButton from '../src/components/PrimaryButton';
import ProgressOverlay from '../src/components/ProgressOverlay';
import OfflineNotice from '../src/components/OfflineNotice';
import { passwordProblem } from '../src/utils/validation';
import { COLORS } from '../src/constants/theme';
import { forgotPassword, resetPassword } from '../src/services/api/authApi';

// Must match the server: a new code can be e-mailed once a minute, and a code is valid for 15 minutes (RESET_CODE_MINUTES).
const RESEND_SECONDS = 60;
const CODE_MINUTES = 15;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function ResetPassword() {
  const params = useLocalSearchParams<{ code?: string; sent?: string }>();
  const justRequested = params.sent === '1';

  const [emp, setEmp] = useState(typeof params.code === 'string' ? params.code : '');
  const [otp, setOtp] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  const [busy, setBusy] = useState<{ title: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);
  const lastAction = useRef<'submit' | 'resend'>('submit'); // what "Try again" repeats
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Countdown until a new code can be requested.
  const [resendIn, setResendIn] = useState(justRequested ? RESEND_SECONDS : 0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const resend = async () => {
    lastAction.current = 'resend';
    setError(null);
    setErrorKind(null);
    setNotice(null);
    if (!emp.trim()) {
      setError('Enter your employee code first.');
      return;
    }
    setBusy({ title: 'Sending a new code', message: 'Requesting a new code by email...' });
    try {
      await forgotPassword(emp);
      setResendIn(RESEND_SECONDS);
      setNotice('A new code was requested. If it does not arrive, use the code from the first email.');
    } catch (e: any) {
      setError(e?.message || 'Could not send a new code. Please try again.');
      setErrorKind(e?.kind ?? null);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    lastAction.current = 'submit';
    setError(null);
    setErrorKind(null);
    setNotice(null);
    if (!emp.trim()) return setError('Enter your employee code.');
    if (otp.length !== 6) return setError('Enter the 6-digit code from the email.');
    const weak = passwordProblem(pw, emp.trim());
    if (weak) return setError(weak);
    if (pw !== pw2) return setError('The two passwords do not match.');

    setBusy({ title: 'Changing your password', message: 'Checking your code and saving your new password...' });
    try {
      await resetPassword(emp, otp, pw);
      setDone(true);
    } catch (e: any) {
      setError(e?.message || 'Could not reset the password. Please try again.');
      setErrorKind(e?.kind ?? null);
    } finally {
      setBusy(null);
    }
  };

  if (done) {
    return (
      <View style={[s.page, s.center]}>
        <View style={s.successCard}>
          <Text style={s.successTitle}>Password changed</Text>
          <Text style={s.successText}>You can now log in with your new password.</Text>
        </View>
        <PrimaryButton title="GO TO LOGIN" onPress={() => router.replace('/login')} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={s.page}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Text style={s.step}>Step 2 of 2</Text>
        <Text style={s.title}>Enter your code</Text>

        {justRequested ? (
          <View style={s.infoCard}>
            <Text style={s.infoTitle}>Check your email</Text>
            <Text style={s.infoText}>
              If employee {emp.trim() || 'your code'} has an email address saved, a 6-digit code is on its way. It
              usually arrives within a minute, and stays valid for about {CODE_MINUTES} minutes. Look in Spam or
              Junk too.
            </Text>
          </View>
        ) : (
          <Text style={s.sub}>Type the 6-digit code from your email and choose a new password.</Text>
        )}

        <View style={s.resendRow}>
          {resendIn > 0 ? (
            <Text style={s.muted}>Did not get it? You can ask for a new code in {mmss(resendIn)}.</Text>
          ) : (
            <Text style={s.link} onPress={resend}>
              Send a new code
            </Text>
          )}
        </View>

        <InputField
          label="Employee Code"
          value={emp}
          onChangeText={setEmp}
          placeholder="Employee code"
          keyboardType="numeric"
        />

        <InputField
          label="6-digit code from the email"
          value={otp}
          onChangeText={(t) => setOtp(t.replace(/\D/g, '').slice(0, 6))}
          placeholder="123456"
          keyboardType="number-pad"
          maxLength={6}
          autoFocus={justRequested}
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
        />

        <InputField
          label="New password"
          value={pw}
          onChangeText={setPw}
          placeholder="8+ characters, letters and numbers"
          secureTextEntry
        />

        <InputField
          label="Repeat new password"
          value={pw2}
          onChangeText={setPw2}
          placeholder="Repeat new password"
          secureTextEntry
        />

        {error && ['offline', 'server', 'timeout'].includes(errorKind || '') ? (
          <OfflineNotice
            kind={errorKind ?? undefined}
            message={error}
            busy={!!busy}
            onRetry={() => (lastAction.current === 'resend' ? resend() : submit())}
          />
        ) : error ? (
          <Text style={s.error}>{error}</Text>
        ) : null}
        {notice ? <Text style={s.notice}>{notice}</Text> : null}

        <PrimaryButton title="CHANGE PASSWORD" onPress={submit} loading={!!busy} />

        <Text style={s.help}>Still nothing after a few minutes? Check Spam, or ask HR to set a new password for you.</Text>

        <Text style={s.back} onPress={() => router.replace('/login')}>
          Back to login
        </Text>

        <View style={{ height: 40 }} />
      </ScrollView>

      <ProgressOverlay
        visible={!!busy}
        title={busy?.title ?? ''}
        message={busy?.message ?? ''}
        slowHint="This is taking longer than usual. Please keep the app open."
      />
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.background, padding: 24, paddingTop: 80 },
  center: { justifyContent: 'center' },
  step: { color: COLORS.primary, fontWeight: '700', marginBottom: 6 },
  title: { fontSize: 28, fontWeight: '800', color: COLORS.text },
  sub: { color: COLORS.muted, marginVertical: 12, lineHeight: 22 },
  infoCard: {
    backgroundColor: '#EAF6EE',
    borderColor: '#BFE3CB',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginVertical: 14,
  },
  infoTitle: { color: COLORS.success, fontWeight: '800', marginBottom: 4 },
  infoText: { color: COLORS.text, lineHeight: 21 },
  resendRow: { marginBottom: 16 },
  muted: { color: COLORS.muted, fontSize: 13 },
  link: { color: COLORS.primary, fontWeight: '700' },
  error: { color: COLORS.danger, marginBottom: 12, lineHeight: 20 },
  notice: { color: COLORS.success, marginBottom: 12, lineHeight: 20 },
  help: { color: COLORS.muted, fontSize: 13, textAlign: 'center', marginTop: 18, lineHeight: 20 },
  back: { textAlign: 'center', marginTop: 18, color: COLORS.primary, fontWeight: '700' },
  successCard: {
    backgroundColor: '#EAF6EE',
    borderColor: '#BFE3CB',
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    marginBottom: 24,
  },
  successTitle: { color: COLORS.success, fontSize: 22, fontWeight: '800' },
  successText: { color: COLORS.text, marginTop: 6, lineHeight: 22 },
});
