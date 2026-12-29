import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CircleAlert, MessageSquare, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  TOPAZ_MODELS,
  toolProblem,
  topazSizes,
  type StudioAsset,
  type StudioTool,
  type StudioZone,
  type ToolChoice,
  type TopazModel,
} from "@/lib/noa44StudioTypes";
import { FIELD, LABEL } from "./fieldStyles";
import { MAX_PIXELS, adjustPixels, cutBackground, loadPixels, render, surface, type Loaded, type Rendered } from "./pixels";
import { StudioDialog } from "./StudioDialog";

export type ImageTask = "adjust" | "scale" | "cut" | "crop" | "vector";

const RATIOS = { free: "Libre", "1:1": "1:1", "4:5": "4:5", "9:16": "9:16", "16:9": "16:9", "1.91:1": "1.91:1" } as const;
type Ratio = keyof typeof RATIOS;

interface TaskInfo {
  title: string;
  save: string;
  done: string;
  hint: string;
  /** Instrucción que queda lista en el chat; `tag` es el `@Imagen N` de la pieza. */
  ask?: { label: string; write: (tag: string) => string };
  /** Lo mismo con un proveedor externo: se cobra. */
  ai?: { tool: StudioTool; tab: string; run: string; hint: string };
}

const TASKS: Record<ImageTask, TaskInfo> = {
  adjust: {
    title: "Editar imagen",
    save: "Guardar copia",
    done: "Ajuste",
    ask: { label: "Describir otro cambio", write: (tag) => `Edita ${tag}: ` },
    hint: "Se guarda como una versión nueva. La original no cambia.",
  },
  scale: {
    title: "Ampliar imagen",
    save: "Ampliar copia",
    done: "Ampliación",
    hint: "Remuestreo en este navegador: aumenta los píxeles sin inventar detalle. Revisa el resultado al 100 % antes de imprimir.",
    ai: {
      tool: "upscale_topaz",
      tab: "Topaz AI",
      run: "Ampliar con Topaz AI (se cobra)",
      hint: "Reconstruye detalle al ampliar. Compara con la original antes de imprimir.",
    },
  },
  cut: {
    title: "Quitar fondo",
    save: "Guardar copia",
    done: "Sin fondo",
    hint: "Para fondos lisos. Toca un color de la vista previa para quitar solo esa zona conectada. El damero indica transparencia.",
    ai: {
      tool: "remove_bg",
      tab: "Recraft IA",
      run: "Quitar fondo IA · Recraft (se cobra)",
      hint: "Separa el producto aunque el fondo tenga sombras o textura, y lo entrega en PNG transparente.",
    },
  },
  crop: {
    title: "Recortar imagen",
    save: "Guardar copia",
    done: "Recorte",
    ask: { label: "Preparar reencuadre con NOA", write: (tag) => `Reencuadra ${tag} y extiende el fondo si hace falta.` },
    hint: "Se guarda como una versión nueva. La original no cambia.",
  },
  vector: {
    title: "Vectorizar a SVG",
    save: "",
    done: "",
    hint: "",
    ai: {
      tool: "vectorize_svg",
      tab: "Recraft IA",
      run: "Vectorizar a SVG con Recraft (se cobra)",
      hint: "Traza la imagen como vector y la entrega en un SVG real, para escalarla sin perder nitidez. Funciona mejor con logos, íconos y gráficos de colores planos.",
    },
  },
};

/** Opción de un grupo: 40 px o más para el dedo. */
const CHOICE = "min-h-[42px] min-w-0 rounded-[10px] border px-3 py-2 text-left text-[13px] leading-tight transition-colors";
const CHOICE_ON = "border-[#d1ff03]/70 bg-[#d1ff03]/[0.07] text-white";
const CHOICE_OFF = "border-[#303036] bg-[#17171a] text-white/80 hover:border-[#46464f]";

const CHECKS = "repeating-conic-gradient(#26262c 0 25%, #353539 0 50%) 0 0 / 18px 18px";

/**
 * Ampliación, fondo, recorte y ajustes, locales y sin costo. Ampliar, quitar el fondo y vectorizar tienen además su
 * versión con IA, que se cobra: va aparte, dice qué se pide y sólo sale con su propio botón.
 */
