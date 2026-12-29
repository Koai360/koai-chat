import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import { MAX_POINTS, type StudioAsset, type StudioNote, type StudioPoint } from "@/lib/noa44StudioTypes";
import { CORNERS, boundsOf, boxOf, overlaps, pieceSrc, resizeBox, versionOf, type Box, type Corner } from "./board";
import { TapBar, ToolsBar, ZoomBar, type CanvasTool } from "./CanvasBars";
import { penAlpha, penShape, type Pen } from "./pen";
import { shortcutBlocked } from "./shortcuts";

interface View {
  x: number;
  y: number;
  k: number;
}

/** Lo elegido en el tablero y las referencias del hilo. */
export interface Picks {
  picked: string[];
  selection: string[];
}

/** Gesto en curso: se dibuja aquí y se guarda UNA vez, al soltar. */
type Drag =
  | { kind: "move"; ids: string[]; dx: number; dy: number }
  | { kind: "resize"; id: string; box: Box }
  | { kind: "marquee"; box: Box }
  | { kind: "draw"; path: { x: number; y: number }[] };

const MIN_K = 0.08;
const MAX_K = 8;
const TOUCH_SLOP = 7;
const MOUSE_SLOP = 3;
const DOUBLE_TAP_MS = 320;
const GRID = 21;
/** Alto de la barra superior y alto de la tarjeta de «generando», en px de pantalla. */
const TOP_BAR = 60;
const BUSY_CARD = 290;
/** Por debajo de este alto, con el zoom apilado en el dock, la tarjeta necesita ese piso. */
const BUSY_NEEDS_ZOOM_FLOOR = 560;
/** Entre las barras debe caber al menos el botón; si no, la tarjeta no se dibuja y el chat ofrece recuperar. */
const BUSY_MIN_GAP = 34;
/** Alto que ocupa la etiqueta de una pieza encima de la imagen, en px de pantalla. */
const TAG = 49;
const CHECKERS = "conic-gradient(#353539 25%, #26262c 0 50%, #353539 0 75%, #26262c 0)";
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** Zoom manteniendo fijo el punto (px, py) de la pantalla. */
const zoomAt = (v: View, k: number, px: number, py: number): View => {
  const next = clampK(k);
  return { k: next, x: px - ((px - v.x) / v.k) * next, y: py - ((py - v.y) / v.k) * next };
};

const HANDLE: Record<Corner, string> = {
  nw: "left-0 top-0 cursor-nwse-resize",
  ne: "left-full top-0 cursor-nesw-resize",
  sw: "left-0 top-full cursor-nesw-resize",
  se: "left-full top-full cursor-nwse-resize",
};

