import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import { Eye, LockKeyhole } from "lucide-react";
// Importado antes de registrar la escucha de abajo: si el visor se desmonta debajo del modal,
// su entrada muerta se tiene que saltar aunque el «atrás» lo haya provocado este modal.
import { pushPositionedEntry } from "@/components/gallery/useBackToClose";
import { Button } from "@/components/ui/Button";
import { usePrivateVault } from "@/hooks/usePrivateMode";
import { privateVault, VAULT_PIN_PATTERN, VaultError } from "@/lib/noaPrivateVault";

export type PrivatePinIntent = "unlock" | "to-private" | "to-general";

interface PrivatePinModalProps {
  open: boolean;
  intent?: PrivatePinIntent;
  /** Cuántas imágenes se van a mover. */
  count?: number;
  /** Miniaturas de la selección, para revisarlas antes de confirmar. */
  children?: ReactNode;
  /**
   * La bóveda está abierta y, si se mueven imágenes, la persona confirmó. Quien abre el
   * modal hace aquí el traslado; si la promesa falla, el modal muestra el error y sigue abierto.
   * Mientras no termine no se puede cerrar: lo que use la red debe tener un tiempo máximo.
   */
  onReady: () => void | Promise<void>;
  /** Cierra el modal. Se llama al cancelar y también después de `onReady`. */
  onClose: () => void;
}

/**
 * PIN de la bóveda privada local: crear, desbloquear y confirmar un traslado.
 *
 * No recibe ni toca la selección: vive en quien abre el modal, así que cancelar o equivocarse
 * de PIN la deja intacta. El paso sale del estado de la bóveda; si se bloquea a mitad de la
 * confirmación, vuelve a pedir el PIN.
 */
export function PrivatePinModal({ open, ...rest }: PrivatePinModalProps) {
  // Desmontar al cerrar descarta el PIN escrito.
  return open ? <PinDialog {...rest} /> : null;
}

