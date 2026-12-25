import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getAuthToken, setAuthToken, isJwtExpired } from "@/lib/api";
import { lockPrivateSession } from "@/hooks/usePrivateMode";
import type { AuthUser } from "@/types/api";

const USER_KEY = "noa.user";
const TOKEN_KEY = "noa.token";
const API_BASE = import.meta.env.VITE_API_BASE || "https://api.koai360.com";

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
}

/**
 * useAuth — gestiona sesión con backend koai-api.
 *
 * Flow: Google Identity Services (GIS) + backend POST /api/auth/google
 *   1. Frontend pide GOOGLE_CLIENT_ID a /api/auth/google-client-id (público)
 *   2. Carga script https://accounts.google.com/gsi/client
 *   3. Inicializa google.accounts.id con client_id + callback
 *   4. Usuario clickea botón → Google devuelve credential (JWT firmado por Google)
 *   5. Frontend POST a /api/auth/google con {credential}
 *   6. Backend valida con Google tokeninfo + devuelve nuestro JWT
 *   7. Persistimos token + user en localStorage
 *
 * Restricción dominio: solo @koai360.com (enforced server-side).
 */

interface GoogleCredentialResponse {
  credential: string;
  select_by?: string;
}

// Tipos globales de Google Identity Services
declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            use_fedcm_for_prompt?: boolean;
          }) => void;
          renderButton: (
            element: HTMLElement,
            config: {
              type?: "standard" | "icon";
              theme?: "outline" | "filled_blue" | "filled_black";
              size?: "large" | "medium" | "small";
              text?: "signin_with" | "signup_with" | "continue_with" | "signin";
              shape?: "rectangular" | "pill" | "circle" | "square";
              logo_alignment?: "left" | "center";
              width?: number;
              locale?: string;
            },
          ) => void;
          prompt: () => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

export interface UseAuthReturn {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  /** Carga + inicializa GIS y renderiza botón Google en el elemento dado. */
  mountGoogleButton: (el: HTMLElement) => Promise<void>;
  logout: () => void;
}

/** De quién es el token con el que saldría AHORA un pedido. */
export function tokenOwner(): string | undefined {
  try {
    const payload = getAuthToken()!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(payload)) as { sub?: string }).sub;
  } catch {
    return undefined;
  }
}

/** Perfil guardado, solo si el token es de la misma cuenta: se escriben en dos claves. */
function storedUser(): AuthUser | null {
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY) ?? "null") as AuthUser | null;
    return user && user.id === tokenOwner() ? user : null;
  } catch {
    return null;
  }
}

/** Sesión guardada con la que se puede arrancar. */
const validUser = () => (isJwtExpired(getAuthToken()) ? null : storedUser());

let gisScriptPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (gisScriptPromise) return gisScriptPromise;
  gisScriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof window === "undefined") return reject(new Error("no window"));
    if (window.google?.accounts?.id) return resolve();

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("GIS script failed")));
      return;
    }
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("GIS script failed to load"));
    document.head.appendChild(s);
  });
  return gisScriptPromise;
}

async function fetchClientId(): Promise<string> {
  const res = await fetch(`${API_BASE}/api/auth/google-client-id`);
  if (!res.ok) throw new Error(`client-id fetch HTTP ${res.status}`);
  const data = await res.json();
  if (!data.client_id) throw new Error("Google client_id no configurado");
  return data.client_id as string;
}