export function ImageToolDialog({
  zone,
  asset,
  task,
  startAi = false,
  waiting,
  onRun,
  onSave,
  onAsk,
  onClose,
}: {
  zone: StudioZone;
  asset: StudioAsset;
  task: ImageTask;
  /** Abre en la versión con IA. */
  startAi?: boolean;
  /** Por qué no se puede pedir nada que se cobre ahora mismo. */
  waiting: string | null;
  /** Confirmó la herramienta con IA; `size` es la medida real de la imagen. */
  onRun: (choice: ToolChoice, size: { width: number; height: number }) => void;
  onSave: (image: Rendered, operation: string) => void;
  onAsk: (instruction: (tag: string) => string) => void;
  onClose: () => void;
}) {
  const info = TASKS[task];
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [adjust, setAdjust] = useState({ bright: 100, contrast: 100, saturation: 100 });
  const [tolerance, setTolerance] = useState(48);
  const [seed, setSeed] = useState<{ x: number; y: number } | null>(null);
  const [crop, setCrop] = useState({ ratio: "free" as Ratio, w: 90, h: 90, x: 50, y: 50 });
  const [target, setTarget] = useState("");
  const [ai, setAi] = useState(startAi || task === "vector");
  const [model, setModel] = useState<TopazModel>(TOPAZ_MODELS[0].id);
  const [grow, setGrow] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    let current = true;
    loadPixels(asset).then(
      (image) => current && setLoaded(image),
      (err: Error) => current && setError(err.message),
    );
    return () => {
      current = false;
      alive.current = false;
    };
  }, [asset]);

  const width = loaded?.width ?? asset.width;
  const height = loaded?.height ?? asset.height;

  const box = (() => {
    let w = (width * crop.w) / 100;
    let h = (height * crop.h) / 100;
    if (crop.ratio !== "free") {
      const [rw, rh] = crop.ratio.split(":").map(Number);
      w = Math.min(w, (height * rw) / rh);
      h = (w * rh) / rw;
    }
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    return { x: Math.round(((width - w) * crop.x) / 100), y: Math.round(((height - h) * crop.y) / 100), w, h };
  })();

  const long = Math.max(width, height);
  const sizes = [
    ["2×", 2],
    ["4×", 4],
    ["2K", 2048 / long],
    ["4K", 4096 / long],
  ].flatMap(([label, k]) => {
    const w = Math.round(width * Number(k));
    const h = Math.round(height * Number(k));
    return Number(k) > 1 && w * h <= MAX_PIXELS ? [{ label: `${label} · ${w} × ${h} px`, w, h }] : [];
  });
  const size = sizes.find((s) => String(s.w) === target) ?? sizes[0];

  const measured = { ...asset, width, height };
  const problem = info.ai ? (toolProblem(zone, measured, info.ai.tool) ?? waiting) : null;
  const growths = task === "scale" ? topazSizes(measured) : [];
  const growth = growths.find((s) => s.label === grow) ?? growths[0];
  const run = () => {
    if (!info.ai || problem || !loaded) return;
    onRun({ tool: info.ai.tool, ...(task === "scale" && { model, size: { width: growth.width, height: growth.height } }) }, { width, height });
  };

  /** Dibuja la herramienta a la escala del lienzo que reciba. Devuelve la parte borrada (0..1). */
  const paint = (canvas: HTMLCanvasElement, g: CanvasRenderingContext2D, from: Loaded): number => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(from.image, 0, 0, canvas.width, canvas.height);
    if (ai || (task !== "adjust" && task !== "cut")) return 0;
    const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
    let removed = 0;
    if (task === "adjust") adjustPixels(pixels.data, adjust);
    else {
      const at = seed && Math.floor(seed.y * canvas.height) * canvas.width + Math.floor(seed.x * canvas.width);
      removed = cutBackground(pixels.data, canvas.width, canvas.height, tolerance, at) / (canvas.width * canvas.height);
    }
    g.putImageData(pixels, 0, 0);
    return removed;
  };

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !loaded) return;
    const scale = Math.min(1, 800 / Math.max(loaded.width, loaded.height));
    canvas.width = Math.max(1, Math.round(loaded.width * scale));
    canvas.height = Math.max(1, Math.round(loaded.height * scale));
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    paint(canvas, g, loaded);
    if (task !== "crop") return;
    const kx = canvas.width / loaded.width;
    const ky = canvas.height / loaded.height;
    g.fillStyle = "rgba(0,0,0,.66)";
    g.beginPath();
    g.rect(0, 0, canvas.width, canvas.height);
    g.rect(box.x * kx, box.y * ky, box.w * kx, box.h * ky);
    g.fill("evenodd");
    g.strokeStyle = "#d1ff03";
    g.lineWidth = 2;
    g.strokeRect(box.x * kx, box.y * ky, box.w * kx, box.h * ky);
  });

  const save = async () => {
    if (!loaded) return;
    setSaving(true);
    setError("");
    try {
      // Que el botón muestre «guardando» antes de un trabajo que ocupa el hilo.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const output = task === "crop" ? box : task === "scale" && size ? size : { w: width, h: height };
      const [canvas, g] = surface(output.w, output.h);
      if (task === "crop") g.drawImage(loaded.image, box.x, box.y, box.w, box.h, 0, 0, canvas.width, canvas.height);
      else if (paint(canvas, g, loaded) > 0.997)
        throw new Error("Se borraría toda la imagen. Baja la tolerancia o toca el color del fondo.");
      const image = await render(canvas, loaded, task === "cut");
      // Se cerró mientras se preparaba: no se añade nada.
      if (alive.current) onSave(image, task === "scale" ? `${info.done} ${image.width} px` : info.done);
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : "No se pudo guardar la copia.");
      setSaving(false);
    }
  };

  const pick = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const at = (n: number) => Math.min(0.9999, Math.max(0, n));
    const x = at((e.clientX - rect.left) / rect.width);
    const y = at((e.clientY - rect.top) / rect.height);
    if (task === "cut" && !ai) setSeed({ x, y });
    else if (task === "crop" && (e.type === "pointerdown" || e.buttons)) {
      // Centra el recorte donde se toca o arrastra.
      const place = (n: number, full: number, part: number) => (full > part ? at((n * full - part / 2) / (full - part)) * 100 : 50);
      setCrop((c) => ({ ...c, x: place(x, width, box.w), y: place(y, height, box.h) }));
    }
  };

  const slider = (label: string, value: number, min: number, max: number, set: (n: number) => void) => (
    <label className={LABEL}>
      <span className="flex justify-between">
        {label} <span className="tabular-nums text-white/45">{Math.round(value)}</span>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => set(Number(e.target.value))} className="accent-[var(--color-noa)]" />
    </label>
  );

  const blocked = task === "scale" && !sizes.length;

  return (
    <StudioDialog
      title={info.title}
      onClose={onClose}
      footer={
        ai && info.ai ? (
          <Button type="button" variant="primary" leadingIcon={<Sparkles className="size-4" />} disabled={!loaded || problem !== null} onClick={run}>
            {info.ai.run}
          </Button>
        ) : (
          <>
            {info.ask && (
              <Button type="button" leadingIcon={<MessageSquare className="size-4" />} onClick={() => onAsk(info.ask!.write)}>
                {info.ask.label}
              </Button>
            )}
            <Button type="button" variant="primary" loading={saving} disabled={!loaded || blocked} onClick={() => void save()}>
              {info.save}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3">
        {info.ai && info.save && (
          <div role="tablist" aria-label="Cómo hacerlo" className="grid grid-cols-2 gap-1 rounded-[12px] border border-[#25252b] bg-[#111114] p-1">
            {([[false, "En este dispositivo", "Gratis"], [true, info.ai.tab, "Se cobra"]] as const).map(([value, label, cost]) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={ai === value}
                onClick={() => setAi(value)}
                className={cn(
                  "min-h-[42px] rounded-[9px] px-2 text-[13px] leading-tight transition-colors",
                  ai === value ? "bg-[#303036] font-medium text-white" : "text-white/60 hover:text-white",
                )}
              >
                {label}
                <small className={cn("block text-[11px] font-normal", value ? "text-[#d1ff03]" : "text-[#8bbaff]")}>{cost}</small>
              </button>
            ))}
          </div>
        )}
        <div className="flex min-h-32 items-center justify-center overflow-hidden rounded-[12px]" style={{ background: CHECKS }}>
          {loaded ? (
            <canvas
              ref={preview}
              aria-label={`Vista previa de ${asset.name}`}
              role="img"
              onPointerDown={pick}
              onPointerMove={task === "crop" ? pick : undefined}
              className={`max-h-[34dvh] max-w-full ${(task === "cut" && !ai) || task === "crop" ? "cursor-crosshair touch-none" : ""}`}
            />
          ) : (
            <p className="p-6 text-[13px] text-white/60">{error ? "Sin vista previa" : "Abriendo la imagen…"}</p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-[var(--color-danger)]">
            {error}
          </p>
        )}

        {task === "adjust" && (
          <div className="grid gap-3 sm:grid-cols-3">
            {slider("Brillo", adjust.bright, 15, 185, (bright) => setAdjust({ ...adjust, bright }))}
            {slider("Contraste", adjust.contrast, 20, 185, (contrast) => setAdjust({ ...adjust, contrast }))}
            {slider("Saturación", adjust.saturation, 0, 200, (saturation) => setAdjust({ ...adjust, saturation }))}
          </div>
        )}
        {ai && info.ai && (
          <>
            {task === "scale" && !problem && growth && (
              <>
                <div role="group" aria-label="Modelo de Topaz" className="grid gap-2 sm:grid-cols-2">
                  {TOPAZ_MODELS.map((m) => (
                    <button key={m.id} type="button" aria-pressed={model === m.id} onClick={() => setModel(m.id)} className={cn(CHOICE, model === m.id ? CHOICE_ON : CHOICE_OFF)}>
                      <b className="font-semibold">{m.label}</b>
                      <small className="mt-0.5 block text-[11.5px] text-white/55">{m.hint}</small>
                    </button>
                  ))}
                </div>
                <div role="group" aria-label="Tamaño final" className="grid grid-cols-3 gap-2">
                  {growths.map((s) => (
                    <button key={s.label} type="button" aria-pressed={s === growth} onClick={() => setGrow(s.label)} className={cn(CHOICE, s === growth ? CHOICE_ON : CHOICE_OFF)}>
                      <b className="font-semibold">{s.label}</b>
                      <small className="mt-0.5 block text-[11.5px] tabular-nums text-white/55">
                        {s.width} × {s.height}
                      </small>
                    </button>
                  ))}
                </div>
              </>
            )}
            {loaded && !problem && (
              <p role="status" className="text-[12.5px] tabular-nums text-white/75">
                {width} × {height} px → {task === "scale" ? `${growth.width} × ${growth.height} px` : task === "vector" ? "SVG escalable" : `PNG transparente de ${width} × ${height} px`}
              </p>
            )}
            {problem && (
              <p role="alert" className="flex gap-2 rounded-[10px] border border-[#fbbf24]/30 bg-[#fbbf24]/[0.07] px-3 py-2.5 text-[12.5px] leading-snug text-[#fbbf24]">
                <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
                {problem}
              </p>
            )}
          </>
        )}
        {task === "cut" && !ai && (
          <>
            {slider("Tolerancia del fondo", tolerance, 4, 190, setTolerance)}
            {seed && (
              <Button type="button" size="sm" onClick={() => setSeed(null)}>
                Detectar desde los bordes
              </Button>
            )}
          </>
        )}
        {task === "crop" && (
          <>
            <div role="group" aria-label="Proporción" className="flex flex-wrap gap-1.5">
              {(Object.keys(RATIOS) as Ratio[]).map((ratio) => (
                <Button
                  key={ratio}
                  type="button"
                  size="sm"
                  aria-pressed={crop.ratio === ratio}
                  className={crop.ratio === ratio ? "border-[var(--color-noa)]/60 text-[var(--color-noa)]" : undefined}
                  onClick={() => setCrop({ ...crop, ratio })}
                >
                  {RATIOS[ratio]}
                </Button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {slider(crop.ratio === "free" ? "Ancho" : "Tamaño", crop.w, 5, 100, (w) => setCrop({ ...crop, w }))}
              {crop.ratio === "free" && slider("Alto", crop.h, 5, 100, (h) => setCrop({ ...crop, h }))}
              {slider("Horizontal", crop.x, 0, 100, (x) => setCrop({ ...crop, x }))}
              {slider("Vertical", crop.y, 0, 100, (y) => setCrop({ ...crop, y }))}
            </div>
            <p role="status" className="text-[12px] tabular-nums text-white/60">
              {box.w} × {box.h} px
            </p>
          </>
        )}
        {task === "scale" && !ai &&
          (size ? (
            <label className={LABEL}>
              Resolución de salida · original {width} × {height} px
              <select value={size.w} onChange={(e) => setTarget(e.target.value)} className={FIELD}>
                {sizes.map((s) => (
                  <option key={s.label} value={s.w}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-[13px] text-white/70">La imagen ya está en el límite que puede ampliar este navegador.</p>
          ))}

        <p className="text-[12px] leading-snug text-white/50">
          {ai && info.ai
            ? `${info.ai.hint} Se cobra al confirmar y queda en Consumo. La original no cambia.`
            : `${info.hint} Se hace en este dispositivo, sin costo.${info.ask ? ` «${info.ask.label}» solo deja la instrucción escrita en el chat (vista previa).` : ""}`}
        </p>
      </div>
    </StudioDialog>
  );
}
