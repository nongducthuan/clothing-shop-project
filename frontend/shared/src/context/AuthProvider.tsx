import { useState, useEffect, ReactNode } from "react";
import API from "../services/apiClient";
import { User } from "../types";
import { AuthContext } from "./AuthContext";
import { getHardLoginUrl } from "../utils/sessionRedirect";
import { getConfig } from "../config";

interface AuthProviderProps {
  children: ReactNode;
}

const clearSession = () => {
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("user");
  } catch {}
};

// Storefront không được giữ phiên admin (VD phiên cũ từ trước khi tách admin ra domain riêng).
const isForbiddenOnThisApp = (u: { role?: string } | null | undefined): boolean =>
  (getConfig().authScope ?? "storefront") !== "admin" && u?.role === "admin";

const getInitialUser = (): User | null => {
  if (typeof window === "undefined") return null;
  try {
    const storedUser = localStorage.getItem("user");
    const parsed = storedUser ? (JSON.parse(storedUser) as User) : null;
    if (isForbiddenOnThisApp(parsed)) {
      clearSession();
      return null;
    }
    return parsed;
  } catch {
    try { localStorage.removeItem("user"); } catch {}
    return null;
  }
};

export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [user, setUser] = useState<User | null>(getInitialUser);

  const tier = user?.tier_name ?? "Normal";
  const discount = user?.discount_percent ?? 0;

  useEffect(() => {
    refreshUser();
  }, []);

  const login = (userData: User, token: string, refreshToken: string) => {
    setUser(userData);
    localStorage.setItem("token", token);
    localStorage.setItem("refreshToken", refreshToken);
    localStorage.setItem("user", JSON.stringify(userData));
  };

  const logout = async () => {
    const token = localStorage.getItem("token");
    try {
      if (token) {
        await API.post("/auth/logout", {}, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch (error) {
      // Always clear the local session even when the server cannot be reached.
      console.error("Server logout failed; clearing local session", error);
    } finally {
      setUser(null);
      localStorage.removeItem("token");
      localStorage.removeItem("refreshToken");
      localStorage.removeItem("user");
      window.location.href = getHardLoginUrl();
    }
  };

  const refreshUser = async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;

      const res = await API.get("/auth/me");

      if (res.data) {
        if (!localStorage.getItem("token")) return;
        if (isForbiddenOnThisApp(res.data)) {
          clearSession();
          setUser(null);
          return;
        }

        setUser((prev) => {
          if (!prev && !localStorage.getItem("token")) return null;
          const updatedUser = { ...prev, ...res.data } as User;
          localStorage.setItem("user", JSON.stringify(updatedUser));
          return updatedUser;
        });
      }
    } catch (err: unknown) {
      const error = err as { response?: { status?: number } };
      if (error?.response?.status === 401 || error?.response?.status === 404) {
        localStorage.removeItem("token");
        localStorage.removeItem("refreshToken");
        localStorage.removeItem("user");
        setUser(null);
      } else {
        console.error("Refresh user error", err);
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{ user, setUser, login, logout, refreshUser, tier, discount }}
    >
      {children}
    </AuthContext.Provider>
  );
};
