import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AttendanceRecord } from '../types';
import * as api from '../services/api/attendanceApi';
import { useAuth } from './AuthContext';

type ContextValue = {
  today: AttendanceRecord | null;
  loading: boolean;
  error: string | null;
  errorKind: string | null;
  refresh: () => Promise<void>;
  punch: (type: 'IN' | 'OUT', onStatus?: (message: string) => void) => Promise<{ type: 'IN' | 'OUT'; punchTime: string }>;
};

const AttendanceContext = createContext<ContextValue>({
  today: null,
  loading: true,
  error: null,
  errorKind: null,
  refresh: async () => {},
  punch: async (type) => ({ type, punchTime: '' }),
});

export function AttendanceProvider({ children }: { children: React.ReactNode }) {
  const { employee } = useAuth();
  const code = employee?.employeeCode ?? null;

  const [today, setToday] = useState<AttendanceRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!code) return;
    setLoading(true);
    setError(null);
    setErrorKind(null);
    try {
      setToday(await api.getToday());
    } catch (e: any) {
      if (e?.loggedOut) return; // the session ended: the login screen explains why
      setError(e?.message || 'Could not load attendance.');
      setErrorKind(e?.kind ?? null);
    } finally {
      setLoading(false);
    }
  }, [code]);

  // Load when someone logs in; clear everything when they log out or another employee logs in.
  useEffect(() => {
    setToday(null);
    setError(null);
    setErrorKind(null);
    if (code) refresh();
  }, [code, refresh]);

  const punch = async (type: 'IN' | 'OUT', onStatus?: (message: string) => void) => {
    const res = await api.punch(type, onStatus);
    setToday(res.record);
    return { type: res.type, punchTime: res.punchTime };
  };

  return (
    <AttendanceContext.Provider value={{ today, loading, error, errorKind, refresh, punch }}>
      {children}
    </AttendanceContext.Provider>
  );
}

export const useAttendance = () => useContext(AttendanceContext);
