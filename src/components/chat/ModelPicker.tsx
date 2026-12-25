import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { Popover } from "radix-ui";
import { Brain, ChevronDown, Gem, Zap, Layers } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ModelMode } from "@/lib/autoThinking";
import noaIcon from "@/assets/noa-icon.png";

/**
 * ModelPicker — selector de modelo del chat (NOA 4.4).
 *
 * 4 modos explícitos (sin Auto):
 *   - Estándar (default) → modelo por defecto del backend (hoy Gemini Helium) thinking=medium
 *   - Pro                → el mismo modelo por defecto, thinking=high, análisis profundo
 *   - Neon (19-nov-2026) → Gemini 4 Neon thinking=medium, razona a fondo y rápido
 *   - Carbon (S418)      → Gemini 4 Carbon thinking=medium, el tope de gama
 *   (Argon, S388, salió el 18-dic-2026: Google lo retiró el 15-dic y lo atendía Carbon.)
 *
 * Un solo selector por ancho de pantalla:
 *   - < md: en el encabezado (TopBar), panel centrado debajo del título.
 *   - ≥ md: compacto dentro del campo de escritura, panel centrado sobre su botón.
 */

interface ModeOption {
  mode: ModelMode;
  label: string;
  shortLabel: string | null;     // null = no se muestra sufijo en el pill (caso Estándar)
  description: string;
  /** Costo relativo entre los cuatro modos, no un precio. */
  cost: string;
  /** Estándar y Pro se recuerdan (ver useChat); Neon y Carbon valen sólo en la conversación. */
  scope: "Por defecto" | "Solo este chat";
  icon: React.ReactNode;
}

const OPTIONS: ModeOption[] = [
  {
    mode: "standard",
    label: "Estándar",
    shortLabel: null,
    description: "Rápido para el día a día",
    cost: "$",
    scope: "Por defecto",
    icon: <img src={noaIcon} alt="" aria-hidden="true" className="size-4 object-contain opacity-90" />,
  },
  {
    mode: "pro",
    label: "Pro",
    shortLabel: "Pro",
    description: "Análisis profundos",
    cost: "$+",
    scope: "Por defecto",
    icon: <Brain className="size-4 text-[var(--color-noa)]" />,
  },
  {
    // 19-nov-2026: Gemini 4 Neon (GA 18-nov), entre el default y Carbon: calidad cercana a Carbon,
    // más rápido. $3/$15 MTok: el doble que el default (Helium), más barato que Carbon.
    mode: "neon",
    label: "Neon",
    shortLabel: "Neon",
    description: "Gemini 4 · más preciso",
    cost: "$$",
    scope: "Solo este chat",
    icon: <Zap className="size-4 text-[var(--color-noa)]" />,
  },
  {
    // S418: Gemini 4 Carbon, el modelo más capaz de Google. $4/$20 MTok.
    mode: "carbon",
    label: "Carbon",
    shortLabel: "Carbon",
    description: "Gemini 4 · el más capaz, más caro",
    cost: "$$$",
    scope: "Solo este chat",
    icon: <Gem className="size-4 text-[var(--color-noa)]" />,
  },
];

interface ModelPickerProps {
  mode: ModelMode;
  onChange: (mode: ModelMode) => void;
  className?: string;
  /** "header": título del encabezado móvil. "composer": compacto, dentro del campo. */
  variant?: "header" | "composer";
}