export function StudioCanvas({
  assets,
  empty,
  picked,
  selection,
  points,
  credits,
  pen,
  penBar,
  tool,
  multi,
  top,
  history,
  action,
  onTool,
  onMulti,
  onTap,
  onPick,
  onRestore,
  onAddPoint,
  onEditPoint,
  onMove,
  onResize,
  onDraw,
  onOpenSheet,
  onNote,
  onEditNote,
  onAddImages,
  onDropFiles,
  onChat,
  busy,
  onBusyFits,
}: {
  /** Piezas visibles de la página abierta, del fondo al frente. */
  assets: StudioAsset[];
  /** La página no tiene ninguna pieza (ni oculta). */
  empty: boolean;
  picked: string[];
  selection: string[];
  points: StudioPoint[];
  /** Con qué se hizo cada pieza y a qué tamaño: segunda línea de su etiqueta. */
  credits: ReadonlyMap<string, { source: string; detail: string }>;
  pen: Pen;
  /** Barra del lápiz; recibe si no cabe en un renglón. */
  penBar: (compact: boolean) => ReactNode;
  tool: CanvasTool;
  /** Cada toque suma o quita, en vez de reemplazar. */
  multi: boolean;
  /** Reciben si el lienzo es angosto. */
  top: (compact: boolean) => ReactNode;
  history: ReactNode;
  action: (compact: boolean) => ReactNode;
  onTool: (tool: CanvasTool) => void;
  onMulti: () => void;
  /** `null`: el fondo. */
  onTap: (assetId: string | null, additive: boolean) => void;
  onPick: (assetIds: string[], additive: boolean) => void;
  onRestore: (picks: Picks) => void;
  onAddPoint: (assetId: string, x: number, y: number) => void;
  onEditPoint: (n: number) => void;
  onMove: (assetIds: string[], dx: number, dy: number) => void;
  onResize: (assetId: string, box: Box) => void;
  /** Un trazo del lápiz, en coordenadas del tablero, con el grosor y el zoom con que se dibujó. */
  onDraw: (path: { x: number; y: number }[], width: number, scale: number) => void;
  onOpenSheet: (assetId: string) => void;
  /** Con el centro de lo que se ve, en coordenadas del tablero. */
  onNote: (kind: StudioNote["kind"], at: { x: number; y: number }) => void;
  onEditNote: (assetId: string) => void;
  onAddImages: () => void;
  onDropFiles: (files: FileList) => void;
  onChat: () => void;
  /** La tarjeta de lo que se está generando: flota sobre el lienzo, fuera de sus gestos. */
  busy?: ReactNode;
  /** Si la tarjeta cabe entre las barras del lienzo. */
  onBusyFits: (fits: boolean) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropping, setDropping] = useState(false);
  /** Lo que ocupa el dock desde abajo. */
  const dock = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({
    startX: 0,
    startY: 0,
    moved: false,
    multi: false,
    asset: "",
    corner: "" as Corner | "",
    pan: false,
    draw: false,
    additive: false,
  });
  /** Recorrido del lápiz mientras se dibuja. */
  const stroke = useRef<{ x: number; y: number }[]>([]);
  const lastTap = useRef({ at: 0, x: 0, y: 0, asset: "", picks: { picked: [], selection: [] } as Picks });
  /** Punto que se empezó a tocar. */
  const pressedPoint = useRef("");
  /** Barra espaciadora: desplazar mientras se mantiene. */
  const space = useRef(false);
  /** Mientras el usuario no mueva la cámara, se reencuadra al cambiar el tamaño o las piezas. */
  const autoFit = useRef(true);
  /** Se encuadraba solo antes de dibujar: en el teléfono vuelve a hacerlo al dejar el lápiz. */
  const drawnFit = useRef(false);
  /** La persona movió la cámara: ese encuadre es suyo. */
  const ownView = useCallback(() => {
    autoFit.current = drawnFit.current = false;
  }, []);
  const coarse = useMediaQuery("(pointer: coarse)");
  const compact = size.w < 610;
  const touch = compact || coarse;
  /** Sin ancho para el zoom al lado de las herramientas (más grandes al tacto): sube a un tercer piso del dock. */
  const narrow = size.w < (coarse ? 900 : 760);
  /** Con poco alto (teclado o conversación grande) queda lo imprescindible. */
  const short = size.h < 300;

  const assetsRef = useRef(assets);
  const touchRef = useRef(touch);
  /** Alto extra del dock: la barra del lápiz en dos renglones. */
  const dockRef = useRef(0);
  useEffect(() => {
    assetsRef.current = assets;
    touchRef.current = touch;
    dockRef.current = compact && tool === "draw" ? 104 : 0;
  }, [assets, touch, compact, tool]);

  const fit = useCallback((only?: string) => {
    const el = viewport.current;
    const list = assetsRef.current.filter((a) => !only || a.id === only);
    if (!el || !list.length || !el.clientWidth || !el.clientHeight) return;
    const bounds = boundsOf(list.map(boxOf));
    // Aire para las barras flotantes, sin comerse un lienzo bajo.
    const [w, h] = [el.clientWidth, el.clientHeight];
    const above = Math.min(touchRef.current ? 176 : 168, h * 0.33);
    const below = Math.min(touchRef.current ? 128 : 137, h * 0.27) + Math.min(dockRef.current, h * 0.15);
    const side = 28;
    const k = clampK(Math.min((w - side * 2) / bounds.w, (h - above - below) / bounds.h));
    setView({
      k,
      x: (w - bounds.w * k) / 2 - bounds.x * k,
      y: above + (h - above - below - bounds.h * k) / 2 - bounds.y * k,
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

  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setDockHeight(el.parentElement!.clientHeight - el.offsetTop + 8));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // En el teléfono, dibujar cambia el alto libre del lienzo (barra del lápiz, conversación apartada).
  const drawing = tool === "draw";
  useEffect(() => {
    if (!drawing && drawnFit.current) {
      drawnFit.current = false;
      if (compact) autoFit.current = true;
    }
    if (!compact || !autoFit.current) return;
    const frame = requestAnimationFrame(() => fit());
    return () => cancelAnimationFrame(frame);
  }, [drawing, compact, fit]);

  // La rueda necesita un listener no pasivo para frenar el scroll/zoom de la página.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      ownView();
      const rect = el.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      if (e.shiftKey) setView((v) => ({ ...v, x: v.x - (delta || e.deltaX) }));
      else setView((v) => zoomAt(v, v.k * Math.exp(-delta * 0.0015), e.clientX - rect.left, e.clientY - rect.top));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ownView]);

  const zoomTo = (to: (k: number) => number) => {
    ownView();
    setView((v) => zoomAt(v, to(v.k), size.w / 2, size.h / 2));
  };
  const fitAll = () => {
    autoFit.current = true;
    fit();
  };
  const center = () => ({ x: (size.w / 2 - view.x) / view.k, y: (size.h / 2 - view.y) / view.k });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e) || e.ctrlKey || e.metaKey) return;
      if (e.key === " " && !(e.target as Element).closest?.("button:not([data-asset] > button), summary, a")) {
        e.preventDefault();
        space.current = true;
      } else if (e.key.toLowerCase() === "f") fitAll();
      else if (e.key === "+" || e.key === "=") zoomTo((k) => k * 1.25);
      else if (e.key === "-") zoomTo((k) => k / 1.25);
      else if (e.key.toLowerCase() === "t") onNote("text", center());
      else return;
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") space.current = false;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  const toWorld = (x: number, y: number, rect: DOMRect) => ({
    x: (x - rect.left - view.x) / view.k,
    y: (y - rect.top - view.y) / view.k,
  });

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-nocanvas]") || (e.pointerType === "mouse" && e.button > 1)) return;
    // El botón central desplaza; sin esto el navegador abre su desplazamiento automático.
    if (e.button === 1) e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      const draw = tool === "draw" && !space.current && e.button === 0;
      if (draw) stroke.current = [toWorld(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())];
      gesture.current = {
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        multi: false,
        asset: target.closest<HTMLElement>("[data-asset]")?.dataset.asset ?? "",
        corner: (target.closest<HTMLElement>("[data-corner]")?.dataset.corner ?? "") as Corner | "",
        pan: (tool !== "select" && !draw) || space.current || e.button === 1,
        draw,
        additive: multi || e.shiftKey,
      };
    } else {
      // Dos dedos son cámara: lo que se estuviera moviendo se queda donde estaba.
      gesture.current.multi = true;
      setDrag(null);
    }
  };

  /** Qué hace el arrastre que empezó en `g`, según dónde y con qué. `null`: mover la cámara. */
  const dragFrom = (g: typeof gesture.current, pointerType: string, x: number, y: number, free: boolean, rect: DOMRect): Drag | null => {
    if (g.pan) return null;
    if (g.draw) return { kind: "draw", path: [...stroke.current, toWorld(x, y, rect)] };
    const [dx, dy] = [(x - g.startX) / view.k, (y - g.startY) / view.k];
    const asset = assets.find((a) => a.id === g.asset);
    if (g.corner) return asset ? { kind: "resize", id: asset.id, box: resizeBox(boxOf(asset), g.corner, dx, dy, free) } : null;
    // Con el dedo solo se mueve lo ya elegido: el resto del tablero se desplaza.
    if (asset && (pointerType !== "touch" || picked.includes(asset.id)))
      return { kind: "move", ids: picked.includes(asset.id) ? picked : [asset.id], dx, dy };
    if (g.asset || pointerType === "touch") return null;
    const start = toWorld(g.startX, g.startY, rect);
    return {
      kind: "marquee",
      box: { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) },
    };
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    // Ratón sin botón: se perdió el pointerup (p. ej. menú contextual).
    if (e.pointerType === "mouse" && e.buttons === 0) {
      pointers.current.delete(e.pointerId);
      setDrag(null);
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
      ownView();
      setView((v) => {
        const panned = { ...v, x: v.x + mid.x - midBefore.x, y: v.y + mid.y - midBefore.y };
        return before > 0 ? zoomAt(panned, v.k * (after / before), mid.x - rect.left, mid.y - rect.top) : panned;
      });
    } else if (pointers.current.size === 1) {
      const slop = e.pointerType === "mouse" ? MOUSE_SLOP : TOUCH_SLOP;
      if (!g.moved && Math.hypot(next.x - g.startX, next.y - g.startY) < slop) return;
      g.moved = true;
      // El dedo que queda tras un pellizco sigue moviendo la cámara.
      const dragged = g.multi ? null : dragFrom(g, e.pointerType, next.x, next.y, e.shiftKey, rect);
      if (dragged?.kind === "draw") stroke.current = dragged.path;
      if (dragged) setDrag(dragged);
      else if (!g.corner) {
        ownView();
        setView((v) => ({ ...v, x: v.x + next.x - prev.x, y: v.y + next.y - prev.y }));
      }
    }
    pointers.current.set(e.pointerId, next);
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    const cancelled = e.type === "pointercancel";
    if (g.moved && !g.multi && !cancelled && !pointers.current.size) {
      const end = dragFrom(g, e.pointerType, e.clientX, e.clientY, e.shiftKey, e.currentTarget.getBoundingClientRect());
      setDrag(null);
      if (end?.kind === "move") onMove(end.ids, end.dx, end.dy);
      else if (end?.kind === "resize") onResize(end.id, end.box);
      else if (end?.kind === "draw") {
        // Escape a mitad del trazo lo cancela.
        if (tool !== "draw") return;
        // Quien dibuja sigue en el mismo encuadre.
        drawnFit.current ||= autoFit.current;
        autoFit.current = false;
        onDraw(end.path, pen.width / view.k, view.k);
      }
      else if (end) onPick(assets.filter((a) => overlaps(boxOf(a), end.box)).map((a) => a.id), g.additive);
      return;
    }
    setDrag(null);
    if (pointers.current.size || g.moved || g.multi || cancelled || g.corner) return;

    const marking = tool === "mark" || e.ctrlKey || e.metaKey;
    if (!marking && (g.pan || g.draw)) return;
    const now = e.timeStamp;
    const last = lastTap.current;
    // Dos marcas seguidas son dos puntos, no un zoom.
    const double =
      !marking && now - last.at < DOUBLE_TAP_MS && last.asset === g.asset && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 26;
    lastTap.current = { at: double || marking ? 0 : now, x: e.clientX, y: e.clientY, asset: g.asset, picks: { picked, selection } };

    if (double) {
      // El primer toque ya cambió lo elegido: se repone (con su orden @Imagen N).
      if (g.asset) onRestore(last.picks);
      if (assets.some((a) => a.id === g.asset && a.note)) {
        onEditNote(g.asset);
        return;
      }
      autoFit.current = !g.asset;
      fit(g.asset || undefined);
      return;
    }
    if (!marking) {
      // Un toque en el fondo con el dedo suele ser accidental: no suelta las referencias.
      if (g.asset || e.pointerType !== "touch") onTap(g.asset || null, g.additive);
      return;
    }
    if (!g.asset) return;
    const el = e.currentTarget.querySelector<HTMLElement>(`[data-asset="${CSS.escape(g.asset)}"]`);
    if (!el) return;
    const box = el.getBoundingClientRect();
    onAddPoint(g.asset, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  };

  /** Dónde se dibuja cada pieza ahora mismo, con el gesto en curso. */
  const shown = (a: StudioAsset): Box => {
    const box = boxOf(a);
    if (drag?.kind === "move" && drag.ids.includes(a.id)) return { ...box, x: box.x + drag.dx, y: box.y + drag.dy };
    return drag?.kind === "resize" && drag.id === a.id ? drag.box : box;
  };
  const chosen = assets.filter((a) => picked.includes(a.id));
  const chosenBounds = chosen.length ? boundsOf(chosen.map(boxOf)) : null;
  const anchor = chosenBounds && {
    x: view.x + (chosenBounds.x + chosenBounds.w / 2) * view.k,
    y: view.y + chosenBounds.y * view.k,
    visible:
      view.x + chosenBounds.x * view.k < size.w &&
      view.x + (chosenBounds.x + chosenBounds.w) * view.k > 0 &&
      view.y + chosenBounds.y * view.k < size.h &&
      view.y + (chosenBounds.y + chosenBounds.h) * view.k > 0,
  };

  // Centrada en el lienzo; si así chocara con las barras, en el hueco que dejan.
  const bars = Math.max(TOP_BAR, dockHeight);
  const busyArea = size.h - bars * 2 >= BUSY_CARD ? { top: bars, bottom: bars } : { top: TOP_BAR, bottom: dockHeight };
  // Sin medir todavía se da por hecho que cabe.
  const busyFits = !dockHeight || size.h - TOP_BAR - dockHeight >= BUSY_MIN_GAP;
  useEffect(() => onBusyFits(busyFits), [busyFits, onBusyFits]);

  const zoom = <ZoomBar zoom={view.k} onZoom={(k) => zoomTo(() => k)} onStep={(factor) => zoomTo((k) => k * factor)} onFit={fitAll} />;

  return (
    <div
      className={cn("relative size-full overflow-hidden bg-black", dropping && "outline-2 -outline-offset-2 outline-[var(--color-brand-cyan)]")}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        onDropFiles(e.dataTransfer.files);
      }}
    >
      <div
        ref={viewport}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={(e) => {
          if (pointers.current.delete(e.pointerId)) setDrag(null);
        }}
        // Ctrl+clic en Mac es "marcar", no menú contextual.
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Tablero del proyecto"
        role="group"
        data-tool={tool}
        className={cn(
          "absolute inset-0 touch-none select-none bg-[#0d0d10] max-md:bg-[#0a0b10]",
          tool === "mark" || tool === "draw" ? "cursor-crosshair" : tool === "hand" ? "cursor-grab active:cursor-grabbing" : "cursor-default",
        )}
        style={{
          backgroundImage: "radial-gradient(circle, #26262b 0.92px, transparent 1.13px)",
          backgroundSize: `${GRID}px ${GRID}px`,
          backgroundPosition: `${view.x % GRID}px ${view.y % GRID}px`,
        }}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {assets.map((a, i) => {
            const { x, y, w, h } = shown(a);
            // El damero es opaco: encima de otra pieza taparía lo que el PNG exportado sí deja ver.
            const checkered = !a.note && !a.sketch && !assets.slice(0, i).some((b) => overlaps(shown(a), shown(b)));
            const order = selection.indexOf(a.id);
            const isPicked = picked.includes(a.id);
            const wide = w * view.k;
            const credit = credits.get(a.id);
            // Dibujando, el recuadro del último trazo taparía lo que se raya.
            const outline = tool === "draw" && a.sketch ? "" : isPicked ? "#819cff" : order >= 0 ? "var(--color-noa)" : "";
            return (
              <div
                key={a.id}
                data-asset={a.id}
                className={cn("absolute", tool === "select" && "cursor-move")}
                style={{ left: x, top: y, width: w, height: h }}
              >
                {/* Las de los trazos taparían la foto rayada: solo la del elegido. El título abre la ficha con el ratón; con teclado está en «Ficha y versiones». */}
                {wide > 88 && !a.note && (!a.sketch || (isPicked && tool === "select")) && (
                  <span
                    aria-hidden
                    data-nocanvas
                    data-tag
                    onClick={() => onOpenSheet(a.id)}
                    className="group/tag absolute bottom-full left-0 flex origin-bottom-left cursor-pointer flex-col justify-end gap-[3px] overflow-hidden pb-[7px] text-[12px] leading-[1.25]"
                    style={{ transform: `scale(${1 / view.k})`, width: wide }}
                  >
                    <span className="flex min-w-0 items-center gap-[7px]">
                      <b
                        className={cn(
                          "shrink-0 rounded-[5px] px-[5px] py-[3px] text-[10px] font-bold tracking-[0.25px] tabular-nums",
                          isPicked ? "bg-[#d1ff03] text-[#141709]" : "bg-[#252731] text-[#c7d1f4]",
                        )}
                      >
                        V{String(versionOf(a)).padStart(2, "0")}
                      </b>
                      <strong className="min-w-0 flex-1 truncate font-semibold text-[#e5e5ed] underline-offset-2 group-hover/tag:text-white group-hover/tag:underline">
                        {a.name}
                      </strong>
                      {wide > 190 && (
                        <small className={cn("shrink-0 text-[10.5px] tracking-[0.08px] tabular-nums", isPicked ? "text-[#b5c2ff]" : "text-[#a7a9b4]")}>
                          {a.width} × {a.height}
                        </small>
                      )}
                    </span>
                    {wide > 120 && credit && (
                      <span className="flex min-w-0 items-center gap-[7px] text-[11.5px] text-[#a9acba] group-hover/tag:text-white">
                        <span className="min-w-0 truncate">{credit.source}</span>
                        <i className="size-[3px] shrink-0 rounded-full bg-[#636473]" />
                        <span className="min-w-0 truncate text-[#c2c6d9]">{credit.detail}</span>
                      </span>
                    )}
                  </span>
                )}
                <button
                  type="button"
                  // Toques y clics los resuelve el tablero; aquí solo entra el teclado.
                  onClick={(e) => {
                    if (e.detail !== 0) return;
                    if (tool === "mark") onAddPoint(a.id, 0.5, 0.5);
                    else onTap(a.id, multi || e.shiftKey);
                  }}
                  aria-pressed={isPicked || order >= 0}
                  aria-label={order >= 0 ? `${a.name}, @Imagen ${order + 1}` : a.name}
                  className="block size-full cursor-[inherit] focus-visible:outline-2 focus-visible:outline-white"
                  style={outline ? { outline: `${1.6 / view.k}px solid ${outline}` } : undefined}
                >
                  {/* Lo transparente se ve sobre un damero del mismo tamaño a cualquier zoom. */}
                  <img
                    src={pieceSrc(a)}
                    alt=""
                    draggable={false}
                    className="pointer-events-none size-full object-fill"
                    style={checkered ? { background: CHECKERS, backgroundSize: `${18 / view.k}px ${18 / view.k}px` } : undefined}
                  />
                </button>
                {/* Con una sola referencia el chat ya dice cuál es; con varias hace falta el número aquí. */}
                {order >= 0 && selection.length > 1 && (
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
                      onPointerDown={() => (pressedPoint.current = p.id)}
                      // El toque que crea el punto termina en un clic sobre él: ese no lo abre.
                      onClick={(e) => (e.detail === 0 || pressedPoint.current === p.id) && onEditPoint(p.n)}
                      aria-label={`Punto ${p.n}${p.note ? `: ${p.note}` : ""}. Editar`}
                      className="absolute flex size-7 items-center justify-center rounded-full bg-[var(--color-noa)] text-[12px] font-bold text-black shadow-[0_0_0_2px_#111,0_2px_9px_rgba(0,0,0,0.6)] hover:bg-white"
                      style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                    >
                      {p.n}
                    </button>
                  ))}
                {isPicked &&
                  picked.length === 1 &&
                  tool === "select" &&
                  CORNERS.map((corner) => (
                    <span
                      key={corner}
                      aria-hidden
                      data-corner={corner}
                      // Se ve chico pero se agarra con el dedo: el área alrededor también cuenta.
                      className={cn(
                        "absolute size-[9px] rounded-[2px] border border-[#819cff] bg-white before:absolute before:-inset-2 pointer-coarse:size-3.5 pointer-coarse:rounded-full pointer-coarse:before:-inset-4",
                        HANDLE[corner],
                      )}
                      style={{ transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                    />
                  ))}
              </div>
            );
          })}
          {drag?.kind === "draw" && tool === "draw" && (
            <svg aria-hidden data-stroke className="pointer-events-none absolute left-0 top-0 size-px overflow-visible">
              <StrokePreview pen={pen} path={drag.path} scale={view.k} />
            </svg>
          )}
          {drag?.kind === "marquee" && (
            <div
              data-marquee
              className="pointer-events-none absolute bg-[var(--color-brand-cyan)]/[0.13]"
              style={{
                left: drag.box.x,
                top: drag.box.y,
                width: drag.box.w,
                height: drag.box.h,
                outline: `${1 / view.k}px solid var(--color-brand-cyan)`,
              }}
            />
          )}
        </div>
      </div>

      {!assets.length && !busy && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="font-[family-name:var(--font-display)] text-[17px] font-semibold">{empty ? "Un lienzo en blanco" : "Todo está oculto"}</p>
          <p className="max-w-[300px] text-sm text-white/55">
            {empty ? "Arrastra imágenes o describe una idea." : "Muestra las piezas de esta página desde Capas."}
          </p>
          {empty && !short && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              className="pointer-events-auto"
              leadingIcon={<ImagePlus className="size-4" />}
              onClick={onAddImages}
            >
              Añadir imágenes
            </Button>
          )}
        </div>
      )}

      {busy && busyFits && (
        <div className="nx-canvas-busy" style={busyArea}>
          {busy}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-1.5 md:inset-x-3.5 md:top-3.5">
        {top(compact)}
        {history}
      </div>

      {/* Generando se apartan las acciones de la pieza: caerían encima de la tarjeta. */}
      {anchor?.visible && !drag && tool === "select" && !short && !busy && (
        <ActionDock x={anchor.x} y={anchor.y} width={size.w} height={size.h} above={chosen.some((a) => !a.note) ? TAG + 11 : 30} below={touch ? 128 : 135}>
          {action(size.w < 610)}
        </ActionDock>
      )}

      {/* Dock de dos pisos: arriba qué se hace con las piezas, abajo las herramientas. */}
      <div
        ref={dock}
        className={cn(
          "pointer-events-none absolute inset-x-2 flex flex-col items-center",
          compact ? "bottom-2.5 gap-[18px]" : "bottom-5 gap-[13px]",
          short && "bottom-2",
        )}
      >
        {/* Con el lápiz su barra ocupa ese piso; el pellizco y la rueda siguen acercando. */}
        {/* Generando con poco alto, su piso es para la tarjeta. */}
        {narrow && !short && tool !== "draw" && !(busy && size.h < BUSY_NEEDS_ZOOM_FLOOR) && <div className="self-end">{zoom}</div>}
        {tool === "mark" && (
          <p role="status" className="rounded-full bg-[var(--color-bg-elevated)]/95 px-3 py-1 text-[12px] text-white/90">
            {`Toca las zonas a cambiar · ${points.length}/${MAX_POINTS}`}
          </p>
        )}
        {tool === "draw" && penBar(size.w < (coarse ? 900 : 780))}
        {/* Lo mismo, con la barra del lápiz abierta: se sale del modo desde las herramientas. */}
        {!(busy && tool === "draw" && !short && size.h < BUSY_NEEDS_ZOOM_FLOOR) && (
          <TapBar tool={tool} multi={multi} onTool={onTool} onMulti={onMulti} onChat={onChat} />
        )}
        {!short && (
          <ToolsBar
            tool={tool}
            compact={compact}
            onTool={onTool}
            onNote={(kind) => onNote(kind, center())}
            onAddImages={onAddImages}
            onCreate={onChat}
          />
        )}
      </div>
      {!short && !narrow && <div className="pointer-events-none absolute bottom-[22px] right-4">{zoom}</div>}
    </div>
  );
}

/** El trazo mientras se dibuja, igual a como va a quedar. */
function StrokePreview({ pen, path, scale }: { pen: Pen; path: { x: number; y: number }[]; scale: number }) {
  const { d, solid } = penShape(pen.mode, path, pen.width / scale);
  return (
    <path
      d={d}
      fill={solid ? pen.color : "none"}
      stroke={pen.color}
      strokeWidth={pen.width / scale}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={penAlpha(pen.mode)}
    />
  );
}

/** Coloca las acciones encima de lo elegido, sin salirse del lienzo ni tapar las otras barras. */
function ActionDock({
  x,
  y,
  width,
  height,
  above,
  below,
  children,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Separación con la pieza: deja a la vista su etiqueta. */
  above: number;
  below: number;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState({ w: 0, h: 44 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setOwn({ w: el.offsetWidth, h: el.offsetHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={box}
      data-actions
      className="absolute w-max"
      style={{
        maxWidth: width - 16,
        left: clamp(x - own.w / 2, 8, Math.max(8, width - own.w - 8)),
        top: clamp(y - own.h - above, 62, Math.max(62, height - own.h - below)),
        visibility: own.w ? undefined : "hidden",
      }}
    >
      {children}
    </div>
  );
}
