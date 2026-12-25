import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { AlertCircle, Lock } from "lucide-react";
import { AppBackground } from "@/components/layout/AppBackground";
import { NoaAnimatedLogo } from "@/components/brand/NoaAnimatedLogo";
import { NoaWordmark } from "@/components/brand/NoaWordmark";

interface LoginScreenProps {
  mountGoogleButton: (el: HTMLElement) => void | Promise<void>;
  error: string | null;
  loading: boolean;
}

export function LoginScreen({ mountGoogleButton, error, loading }: LoginScreenProps) {
  const btnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!btnRef.current) return;
    void mountGoogleButton(btnRef.current);
  }, [mountGoogleButton]);

  return (
    <>
      <AppBackground />
      {/* 4.4: dos paneles — la marca a un lado (arriba en móvil) y el acceso al otro. */}
      <main className="relative z-10 h-full overflow-y-auto bg-[var(--color-bg)] flex flex-col md:flex-row">
        <div
          className="relative shrink-0 flex items-center justify-center overflow-hidden h-[34dvh] min-h-[190px] md:h-full md:w-[53%] md:border-r md:border-[var(--color-border)]"
          style={{ background: "radial-gradient(ellipse 60% 45% at 50% 50%, rgba(20, 50, 130, 0.22), transparent 70%), #000" }}
        >
          <NoaWordmark height={37} decorative className="hidden md:block absolute left-10 top-9 z-10" />
          {/* El lienzo desborda el panel: las ondas entran cortadas por los bordes. */}
          <div className="relative w-full h-[min(46vw,24dvh)] md:h-[min(26vw,42dvh)] overflow-hidden">
            <NoaAnimatedLogo
              variant="hero"
              glow
              className="absolute top-0 left-1/2 h-full w-[180%]! md:w-[150%]! max-w-none -translate-x-1/2"
            />
          </div>
          <p className="hidden md:block absolute bottom-[7%] inset-x-0 text-center text-[18px] tracking-[-0.02em] text-[var(--color-text-body)]">
            La IA interna de KOAI.
          </p>
        </div>

        <div className="flex-1 flex flex-col items-center md:justify-center px-6 py-6 md:py-10">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex flex-col items-center text-center w-full max-w-[360px]"
          >
            {/* S332: el wordmark ES el nombre — el panel de marca lo muestra; acá va el saludo. */}
            <h1 className="display text-[29px] md:text-[32px] font-bold tracking-[-0.04em] leading-tight text-[var(--color-text)]">
              Te damos la bienvenida
            </h1>
            <p className="text-[var(--color-text-muted)] text-[15px] md:text-base mt-3 mb-8 leading-relaxed">
              <span className="md:hidden">La IA interna de KOAI. </span>
              Inicia sesión con tu cuenta del equipo.
            </p>

            {/* Google Identity Services renderiza su botón aquí */}
            <div className="min-h-[44px] flex items-center justify-center">
              {loading ? (
                <span className="size-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              ) : (
                <div ref={btnRef} />
              )}
            </div>

            {error && (
              <div className="mt-4 flex items-center gap-2 text-[13px] text-[var(--color-danger)] bg-[var(--color-danger-soft)] border border-[var(--color-danger)]/30 rounded-lg px-3 py-2 max-w-sm">
                <AlertCircle className="size-4 shrink-0" />
                <span className="text-left">{error}</span>
              </div>
            )}

            <p className="flex items-center justify-center gap-1.5 w-full text-[var(--color-text-muted)] text-[13px] mt-5">
              <Lock className="size-3.5 shrink-0" aria-hidden />
              Solo accesible para el equipo @koai360.com
            </p>
          </motion.div>
        </div>
      </main>
    </>
  );
}
