import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { ConfirmDialog } from "./ConfirmDialog";
import { imagesLabel, projectNames } from "./imageMeta";
import type { GalleryImage } from "./types";

/** Intentos de PIN en orden, y el último que se aceptó con su diálogo abierto */
let attempts = 0;
let accepted = 0;

interface MoveConfirmModalProps {
  images: GalleryImage[];
  toPrivate: boolean;
  /** Falta configurar el PIN: no se puede mover a privado */
  needsSetup: boolean;
  /** Sesión privada bloqueada: pedir PIN antes de mover */
  unlock?: (pin: string) => Promise<boolean>;
  /** Vuelve a bloquear si el diálogo se cerró mientras se verificaba el PIN */
  relock: () => void;
  busy: boolean;
  overViewer: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function MoveConfirmModal({
  images,
  toPrivate,
  needsSetup,
  unlock,
  relock,
  onConfirm,
  busy,
  ...props
}: MoveConfirmModalProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const projects = [...new Set(images.flatMap(projectNames))];
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const confirm = async () => {
    if (!unlock) return onConfirm();
    if (checking || !pin) return;
    setChecking(true);
    setError("");
    try {
      // Al desbloquear, `unlock` pasa a undefined y el diálogo pide confirmar el traslado
      const attempt = ++attempts;
      const ok = await unlock(pin);
      if (ok && open.current) accepted = attempt;
      else if (ok && accepted < attempt) relock();
      if (!ok) setError("PIN incorrecto");
    } catch (err) {
      // 429 = bloqueo por intentos: el backend dice cuánto esperar
      setError(
        err instanceof ApiError && err.status === 429
          ? err.message
          : "No se pudo verificar el PIN. Intentá de nuevo.",
      );
    }
    setPin("");
    setChecking(false);
  };

  return (
    <ConfirmDialog
      {...props}
      images={images}
      title={`¿Mover ${imagesLabel(images.length)} a ${toPrivate ? "privado" : "la galería general"}?`}
      confirmLabel={unlock ? "Desbloquear" : "Mover"}
      busyLabel={checking ? "Verificando…" : "Moviendo…"}
      busy={busy || checking}
      confirmDisabled={needsSetup || (!!unlock && !pin)}
      onConfirm={confirm}
    >
      {needsSetup ? (
        <p>No hay un PIN disponible. Configuralo en Configuración → Privacidad o revisá tu conexión.</p>
      ) : (
        <>
          {!toPrivate && <p>En la galería general se ven sin PIN.</p>}
          {projects.length > 0 && (
            <p className="text-amber-300">Proyectos afectados: {projects.join(", ")}.</p>
          )}
        </>
      )}
      {!needsSetup && unlock && (
        <label className="block">
          Ingresá tu PIN
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void confirm()}
            className="mt-1 w-full h-11 rounded-xl bg-[var(--color-bg-input)] border border-white/15 px-3 text-[16px] text-white"
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
    </ConfirmDialog>
  );
}
