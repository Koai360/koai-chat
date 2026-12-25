import { useState } from "react";
import { ApiError } from "@/lib/api";
import { AffectedProjects, type ProjectLookup } from "./AffectedProjects";
import { ConfirmDialog } from "./ConfirmDialog";
import { imagesLabel } from "./imageMeta";
import type { GalleryImage } from "./types";

interface MoveConfirmModalProps {
  images: GalleryImage[];
  projects: ProjectLookup;
  projectsChanged: boolean;
  onRetryProjects: () => void;
  toPrivate: boolean;
  /** Falta configurar el PIN: no se puede mover a privado */
  needsSetup: boolean;
  /**
   * Sesión privada bloqueada: el PIN autoriza este traslado y nada más. No abre la
   * sesión, así que una respuesta tardía o descartada no cambia ningún estado.
   */
  verify?: (pin: string) => Promise<boolean>;
  busy: boolean;
  overViewer: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function MoveConfirmModal({
  images,
  projects,
  projectsChanged,
  onRetryProjects,
  toPrivate,
  needsSetup,
  verify,
  onConfirm,
  busy,
  ...props
}: MoveConfirmModalProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [verified, setVerified] = useState(false);
  const askPin = !!verify && !verified;

  const confirm = async () => {
    if (!askPin) return onConfirm();
    if (checking || !pin) return;
    setChecking(true);
    setError("");
    try {
      // Con el PIN aceptado el diálogo pasa a pedir la confirmación del traslado
      if (await verify(pin)) setVerified(true);
      else setError("PIN incorrecto");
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
      confirmLabel={askPin ? "Verificar PIN" : "Mover"}
      busyLabel={checking ? "Verificando…" : "Moviendo…"}
      busy={busy || checking}
      confirmDisabled={needsSetup || (askPin ? !pin : !Array.isArray(projects))}
      onConfirm={confirm}
    >
      {needsSetup ? (
        <p>No hay un PIN disponible. Configuralo en Configuración → Privacidad o revisá tu conexión.</p>
      ) : (
        <>
          {!toPrivate && <p>En la galería general se ven sin PIN.</p>}
          {toPrivate && <AffectedProjects images={images} lookup={projects} changed={projectsChanged} onRetry={onRetryProjects} />}
        </>
      )}
      {!needsSetup && askPin && (
        <label className="block">
          Ingresá tu PIN
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void confirm()}
            className="mt-1 w-full h-11 rounded-xl bg-[var(--color-bg-input)] border border-[var(--color-border-hi)] px-3 text-[16px] text-white"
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
