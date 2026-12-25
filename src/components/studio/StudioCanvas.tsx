import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ImagePlus, MapPin, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { boardSize, type StudioAsset, type StudioPoint } from "@/lib/noa44StudioTypes";

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.08;
const MAX_K = 8;
const TAP_SLOP = 7;
const DOUBLE_TAP_MS = 320;
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

/** Zoom manteniendo fijo el punto (px, py) de la pantalla. */
const zoomAt = (v: View, k: number, px: number, py: number): View => {
  const next = clampK(k);
  return { k: next, x: px - ((px - v.x) / v.k) * next, y: py - ((py - v.y) / v.k) * next };
};

export function StudioCanvas({
  assets,
  selection,
  points,
  markMode,
  onToggle,
  onRestoreSelection,
  onAddPoint,
  onEditPoint,
  onToggleMarkMode,
  onAddImages,
}: {
  assets: StudioAsset[];
  selection: string[];
  points: StudioPoint[];
  markMode: boolean;
  onToggle: (assetId: string) => void;
  onRestoreSelection: (selection: string[]) => void;
  onAddPoint: (assetId: string, x: number, y: number) => void;
  onEditPoint: (n: number) => void;
  onToggleMarkMode: () => void;
  onAddImages: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ startX: 0, startY: 0, moved: false, multi: false, asset: "" });
  const lastTap = useRef({ at: 0, x: 0, y: 0, asset: "", selection: [] as string[] });
  /** Mientras el usuario no mueva la cámara, se reencuadra al cambiar el tamaño o las piezas. */
  const autoFit = useRef(true);
  const assetsRef = useRef(assets);
  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);

  const fit = useCallback((only?: string) => {
    const el = viewport.current;
    const list = assetsRef.current.filter((a) => !only || a.id === only);
    if (!el || !list.length || !el.clientWidth || !el.clientHeight) return;
    const boxes = list.map((a) => ({ ...boardSize(a), x: a.x, y: a.y }));
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const width = Math.max(...boxes.map((b) => b.x + b.w)) - left;
    const height = Math.max(...boxes.map((b) => b.y + b.h)) - top;
    const pad = 32;
    const k = clampK(Math.min((el.clientWidth - pad * 2) / width, (el.clientHeight - pad * 2) / height));
    setView({
      k,
      x: (el.clientWidth - width * k) / 2 - left * k,
      y: (el.clientHeight - height * k) / 2 - top * k,
    });
  }, []);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!autoFit.current) return;
    const frame = requestAnimationFrame(() => fit());
    return () => cancelAnimationFrame(frame);
  }, [size, assets.length, fit]);

  // La rueda necesita un listener no pasivo para frenar el scroll/zoom de la página.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      autoFit.current = false;
      const rect = el.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setView((v) => zoomAt(v, v.k * Math.exp(-delta * 0.0015), e.clientX - rect.left, e.clientY - rect.top));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomButton = (factor: number) => {
    autoFit.current = false;
    setView((v) => zoomAt(v, v.k * factor, size.w / 2, size.h / 2));
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-nocanvas]") || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      gesture.current = {
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        multi: false,
        asset: target.closest<HTMLElement>("[data-asset]")?.dataset.asset ?? "",
      };
    } else {
      gesture.current.multi = true;
    }
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    // Ratón sin botón: se perdió el pointerup (p. ej. menú contextual).
    if (e.pointerType === "mouse" && e.buttons === 0) {
      pointers.current.delete(e.pointerId);
      return;
    }
    const next = { x: e.clientX, y: e.clientY };
    const g = gesture.current;
    const rect = e.currentTarget.getBoundingClientRect();

    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      const midBefore = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const mid = { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 };
      autoFit.current = false;
      setView((v) => {
        const panned = { ...v, x: v.x + mid.x - midBefore.x, y: v.y + mid.y - midBefore.y };
        return before > 0 ? zoomAt(panned, v.k * (after / before), mid.x - rect.left, mid.y - rect.top) : panned;
      });
    } else if (pointers.current.size === 1) {
      if (!g.moved && Math.hypot(next.x - g.startX, next.y - g.startY) < TAP_SLOP) return;
      g.moved = true;
      autoFit.current = false;
      setView((v) => ({ ...v, x: v.x + next.x - prev.x, y: v.y + next.y - prev.y }));
    }
    pointers.current.set(e.pointerId, next);
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size || g.moved || g.multi || e.type === "pointercancel") return;

    const marking = markMode || e.ctrlKey || e.metaKey;
    const now = e.timeStamp;
    const last = lastTap.current;
    // Dos marcas seguidas son dos puntos, no un zoom.
    const double =
      !marking && now - last.at < DOUBLE_TAP_MS && last.asset === g.asset && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 26;
    lastTap.current = { at: double || marking ? 0 : now, x: e.clientX, y: e.clientY, asset: g.asset, selection };

    if (double) {
      // El primer toque ya alternó la referencia: se repone la selección (y su orden @Imagen N).
      if (g.asset) onRestoreSelection(last.selection);
      autoFit.current = !g.asset;
      fit(g.asset || undefined);
      return;
    }
    if (!g.asset) return;
    if (!marking) {
      onToggle(g.asset);
      return;
    }
    const el = e.currentTarget.querySelector<HTMLElement>(`[data-asset="${CSS.escape(g.asset)}"]`);
    if (!el) return;
    const box = el.getBoundingClientRect();
    onAddPoint(g.asset, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  };

  return (
    <div className="relative size-full overflow-hidden bg-[var(--color-bg)]">
      <div
        ref={viewport}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
        // Ctrl+clic en Mac es "marcar", no menú contextual.
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Tablero del proyecto"
        role="group"
        className={cn(
          "absolute inset-0 touch-none select-none",
          markMode ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing",
        )}
        style={{
          backgroundImage: "radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {assets.map((a) => {
            const { w, h } = boardSize(a);
            const order = selection.indexOf(a.id);
            return (
              <div key={a.id} data-asset={a.id} className="absolute" style={{ left: a.x, top: a.y, width: w, height: h }}>
                <button
                  type="button"
                  // Toques y clics los resuelve el tablero; aquí solo entra el teclado.
                  onClick={(e) => {
                    if (e.detail !== 0) return;
                    if (markMode) onAddPoint(a.id, 0.5, 0.5);
                    else onToggle(a.id);
                  }}
                  aria-pressed={order >= 0}
                  aria-label={order >= 0 ? `${a.name}, @Imagen ${order + 1}` : a.name}
                  className="block size-full focus-visible:outline-2 focus-visible:outline-white"
                  style={order >= 0 ? { outline: `${3 / view.k}px solid var(--color-noa)` } : undefined}
                >
                  <img src={a.src} alt="" draggable={false} className="pointer-events-none size-full object-fill" />
                </button>
                {order >= 0 && (
                  <span
                    className="pointer-events-none absolute left-0 top-0 origin-top-left whitespace-nowrap rounded-br-lg bg-[var(--color-noa)] px-2 py-0.5 text-[11px] font-semibold text-black"
                    style={{ transform: `scale(${1 / view.k})` }}
                  >
                    @Imagen {order + 1}
                  </span>
                )}
                {points
                  .filter((p) => p.assetId === a.id)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-nocanvas
                      onClick={() => onEditPoint(p.n)}
                      aria-label={`Punto ${p.n}${p.note ? `: ${p.note}` : ""}. Editar`}
                      className="absolute flex size-7 items-center justify-center rounded-full border-2 border-white bg-black/80 text-[12px] font-bold text-[var(--color-noa)] shadow-lg"
                      style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                    >
                      {p.n}
                    </button>
                  ))}
              </div>
            );
          })}
        </div>
      </div>

      {!assets.length && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm text-white/55">El lienzo está vacío. Añade una imagen o describe lo que quieres crear.</p>
          <Button type="button" className="pointer-events-auto" leadingIcon={<ImagePlus className="size-4" />} onClick={onAddImages}>
            Añadir imagen
          </Button>
        </div>
      )}

      {markMode && (
        <p className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/75 px-3 py-1 text-[12px] text-white/90">
          Toca las zonas a cambiar · {points.length}/10
        </p>
      )}

      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 pointer-events-none">
        <Button
          type="button"
          size="sm"
          variant={markMode ? "primary" : "secondary"}
          aria-pressed={markMode}
          title="Marcar zonas (M)"
          leadingIcon={<MapPin className="size-4" />}
          onClick={onToggleMarkMode}
          className="pointer-events-auto"
        >
          {markMode ? "Listo" : "Marcar"}
        </Button>
        <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] p-0.5">
          <IconButton size="sm" label="Alejar" icon={<Minus className="size-4" />} onClick={() => zoomButton(1 / 1.25)} />
          <button
            type="button"
            onClick={() => {
              autoFit.current = true;
              fit();
            }}
            title="Ver todo"
            aria-label={`Zoom ${Math.round(view.k * 100)}%. Ver todo`}
            className="min-w-[52px] font-mono text-[12px] text-white/85"
          >
            {Math.round(view.k * 100)}%
          </button>
          <IconButton size="sm" label="Acercar" icon={<Plus className="size-4" />} onClick={() => zoomButton(1.25)} />
        </div>
      </div>
    </div>
  );
}
