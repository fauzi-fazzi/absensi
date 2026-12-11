/** Konteks autentikasi & sesi pengguna. */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { api, authStore, onUnauthorized, type User } from "./api";
import { useToast } from "./router";

type AuthCtx = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string, mfa?: string) => Promise<User>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
};

const Ctx = createContext<AuthCtx>({
  user: null, loading: true,
  login: async () => { throw new Error("not ready"); },
  logout: async () => {},
  reload: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // Refresh token gagal → hapus state user (UI tidak lagi "setengah login").
  useEffect(() => onUnauthorized(() => {
    setUser(null);
    setLoading(false);
    toastRef.current("Sesi Anda berakhir. Silakan masuk kembali.", "warning");
  }), []);

  const reload = useCallback(async () => {
    if (!authStore.access) { setUser(null); setLoading(false); return; }
    try {
      const data = await api<{ user: User }>("/api/auth/me");
      setUser(data.user);
    } catch {
      setUser(null);
      authStore.clear();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const login = useCallback(async (email: string, password: string, mfa?: string) => {
    const data = await api<{ access_token: string; refresh_token: string; user: User; mfa_setup_required?: boolean }>("/api/auth/login", {
      body: { email, password, mfa_code: mfa },
    });
    authStore.set(data.access_token, data.refresh_token);
    authStore.setMfaPending(!!data.mfa_setup_required);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try { await api("/api/auth/logout", { body: { refresh_token: authStore.refresh } }); } catch { /* abaikan */ }
    authStore.clear();
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, loading, login, logout, reload }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export function can(user: User | null, min: "employee" | "security" | "manager" | "hrd" | "superadmin"): boolean {
  if (!user) return false;
  const rank = { employee: 1, security: 1, manager: 2, hrd: 3, superadmin: 4 };
  return rank[user.role] >= rank[min];
}

const LOCKED_SUPERADMIN = ["permissions", "users", "settings"];

/** Cek izin dinamis yang diatur Super Admin pada matriks hak akses. */
export function canPerm(user: User | null, key?: string): boolean {
  if (!user) return false;
  if (!key) return true;
  if (user.role === "superadmin" && LOCKED_SUPERADMIN.includes(key)) return true;
  return user.permissions?.includes(key) ?? false;
}
