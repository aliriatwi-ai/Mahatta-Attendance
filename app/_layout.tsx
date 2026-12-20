import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';

import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { AttendanceProvider } from '../src/context/AttendanceContext';
import LaunchScreen from '../src/components/LaunchScreen';
import * as SplashScreen from 'expo-splash-screen';

// Keep the system splash screen until the launch photo is on screen (LaunchScreen hides it).
SplashScreen.preventAutoHideAsync().catch(() => {});

const PUBLIC_SCREENS = ['login', 'forgot-password', 'reset-password'];

// Logged out (button, inactivity, another phone, ...) -> always back to the login screen.
function AuthGate() {
  const { employee, loading } = useAuth();
  const segments = useSegments() as string[];
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const first = segments[0];
    const isPublic = first === undefined || PUBLIC_SCREENS.includes(first);
    if (!employee && !isPublic) router.replace('/login');
  }, [employee, loading, segments, router]);

  return null;
}

// The launch photo covers the app for a moment while it gets ready, then fades away.
function Launch() {
  const { loading } = useAuth();
  return <LaunchScreen ready={!loading} />;
}

// Every touch anywhere in the app counts as activity (it keeps the session from timing out).
function TouchCatcher({ children }: { children: React.ReactNode }) {
  const { touch } = useAuth();
  return (
    <View style={{ flex: 1 }} onTouchStart={touch}>
      {children}
    </View>
  );
}

export default function Layout() {
  return (
    <AuthProvider>
      <AttendanceProvider>
        <AuthGate />
        <TouchCatcher>
          <Stack
            screenOptions={{
              headerShown: false,
            }}
          />
          <Launch />
        </TouchCatcher>
      </AttendanceProvider>
    </AuthProvider>
  );
}
