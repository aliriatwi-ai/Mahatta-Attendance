import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Employee } from '../types';
import { login as loginApi } from '../services/api/authApi';
import { apiRequest } from '../services/api/client';
import {
  setSessionToken,
  setTokenRenewedHandler,
  setUnauthorizedHandler,
} from '../services/api/session';
import { deleteItem, getItem, setItem } from '../services/storage/secureStorage';
import { getDeviceInfo } from '../services/device';
import { IS_MOCK_API } from '../constants/mockConfig';

const REMEMBER_KEY = 'mahatta_remembered_code';
const DEFAULT_IDLE_MINUTES = 15;

type Ctx = {
  employee: Employee | null;
  loading: boolean;
  /** Employee code saved by "Remember my employee code" (never the password). */
  rememberedCode: string;
  /** Why the person was logged out (inactivity, another phone, ...). Shown on the login screen. */
  logoutReason: string | null;
  clearLogoutReason: () => void;
  login: (c: string, p: string, r: boolean) => Promise<void>;
  logout: (reason?: string) => Promise<void>;
  /** Call on every touch of the screen: it is what keeps the session alive. */
  touch: () => void;
};

const AuthContext = createContext<Ctx>({
  employee: null,
  loading: true,
  rememberedCode: '',
  logoutReason: null,
  clearLogoutReason: () => {},
  login: async () => {},
  logout: async () => {},
  touch: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(true);
  const [rememberedCode, setRememberedCode] = useState('');
  const [logoutReason, setLogoutReason] = useState<string | null>(null);

  const idleMs = useRef(DEFAULT_IDLE_MINUTES * 60 * 1000);
  const lastActivity = useRef(Date.now());
  const lastServerContact = useRef(Date.now());
  const loggedIn = useRef(false);
  const pinging = useRef(false);

  const logout = useCallback(async (reason?: string) => {
    loggedIn.current = false;
    setSessionToken(null);
    setEmployee(null);
    setLogoutReason(reason ?? null);
  }, []);

  // ---- activity: any touch keeps the session alive; the server is told quietly if it has not heard from us for a while
  const touch = useCallback(() => {
    const now = Date.now();
    lastActivity.current = now;
    if (!IS_MOCK_API && loggedIn.current && !pinging.current && now - lastServerContact.current > idleMs.current / 3) {
      pinging.current = true;
      apiRequest('/session/ping')
        .catch(() => {})
        .finally(() => { pinging.current = false; });
    }
  }, []);

  const idleExceeded = () => Date.now() - lastActivity.current > idleMs.current;
  const idleMessage = () =>
    `You were logged out after ${Math.round(idleMs.current / 60000)} minutes of inactivity. Please log in again.`;

  // ---- the server ended the session, or this is not the linked phone
  useEffect(() => {
    setUnauthorizedHandler((reason) => { logout(reason ?? 'Your session has ended. Please log in again.'); });
    setTokenRenewedHandler(() => { lastServerContact.current = Date.now(); });
    return () => { setUnauthorizedHandler(null); setTokenRenewedHandler(null); };
  }, [logout]);

  // ---- inactivity: check every 10 s, and straight away when the app comes back to the front
  useEffect(() => {
    const timer = setInterval(() => {
      if (loggedIn.current && idleExceeded()) logout(idleMessage());
    }, 10000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !loggedIn.current) return;
      if (idleExceeded()) logout(idleMessage());
      else touch();
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, [logout, touch]);

  // ---- start-up: load the remembered employee code and prepare this phone's id
  useEffect(() => {
    (async () => {
      try { setRememberedCode((await getItem(REMEMBER_KEY)) ?? ''); } catch { /* none saved */ }
      try { await getDeviceInfo(); } catch { /* the fallback id is created on first use */ }
      setLoading(false);
    })();
  }, []);

  const login = async (c: string, p: string, remember: boolean) => {
    const s = await loginApi(c, p, remember);
    setSessionToken(s.token);
    idleMs.current = (s.sessionIdleMinutes || DEFAULT_IDLE_MINUTES) * 60 * 1000;
    lastActivity.current = Date.now();
    lastServerContact.current = Date.now();
    loggedIn.current = true;
    setLogoutReason(null);
    setEmployee(s.employee);

    // "Remember me" keeps only the employee code (to save typing). The password and the session are never stored.
    try {
      if (remember) { await setItem(REMEMBER_KEY, c.trim()); setRememberedCode(c.trim()); }
      else { await deleteItem(REMEMBER_KEY); setRememberedCode(''); }
    } catch { /* not important */ }
  };

  return (
    <AuthContext.Provider
      value={{
        employee,
        loading,
        rememberedCode,
        logoutReason,
        clearLogoutReason: () => setLogoutReason(null),
        login,
        logout,
        touch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
