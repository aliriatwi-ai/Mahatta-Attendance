import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';

import Card from '../src/components/Card';
import PrimaryButton from '../src/components/PrimaryButton';
import ConfirmModal from '../src/components/ConfirmModal';
import ProgressOverlay from '../src/components/ProgressOverlay';
import StatusBadge from '../src/components/StatusBadge';
import OfflineNotice from '../src/components/OfflineNotice';

import { COLORS, SPACING } from '../src/constants/theme';
import { useAuth } from '../src/context/AuthContext';
import { useAttendance } from '../src/context/AttendanceContext';
import { formatTime } from '../src/utils/dateUtils';
import { isPhoneClockWrong, openDateSettings } from '../src/services/clock';
import {
  LocationStatus,
  ensureLocationReady,
  getLocationStatus,
  openPhoneSettings,
} from '../src/services/location';

export default function Dashboard() {
  const { employee, logout } = useAuth();
  const {
    today,
    loading,
    error,
    errorKind,
    refresh,
    punch: doPunch,
  } = useAttendance();

  const [confirm, setConfirm] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  // What is happening right now while a punch is being recorded (null = nothing). Shown on a full-screen overlay.
  const [progress, setProgress] = useState<string | null>(null);
  // 'checking' until the first look at the phone's location settings; the punch button stays disabled until 'ready'.
  const [locStatus, setLocStatus] = useState<LocationStatus | 'checking'>('checking');

  // The flip switch: the person chooses what to record. Default = what normally comes next.
  const [mode, setMode] = useState<'IN' | 'OUT'>('IN');
  const modeChosen = useRef(false);
  useEffect(() => {
    if (today && !modeChosen.current) {
      setMode(today.status === 'PUNCHED_IN' ? 'OUT' : 'IN');
      modeChosen.current = true;
    }
  }, [today]);
  const flip = (m: 'IN' | 'OUT') => {
    modeChosen.current = true;
    setMode(m);
  };

  // The phone's date/time must match the server's. If someone changed it, punching is blocked and they are told why.
  const [clockWrong, setClockWrong] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setClockWrong(isPhoneClockWrong()), 3000);
    return () => clearInterval(timer);
  }, []);

  const onLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const showError = (e: any, title = 'Attendance', retry?: () => void) => {
    if (e?.loggedOut) return; // the session ended: the login screen explains why
    const message = e?.message || 'Attendance operation failed.';
    if (e?.openSettings) {
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open settings', onPress: openPhoneSettings },
      ]);
    } else if (e?.code === 'CLOCK_WRONG') {
      setClockWrong(true);
      Alert.alert('Wrong date or time', message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open date settings', onPress: openDateSettings },
      ]);
    } else if (retry && (e?.kind === 'offline' || e?.kind === 'server')) {
      // Nothing reached the server, so trying again is safe.
      Alert.alert(e.kind === 'offline' ? 'No internet connection' : 'Server not responding', message, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Try again', onPress: retry },
      ]);
    } else {
      Alert.alert(title, message);
    }
  };

  const checkLocation = useCallback(async () => {
    try {
      setLocStatus(await getLocationStatus());
    } catch {
      setLocStatus('denied'); // if the status cannot be read, keep punching blocked
    }
  }, []);

  // Ask for location permission as soon as the dashboard opens.
  useEffect(() => {
    (async () => {
      try {
        if ((await getLocationStatus()) === 'denied') await ensureLocationReady();
      } catch {
        // the banner below explains what to do
      }
      checkLocation();
    })();
  }, [checkLocation]);

  // Keep the status current: the person can switch location on from the notification shade without leaving the app.
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') checkLocation();
    }, 3000);
    return () => clearInterval(timer);
  }, [checkLocation]);

  // Coming back to the app (or from the phone's settings): re-check location and reload today from BioTime.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        checkLocation();
        refresh();
      }
    });
    return () => sub.remove();
  }, [checkLocation, refresh]);

  const turnOnLocation = async () => {
    try {
      await ensureLocationReady();
    } catch (e: any) {
      showError(e, 'Location');
    } finally {
      checkLocation();
    }
  };

  const punch = async () => {
    setConfirm(false); // close the question first, then show what is happening
    setActionLoading(true);
    setProgress('Starting...');

    try {
      const res = await doPunch(mode, setProgress);
      setProgress(null);
      flip(res.type === 'IN' ? 'OUT' : 'IN'); // next press is usually the opposite; the person can flip it back
      Alert.alert(
        res.type === 'IN' ? 'Punched in' : 'Punched out',
        `Your punch ${res.type} was recorded at ${formatTime(res.punchTime)}.`,
      );
    } catch (error: any) {
      setProgress(null);
      showError(error, 'Attendance', punch);
    } finally {
      checkLocation();
      setClockWrong(isPhoneClockWrong());
      setActionLoading(false);
    }
  };

  const action = `PUNCH ${mode}`;

  return (
    <View style={styles.root}>
    <ScrollView
      style={styles.page}
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={refresh} />
      }
    >
      <View style={styles.header}>
        <View>
          <Text style={styles.greet}>Welcome</Text>
          <Text style={styles.name}>
            {employee?.name || 'Employee'}
          </Text>
        </View>

      </View>

      <Card>
        <Text style={styles.section}>Today's Attendance</Text>

        <StatusBadge status={today?.status || 'NOT_STARTED'} />

        <View style={styles.times}>
          <View style={[styles.timeBox, mode === 'IN' && styles.timeBoxOn]}>
            <Text style={styles.label}>Punch In</Text>
            <Text style={styles.time}>
              {formatTime(today?.punchIn || null)}
            </Text>
          </View>

          <View style={[styles.timeBox, mode === 'OUT' && styles.timeBoxOn]}>
            <Text style={styles.label}>Punch Out</Text>
            <Text style={styles.time}>
              {formatTime(today?.punchOut || null)}
            </Text>
          </View>
        </View>

        {error ? <OfflineNotice kind={errorKind ?? undefined} message={error} onRetry={refresh} busy={loading} /> : null}
        {clockWrong ? (
          <Pressable style={styles.locBanner} onPress={openDateSettings}>
            <Text style={styles.locTitle}>Your phone's date or time is wrong</Text>
            <Text style={styles.locText}>
              Punch times come from the server, so punching is blocked until your phone's clock is correct. Turn on "Set automatically" for date and time. Tap here to open the settings.
            </Text>
          </Pressable>
        ) : null}
        {locStatus !== 'ready' && locStatus !== 'checking' ? (
          <Pressable style={styles.locBanner} onPress={turnOnLocation}>
            <Text style={styles.locTitle}>
              {locStatus === 'services_off' ? 'Location is turned off' : 'Location permission needed'}
            </Text>
            <Text style={styles.locText}>
              Punching only works at the workplace, so the app must see your location. Tap here to turn it on.
            </Text>
          </Pressable>
        ) : null}
        <Text style={styles.flipHint}>What do you want to record?</Text>
        <View style={styles.flip}>
          {(['IN', 'OUT'] as const).map((m) => (
            <Pressable
              key={m}
              disabled={actionLoading}
              onPress={() => flip(m)}
              style={[styles.flipOpt, mode === m && (m === 'IN' ? styles.flipInOn : styles.flipOutOn)]}
            >
              <Text style={[styles.flipText, mode === m && styles.flipTextOn]}>{m}</Text>
            </Pressable>
          ))}
        </View>
        <PrimaryButton
          title={action}
          color={mode === 'IN' ? COLORS.success : COLORS.accent}
          onPress={() => setConfirm(true)}
          disabled={!today || locStatus !== 'ready' || clockWrong}
          loading={actionLoading}
        />
      </Card>

      <Pressable
        style={styles.history}
        onPress={() => router.push('/history')}
      >
        <Text style={styles.link}>View Attendance History</Text>
      </Pressable>

      <Pressable style={styles.logout} onPress={onLogout}>
        <Text style={styles.logoutText}>Log out</Text>
      </Pressable>

      <ConfirmModal
        visible={confirm}
        title={action}
        message={`Record your punch ${mode}?`}
        onCancel={() => setConfirm(false)}
        onConfirm={punch}
      />
    </ScrollView>
    <ProgressOverlay
      visible={progress !== null}
      title={`Recording your punch ${mode}`}
      message={progress ?? ''}
      slowHint="Still working. GPS can be slow indoors: move closer to a window and keep the app open."
    />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  timeBox: {
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  timeBoxOn: {
    borderColor: COLORS.primary,
  },
  flipHint: {
    color: COLORS.muted,
    marginBottom: 6,
    textAlign: 'center',
  },
  flip: {
    flexDirection: 'row',
    backgroundColor: COLORS.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 4,
    marginBottom: 12,
  },
  flipOpt: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 9,
  },
  flipInOn: {
    backgroundColor: COLORS.success,
  },
  flipOutOn: {
    backgroundColor: COLORS.accent,
  },
  flipText: {
    fontWeight: '800',
    color: COLORS.muted,
  },
  flipTextOn: {
    color: '#fff',
  },
  locBanner: {
    backgroundColor: '#FFF4E5',
    borderColor: '#F5C27A',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  locTitle: {
    color: '#8A4B00',
    fontWeight: '700',
    marginBottom: 2,
  },
  locText: {
    color: '#8A4B00',
    fontSize: 13,
  },
  error: {
    color: '#B42318',
    marginBottom: 8,
    textAlign: 'center',
  },
  page: {
    flex: 1,
    backgroundColor: COLORS.background,
    padding: SPACING.md,
  },
  header: {
    paddingTop: 45,
    paddingBottom: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  greet: {
    color: COLORS.muted,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
    color: COLORS.text,
  },
  section: {
    fontSize: 19,
    fontWeight: '800',
    marginBottom: 12,
  },
  times: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 22,
  },
  label: {
    color: COLORS.muted,
  },
  time: {
    fontSize: 25,
    fontWeight: '800',
    marginTop: 5,
    color: COLORS.text,
  },
  history: {
    padding: 18,
    alignItems: 'center',
  },
  link: {
    color: COLORS.primary,
    fontWeight: '700',
  },
  logout: {
    padding: 18,
    alignItems: 'center',
  },
  logoutText: {
    color: COLORS.danger,
    fontWeight: '700',
  },
});
