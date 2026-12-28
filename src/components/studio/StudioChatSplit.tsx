import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";

const MIN_WIDE_PX = 308;
const MIN_NARROW = 0.22;
const MAX = 0.75;
/** En móvil, por debajo de esto arrastrar el tirador oculta la conversación. */
const COLLAPSE_AT = 0.14;
const clampNarrow = (n: number) => Math.min(MAX, Math.max(MIN_NARROW, n));
const clampWide = (px: number, total: number) =>
  Math.min(Math.max(MIN_WIDE_PX, Math.round(total * MAX)), Math.max(MIN_WIDE_PX, Math.round(px)));

/**
 * Conversación y lienzo con tirador. Escritorio: lado a lado (ancho en px, mínimo 308 px
 * hasta 75 % sin saltos en pantallas ultrawide). Móvil: lienzo arriba, conversación abajo;
 * se puede dejar solo el lienzo (`collapsed`). Marcar y dibujar en móvil apartan la conversación
 * sin perder el tamaño elegido.
 */
export function StudioChatSplit({
  chat,
  canvas,
  focused,
  collapsed,
  roomy,
  onCollapsed,
}: {
  chat: ReactNode;
  canvas: ReactNode;
  /** Se está marcando o dibujando. */
  focused: boolean;
  collapsed: boolean;
  /** Lienzo vacío: en el teléfono la conversación ocupa todo, como en el prototipo. */
  roomy: boolean;
  onCollapsed: (collapsed: boolean) => void;
}) {
  const wide = useMediaQuery("(min-width: 768px)");
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  /** Lo que se eligió arrastrando: píxeles en escritorio, proporción en móvil. */
  const [chosen, setChosen] = useState<{ wide?: number; narrow?: number }>({});
  const defaultWidePx = Math.round(Math.min(384, Math.max(309, window.innerWidth / 4)) - 1);
  const widePx = chosen.wide ?? defaultWidePx;
  const narrowRatio = chosen.narrow ?? (roomy ? 1 : 0.45);
  const key = wide ? "wide" : "narrow";
  const hidden = collapsed || (focused && !wide);

  const resizeWide = (px: number, total: number) => {
    onCollapsed(false);
    setChosen((r) => ({ ...r, wide: clampWide(px, total) }));
  };

  const resizeNarrow = (value: number) => {
    if (value < COLLAPSE_AT) onCollapsed(true);
    else {
      onCollapsed(false);
      setChosen((r) => ({ ...r, narrow: clampNarrow(value) }));
    }
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging.current || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    if (wide) resizeWide(e.clientX - rect.left, rect.width);
    else resizeNarrow((rect.bottom - e.clientY) / rect.height);
  };

  const onKey = (e: KeyboardEvent) => {
    const grow = wide ? "ArrowRight" : "ArrowUp";
    const shrink = wide ? "ArrowLeft" : "ArrowDown";
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    if (wide) {
      const total = box.current?.getBoundingClientRect().width || window.innerWidth;
      resizeWide(collapsed ? MIN_WIDE_PX : widePx + (e.key === grow ? 48 : -48), total);
    } else {
      resizeNarrow(collapsed ? MIN_NARROW : narrowRatio + (e.key === grow ? 0.05 : -0.05));
    }
  };

  const ariaNow = hidden
    ? 0
    : wide
      ? Math.round((widePx / Math.max(1, window.innerWidth)) * 100)
      : Math.round(narrowRatio * 100);

  return (
    <div ref={box} className="relative flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="relative order-1 min-h-0 min-w-0 flex-1 overflow-hidden md:order-3">
        {canvas}
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-label="Tamaño de la conversación"
        aria-orientation={wide ? "vertical" : "horizontal"}
        aria-valuenow={ariaNow}
        aria-valuemin={0}
        aria-valuemax={100}
        onKeyDown={onKey}
        onDoubleClick={() => setChosen((r) => ({ ...r, [key]: undefined }))}
        onPointerDown={(e) => {
          e.preventDefault();
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={onMove}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        className={cn(
          "group relative z-10 order-2 flex shrink-0 select-none touch-none items-center justify-center bg-[#060607] outline-none transition-colors",
          "h-[21px] w-full cursor-row-resize border-t border-[#26262a] md:h-auto md:w-px md:cursor-col-resize md:border-0 md:bg-[#26262a] md:hover:bg-[var(--color-noa)]/60",
          // La línea mide 1 px; el área de agarre mide 17 px (sesgada hacia el lienzo para no chocar con el scroll).
          "md:before:content-[''] md:before:absolute md:before:inset-y-0 md:before:-left-1 md:before:-right-3",
          hidden && "hidden",
        )}
      >
        <span className="h-1 w-10 shrink-0 rounded-full bg-[#52525e] transition-opacity group-hover:bg-white/60 group-focus-visible:bg-[var(--color-noa)] md:h-12 md:w-1 md:opacity-45 md:group-hover:opacity-100 md:group-hover:bg-[var(--color-noa)] md:group-focus-visible:opacity-100" />
      </div>
      <div
        className={cn("nx-panel order-3 min-h-0 min-w-0 shrink-0 md:order-1", hidden && "hidden")}
        style={
          wide
            ? {
                width: chosen.wide ? `${chosen.wide}px` : "calc(clamp(309px, 25vw, 384px) - 1px)",
                minWidth: MIN_WIDE_PX,
                maxWidth: "75%",
              }
            : { height: narrowRatio === 1 ? "calc(100% - 21px)" : `${narrowRatio * 100}%`, minHeight: "min(200px, 65%)" }
        }
      >
        {chat}
      </div>
    </div>
  );
}