export function ModelPicker({ mode, onChange, className, variant = "header" }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  // Posición del deslizador todavía sin aplicar. Mientras se arrastra NO se cambia el modo:
  // pasar por «Pro» camino a «Carbon» dejaría Pro guardado como modo por defecto.
  const [draft, setDraft] = useState<number | null>(null);
  const rangeRef = useRef<HTMLInputElement>(null);

  const selectedIndex = Math.max(0, OPTIONS.findIndex((o) => o.mode === mode));
  const current = OPTIONS[selectedIndex];
  const shownIndex = draft ?? selectedIndex;
  const shown = OPTIONS[shownIndex];
  const composer = variant === "composer";

  // Si cambia la conversación (atrás del navegador, atajos) o el ancho cruza `md` (este
  // selector queda oculto y el otro visible), se cierra SIN aplicar lo que estaba a medias.
  useEffect(() => {
    if (!open) return;
    const dismiss = () => {
      setDraft(null);
      setOpen(false);
    };
    const wide = window.matchMedia("(min-width: 48rem)");
    const routeEvents = ["hashchange", "popstate", "noa:navigate"];
    routeEvents.forEach((name) => window.addEventListener(name, dismiss));
    wide.addEventListener("change", dismiss);
    return () => {
      routeEvents.forEach((name) => window.removeEventListener(name, dismiss));
      wide.removeEventListener("change", dismiss);
    };
  }, [open]);

  const commit = (index: number) => {
    setDraft(null);
    const next = OPTIONS[index].mode;
    if (next !== mode) onChange(next);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && draft !== null) commit(draft);
    setOpen(next);
  };

  const handleRangeKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    commit(Number(e.currentTarget.value));
    setOpen(false);
  };

  return (
    <Popover.Root modal open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Modo: ${current.label}. Cambiar.`}
          // En el campo de escritorio el foco de teclado sí se tiene que ver.
          data-no-focus-ring={composer ? undefined : true}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full",
            "text-white hover:bg-white/[0.06] active:bg-white/[0.10]",
            "transition-colors duration-150 outline-none border-0",
            composer ? "h-10 px-2.5" : "px-3 py-1.5 min-h-[44px]",
            className,
          )}
        >
          {composer ? (
            <>
              <Layers className="size-3.5 text-[var(--color-text-subtle)]" aria-hidden />
              <span
                className={cn(
                  "text-[12px] font-semibold leading-none",
                  current.shortLabel ? "text-[var(--color-noa)]" : "text-[var(--color-text-body)]",
                )}
              >
                {current.label}
              </span>
              <ChevronDown className="size-3.5 text-white/40" />
            </>
          ) : (
            // 4.4: dos líneas en el encabezado móvil — nombre arriba, modo abajo.
            <span className="flex flex-col items-center gap-1">
              <span className="text-[12px] leading-none text-[var(--color-text-subtle)]">Noa</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    "text-[15px] font-medium leading-none",
                    current.shortLabel ? "text-[var(--color-noa)]" : "text-[var(--color-text)]",
                  )}
                >
                  {current.label}
                </span>
                <ChevronDown className="size-3.5 text-white/40" />
              </span>
            </span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          aria-label="Modelo de Noa"
          side={composer ? "top" : "bottom"}
          align="center"
          sideOffset={8}
          collisionPadding={10}
          // Escape descarta lo movido con las flechas; «Listo» o tocar fuera lo aplican.
          // Sin onBlur en el deslizador: aplicaría el modo intermedio al tocar otro.
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            setDraft(null);
            setOpen(false);
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            rangeRef.current?.focus({ preventScroll: true });
          }}
          className={cn(
            "z-50 w-[calc(100vw-20px)] max-w-[240px] rounded-[14px] px-2.5 pt-1.5 pb-2",
            "max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain",
            "bg-[var(--color-bg-overlay)] border border-[var(--color-border-hi)]",
            "shadow-[0_20px_60px_rgba(0,0,0,0.55)] outline-none",
          )}
        >
          <div className="flex items-center gap-1">
            <div className="flex-1 min-w-0 pl-1" aria-live="polite">
              <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight text-white/95">
                <span className="shrink-0">{shown.icon}</span>
                {shown.label}
              </p>
              <p className="mt-0.5 text-[11px] leading-tight text-white/55">
                {shown.scope} · Costo {shown.cost}
              </p>
              <p className="mt-0.5 text-[11px] leading-tight text-white/55">{shown.description}</p>
            </div>
            <Popover.Close className="min-h-[44px] min-w-[44px] shrink-0 rounded-[9px] text-[13px] font-semibold text-[var(--color-noa)] hover:bg-white/[0.06]">
              Listo
            </Popover.Close>
          </div>

          {/* El margen lateral deja el centro de la perilla sobre el centro de cada columna. */}
          <div className="relative mx-[calc(12.5%-9px)]">
            <input
              ref={rangeRef}
              type="range"
              min={0}
              max={OPTIONS.length - 1}
              step={1}
              value={shownIndex}
              aria-label="Modelo de Noa"
              aria-valuetext={`${shown.label}, ${shown.scope}, costo ${shown.cost}`}
              className="noa-model-range"
              style={{ "--level": `${(shownIndex * 100) / (OPTIONS.length - 1)}%` } as CSSProperties}
              onChange={(e) => setDraft(Number(e.target.value))}
              onPointerUp={(e) => commit(Number(e.currentTarget.value))}
              onPointerCancel={() => setDraft(null)}
              onKeyDown={handleRangeKeyDown}
            />
          </div>

          <div className="grid grid-cols-4">
            {OPTIONS.map((opt, i) => {
              const active = i === shownIndex;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${opt.label}. ${opt.scope}. Costo ${opt.cost}.`}
                  title={opt.description}
                  onClick={() => commit(i)}
                  className="flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-md hover:bg-white/[0.06]"
                >
                  <span
                    className={cn(
                      "text-[11.5px] leading-tight tracking-tight",
                      active ? "font-bold text-[var(--color-noa)]" : "text-white/70",
                    )}
                  >
                    {opt.label}
                  </span>
                  <span className="mono text-[10px] leading-none text-white/45">{opt.cost}</span>
                </button>
              );
            })}
          </div>

          {/* Alcance del cambio bajo cada par de modos. */}
          <div className="mt-1 grid grid-cols-2 gap-1.5 text-center text-[10px] leading-tight text-white/45" aria-hidden="true">
            <span className="border-t border-white/[0.12] pt-1">Por defecto</span>
            <span className="border-t border-white/[0.12] pt-1">Solo este chat</span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---------------------------------------------------------------------------
 * Puente hacia el campo de escritura.
 *
 * El modo vive en useChat (AppShell), que ya se lo entrega a TopBar. TopBar está
 * montado en todos los anchos (sólo se oculta por CSS), así que publica acá el
 * modo y su setter para que el selector de escritorio, dentro de ChatInput, use
 * exactamente el mismo estado.
 * ------------------------------------------------------------------------- */

interface Bridge {
  mode: ModelMode;
  onChange: (mode: ModelMode) => void;
}

let bridge: Bridge | null = null;
const listeners = new Set<() => void>();

function publish(next: Bridge | null) {
  bridge = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ModelModeBridge({ mode, onChange }: Bridge) {
  useLayoutEffect(() => {
    publish({ mode, onChange });
    return () => publish(null);
  }, [mode, onChange]);
  return null;
}

export function ComposerModelPicker({ className }: { className?: string }) {
  const state = useSyncExternalStore(subscribe, () => bridge);
  if (!state) return null;
  return <ModelPicker variant="composer" mode={state.mode} onChange={state.onChange} className={className} />;
}
