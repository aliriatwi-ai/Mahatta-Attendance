import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';

import Card from '../src/components/Card';
import StatusBadge from '../src/components/StatusBadge';
import OfflineNotice from '../src/components/OfflineNotice';
import { COLORS, SPACING } from '../src/constants/theme';
import { getHistory } from '../src/services/api/attendanceApi';
import { AttendanceRecord } from '../src/types';
import { formatDate, formatTime } from '../src/utils/dateUtils';

const RANGES = [
  { days: 7, label: '1 week' },
  { days: 14, label: '2 weeks' },
  { days: 30, label: '1 month' },
  { days: 90, label: '3 months' },
];

export default function History() {
  const [days, setDays] = useState(7);
  const [items, setItems] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorKind(null);
    try {
      setItems(await getHistory(days));
    } catch (e: any) {
      setItems([]);
      if (e?.loggedOut) return; // the session ended: the login screen explains why
      setError(e?.message || 'Could not load history.');
      setErrorKind(e?.kind ?? null);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={s.page}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()}>
          <Text style={s.back}>Back</Text>
        </Pressable>

        <Text style={s.title}>Attendance History</Text>

        <View style={{ width: 45 }} />
      </View>

      <View style={s.chips}>
        {RANGES.map((r) => (
          <Pressable
            key={r.days}
            onPress={() => setDays(r.days)}
            style={[s.chip, days === r.days && s.chipOn]}
          >
            <Text style={[s.chipText, days === r.days && s.chipTextOn]}>{r.label}</Text>
          </Pressable>
        ))}
      </View>

      <FlatList
        data={items}
        keyExtractor={(x) => x.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        ListHeaderComponent={
          error ? <OfflineNotice kind={errorKind ?? undefined} message={error} onRetry={load} busy={loading} /> : (
            <Text style={s.count}>
              {loading ? 'Loading...' : `${items.length} day${items.length === 1 ? '' : 's'} with punches`}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <Card>
            <View style={s.row}>
              <Text style={s.date}>{formatDate(item.date)}</Text>
              <StatusBadge status={item.status} />
            </View>

            <View style={s.times}>
              <Text>
                Punch In:{' '}
                <Text style={s.bold}>{formatTime(item.punchIn)}</Text>
              </Text>

              <Text>
                Punch Out:{' '}
                <Text style={s.bold}>{formatTime(item.punchOut)}</Text>
              </Text>
            </View>
          </Card>
        )}
        ListEmptyComponent={
          loading || error ? null : (
            <Text style={s.empty}>No attendance records in this period.</Text>
          )
        }
      />
    </View>
  );
}

const s = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: COLORS.background,
    padding: SPACING.md,
  },

  header: {
    paddingTop: 45,
    paddingBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  back: {
    color: COLORS.primary,
    fontWeight: '700',
  },

  title: {
    fontSize: 20,
    fontWeight: '800',
    color: COLORS.text,
  },

  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },

  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },

  chipOn: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },

  chipText: {
    color: COLORS.text,
    fontWeight: '600',
  },

  chipTextOn: {
    color: '#fff',
  },

  count: {
    color: COLORS.muted,
    marginBottom: 8,
  },

  error: {
    color: COLORS.danger,
    marginBottom: 8,
  },

  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  date: {
    fontSize: 17,
    fontWeight: '800',
  },

  times: {
    marginTop: 18,
    gap: 8,
  },

  bold: {
    fontWeight: '700',
  },

  empty: {
    textAlign: 'center',
    marginTop: 50,
    color: COLORS.muted,
  },
});
