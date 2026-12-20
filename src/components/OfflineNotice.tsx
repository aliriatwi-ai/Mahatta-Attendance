import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../constants/theme';

type Props = {
  /** 'offline' | 'server' | 'timeout' | anything else */
  kind?: string;
  message: string;
  onRetry?: () => void;
  busy?: boolean;
};

const TITLES: Record<string, string> = {
  offline: 'No internet connection',
  server: 'Server not responding',
  timeout: 'The server is slow',
};

/** A clear message about WHY it failed, with a Try again button when trying again makes sense. */
export default function OfflineNotice({ kind, message, onRetry, busy = false }: Props) {
  return (
    <View style={s.card} accessibilityLiveRegion="polite">
      <Text style={s.title}>{(kind && TITLES[kind]) || 'Something went wrong'}</Text>
      <Text style={s.text}>{message}</Text>
      {onRetry ? (
        <Pressable style={[s.button, busy && s.disabled]} onPress={onRetry} disabled={busy}>
          <Text style={s.buttonText}>{busy ? 'Trying...' : 'TRY AGAIN'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: '#FFF4E5',
    borderColor: '#F5C27A',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  title: { color: '#8A4B00', fontWeight: '800', marginBottom: 4 },
  text: { color: '#8A4B00', fontSize: 13, lineHeight: 19 },
  button: {
    marginTop: 10,
    alignSelf: 'flex-start',
    backgroundColor: COLORS.primary,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  disabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 13 },
});
