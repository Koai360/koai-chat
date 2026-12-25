import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  User as UserIcon,
  Palette,
  Mic,
  Bell,
  Brain,
  BookOpen,
  Wrench,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Lock,
  Shield,
  EyeOff,
  KeyRound,
  Check,
  Loader2,
  ChartColumn,
  Image as ImageIcon,
  Sparkles,
} from "lucide-react";
import type { AuthUser, UserMemory } from "@/types/api";
import { listMemories, deleteMemory } from "@/lib/api";
import {
  checkPushSupport,
  disablePush,
  enablePush,
  getPushState,
  type PushState,
} from "@/lib/push";
import { Button } from "@/components/ui/Button";
import { Pill } from "@/components/ui/Pill";
import { Skeleton } from "@/components/ui/Skeleton";
import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { usePrivateMode } from "@/hooks/usePrivateMode";
import { navigate } from "@/lib/routing";
import type { ImageEngine } from "@/lib/imageEngine";

interface ImageSettings {
  imageEngine: ImageEngine;
  onImageEngineChange: (engine: ImageEngine) => void;
  /** Proporción por defecto ("auto" = la decide Noa). */
  imageFormat: string;
  onImageFormatChange: (format: string) => void;
}

interface SettingsPageProps extends ImageSettings {
  user: AuthUser;
  tab?: string;
  onLogout: () => void;
}

const TABS: Array<{ id: string; label: string; icon: ReactNode; soon?: boolean }> = [
  { id: "cuenta", label: "Cuenta", icon: <UserIcon className="size-4" /> },
  { id: "tema", label: "Apariencia", icon: <Palette className="size-4" /> },
  { id: "imagenes", label: "Imágenes", icon: <ImageIcon className="size-4" /> },
  { id: "voz", label: "Voz", icon: <Mic className="size-4" /> },
  { id: "notificaciones", label: "Notificaciones", icon: <Bell className="size-4" /> },
  { id: "privacidad", label: "Privacidad", icon: <Shield className="size-4" /> },
  { id: "memoria", label: "Memoria", icon: <Brain className="size-4" /> },
  { id: "kb", label: "Conocimiento", icon: <BookOpen className="size-4" />, soon: true },
  { id: "tools", label: "Herramientas", icon: <Wrench className="size-4" /> },
];

/** S332 (critique: 8 tabs planos superan las 4 opciones sin jerarquía). En escritorio la nav
 *  se lee en cuatro grupos; los ids y las rutas no cambian. */
const TAB_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: "Tu cuenta", ids: ["cuenta", "tema"] },
  { title: "Noa", ids: ["imagenes", "voz", "notificaciones", "memoria"] },
  { title: "Privacidad", ids: ["privacidad"] },
  { title: "Sistema", ids: ["tools"] },   // "kb" (Conocimiento) fuera de la nav hasta que exista (S332 F4); la ruta sigue válida
];

/** md breakpoint reactivo — decide entre lista mobile y sidebar desktop */
function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktop(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isDesktop;
}

