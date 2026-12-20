import React, { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS } from '../constants/theme';

type Props = {
  visible: boolean;
  title: string;
  /** What is happening right now. Change it as the steps change. */
  message: string;
  /** Shown if the step takes longer than `slowAfterSeconds`. */
  slowHint?: string;
  slowAfterSeconds?: number;
};

/**
 * Full-screen "please wait" layer. It blocks taps (and the Android back button) while something is happening,
 * and tells the person what is going on. It is a normal view, not a Modal, so system alerts still appear on top of it.
 */
export default function ProgressOverlay({ visible, title, message, slowHint, slowAfterSeconds = 8 }: Props) {
  const [slow, setSlow] = useState(false);

  // The "still working" hint appears if the same step lasts too long; it resets on every new step.
  useEffect(() => {
    setSlow(false);
    if (!visible || !slowHint) return;
    const t = setTimeout(() => setSlow(true), slowAfterSeconds * 1000);
    return () => clearTimeout(t);
  }, [visible, message, slowHint, slowAfterSeconds]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [visible]);

  if (!visible) return null;

  return (
    <View style={s.overlay} onStartShouldSetResponder={() => true} accessibilityViewIsModal>
      <View style={s.card}>
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={s.title}>{title}</Text>
        <Text style={s.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
        {slow && slowHint ? <Text style={s.hint}>{slowHint}</Text> : null}
        <Text style={s.wait}>Please wait...</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,.45)',
    justifyContent: 'center',
    padding: 24,
    zIndex: 100,
    elevation: 100,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: RADIUS.lg,
    padding: 24,
    alignItems: 'center',
  },
  title: {
    marginTop: 16,
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
    textAlign: 'center',
  },
  message: {
    marginTop: 8,
    color: COLORS.text,
    textAlign: 'center',
    lineHeight: 22,
  },
  hint: {
    marginTop: 12,
    color: COLORS.muted,
    textAlign: 'center',
    lineHeight: 20,
    fontSize: 13,
  },
  wait: {
    marginTop: 14,
    color: COLORS.muted,
    fontSize: 12,
  },
});
