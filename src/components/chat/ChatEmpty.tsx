import { useMemo } from "react";
import { BadgeDollarSign, ChartColumn, ChevronDown, Image as ImageIcon, Package, Sun } from "lucide-react";
import { NoaAnimatedLogo, type NoaLogoState } from "@/components/brand/NoaAnimatedLogo";
import type { PanelData } from "@/lib/api";

interface ChatEmptyProps {
  userName?: string;
  /** Lo que está pasando en el campo de escritura: acelera la luz del logotipo. */
  logoState?: NoaLogoState;
  /** Resumen real del día; null mientras no cargó. */
  day?: PanelData | null;
  /** Asuntos en la Bandeja; null mientras no se sabe. */
  inboxCount?: number | null;
  onOpenDay?: () => void;
}

/**
 * Devuelve la hora local en zona horaria Miami (ET).
 * Robusto a navegadores con tz distinta — usa Intl.DateTimeFormat.
 */
function getMiamiHour(): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hour12: false,
    }).formatToParts(new Date());
    const hourPart = parts.find((p) => p.type === "hour");
    return hourPart ? Number(hourPart.value) : new Date().getHours();
  } catch {
    return new Date().getHours();
  }
}

/**
 * Bucket por hora (Miami):
 *   madrugada → 0-4
 *   mañana    → 5-11
 *   tarde     → 12-18
 *   noche     → 19-23
 */
type DayPart = "madrugada" | "mañana" | "tarde" | "noche";
function getDayPart(h: number): DayPart {
  if (h >= 5 && h < 12) return "mañana";
  if (h >= 12 && h < 19) return "tarde";
  if (h >= 19 && h < 24) return "noche";
  return "madrugada";
}