export function SettingsPage({ user, tab, onLogout, ...imageSettings }: SettingsPageProps) {
  const isDesktop = useIsDesktop();
  const validTab = tab && TABS.some((t) => t.id === tab) ? tab : undefined;
  const activeTab = validTab ?? "cuenta";

  const renderTab = (id: string) => (
    <>
      {id === "cuenta" && <AccountTab user={user} onLogout={onLogout} />}
      {id === "tema" && <ThemeTab />}
      {id === "imagenes" && <ImagesTab {...imageSettings} />}
      {id === "voz" && <VoiceTab />}
      {id === "notificaciones" && <NotificationsTab />}
      {id === "privacidad" && <PrivacyTab />}
      {id === "memoria" && <MemoryTab />}
      {id === "kb" && <KbTab />}
      {id === "tools" && <ToolsTab />}
    </>
  );

  // ── Mobile (S161): los tabs en scroll horizontal eran inutilizables en
  // touch — ahora lista estilo iOS → sub-página con "volver" ──
  if (!isDesktop) {
    if (!validTab) {
      return (
        <div className="h-full overflow-y-auto">
          <header className="px-5 pt-6 pb-4">
            <h1 className="display text-[26px] font-bold tracking-[-0.035em] text-[var(--color-text)] mb-1">
              Configuración
            </h1>
            <p className="text-[14px] text-[var(--color-text-muted)]">Personaliza tu experiencia con Noa</p>
          </header>
          <nav className="px-3 pb-8">
            <div className="rounded-2xl bg-[#0c0c0e] border border-[#1c1c1f] divide-y divide-[var(--color-border)] overflow-hidden">
              {TABS.filter((t) => !t.soon).map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    navigate({ kind: "config", tab: t.id });
                  }}
                  className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left active:bg-white/[0.06] transition-colors"
                >
                  <span className="size-8 rounded-lg bg-[var(--color-hi)] flex items-center justify-center text-[var(--color-brand-cyan)] shrink-0">
                    {t.icon}
                  </span>
                  <span className="flex-1 text-[15px] text-white/90">{t.label}</span>
                  <ChevronRight className="size-4 text-white/30 shrink-0" />
                </button>
              ))}
            </div>
          </nav>
        </div>
      );
    }

    const current = TABS.find((t) => t.id === validTab)!;
    return (
      <div className="h-full flex flex-col">
        <header className="px-3 pt-4 pb-2 shrink-0">
          <button
            onClick={() => {
              navigate({ kind: "config" });
            }}
            className="flex items-center gap-1 text-[15px] text-white/70 active:text-white py-1.5 pr-3"
          >
            <ChevronLeft className="size-5" />
            Configuración
          </button>
          <h1 className="display text-[22px] font-semibold text-white px-1.5 pt-1">
            {current.label}
          </h1>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-3">
          <motion.div
            key={validTab}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18 }}
          >
            {renderTab(validTab)}
          </motion.div>
        </div>
      </div>
    );
  }

  // ── Desktop: nav agrupada + contenido (S332: ancho útil hasta 1180px, antes 854) ──
  const currentLabel = TABS.find((t) => t.id === activeTab)?.label ?? "";
  return (
    <div className="h-full flex flex-col">
      <header className="px-6 pt-6 pb-3">
        <h1 className="display text-[28px] xl:text-[32px] font-bold tracking-[-0.035em] text-[var(--color-text)] mb-1">
          Configuración
        </h1>
        <p className="text-[14px] text-[var(--color-text-muted)]">Personaliza tu experiencia con Noa</p>
      </header>

      <div className="flex-1 flex flex-row overflow-hidden max-w-[1180px] w-full">
        {/* Tab nav, en cuatro grupos */}
        <nav aria-label="Secciones de configuración" className="w-60 shrink-0 px-6 pt-2 pr-2 overflow-y-auto border-r border-[#1c1c1f]">
          <div className="flex flex-col gap-5 pb-6">
            {TAB_GROUPS.map((g) => (
              <div key={g.title}>
                <p className="text-[13px] font-semibold text-[var(--color-text-subtle)] px-3 mb-1.5">{g.title}</p>
                <div className="flex flex-col gap-0.5">
                  {g.ids.map((id) => TABS.find((t) => t.id === id)!).map((t) => (
                    <button
                      key={t.id}
                      onClick={() => {
                        navigate({ kind: "config", tab: t.id });
                      }}
                      aria-current={activeTab === t.id ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2.5 px-3 h-9 rounded-[10px] border text-sm whitespace-nowrap transition-colors",
                        activeTab === t.id
                          ? "bg-[var(--color-noa)]/[0.07] border-[var(--color-noa)]/25 text-[var(--color-noa)]"
                          : "border-transparent text-white/65 hover:bg-[var(--color-hi)] hover:text-white",
                      )}
                    >
                      {t.icon}
                      <span className="flex-1 text-left">{t.label}</span>
                      {t.soon && (
                        <span className="mono text-[9px] uppercase tracking-[0.1em] text-white/40">pronto</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-8 py-5">
          <h2 className="sr-only">{currentLabel}</h2>
          <div className="max-w-3xl">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                {renderTab(activeTab)}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Tabs
// ============================================================================

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="mb-7">
      <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[var(--color-text)]">{title}</h2>
      {description && <p className="mt-0.5 text-[13.5px] leading-snug text-[var(--color-text-muted)]">{description}</p>}
      <div className="mt-3 rounded-[14px] border border-[#1c1c1f] bg-[#0c0c0e] p-4 md:p-5">{children}</div>
    </section>
  );
}

function AccountTab({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  return (
    <>
      <Section title="Perfil">
        <div className="flex items-center gap-4">
          {user.picture ? (
            <img
              src={user.picture}
              alt={user.name}
              className="size-14 rounded-full object-cover ring-1 ring-white/10"
            />
          ) : (
            <div className="size-14 rounded-full bg-white/[0.08] flex items-center justify-center">
              <UserIcon className="size-6 text-white/70" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-white font-medium">{user.name}</p>
            <p className="text-[13px] text-white/55 truncate">{user.email}</p>
          </div>
        </div>
      </Section>

      <Section title="Sesión">
        <Button
          variant="danger"
          size="md"
          leadingIcon={<LogOut className="size-4" />}
          onClick={onLogout}
        >
          Cerrar sesión
        </Button>
      </Section>
    </>
  );
}

/** Interruptor 4.4 (44 px de alto útil en táctil). */
function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative shrink-0 h-[26px] w-[46px] rounded-full border transition-colors disabled:opacity-50 after:absolute after:-inset-2.5 after:content-['']",
        checked ? "bg-[var(--color-noa)] border-[var(--color-noa)]" : "bg-[var(--color-hi)] border-[var(--color-border-hi)]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] left-[3px] size-[18px] rounded-full transition-transform",
          checked ? "translate-x-5 bg-[#111600]" : "bg-[var(--color-text-body)]",
        )}
      />
    </button>
  );
}

const IMAGE_ENGINES: Array<{ id: ImageEngine; label: string; hint: string }> = [
  { id: "auto", label: "Auto", hint: "Noa elige el motor y, si uno falla, prueba con el siguiente." },
  { id: "gpt", label: "GPT Image 2.6", hint: "La mejor dirección de arte." },
  { id: "nbp", label: "Nano Banana 3", hint: "Rápido; permite fondo transparente." },
  { id: "grok", label: "Grok 2.0", hint: "Tipografía fuerte; tarda más." },
  { id: "flux3", label: "FLUX 3", hint: "Fotorrealismo en 2K; tarda más." },
];

/** Proporciones que acepta el servidor (koai/image_catalog.py). */
const IMAGE_FORMATS: Array<{ id: string; label: string }> = [
  { id: "auto", label: "Automático" },
  { id: "1:1", label: "1:1 · Cuadrado" },
  { id: "4:5", label: "4:5 · Publicación vertical" },
  { id: "3:4", label: "3:4 · Vertical" },
  { id: "2:3", label: "2:3 · Póster" },
  { id: "9:16", label: "9:16 · Historia" },
  { id: "4:3", label: "4:3 · Horizontal" },
  { id: "3:2", label: "3:2 · Foto" },
  { id: "16:9", label: "16:9 · Panorámico" },
];

function SelectField({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-[14.5px] text-[var(--color-text)]">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-hint`}
        className="h-11 w-full rounded-[10px] border border-[var(--color-border-hi)] bg-[var(--color-wash)] px-3 text-[15px] [@media(pointer:coarse)]:text-[16px] text-[var(--color-text)] outline-none focus-visible:border-[var(--color-brand-cyan)] [color-scheme:dark]"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="text-[13px] leading-snug text-[var(--color-text-muted)]">
        {hint}
      </p>
    </div>
  );
}

function ImagesTab({ imageEngine, onImageEngineChange, imageFormat, onImageFormatChange }: ImageSettings) {
  const engine = IMAGE_ENGINES.find((e) => e.id === imageEngine) ?? IMAGE_ENGINES[0];
  const format = IMAGE_FORMATS.some((f) => f.id === imageFormat) ? imageFormat : "auto";
  return (
    <>
      <Section title="Imágenes" description="Cómo crea Noa las imágenes en el chat. Se guarda en este navegador.">
        <div className="grid gap-5">
          <SelectField
            label="Motor por defecto"
            hint={engine.hint}
            value={engine.id}
            options={IMAGE_ENGINES}
            onChange={(v) => onImageEngineChange(v as ImageEngine)}
          />
          <SelectField
            label="Formato por defecto"
            hint="Se aplica al usar @imagen desde el botón + del chat. Si tu mensaje dice otro formato, manda el mensaje."
            value={format}
            options={IMAGE_FORMATS}
            onChange={onImageFormatChange}
          />
        </div>
      </Section>

      <Section title="Consumo" description="Cuánto se usó por modelo, cliente y proyecto.">
        <button
          type="button"
          onClick={() => navigate({ kind: "creacion-imagenes" })}
          className="w-full flex items-center gap-3 min-h-[48px] rounded-[10px] px-2.5 -mx-1 text-left hover:bg-[var(--color-hi)] transition-colors"
        >
          <ChartColumn className="size-[18px] shrink-0 text-[var(--color-brand-cyan)]" aria-hidden />
          <span className="flex-1 min-w-0">
            <span className="block text-[14.5px] text-[var(--color-text)]">Consumo por modelo y cliente</span>
            <span className="block text-[13px] text-[var(--color-text-muted)]">Está en Creación de imágenes, botón «Consumo»</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-[var(--color-text-subtle)]" aria-hidden />
        </button>
      </Section>

      <div className="flex flex-wrap gap-2.5">
        <Button
          variant="primary"
          size="md"
          leadingIcon={<Sparkles className="size-4" />}
          onClick={() => navigate({ kind: "creacion-imagenes" })}
        >
          Creación de imágenes
        </Button>
        <Button
          variant="secondary"
          size="md"
          leadingIcon={<ImageIcon className="size-4" />}
          onClick={() => navigate({ kind: "galeria" })}
        >
          Galería
        </Button>
      </div>
    </>
  );
}

function ThemeTab() {
  return (
    <Section title="Apariencia" description="Modo oscuro siempre activo (light mode próximamente).">
      <div className="flex items-center gap-3">
        <div className="size-12 rounded-lg bg-[#000000] border border-white/10" />
        <div>
          <p className="text-white text-[14px] font-medium">Premium Dark</p>
          <p className="text-[12px] text-white/45">Activo</p>
        </div>
      </div>
    </Section>
  );
}

function VoiceTab() {
  return (
    <Section title="Voz" description="Configurá el modo voz de Noa (Deepgram + Whisper).">
      <p className="text-sm text-white/65">
        Hold-to-talk activo en el botón micrófono del input. Tap simple abre el modo voz fullscreen.
      </p>
    </Section>
  );
}

function NotificationsTab() {
  // S232: antes esto sólo llamaba a Notification.requestPermission() y quedaba
  // "Activadas" sin haber registrado ninguna suscripción — el backend no tenía
  // a dónde empujar y no llegaba nada. Ahora el estado refleja la suscripción
  // REAL contra el service worker, no el permiso del sistema.
  const [state, setState] = useState<PushState>({ permission: "default", subscribed: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const support = checkPushSupport();

  useEffect(() => {
    getPushState().then(setState).catch(() => {});
  }, []);

  const toggle = async (enable: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setState(enable ? await enablePush() : await disablePush());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la suscripción.");
    } finally {
      setBusy(false);
    }
  };

  const label = state.subscribed
    ? "Activadas en este dispositivo"
    : state.permission === "denied"
      ? "Bloqueadas por el navegador"
      : "Sin configurar";

  return (
    <Section title="Notificaciones push" description="Recibí alertas críticas en tu dispositivo (CFO + Cal.com + Meta).">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[14.5px] text-[var(--color-text)]">Avisos en este dispositivo</p>
          <p role="status" className="text-[13px] text-[var(--color-text-muted)]">{busy ? "Guardando…" : label}</p>
        </div>
        {support.ok && (
          <Switch
            label="Avisos en este dispositivo"
            checked={state.subscribed}
            disabled={busy}
            onChange={(next) => void toggle(next)}
          />
        )}
      </div>

      {/* iOS sólo expone Web Push si la PWA está en pantalla de inicio: sin
          esto el botón desaparecía sin explicación y parecía un bug. */}
      {!support.ok && (
        <p className="text-[12px] text-white/45 mt-2">
          {support.reason === "install-first"
            ? "Para recibir notificaciones en iPhone, añadí Noa a la pantalla de inicio (Compartir → Añadir a inicio) y abrila desde ahí."
            : "Este navegador no soporta notificaciones push."}
        </p>
      )}

      {error && <p className="text-[12px] text-red-400/90 mt-2">{error}</p>}
    </Section>
  );
}

function MemoryTab() {
  const [memories, setMemories] = useState<UserMemory[] | null>(null);

  useEffect(() => {
    listMemories()
      .then(setMemories)
      .catch(() => setMemories([]));
  }, []);

  // S332 F4: confirmación EN LA FILA (antes `confirm()` nativo), mismo patrón que Historial.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await deleteMemory(id);
      setMemories((prev) => prev?.filter((m) => m.id !== id) ?? null);
    } catch (err) {
      console.warn("[MemoryTab] delete failed", err);
    } finally {
      setBusyId(null);
      setDeletingId(null);
    }
  };

  return (
    <Section title="Memoria semántica" description="Lo que Noa recuerda sobre vos para personalizar respuestas.">
      {memories === null ? (
        <div className="space-y-2">
          <Skeleton variant="rect" height={48} />
          <Skeleton variant="rect" height={48} />
          <Skeleton variant="rect" height={48} />
        </div>
      ) : memories.length === 0 ? (
        <p className="text-sm text-white/55">Sin memorias guardadas aún.</p>
      ) : (
        <div className="space-y-2">
          {memories.map((m) => (
            deletingId === m.id ? (
              <InlineConfirm
                key={m.id}
                question="¿Borrar esta memoria? Noa deja de recordarla."
                busy={busyId === m.id}
                onConfirm={() => handleDelete(m.id)}
                onCancel={() => setDeletingId(null)}
                className="min-h-[52px]"
              />
            ) : (
            <div
              key={m.id}
              className="flex items-start gap-3 p-3 rounded-[10px] bg-[var(--color-wash)] border border-[#1c1c1f]"
            >
              <Pill tone="noa" size="sm">
                {m.type}
              </Pill>
              <div className="flex-1 min-w-0">
                <p className="text-[14px] text-white/95">{m.content}</p>
                <p className="text-[12px] text-white/40 mt-1">{relativeTime(m.created_at)}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeletingId(m.id)}
              >
                Borrar
              </Button>
            </div>
            )
          ))}
        </div>
      )}
    </Section>
  );
}

function KbTab() {
  return (
    <Section title="Conocimiento (KB Manager)" description="Documentos y referencias indexadas para Noa.">
      <p className="text-sm text-white/55">
        Próximamente — accederás aquí a tu knowledge base.
      </p>
      {/* S158-b: botón sin onClick parecía habilitado y no hacía nada —
          deshabilitado honesto hasta que exista la feature */}
      <Button variant="secondary" size="sm" className="mt-3 opacity-50 cursor-not-allowed" disabled trailingIcon={<ChevronRight className="size-4" />}>
        Próximamente
      </Button>
    </Section>
  );
}

function ToolsTab() {
  return (
    <Section title="Herramientas conectadas" description="Las ~100 tools del backend Noa activas.">
      <div className="space-y-2 text-[13px] text-white/75">
        <ToolRow name="KoaiHub" active />
        <ToolRow name="Plaid Production" active />
        <ToolRow name="Gmail + Calendar" active />
        <ToolRow name="respond.io" active />
        <ToolRow name="Cal.com" active />
        <ToolRow name="Modal StudioFlux" active />
        <ToolRow name="OpenAI Realtime (Translate)" active />
      </div>
    </Section>
  );
}

function ToolRow({ name, active }: { name: string; active: boolean }) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <span>{name}</span>
      <Pill tone={active ? "noa" : "neutral"} size="sm">
        {active ? "Conectado" : "Inactivo"}
      </Pill>
    </div>
  );
}

// ============================================================================
// Privacy tab — Galería privada con PIN
// ============================================================================

type PinStep = "idle" | "setup" | "verify" | "change-old" | "change-new";

function PrivacyTab() {
  const { hasPin, isUnlocked, loading, unlock, lock, setPin } = usePrivateMode();
  const [step, setStep] = useState<PinStep>("idle");
  const [pinValue, setPinValue] = useState("");
  const [oldPinValue, setOldPinValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const reset = useCallback(() => {
    setStep("idle");
    setPinValue("");
    setOldPinValue("");
    setError(null);
    setBusy(false);
    setSuccess(false);
  }, []);

  const handleDigit = (
    index: number,
    value: string,
    setter: (v: string) => void,
    current: string,
  ) => {
    if (!/^\d?$/.test(value)) return;
    const digits = current.split("");
    digits[index] = value;
    setter(digits.join("").slice(0, 4));
    if (value && index < 3) inputRefs.current[index + 1]?.focus();
  };

  const handleKeyDown = (
    index: number,
    e: React.KeyboardEvent,
    current: string,
    setter: (v: string) => void,
  ) => {
    if (e.key === "Backspace" && !current[index] && index > 0) {
      const digits = current.split("");
      digits[index - 1] = "";
      setter(digits.join(""));
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleSetup = useCallback(async () => {
    if (pinValue.length !== 4) return;
    setBusy(true);
    setError(null);
    try {
      await setPin(pinValue);
      setSuccess(true);
      setTimeout(reset, 1500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }, [pinValue, setPin, reset]);

  const handleVerify = useCallback(async () => {
    if (pinValue.length !== 4) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await unlock(pinValue);
      if (ok) {
        setSuccess(true);
        setTimeout(reset, 1000);
      } else {
        setError("PIN incorrecto");
        setPinValue("");
        inputRefs.current[0]?.focus();
      }
    } catch (err) {
      // S158-b: 429 = bloqueo temporal por intentos — mostrar el tiempo real
      // del backend en vez de un genérico
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status === 429 && apiErr.message) {
        setError(apiErr.message);
      } else {
        setError("Error al verificar");
      }
      setPinValue("");
    } finally {
      setBusy(false);
    }
  }, [pinValue, unlock, reset]);

  const handleChangeOld = useCallback(() => {
    if (oldPinValue.length !== 4) return;
    setStep("change-new");
    setPinValue("");
    setTimeout(() => inputRefs.current[0]?.focus(), 100);
  }, [oldPinValue]);

  const handleChangeNew = useCallback(async () => {
    if (pinValue.length !== 4) return;
    setBusy(true);
    setError(null);
    try {
      await setPin(pinValue, oldPinValue);
      setSuccess(true);
      setTimeout(reset, 1500);
    } catch (err) {
      setError((err as Error).message);
      setStep("change-old");
      setOldPinValue("");
      setPinValue("");
    } finally {
      setBusy(false);
    }
  }, [pinValue, oldPinValue, setPin, reset]);

  useEffect(() => {
    if (pinValue.length === 4 && !busy) {
      if (step === "setup") handleSetup();
      else if (step === "verify") handleVerify();
      else if (step === "change-new") handleChangeNew();
    }
  }, [pinValue, step, busy, handleSetup, handleVerify, handleChangeNew]);

  useEffect(() => {
    if (oldPinValue.length === 4 && step === "change-old" && !busy) {
      handleChangeOld();
    }
  }, [oldPinValue, step, busy, handleChangeOld]);

  const renderPin = (value: string, setter: (v: string) => void) => (
    <div className="flex gap-3 justify-center my-4">
      {[0, 1, 2, 3].map((i) => (
        <input
          key={i}
          ref={(el) => {
            inputRefs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          value={value[i] || ""}
          onChange={(e) => handleDigit(i, e.target.value, setter, value)}
          onKeyDown={(e) => handleKeyDown(i, e, value, setter)}
          className="w-12 h-14 text-center text-xl font-medium rounded-xl bg-[var(--color-bg-input)] border border-[var(--color-border)] text-white focus:border-[var(--color-noa)] focus:ring-2 focus:ring-[var(--color-noa)]/30 outline-none transition mono"
          autoComplete="off"
        />
      ))}
    </div>
  );

  return (
    <>
      <Section
        title="Galería privada"
        description="Imágenes ocultas detrás de un PIN de 4 dígitos. Solo se ven cuando desbloqueás la sesión."
      >
        <div className="flex items-start gap-3">
          <div className="size-10 rounded-xl bg-[var(--color-noa-soft)] flex items-center justify-center shrink-0">
            <EyeOff className="size-5 text-[var(--color-noa)]" />
          </div>
          <div className="flex-1 min-w-0">
            {loading ? (
              <Skeleton variant="rect" height={20} width={140} />
            ) : !hasPin ? (
              <p className="text-[13px] text-white/65">Aún no tenés PIN configurado.</p>
            ) : (
              <p className="text-[13px] text-white/65">
                Estado: <span className="text-white font-medium">{isUnlocked ? "Desbloqueada" : "Bloqueada"}</span>
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {!hasPin && step !== "setup" && (
            <Button
              variant="primary"
              size="md"
              leadingIcon={<KeyRound className="size-4" />}
              onClick={() => {
                setStep("setup");
                setPinValue("");
                setError(null);
                setTimeout(() => inputRefs.current[0]?.focus(), 100);
              }}
            >
              Configurar PIN
            </Button>
          )}

          {step === "setup" && (
            <div className="space-y-2">
              <p className="text-[12px] text-white/55 text-center">Creá un PIN de 4 dígitos</p>
              {renderPin(pinValue, setPinValue)}
              {error && <p className="text-[12px] text-[var(--color-danger)] text-center">{error}</p>}
              {success && (
                <div className="flex items-center justify-center gap-1.5 text-[12px] text-emerald-400">
                  <Check className="size-3.5" /> PIN configurado
                </div>
              )}
              {busy && (
                <div className="flex justify-center">
                  <Loader2 className="size-4 animate-spin text-[var(--color-noa)]" />
                </div>
              )}
              <button onClick={reset} className="block mx-auto text-[12px] text-white/55 hover:text-white">
                Cancelar
              </button>
            </div>
          )}

          {hasPin && step === "idle" && (
            <div className="flex flex-wrap gap-2">
              {isUnlocked ? (
                <Button variant="secondary" size="md" leadingIcon={<Lock className="size-4" />} onClick={lock}>
                  Bloquear
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon={<KeyRound className="size-4" />}
                  onClick={() => {
                    setStep("verify");
                    setPinValue("");
                    setError(null);
                    setTimeout(() => inputRefs.current[0]?.focus(), 100);
                  }}
                >
                  Desbloquear
                </Button>
              )}
              <Button
                variant="ghost"
                size="md"
                onClick={() => {
                  setStep("change-old");
                  setOldPinValue("");
                  setPinValue("");
                  setError(null);
                  setTimeout(() => inputRefs.current[0]?.focus(), 100);
                }}
              >
                Cambiar PIN
              </Button>
            </div>
          )}

          {step === "verify" && (
            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <p className="text-[12px] text-white/55 text-center">Ingresá tu PIN para desbloquear</p>
              {renderPin(pinValue, setPinValue)}
              {error && <p className="text-[12px] text-[var(--color-danger)] text-center">{error}</p>}
              {success && (
                <div className="flex items-center justify-center gap-1.5 text-[12px] text-emerald-400">
                  <Check className="size-3.5" /> Desbloqueada
                </div>
              )}
              {busy && (
                <div className="flex justify-center">
                  <Loader2 className="size-4 animate-spin text-[var(--color-noa)]" />
                </div>
              )}
              <button onClick={reset} className="block mx-auto text-[12px] text-white/55 hover:text-white">
                Cancelar
              </button>
            </div>
          )}

          {step === "change-old" && (
            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <p className="text-[12px] text-white/55 text-center">Ingresá tu PIN actual</p>
              {renderPin(oldPinValue, setOldPinValue)}
              {error && <p className="text-[12px] text-[var(--color-danger)] text-center">{error}</p>}
              <button onClick={reset} className="block mx-auto text-[12px] text-white/55 hover:text-white">
                Cancelar
              </button>
            </div>
          )}

          {step === "change-new" && (
            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <p className="text-[12px] text-white/55 text-center">Ingresá tu nuevo PIN</p>
              {renderPin(pinValue, setPinValue)}
              {error && <p className="text-[12px] text-[var(--color-danger)] text-center">{error}</p>}
              {success && (
                <div className="flex items-center justify-center gap-1.5 text-[12px] text-emerald-400">
                  <Check className="size-3.5" /> PIN actualizado
                </div>
              )}
              {busy && (
                <div className="flex justify-center">
                  <Loader2 className="size-4 animate-spin text-[var(--color-noa)]" />
                </div>
              )}
              <button onClick={reset} className="block mx-auto text-[12px] text-white/55 hover:text-white">
                Cancelar
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section title="Cómo funciona">
        <ul className="text-[13px] text-white/65 space-y-1.5 list-disc list-inside">
          <li>Tocá <strong className="text-white font-medium">ocultar</strong> en cualquier imagen de la galería para moverla al espacio privado.</li>
          <li>Una vez desbloqueada en esta sesión, aparece una pestaña <strong className="text-white font-medium">Privadas</strong> en la galería.</li>
          <li>La sesión se bloquea al cerrar la app o al tap <strong className="text-white font-medium">Bloquear</strong>.</li>
          <li>3 intentos fallidos = 30s bloqueo · 5 = 5min · 8 = 1h · 10+ = 24h.</li>
        </ul>
      </Section>
    </>
  );
}
