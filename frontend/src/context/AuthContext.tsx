import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  needsSetup: boolean;
  /** Set when a login from here must solve the captcha. */
  captchaSiteKey: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** The captcha depends on the network, which may have changed since the page loaded. */
  refreshCaptcha: () => Promise<void>;
  setUser: (u: User | null) => void;
  setNeedsSetup: (v: boolean) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [captchaSiteKey, setCaptchaSiteKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const status = await api.setupStatus();
      setNeedsSetup(status.needs_setup);
      setCaptchaSiteKey(status.captcha_site_key);
      if (status.needs_setup) {
        setUser(null);
      } else {
        try {
          const me = await api.me();
          setUser(me);
        } catch {
          setUser(null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const refreshCaptcha = useCallback(async () => {
    try {
      setCaptchaSiteKey((await api.setupStatus()).captcha_site_key);
    } catch {
      // offline: the login itself will report it
    }
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    await refreshCaptcha();
    setUser(null);
  }, [refreshCaptcha]);

  return (
    <AuthContext.Provider
      value={{
        user,
        needsSetup,
        captchaSiteKey,
        loading,
        refresh,
        refreshCaptcha,
        setUser,
        setNeedsSetup,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