const TIME_GREETINGS: Record<DayPart, string[]> = {
  madrugada: [
    "Aún despierto, {name}",
    "Madrugando, {name}",
    "Hora tranquila, {name}",
    "{name}, acá estoy",
  ],
  mañana: [
    "Buenos días, {name}",
    "Buen día, {name}",
    "Arrancamos, {name}",
    "{name}, ¿cómo amaneciste?",
    "Listo para el día, {name}",
  ],
  tarde: [
    "Buenas tardes, {name}",
    "¿Cómo va la tarde, {name}?",
    "{name}, ¿qué necesitás?",
    "Acá seguimos, {name}",
    "{name}, ¿en qué te ayudo?",
  ],
  noche: [
    "Buenas noches, {name}",
    "{name}, ¿cerramos el día?",
    "Última hora del día, {name}",
    "Acá estoy, {name}",
    "{name}, cuéntame qué pasa",
  ],
};

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Resumen en una línea con lo que el servidor haya dado; sin dato no se inventa una cifra. */
function daySummary(day: PanelData | null | undefined): string | null {
  if (!day) return null;
  const parts: string[] = [];
  if (day.operations) {
    const n = day.operations.activos;
    parts.push(`${n} ${n === 1 ? "pedido" : "pedidos"} en producción`);
  }
  if (day.bandeja.count !== null) parts.push(`${day.bandeja.count} en bandeja`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Tarjeta de móvil: primero lo que espera Kira, después el resumen general. */
function dayCardLabel(day: PanelData | null | undefined): string {
  if (!day) return "Resumen de hoy";
  const { count, quote, pedido, nuevo } = day.bandeja;
  if (count) {
    const parts = [
      quote ? `${quote} con cotización` : null,
      pedido ? `${pedido} con pedido` : null,
      nuevo ? `${nuevo} sin cotizar` : null,
    ].filter(Boolean);
    return ["Kira necesita ayuda", ...parts].join(" · ");
  }
  return daySummary(day) ?? "Resumen de hoy";
}

/**
 * ChatEmpty — inicio del chat (4.4): logotipo vivo, saludo y pendientes.
 *
 * El saludo rota según la hora de Miami; se elige una vez por montaje para que no cambie
 * mientras se escribe. En móvil el resumen del día es una tarjeta que abre «Hoy en KOAI».
 */
export function ChatEmpty({ userName = "Jesús", logoState = "idle", day, inboxCount, onOpenDay }: ChatEmptyProps) {
  const [before, after] = useMemo(
    () => pick(TIME_GREETINGS[getDayPart(getMiamiHour())]).split("{name}"),
    [],
  );

  const today = new Date().toLocaleDateString("es-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/New_York",
  });

  const pending = inboxCount ?? day?.bandeja.count ?? null;

  return (
    <div className="flex flex-col items-center justify-center min-h-full px-[22px] pt-6 pb-8 md:px-6 md:py-4">
      <div className="flex flex-col items-center text-center w-full max-w-[746px] mx-auto">
        <div className="noa-orbit">
          <NoaAnimatedLogo variant="hero" state={logoState} />
        </div>

        <p className="md:hidden mono text-[10.5px] uppercase tracking-[0.2em] text-[var(--color-text-subtle)] mt-3.5 mb-2.5">
          {today}
        </p>

        <h1
          className="display font-bold text-[var(--color-text)] leading-[1.15] tracking-[-0.035em] text-balance"
          style={{ fontSize: "clamp(1.8rem, 5vw, 2.5rem)" }}
        >
          {before}
          <span style={{ color: "var(--color-noa)" }}>{userName}</span>
          {after}
          {!after.endsWith("?") && <span className="md:hidden">.</span>}
        </h1>

        <p className="hidden md:block text-[19px] tracking-[-0.01em] text-[var(--color-text-muted)] mt-2">
          ¿En qué trabajamos hoy?
        </p>
        <p className="md:hidden text-[15px] text-[var(--color-text-muted)] mt-3">
          {pending
            ? `Tienes ${pending} ${pending === 1 ? "asunto pendiente" : "asuntos pendientes"}.`
            : pending === 0
              ? "La bandeja está al día. ¿En qué trabajamos hoy?"
              : "¿En qué trabajamos hoy?"}
        </p>

        {onOpenDay && (
          <button
            type="button"
            onClick={onOpenDay}
            aria-haspopup="dialog"
            className="md:hidden mt-6 w-full max-w-[420px] min-h-[52px] flex items-center gap-3 rounded-xl border border-[#1a1c23] bg-[#0c0d12] px-3.5 py-2.5 text-left text-[14.5px] leading-snug text-[var(--color-text)] active:bg-[var(--color-hi)] transition-colors"
          >
            <Sun className="size-[18px] shrink-0 text-[#53ddfa]" aria-hidden />
            <span className="flex-1 min-w-0">{dayCardLabel(day)}</span>
            <ChevronDown className="size-4 shrink-0 text-[var(--color-text-subtle)]" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** Los atajos escriben la pregunta en el campo; no la envían. */
const QUICK_ACTIONS = [
  { label: "Pedidos", icon: Package, color: "#50bfff", prompt: "¿Qué pedidos tenemos hoy en producción?" },
  { label: "Cobranza", icon: ChartColumn, color: "#68d6b4", prompt: "¿Qué facturas necesitan seguimiento hoy?" },
  { label: "Creación de imágenes", icon: ImageIcon, color: "#86a6ff", prompt: null },
  { label: "Cotizar", icon: BadgeDollarSign, color: "#b6d94f", prompt: "Quiero preparar una cotización para " },
] as const;

/** HomeActions — atajos y resumen del día, debajo del campo de escritura (sólo escritorio). */
export function HomeActions({
  day,
  onPrompt,
  onImages,
  onOpenDay,
}: {
  day?: PanelData | null;
  onPrompt: (text: string) => void;
  onImages: () => void;
  onOpenDay: () => void;
}) {
  const summary = daySummary(day);
  return (
    <div className="hidden md:flex flex-col items-center gap-8 px-6 pt-2 [@media(max-height:700px)]:gap-3">
      <div className="flex flex-wrap items-center justify-center gap-2.5" role="group" aria-label="Atajos">
        {QUICK_ACTIONS.map(({ label, icon: Icon, color, prompt }) => (
          <button
            key={label}
            type="button"
            onClick={() => (prompt === null ? onImages() : onPrompt(prompt))}
            className="flex items-center gap-2.5 min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] rounded-full border border-[#202023] bg-[#0b0b0d] px-4 text-[14px] text-[var(--color-text)] hover:bg-[var(--color-hi)] hover:border-[var(--color-border-hi)] transition-colors"
          >
            <Icon className="size-[17px]" style={{ color }} strokeWidth={1.9} aria-hidden />
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onOpenDay}
        className="group flex items-center gap-3 rounded-full py-1 pl-1 pr-4 text-[14px] text-[var(--color-text-muted)] hover:bg-white/[0.04] transition-colors"
      >
        <span className="size-[34px] rounded-full bg-[#101b33] flex items-center justify-center text-[var(--color-accent)] group-hover:bg-[#16264a] transition-colors">
          <Sun className="size-[17px]" strokeWidth={2} aria-hidden />
        </span>
        <b className="font-semibold text-[var(--color-text)]">Resumen de hoy</b>
        <span className="border-l border-[var(--color-border-hi)] pl-3">
          {summary ?? "Bandeja, pedidos y cobranza"}
        </span>
      </button>
    </div>
  );
}
