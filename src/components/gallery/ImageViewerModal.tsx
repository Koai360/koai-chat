import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Info,
  Minus,
  PenTool,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { downloadOrShareImage } from "@/lib/downloadImage";
import { cfImageVariant } from "@/lib/imageTransform";
import { cn } from "@/lib/cn";
import {
  costUsd,
  formatBytes,
  formatCost,
  formatType,
  projectNames,
  ratioLabel,
} from "./imageMeta";
import { useBackToClose } from "./useBackToClose";
import { useZoomPan } from "./useZoomPan";
import type { GalleryImage } from "./types";

const DESKTOP = "(min-width: 768px)";

const iconButton =
  "shrink-0 size-11 rounded-full flex items-center justify-center text-white bg-[var(--color-hi)] hover:bg-[var(--color-border-strong)] transition-colors disabled:opacity-30";
const actionButton =
  "flex items-center justify-center gap-2 min-h-11 px-4 rounded-full text-[13px] font-medium transition-colors disabled:opacity-40";

interface ImageViewerModalProps {
  image: GalleryImage;
  rating: number;
  /** Posición dentro de los resultados del filtro activo */
  index: number;
  total: number;
  /** Hay un diálogo encima: el visor no atiende el teclado */
  suspended: boolean;
  onClose: () => void;
  onStep: (direction: 1 | -1) => void;
  onMove: (image: GalleryImage) => void;
  onDelete: (image: GalleryImage) => void;
  onOpenInStudio?: (image: GalleryImage) => void;
}

