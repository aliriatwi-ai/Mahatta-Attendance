import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import InputField from '../src/components/InputField';
import PrimaryButton from '../src/components/PrimaryButton';
import ProgressOverlay from '../src/components/ProgressOverlay';
import OfflineNotice from '../src/components/OfflineNotice';
import { COLORS } from '../src/constants/theme';
import { forgotPassword } from '../src/services/api/authApi';

export default function Forgot() {
  const [c, setC] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; kind?: string; code?: string } | null>(null);

  const submit = async () => {
    setError(null);
    setLoading(true);
    try {
      await forgotPassword(c);
      setLoading(false);
      // Straight to step 2: it explains what to expect and waits for the code.
      router.replace({ pathname: '/reset-password', params: { code: c.trim(), sent: '1' } });
    } catch (e: any) {
      setLoading(false);
      setError({ message: e?.message || 'Could not send the code. Please try again.', kind: e?.kind, code: e?.code });
    }
  };

  return (
    <View style={s.page}>
      <Text style={s.step}>Step 1 of 2</Text>
      <Text style={s.title}>Forgot password</Text>

      <Text style={s.sub}>
        Enter your employee code. We will email a 6-digit code to the address saved in your employee profile.
      </Text>

      <InputField
        label="Employee Code"
        value={c}
        onChangeText={setC}
        placeholder="Employee code"
        keyboardType="numeric"
      />

      {error && ['offline', 'server', 'timeout'].includes(error.kind || '') ? (
        <OfflineNotice kind={error.kind} message={error.message} onRetry={submit} busy={loading} />
      ) : error && error.code === 'NO_EMAIL' ? (
        <View style={s.noEmail}>
          <Text style={s.noEmailTitle}>No email address on file</Text>
          <Text style={s.noEmailText}>{error.message}</Text>
        </View>
      ) : error ? (
        <Text style={s.error}>{error.message}</Text>
      ) : null}

      <PrimaryButton title="SEND ME A CODE" onPress={submit} loading={loading} />

      <Text
        style={s.link}
        onPress={() => router.replace({ pathname: '/reset-password', params: { code: c.trim() } })}
      >
        I already have a code
      </Text>

      <Text style={s.back} onPress={() => router.back()}>
        Back to login
      </Text>

      <ProgressOverlay
        visible={loading}
        title="Sending your reset code"
        message="Finding your account and sending the email..."
        slowHint="This is taking longer than usual. Please keep the app open."
      />
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.background, padding: 24, paddingTop: 80 },
  step: { color: COLORS.primary, fontWeight: '700', marginBottom: 6 },
  title: { fontSize: 28, fontWeight: '800', color: COLORS.text },
  sub: { color: COLORS.muted, marginVertical: 12, lineHeight: 22 },
  error: { color: COLORS.danger, marginBottom: 12, lineHeight: 20 },
  noEmail: {
    backgroundColor: '#FDECEC',
    borderColor: '#F3B4B4',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  noEmailTitle: { color: COLORS.danger, fontWeight: '800', marginBottom: 4 },
  noEmailText: { color: COLORS.text, lineHeight: 20 },
  link: { textAlign: 'center', marginTop: 20, color: COLORS.primary, fontWeight: '700' },
  back: { textAlign: 'center', marginTop: 18, color: COLORS.muted, fontWeight: '600' },
});
