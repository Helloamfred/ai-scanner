import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);

/**
 * `access` mirrors GET /api/auth/me:
 * { user, subscription, device, next } where next is
 * 'login' | 'verify' | 'plans' | 'activate' | 'device-blocked' | 'dashboard'.
 */
export function AuthProvider({ children }) {
  const [access, setAccess] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api('/auth/me');
      setAccess(data);
      return data;
    } catch {
      const fallback = { user: null, next: 'login' };
      setAccess(fallback);
      return fallback;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setAccess({ user: null, next: 'login' });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo(() => ({ access, setAccess, refresh, logout, loading }), [access, refresh, logout, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
