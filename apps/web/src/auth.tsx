import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, setCsrf, type User } from "./api";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ user: User; csrfToken: string }>("/auth/me")
      .then((r) => {
        setCsrf(r.csrfToken);
        setUser(r.user);
      })
      .catch((e) => {
        if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
      })
      .finally(() => setLoading(false));
  }, []);

  const finish = useCallback((r: { user: User; csrfToken: string }) => {
    setCsrf(r.csrfToken);
    setUser(r.user);
  }, []);

  const value: AuthState = {
    user,
    loading,
    login: async (email, password) =>
      finish(await api("/auth/login", { method: "POST", body: { email, password } })),
    register: async (email, password, displayName) =>
      finish(
        await api("/auth/register", { method: "POST", body: { email, password, displayName } }),
      ),
    logout: async () => {
      await api("/auth/logout", { method: "POST" });
      setCsrf(null);
      setUser(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