function PinDialog({
  intent = "unlock",
  count = 0,
  children,
  onReady,
  onClose,
}: Omit<PrivatePinModalProps, "open">) {
  const vault = usePrivateVault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opener] = useState(() => document.activeElement);

  const cancel = () => {
    if (!busy) onClose();
    return !busy;
  };
  useBackCloses(cancel);

  const run = async (task: () => void | Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (reason) {
      setError(reason instanceof VaultError ? reason.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    const done = await run(
      onReady,
      "No se pudo terminar. Revisa la galería antes de volver a intentarlo.",
    );
    if (done) onClose();
  };

  const submitPin = async (pin: string) => {
    const enter = vault.vaultExists ? vault.unlockVault : vault.createVault;
    const opened = await run(() => enter(pin), "No se pudo comprobar el PIN.");
    if (opened && intent === "unlock") await finish();
    return opened;
  };

  const step = vault.vaultReady
    ? "confirm"
    : vault.vaultExists === null
      ? "loading"
      : vault.vaultExists
        ? "unlock"
        : "create";
  const copy = step === "confirm" ? confirmCopy(intent, count) : PIN_COPY[step];
  // Sin consulta posible (navegador sin soporte) el único mensaje es el de la bóveda.
  const message = error ?? (step === "loading" ? vault.vaultError : null);

  return (
    <Dialog.Root open onOpenChange={(next) => !next && cancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          // En captura desde document: el visor de atrás escucha Escape en window y se cerraría.
          onEscapeKeyDown={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener instanceof HTMLElement) opener.focus();
          }}
          className="fixed z-[80] left-1/2 -translate-x-1/2 top-[max(calc(var(--sat)+16px),10dvh)] w-[min(420px,calc(100vw-32px))] max-h-[80dvh] overflow-y-auto rounded-2xl bg-[var(--color-bg-overlay)] border border-[var(--color-border-hi)] shadow-[var(--shadow-deep)] p-5 outline-none"
        >
          <div className="flex items-start gap-3">
            <div className="size-10 rounded-xl bg-[var(--color-noa-soft)] text-[var(--color-noa)] flex items-center justify-center shrink-0">
              {step === "confirm" && intent === "to-general" ? (
                <Eye className="size-5" />
              ) : (
                <LockKeyhole className="size-5" />
              )}
            </div>
            <div className="min-w-0">
              <Dialog.Title className="text-[16px] font-semibold text-[var(--color-text)]">
                {copy.title}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[13px] leading-relaxed text-[var(--color-text-muted)]">
                {copy.description}
                {step === "unlock" &&
                  !vault.vaultEnabled &&
                  " La vista privada está desactivada; al entrar se vuelve a activar."}
              </Dialog.Description>
            </div>
          </div>

          {step === "confirm" && children && <div className="mt-4">{children}</div>}

          {(step === "create" || step === "unlock") && (
            <PinForm
              key={step}
              creating={step === "create"}
              busy={busy}
              error={error}
              lockoutUntil={vault.lockoutUntil}
              onSubmit={submitPin}
              onCancel={cancel}
            />
          )}

          {(step === "confirm" || step === "loading") && (
            <>
              {message && <ErrorText>{message}</ErrorText>}
              <Actions>
                <Button type="button" variant="ghost" onClick={cancel} disabled={busy}>
                  Cancelar
                </Button>
                {step === "confirm" && (
                  <Button type="button" variant="primary" loading={busy} onClick={finish}>
                    {confirmCopy(intent, count).action}
                  </Button>
                )}
              </Actions>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const PIN_COPY = {
  loading: { title: "Vista privada", description: "Comprobando el almacenamiento de este navegador." },
  create: {
    title: "Crea tu PIN privado",
    description:
      "De 6 a 12 dígitos. Protege las imágenes guardadas en este navegador. Si lo olvidas no se puede recuperar, y las imágenes tampoco.",
  },
  unlock: {
    title: "Introduce tu PIN",
    description: "Es el PIN de 6 a 12 dígitos que creaste en este navegador.",
  },
};

function confirmCopy(intent: PrivatePinIntent, count: number) {
  const images = count === 1 ? "1 imagen" : `${count} imágenes`;
  if (intent === "to-general") {
    return {
      title: `Mover ${images} a la galería general`,
      description:
        count === 1
          ? "El archivo y su nombre quedarán visibles sin PIN en este navegador. No se copian los datos del cliente, el chat ni las instrucciones."
          : "Los archivos y sus nombres quedarán visibles sin PIN en este navegador. No se copian los datos del cliente, el chat ni las instrucciones.",
      action: "Mover y dejar visible",
    };
  }
  if (intent === "to-private") {
    return {
      title: `Mover ${images} a privado`,
      description:
        "Se guardan cifradas en este navegador y salen de la galería general. Solo se abren aquí y con tu PIN.",
      action: "Mover a privado",
    };
  }
  return {
    title: "Vista privada abierta",
    description: "Se bloquea sola después de 15 minutos sin actividad.",
    action: "Continuar",
  };
}

// El borde va en el contenedor: globals.css quita fondo y borde a todo <input>.
const FIELD_BOX =
  "mt-1.5 block h-12 rounded-xl bg-[var(--color-bg-input)] border border-[var(--color-border-strong)] transition focus-within:border-[var(--color-noa)] focus-within:ring-2 focus-within:ring-[var(--color-noa)]/30 has-[:read-only]:opacity-50";

interface PinFormProps {
  creating: boolean;
  busy: boolean;
  error: string | null;
  lockoutUntil: number | null;
  onSubmit: (pin: string) => Promise<boolean>;
  onCancel: () => void;
}

function PinForm({ creating, busy, error, lockoutUntil, onSubmit, onCancel }: PinFormProps) {
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const secondsLeft = useSecondsLeft(lockoutUntil);
  const waiting = !creating && secondsLeft > 0;
  const complete = VAULT_PIN_PATTERN.test(pin) && (!creating || repeat.length > 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete || busy || waiting) return;
    if (creating && pin !== repeat) {
      setMismatch(true);
      setRepeat("");
      return;
    }
    if (await onSubmit(pin)) return;
    setPin("");
    setRepeat("");
    inputRef.current?.focus();
  };

  const message = mismatch ? "Los PIN no coinciden. Escríbelo otra vez." : error;
  const field = {
    type: "password",
    inputMode: "numeric" as const,
    autoComplete: "off",
    readOnly: busy || waiting,
    "aria-invalid": Boolean(message),
    "aria-describedby": message ? errorId : undefined,
    className: "w-full h-full px-4 tracking-[0.3em] text-[var(--color-text)] mono",
  };
  const digits = (value: string) => {
    setMismatch(false);
    return value.replace(/\D/g, "");
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      <label className="block text-[13px] text-[var(--color-text-muted)]">
        PIN
        <span className={FIELD_BOX}>
          <input
            {...field}
            ref={inputRef}
            autoFocus
            value={pin}
            onChange={(event) => setPin(digits(event.target.value))}
          />
        </span>
      </label>
      {creating && (
        <label className="block text-[13px] text-[var(--color-text-muted)]">
          Repite el PIN
          <span className={FIELD_BOX}>
            <input
              {...field}
              value={repeat}
              onChange={(event) => setRepeat(digits(event.target.value))}
            />
          </span>
        </label>
      )}
      {message && <ErrorText id={errorId}>{message}</ErrorText>}
      {waiting && (
        // Fuera de la región viva: el lector no debe leer la cuenta cada segundo.
        <p className="text-[13px] text-[var(--color-text-muted)]">
          Podrás volver a probar en {formatWait(secondsLeft)}.
        </p>
      )}
      <Actions>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!complete || waiting}>
          {creating ? "Crear PIN" : "Entrar"}
        </Button>
      </Actions>
    </form>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-5 flex justify-end gap-2">{children}</div>;
}

function ErrorText({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-3 text-[13px] text-[var(--color-danger)]">
      {children}
    </p>
  );
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}

function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    // El plazo se relee al empezar y si el reloj se atrasa: la bóveda lo corrige al leerlo.
    const reread = () => void privateVault.refresh().catch(() => {});
    reread();
    let last = Date.now();
    const tick = () => {
      const current = Date.now();
      if (current < last - 1000) reread();
      last = current;
      setNow(current);
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

/** Del modal abierto. Devuelve true si el «atrás» era suyo. */
let ownPop: (() => boolean) | null = null;
/** «Atrás» que provoca el propio modal al cerrarse: no le tocan a nadie más. */
let expectedPops = 0;

if (typeof window !== "undefined") {
  // Al cargar el módulo y no en un efecto: Chromium entrega popstate en orden de registro
  // (ignora `capture` cuando el objetivo es window) y hay que ir antes que el visor. Por
  // eso la galería debe importar este modal de forma estática, no con lazy().
  window.addEventListener("popstate", (event) => {
    if (expectedPops > 0) expectedPops -= 1;
    else if (!ownPop?.()) return;
    event.stopImmediatePropagation();
  });
}

/**
 * El gesto «atrás» cierra este modal y nada más. No usa useModalBack porque puede abrirse
 * encima del visor de la galería, que también escucha popstate: los dos se cerrarían y se
 * perdería lo que la persona estaba mirando. `onBack` devuelve false si ahora no se puede
 * cerrar.
 *
 * Excepción: al bloquear, lockPrivateSession cierra el visor con un Escape sintético y ese
 * «atrás» sí es del visor. Este modal sigue abierto (pide el PIN) y se queda con su entrada.
 */
function useBackCloses(onBack: () => boolean): void {
  const id = useId();
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });

  useEffect(() => {
    // `noaModal` dice si debajo hay un visor; lo lee lockPrivateSession.
    const push = () =>
      pushPositionedEntry({ noaModal: history.state?.noaModal === true, noaPin: id });
    let viewerClosing = false;
    push();

    const onLockEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isTrusted) viewerClosing = true;
    };
    ownPop = () => {
      if (viewerClosing) {
        viewerClosing = false;
        history.replaceState({ ...history.state, noaModal: false, noaPin: id }, "");
        return false;
      }
      if (!onBackRef.current()) push();
      return true;
    };
    window.addEventListener("keydown", onLockEscape);
    return () => {
      window.removeEventListener("keydown", onLockEscape);
      ownPop = null;
      // Si ya se volvió atrás, o se navegó a otra página, la entrada actual no es la nuestra.
      if (history.state?.noaPin !== id) return;
      // Si el visor también se está cerrando, el navegador puede unir los dos «atrás» en uno
      // y ese tiene que llegarle al visor.
      if (!viewerClosing) expectedPops += 1;
      history.back();
    };
  }, [id]);
}
