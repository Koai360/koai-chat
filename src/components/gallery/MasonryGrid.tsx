import { useEffect, useRef, useState } from "react";
import { Check, EyeOff, Heart } from "lucide-react";
import { cfImageVariant } from "@/lib/imageTransform";
import { ratingOf, type Ratings } from "./imageMeta";
import type { GalleryImage } from "./types";

/** Teléfono 2 · tablet 3 · laptop 4 · escritorio 6. */
const BREAKPOINTS = [
  { query: "(min-width: 1440px)", columns: 6 },
  { query: "(min-width: 1024px)", columns: 4 },
  { query: "(min-width: 681px)", columns: 3 },
];
const MOBILE_COLUMNS = 2;

const currentColumns = () =>
  BREAKPOINTS.find((b) => window.matchMedia(b.query).matches)?.columns ?? MOBILE_COLUMNS;

function useColumnCount(): number {
  const [columns, setColumns] = useState(currentColumns);
  useEffect(() => {
    const lists = BREAKPOINTS.map((b) => window.matchMedia(b.query));
    const update = () => setColumns(currentColumns());
    lists.forEach((l) => l.addEventListener("change", update));
    return () => lists.forEach((l) => l.removeEventListener("change", update));
  }, []);
  return columns;
}

interface MasonryGridProps {
  items: GalleryImage[];
  ratings: Ratings;
  selectMode: boolean;
  selectedIds: Set<string>;
  onTap: (image: GalleryImage) => void;
  onLongPress: (image: GalleryImage) => void;
}

/**
 * Cada pieza va a la columna de menor altura. La distribución depende solo del
 * prefijo, así que agregar páginas no mueve lo ya pintado.
 */
export function MasonryGrid({
  items,
  ratings,
  selectMode,
  selectedIds,
  onTap,
  onLongPress,
}: MasonryGridProps) {
  const count = useColumnCount();
  const columns: GalleryImage[][] = Array.from({ length: count }, () => []);
  const heights = new Array<number>(count).fill(0);
  for (const image of items) {
    let target = 0;
    for (let c = 1; c < count; c++) if (heights[c] < heights[target]) target = c;
    columns[target].push(image);
    heights[target] += image.width && image.height ? image.height / image.width : 1;
  }

  return (
    <div className="art-wall">
      {columns.map((column, index) => (
        <div key={index}>
          {column.map((image) => (
            <Tile
              key={image.id}
              image={image}
              rating={ratingOf(image, ratings)}
              selectMode={selectMode}
              selected={selectedIds.has(image.id)}
              onTap={() => onTap(image)}
              onLongPress={() => onLongPress(image)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function Tile({
  image,
  rating,
  selectMode,
  selected,
  onTap,
  onLongPress,
}: {
  image: GalleryImage;
  rating: number;
  selectMode: boolean;
  selected: boolean;
  onTap: () => void;
  onLongPress: () => void;
}) {
  // Sin dimensiones en metadatos (imágenes viejas): cuadrado hasta que carga.
  const known = image.width && image.height ? `${image.width} / ${image.height}` : null;
  const [natural, setNatural] = useState<string | null>(null);

  // Long-press (450 ms, 10 px de tolerancia) entra a selección.
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clearPress = () => {
    window.clearTimeout(timer.current);
    origin.current = null;
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      onClick={(e) => {
        // El click fantasma que sigue al long-press; el teclado (detail 0) siempre pasa
        if (fired.current && e.detail > 0) {
          fired.current = false;
          return;
        }
        onTap();
      }}
      onPointerDown={(e) => {
        clearPress();
        fired.current = false;
        if (selectMode) return;
        origin.current = { x: e.clientX, y: e.clientY };
        timer.current = window.setTimeout(() => {
          fired.current = true;
          clearPress();
          onLongPress();
        }, 450);
      }}
      onPointerMove={(e) => {
        if (!origin.current) return;
        if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) {
          clearPress();
        }
      }}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onPointerLeave={clearPress}
      onContextMenu={(e) => {
        if (selectMode || fired.current || origin.current) e.preventDefault();
      }}
      aria-pressed={selectMode ? selected : undefined}
      aria-label={`${image.prompt?.slice(0, 120) || "Imagen"}${rating > 0 ? ` · favorita, ${rating} de 5` : ""}`}
      className="art-tile"
      style={{ aspectRatio: known ?? natural ?? "1 / 1" }}
    >
      <img
        src={cfImageVariant(image.url || "", 600)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={(e) => {
          const { naturalWidth, naturalHeight } = e.currentTarget;
          if (!known && naturalWidth && naturalHeight) {
            setNatural(`${naturalWidth} / ${naturalHeight}`);
          }
        }}
        className={known || natural ? "object-contain" : "object-cover"}
      />
      {selectMode ? (
        <span className="art-check">{selected && <Check className="size-4" strokeWidth={3} aria-hidden />}</span>
      ) : (
        <>
          {rating > 0 && (
            <span className="art-mark right-[9px] max-md:right-1 text-[#d1ff03]">
              <Heart fill="currentColor" aria-hidden />
            </span>
          )}
          {image.width && image.height ? (
            <span className="art-size">
              {image.width} × {image.height} px
            </span>
          ) : null}
        </>
      )}
      {image.hidden && (
        <span className="art-mark left-[9px] max-md:left-1 text-white">
          <EyeOff aria-hidden />
        </span>
      )}
    </button>
  );
}