export function ImageViewerModal({
  image,
  rating,
  index,
  total,
  suspended,
  onClose,
  onStep,
  onMove,
  onDelete,
  onOpenInStudio,
}: ImageViewerModalProps) {
  // El lienzo navega: se llama después del popstate, con la entrada del visor ya consumida
  const studio = useRef(false);
  const close = useBackToClose(() => {
    onClose();
    if (studio.current) onOpenInStudio?.(image);
  });
  const [showInfo, setShowInfo] = useState(() => window.matchMedia(DESKTOP).matches);
  const [saving, setSaving] = useState(false);
  const { frameRef, imageRef, transform, zoomBy, fit } = useZoomPan(image.id, onStep);

  useEffect(() => {
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (suspended) return;
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // Un buscador abierto encima (⌘K) se queda con sus teclas
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]")) {
        return;
      }
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") onStep(-1);
      else if (e.key === "ArrowRight") onStep(1);
      else if (e.key === "+" || e.key === "=") zoomBy(1.5);
      else if (e.key === "-") zoomBy(1 / 1.5);
      else if (e.key === "0") fit();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [suspended, close, onStep, zoomBy, fit]);

  const handleDownload = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await downloadOrShareImage(image.url);
      if (result === "downloaded") toast.success("Imagen descargada");
      if (result === "opened") toast.info("Abrí la imagen — mantenela presionada para guardarla");
    } catch {
      toast.error("No se pudo descargar — intentá de nuevo");
    } finally {
      setSaving(false);
    }
  };

  // Dimensiones reales: solo las de metadatos (la variante del CDN viene reducida)
  const size = image.width && image.height ? `${image.width} × ${image.height} px` : null;
  const facts = [size, formatType(image.url), formatBytes(image)].filter(Boolean).join(" · ");

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Visor de imagen"
      className="fixed inset-0 z-50 bg-black text-white flex flex-col md:flex-row"
      style={{ overscrollBehavior: "contain" }}
    >
      <div className="flex-1 min-h-0 min-w-0 flex flex-col">
        <div className="flex items-center gap-2 px-3 pb-2 pt-[calc(var(--sat)+0.5rem)]">
          <button type="button" onClick={close} className={iconButton} aria-label="Cerrar" autoFocus>
            <X className="size-5" />
          </button>
          <div className="flex-1 min-w-0 text-center">
            <p className="text-[13px] tabular-nums">
              {index + 1} de {total}
            </p>
            {facts && <p className="text-[11px] text-white/55 truncate">{facts}</p>}
          </div>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            aria-pressed={showInfo}
            aria-label="Info"
            className={cn(iconButton, showInfo && "bg-[var(--color-noa)] text-black hover:bg-[var(--color-noa)]")}
          >
            <Info className="size-5" />
          </button>
        </div>

        <div className="relative flex-1 min-h-0">
          <div
            ref={frameRef}
            className={cn(
              "absolute inset-0 overflow-hidden flex items-center justify-center",
              transform.z > 1 && "cursor-grab active:cursor-grabbing",
            )}
            style={{ touchAction: "none" }}
          >
            <ViewerImage
              key={image.id}
              image={image}
              zoom={transform.z}
              imageRef={imageRef}
              style={{
                transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.z})`,
              }}
            />
          </div>
          {index > 0 && (
            <button
              type="button"
              onClick={() => onStep(-1)}
              className={cn(iconButton, "hidden md:flex absolute left-3 top-1/2 -translate-y-1/2 bg-black/60")}
              aria-label="Imagen anterior"
            >
              <ChevronLeft className="size-5" />
            </button>
          )}
          {index < total - 1 && (
            <button
              type="button"
              onClick={() => onStep(1)}
              className={cn(iconButton, "hidden md:flex absolute right-3 top-1/2 -translate-y-1/2 bg-black/60")}
              aria-label="Imagen siguiente"
            >
              <ChevronRight className="size-5" />
            </button>
          )}
        </div>

        <div
          className={cn(
            "flex items-center justify-center gap-2 px-3 pt-2 md:pb-3",
            showInfo ? "pb-2" : "pb-[calc(var(--sab)+0.5rem)]",
          )}
        >
          <button
            type="button"
            onClick={() => onStep(-1)}
            disabled={index === 0}
            className={cn(iconButton, "md:hidden")}
            aria-label="Imagen anterior"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.5)}
            disabled={transform.z <= 1}
            className={iconButton}
            aria-label="Alejar"
          >
            <Minus className="size-5" />
          </button>
          <button
            type="button"
            onClick={fit}
            className="h-11 min-w-16 px-2 rounded-full text-[13px] tabular-nums hover:bg-[var(--color-hi)]"
            aria-label={`Ajustar a la pantalla (ahora ${Math.round(transform.z * 100)}%)`}
          >
            {Math.round(transform.z * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.5)}
            disabled={transform.z >= 8}
            className={iconButton}
            aria-label="Acercar"
          >
            <Plus className="size-5" />
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={saving}
            className={iconButton}
            aria-label="Descargar"
          >
            <Download className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => onStep(1)}
            disabled={index >= total - 1}
            className={cn(iconButton, "md:hidden")}
            aria-label="Imagen siguiente"
          >
            <ChevronRight className="size-5" />
          </button>
        </div>
      </div>

      {showInfo && (
        <InfoPanel
          image={image}
          rating={rating}
          size={size}
          onMove={() => onMove(image)}
          onDelete={() => onDelete(image)}
          onOpenInStudio={
            onOpenInStudio &&
            (() => {
              studio.current = true;
              close();
            })
          }
        />
      )}
    </div>,
    document.body,
  );
}

/** Variante de 1600 px; al ampliar se cambia por una más grande cuando ya cargó. */
function ViewerImage({
  image,
  zoom,
  imageRef,
  style,
}: {
  image: GalleryImage;
  zoom: number;
  imageRef: React.RefObject<HTMLImageElement | null>;
  style: React.CSSProperties;
}) {
  const base = cfImageVariant(image.url || "", 1600, 90);
  const large = cfImageVariant(image.url || "", 3200, 90);
  const [src, setSrc] = useState(base);
  const wanted = zoom > 1.5 && large !== base && src !== large;

  useEffect(() => {
    if (!wanted) return;
    const probe = new Image();
    probe.onload = () => setSrc(large);
    probe.src = large;
    return () => {
      probe.onload = null;
    };
  }, [wanted, large]);

  return (
    <img
      ref={imageRef}
      src={src}
      alt={image.prompt || ""}
      draggable={false}
      className="max-w-full max-h-full select-none"
      style={{ ...style, WebkitTouchCallout: "none" }}
    />
  );
}

function InfoPanel({
  image,
  rating,
  size,
  onMove,
  onDelete,
  onOpenInStudio,
}: {
  image: GalleryImage;
  rating: number;
  size: string | null;
  onMove: () => void;
  onDelete: () => void;
  onOpenInStudio?: () => void;
}) {
  // Imágenes viejas sin dimensiones: la proporción sale del archivo cargado
  const [probed, setProbed] = useState<{ url: string; width: number; height: number } | null>(null);
  const measure = useCallback((url: string) => {
    const probe = new Image();
    probe.onload = () =>
      setProbed({ url, width: probe.naturalWidth, height: probe.naturalHeight });
    probe.src = cfImageVariant(url, 1600, 90);
    return () => {
      probe.onload = null;
    };
  }, []);
  useEffect(() => {
    if (!size) return measure(image.url);
  }, [size, image.url, measure]);

  const dims =
    image.width && image.height
      ? { width: image.width, height: image.height }
      : probed?.url === image.url
        ? probed
        : null;
  const cost = costUsd(image);
  const projects = projectNames(image);
  const created = new Date(image.created_at);

  const rows: Array<[string, string]> = [
    ["Proporción", dims ? ratioLabel(dims.width, dims.height) : "—"],
    ["Dimensiones", size ?? "No disponibles"],
    ["Formato", formatType(image.url) ?? "—"],
    ["Peso", formatBytes(image) ?? "No disponible"],
    ["Valoración", rating > 0 ? "★".repeat(rating) : "Sin valorar"],
    ["Motor", image.engine || "—"],
    [
      "Creada",
      Number.isNaN(created.getTime())
        ? "—"
        : created.toLocaleString("es-US", { dateStyle: "medium", timeStyle: "short" }),
    ],
    ["Costo por API", cost === null ? "Sin costo vinculado" : formatCost(cost)],
  ];
  if (projects.length) rows.push(["Proyectos", projects.join(", ")]);

  return (
    <aside className="shrink-0 max-h-[45%] md:max-h-none md:w-80 overflow-y-auto border-t md:border-t-0 md:border-l border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] px-4 pt-4 pb-[calc(var(--sab)+1rem)] md:pt-[calc(var(--sat)+1rem)]">
      <div className="flex flex-col gap-2 mb-4">
        <button
          type="button"
          onClick={onOpenInStudio}
          disabled={!onOpenInStudio}
          title={onOpenInStudio ? undefined : "El lienzo todavía no está disponible"}
          className={cn(actionButton, "bg-[var(--color-noa)] text-black hover:brightness-110")}
        >
          <PenTool className="size-4" />
          Abrir en lienzo
        </button>
        <button
          type="button"
          onClick={onMove}
          className={cn(actionButton, "bg-[var(--color-hi)] hover:bg-[var(--color-border-strong)]")}
        >
          {image.hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          {image.hidden ? "Mover a general" : "Mover a privado"}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className={cn(actionButton, "text-[var(--color-danger)] bg-[var(--color-danger-soft)] hover:bg-[var(--color-danger)]/25")}
        >
          <Trash2 className="size-4" />
          Eliminar imagen
        </button>
      </div>

      <dl className="text-[13px] divide-y divide-[var(--color-border)]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 py-2">
            <dt className="text-white/45">{label}</dt>
            <dd className="text-right break-words min-w-0">{value}</dd>
          </div>
        ))}
      </dl>
      {image.prompt && (
        <p className="mt-3 text-[13px] text-white/65 whitespace-pre-wrap break-words">
          {image.prompt}
        </p>
      )}
    </aside>
  );
}