export function useAuth(): UseAuthReturn {
  const [state, setState] = useState<AuthState>(() => {
    const user = validUser();
    // Solo confiar en la sesión guardada si el token NO está expirado.
    // Un token vencido dejaba la app "logueada" pero muerta (todo 401).
    if (user) return { user, loading: false, error: null };
    return { user: null, loading: true, error: null };
  });

  // Bootstrap: limpiar loading inicial si no hay sesión válida
  useEffect(() => {
    setState((prev) => {
      if (prev.user) return prev;
      // Otra pestaña pudo iniciar sesión desde el primer render: se usa, no se borra.
      const user = validUser();
      if (user) return { user, loading: false, error: null };
      // Limpiar token huérfano o expirado si existe
      if (getAuthToken()) {
        setAuthToken(null);
        localStorage.removeItem(USER_KEY);
      }
      return { user: null, loading: false, error: null };
    });
  }, []);

  // Sesión invalidada por el backend (401) en cualquier llamada → forzar login.
  useEffect(() => {
    const onUnauthorized = () => {
      toast.dismiss();
      // S158-b: antes el kick al login era sin explicación — el usuario no
      // sabía si era bug o sesión vencida
      setState({
        user: null,
        loading: false,
        error: "Tu sesión expiró — iniciá sesión de nuevo.",
      });
    };
    window.addEventListener("noa:unauthorized", onUnauthorized);
    return () => window.removeEventListener("noa:unauthorized", onUnauthorized);
  }, []);

  // Otra pestaña cambió de cuenta o cerró sesión: esta ya usaría el token nuevo con el estado
  // (chat, galería, proyectos del lienzo) de la cuenta anterior. Se recarga para no mezclarlos.
  // También desde la pantalla de ingreso, si la sesión se abrió en otra.
  const userId = state.user?.id;
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // `null`: se vació todo. Renovar el token de la misma cuenta no recarga.
      if (event.key !== null && event.key !== USER_KEY && event.key !== TOKEN_KEY) return;
      if (storedUser()?.id === userId) return;
      // Un visor o diálogo que se cierra vuelve atrás en el historial, y eso cancela la recarga.
      window.addEventListener("popstate", () => window.location.reload());
      // Desmonta ya lo de la cuenta anterior: el documento nuevo puede tardar.
      toast.dismiss();
      setState({ user: null, loading: true, error: null });
      window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const handleCredential = useCallback(async (credential: string) => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await fetch(`${API_BASE}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      });

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          if (data?.detail) detail = data.detail;
        } catch {
          /* noop */
        }
        throw new Error(detail);
      }

      const data: { token: string; user: AuthUser; expires_at: string } = await res.json();
      try {
        setAuthToken(data.token);
        localStorage.setItem(USER_KEY, JSON.stringify(data.user));
      } catch (err) {
        // Nunca el token de una cuenta con el perfil de otra: van los dos o ninguno.
        setAuthToken(null);
        localStorage.removeItem(USER_KEY);
        throw err;
      }
      setState({ user: data.user, loading: false, error: null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Login falló";
      console.error("[useAuth] login error", err);
      setState({ user: null, loading: false, error: msg });
    }
  }, []);

  const mountGoogleButton = useCallback(
    async (el: HTMLElement) => {
      try {
        const [, clientId] = await Promise.all([loadGisScript(), fetchClientId()]);
        if (!window.google?.accounts?.id) throw new Error("GIS no disponible");

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp.credential) {
              void handleCredential(resp.credential);
            }
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        // Limpia render previo (si re-monta)
        el.innerHTML = "";
        window.google.accounts.id.renderButton(el, {
          type: "standard",
          theme: "filled_black",
          size: "large",
          text: "continue_with",
          shape: "pill",
          logo_alignment: "left",
          width: 280,
          locale: "es",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Google login no disponible";
        console.error("[useAuth] mountGoogleButton failed", err);
        setState((prev) => ({ ...prev, error: msg }));
      }
    },
    [handleCredential],
  );

  const logout = useCallback(() => {
    // Primero: la sesión privada se cierra antes de que la app se desmonte.
    lockPrivateSession();
    // Un aviso puede nombrar proyectos de esta cuenta.
    toast.dismiss();
    setAuthToken(null);
    localStorage.removeItem(USER_KEY);
    window.google?.accounts?.id?.disableAutoSelect?.();
    setState({ user: null, loading: false, error: null });
  }, []);

  return {
    user: state.user,
    loading: state.loading,
    error: state.error,
    mountGoogleButton,
    logout,
  };
}
