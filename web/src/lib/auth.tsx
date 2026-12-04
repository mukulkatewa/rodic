import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, setUnauthorizedHandler, tokenStore } from './api';
import type { Me } from './types';

export interface Registration { name: string; email: string; password: string; companyName: string }
interface AuthCtx { user: Me | null; loading: boolean; login(email: string, password: string): Promise<void>; register(r: Registration): Promise<void>; logout(): void }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(!!tokenStore.get());
  const qc = useQueryClient();

  const logout = useCallback(() => { tokenStore.clear(); setUser(null); qc.clear(); }, [qc]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) return;
    api<Me>('/me').then(setUser).catch(() => tokenStore.clear()).finally(() => setLoading(false));
  }, [logout]);

  const login = async (email: string, password: string) => {
    const r = await api<{ token: string; user: Me }>('/auth/login', { method: 'POST', json: { email, password } });
    tokenStore.set(r.token);
    qc.clear();
    setUser(r.user);
  };
  const register = async (body: Registration) => {
    const r = await api<{ token: string; user: Me }>('/auth/register', { method: 'POST', json: body });
    tokenStore.set(r.token);
    qc.clear();
    setUser(r.user);
  };
  return <Ctx.Provider value={{ user, loading, login, register, logout }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
