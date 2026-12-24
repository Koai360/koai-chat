import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";

const MIN = 0.22;
const MAX = 0.75;
/** Por debajo de esto, arrastrar el tirador oculta la conversación. */
const COLLAPSE_AT = 0.14;
const clamp = (n: number) => Math.min(MAX, Math.max(MIN, n));

/**
 * Conversación y lienzo con tirador. Escritorio: lado a lado. Móvil: lienzo arriba,
 * conversación abajo; se puede dejar solo el lienzo. `hideChat` (modo Marcar en móvil)
 * aparta la conversación sin perder el tamaño elegido.
 */
export function StudioChatSplit({ chat, canvas, markMode }: { chat: ReactNode; canvas: ReactNode; markMode: boolean }) {
  const wide = useMediaQuery("(min-width: 768px)");
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [ratio, setRatio] = useState({ wide: 0.34, narrow: 0.45 });
  const [collapsed, setCollapsed] = useState(false);
  const key = wide ? "wide" : "narrow";
  const hidden = collapsed || (markMode && !wide);

  const resize = (value: number) => {
    if (value < COLLAPSE_AT) setCollapsed(true);
    else {
      setCollapsed(false);
      setRatio((r) => ({ ...r, [key]: clamp(value) }));
    }
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging.current || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    resize(wide ? (e.clientX - rect.left) / rect.width : (rect.bottom - e.clientY) / rect.height);
  };

  const onKey = (e: KeyboardEvent) => {
    const grow = wide ? "ArrowRight" : "ArrowUp";
    const shrink = wide ? "ArrowLeft" : "ArrowDown";
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    resize(collapsed ? MIN : ratio[key] + (e.key === grow ? 0.05 : -0.05));
  };

  return (
    <div ref={box} className="relative flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="relative order-1 min-h-0 min-w-0 flex-1 md:order-3">
        {canvas}
        {collapsed && !markMode && (
          <Button
            type="button"
            size="sm"
            className="absolute right-2 top-2"
            leadingIcon={<MessageSquare className="size-4" />}
            onClick={() => setCollapsed(false)}
          >
            Chat
          </Button>
        )}
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-label="Tamaño de la conversación"
        aria-orientation={wide ? "vertical" : "horizontal"}
        aria-valuenow={hidden ? 0 : Math.round(ratio[key] * 100)}
        aria-valuemin={0}
        aria-valuemax={MAX * 100}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={onMove}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        className={cn(
          "group order-2 flex shrink-0 touch-none items-center justify-center border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)]",
          "h-5 w-full cursor-row-resize border-t md:h-auto md:w-2.5 md:cursor-col-resize md:border-t-0 md:border-x",
          hidden && "hidden",
        )}
      >
        <span className="h-1 w-10 rounded-full bg-white/25 group-hover:bg-white/45 group-focus-visible:bg-[var(--color-noa)] md:h-10 md:w-1" />
      </div>
      <div
        className={cn("order-3 min-h-0 min-w-0 shrink-0 md:order-1", hidden && "hidden")}
        style={
          wide
            ? { width: `${ratio.wide * 100}%`, minWidth: 280 }
            : { height: `${ratio.narrow * 100}%`, minHeight: "min(200px, 65%)" }
        }
      >
        {chat}
      </div>
    </div>
  );
}
