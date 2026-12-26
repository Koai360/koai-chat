import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import type { StudioAsset, StudioPoint } from "@/lib/noa44StudioTypes";
import { LABEL } from "./fieldStyles";
import { circleZone, floodZone, maskPixels, shrinkZone, tintPixels, zoneArea } from "./mask";
import { loadPixels, surface, toBlob, type Loaded } from "./pixels";
import { StudioDialog } from "./StudioDialog";

interface Zone {
  pixels: Uint8Array;
  /** Parte de la imagen que se puede editar, 0..1. */
  share: number;
  width: number;
  height: number;
  /** Ajustes con los que se calculó. */
  radius: number;
  color: boolean;
}

/**
 * Vista previa de la máscara, antes de cobrar. Lo pintado en lima es exactamente lo que se envía: la máscara sale
 * de los mismos píxeles, al tamaño real de la base. Nada se sube hasta confirmar.
 */
export function MaskDialog({
  asset,
  points,
  output,
  onConfirm,
  onClose,
}: {
  asset: StudioAsset;
  points: StudioPoint[];
  output: { width: number; height: number };
  onConfirm: (mask: Blob) => void;
  onClose: () => void;
}) {
  const [base, setBase] = useState<{ loaded: Loaded; data: Uint8ClampedArray } | null>(null);
  /** Radio en % del lado corto. */
  const [radius, setRadius] = useState(8);
  const [color, setColor] = useState(true);
  const [zone, setZone] = useState<Zone | null>(null);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const flood = useRef<Uint8Array | null>(null);
  /** Falso en cuanto se cancela: la máscara puede estar escribiéndose todavía. */
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  /** El de AHORA: mientras se escribe la máscara, otra pestaña puede haber cambiado el pedido. */
  const latest = useRef(onConfirm);
  useEffect(() => {
    latest.current = onConfirm;
  });
  const close = () => {
    open.current = false;
    onClose();
  };

  useEffect(() => {
    let live = true;
    loadPixels(asset)
      .then((loaded) => {
        const [, g] = surface(loaded.width, loaded.height);
        g.drawImage(loaded.image, 0, 0, loaded.width, loaded.height);
        if (live) setBase({ loaded, data: g.getImageData(0, 0, loaded.width, loaded.height).data });
      })
      .catch((err) => live && setProblem(err instanceof Error ? err.message : "No se pudo abrir la imagen."));
    return () => {
      live = false;
    };
  }, [asset]);

  useEffect(() => {
    if (!base) return;
    const { width, height, image } = base.loaded;
    // Un respiro entre pasos del control: con fotos grandes son millones de píxeles.
    const timer = setTimeout(() => {
      try {
        if (color && !flood.current) {
          flood.current = new Uint8Array(width * height);
          for (const p of points) floodZone(flood.current, base.data, width, height, { ...p, tolerance: p.tol });
        }
        const pixels = color ? flood.current!.slice() : new Uint8Array(width * height);
        for (const p of points) circleZone(pixels, width, height, p, (Math.min(width, height) * radius) / 100);
        const canvas = preview.current;
        const g = canvas?.getContext("2d");
        if (!canvas || !g) return;
        const scale = Math.min(1, 1400 / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        // El tinte va al tamaño de la vista previa: con una foto grande, otro lienzo entero agota la memoria del teléfono.
        const [tint, t] = surface(canvas.width, canvas.height);
        const layer = t.createImageData(canvas.width, canvas.height);
        tintPixels(shrinkZone(pixels, width, height, canvas.width, canvas.height), layer.data);
        t.putImageData(layer, 0, 0);
        g.drawImage(image, 0, 0, canvas.width, canvas.height);
        g.drawImage(tint, 0, 0);
        setZone({ pixels, share: zoneArea(pixels) / (width * height), width, height, radius, color });
      } catch (err) {
        setProblem(err instanceof Error ? err.message : "No se pudo preparar la máscara.");
      }
    }, 40);
    return () => clearTimeout(timer);
  }, [base, points, radius, color]);

  /** Lo pintado ya corresponde a los controles: sólo entonces se puede aprobar. */
  const current = zone && zone.share > 0 && zone.radius === radius && zone.color === color;

  const confirm = async () => {
    if (!zone || !current) return;
    setSaving(true);
    try {
      const [canvas, g] = surface(zone.width, zone.height);
      const layer = g.createImageData(zone.width, zone.height);
      maskPixels(zone.pixels, layer.data);
      g.putImageData(layer, 0, 0);
      const mask = await toBlob(canvas, "image/png");
      // Cancelar gana siempre, también después de tocar «Confirmar».
      if (open.current) latest.current(mask);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "No se pudo preparar la máscara.");
      setSaving(false);
    }
  };

  const reshaped =
    base && Math.abs((output.width * base.loaded.height) / (output.height * base.loaded.width) - 1) > 0.03;
  const percent = zone ? Math.max(zone.share > 0 ? 1 : 0, Math.round(zone.share * 100)) : 0;

  return (
    <StudioDialog
      wide
      title="Revisa la zona que se va a cambiar"
      onClose={close}
      footer={
        <>
          <Button type="button" onClick={close}>
            Cancelar
          </Button>
          <Button type="button" variant="primary" disabled={!current || saving} onClick={() => void confirm()}>
            Confirmar máscara y crear
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_250px]">
        <div className="flex min-h-[180px] items-center justify-center rounded-[14px] border border-[#292931] bg-[#0b0b0d] p-2">
          {/* La cuadrícula de la imagen y la de los números es la misma: el porcentaje cae donde se marcó. */}
          <span className={zone ? "relative inline-block" : "hidden"}>
            <canvas
              ref={preview}
              role="img"
              aria-label={`Máscara sobre ${asset.name}: ${percent} % de la imagen se puede cambiar`}
              className="block max-h-[52dvh] max-w-full rounded-lg"
            />
            {points.map((p) => (
              <span
                key={p.id}
                className="absolute flex size-[27px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#d1ff03] text-[12px] font-bold text-[#111] shadow-[0_0_0_2px_#111,0_2px_9px_#0009]"
                style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              >
                {p.n}
              </span>
            ))}
          </span>
          {!zone && !problem && <p className="text-[13px] text-[#acacb5]">Preparando la máscara…</p>}
          {problem && !zone && (
            <p role="alert" className="text-[13px] text-[var(--color-danger)]">
              {problem}
            </p>
          )}
        </div>
        <div className="space-y-4 text-[13px] leading-[1.5] text-[#c3c0de]">
          <p>
            <b className="text-white">En lima, lo que puede cambiar</b>
            {zone && ` (${percent} % de la imagen)`}. El resto se conserva.
          </p>
          <label className={LABEL}>
            Radio alrededor de cada punto · {radius} %
            <input
              type="range"
              min={1}
              max={50}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full accent-[#d1ff03]"
            />
          </label>
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              checked={color}
              onChange={(e) => setColor(e.target.checked)}
              className="mt-[3px] accent-[#d1ff03]"
            />
            <span>Incluir también el color parecido que rodea al punto (usa la tolerancia de cada uno)</span>
          </label>
          {zone && zone.share > 0.5 && (
            <p role="status" className="text-[var(--color-warning)]">
              La zona ocupa más de la mitad de la imagen. Baja el radio o la tolerancia del punto si querías algo más chico.
            </p>
          )}
          {reshaped && (
            <p role="status" className="text-[var(--color-warning)]">
              La salida ({output.width} × {output.height}) no tiene la proporción de la base ({base.loaded.width} ×{" "}
              {base.loaded.height}): puede recortarse. Cancela y cambia el formato si la quieres igual.
            </p>
          )}
          {problem && zone && (
            <p role="alert" className="text-[var(--color-danger)]">
              {problem}
            </p>
          )}
          <p className="text-[12px] text-[#a5a5af]">Al confirmar se sube la máscara y se crea la imagen: eso se cobra. Si cancelas, no se sube ni se cobra nada.</p>
        </div>
      </div>
    </StudioDialog>
  );
}
