import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { AlertCircle, Lock } from "lucide-react";
import { AppBackground } from "@/components/layout/AppBackground";
import { NoaAnimatedLogo } from "@/components/brand/NoaAnimatedLogo";
import "./login.css";

interface LoginScreenProps {
  mountGoogleButton: (el: HTMLElement) => void | Promise<void>;
  error: string | null;
  loading: boolean;
}

export function LoginScreen({ mountGoogleButton, error, loading }: LoginScreenProps) {
  const btnRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!btnRef.current) return;
    void mountGoogleButton(btnRef.current);
  }, [mountGoogleButton]);

  return (
    <>
      <AppBackground />
      {/* 4.4: dos paneles — la marca a un lado (arriba en móvil) y el acceso al otro. */}
      <main className="login44">
        <div className="loginArt">
          <img src="/brand/noa-wordmark.svg" alt="" className="loginBrand" draggable={false} />
          {/* Con «reducir movimiento» el lienzo pinta un solo cuadro (NoaAnimatedLogo). */}
          <div className="orbit">
            <NoaAnimatedLogo variant="hero" glow />
          </div>
          <p>La IA interna de KOAI.</p>
        </div>

        <div className="loginForm">
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
            className="loginInner"
          >
            <h1>Te damos la bienvenida</h1>
            <p>Inicia sesión con tu cuenta del equipo.</p>

            {/* Google Identity Services renderiza su botón aquí */}
            <div className="google">
              {loading ? (
                <span className="size-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              ) : (
                <div ref={btnRef} />
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="mx-auto mb-4 flex max-w-sm items-center gap-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-soft)] px-3 py-2 text-[13px] text-[var(--color-danger)]"
              >
                <AlertCircle className="size-4 shrink-0" />
                <span className="text-left">{error}</span>
              </div>
            )}

            <small>
              <Lock className="size-[15px] shrink-0" aria-hidden />
              Solo para cuentas @koai360.com
            </small>
          </motion.div>
        </div>
      </main>
    </>
  );
}
