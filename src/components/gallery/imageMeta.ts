import type { GalleryFilter, GalleryImage, GallerySort } from "./types";

export type Ratings = Record<string, number>;

export function ratingOf(image: GalleryImage, ratings: Ratings): number {
  return ratings[image.id] ?? image.rating ?? 0;
}

const normalize = (text: string) =>
  text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Resultados del filtro activo: la grilla, el visor y «Todas» usan esta lista. */
export function filterImages(
  items: GalleryImage[],
  ratings: Ratings,
  filter: GalleryFilter,
  query: string,
  sort: GallerySort,
  /** Nombres de los lienzos que usan cada imagen; `null` = no se sabe y no se filtra por eso. */
  designs: ReadonlyMap<string, string[]> | null = null,
): GalleryImage[] {
  const needle = normalize(query.trim());
  const matches = items.filter((image) => {
    if (filter === "favorites" && ratingOf(image, ratings) <= 0) return false;
    const used = designs?.get(image.id);
    if (designs && ((filter === "designs" && !used) || (filter === "chat" && used))) return false;
    if (!needle) return true;
    return normalize([image.prompt, image.engine, ...(used ?? [])].join(" ")).includes(needle);
  });
  const time = (image: GalleryImage) => Date.parse(image.created_at) || 0;
  return matches.sort((a, b) => {
    if (sort === "oldest") return time(a) - time(b);
    if (sort === "name") return (a.prompt ?? "").localeCompare(b.prompt ?? "", "es") || time(b) - time(a);
    if (sort === "rating") {
      return ratingOf(b, ratings) - ratingOf(a, ratings) || time(b) - time(a);
    }
    return time(b) - time(a);
  });
}

const finiteNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function costUsd(image: GalleryImage): number | null {
  return finiteNumber(image.cost_usd) ?? finiteNumber(image.meta?.cost_usd);
}

export function formatCost(value: number): string {
  return `US$${value.toFixed(value !== 0 && Math.abs(value) < 0.01 ? 4 : 2)}`;
}

export function formatBytes(image: GalleryImage): string | null {
  const bytes = finiteNumber(image.size_bytes) ?? finiteNumber(image.meta?.size_bytes);
  if (bytes === null || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatType(url: string): string | null {
  const ext = /\.(png|jpe?g|webp|gif|avif|svg)(?:$|\?)/i.exec(url)?.[1]?.toUpperCase();
  if (!ext) return null;
  return ext === "JPG" ? "JPEG" : ext;
}

export function ratioLabel(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const divisor = gcd(width, height);
  const w = width / divisor;
  const h = height / divisor;
  // 1360×768 reduce a 85:48: con números grandes se lee mejor como decimal
  return Math.max(w, h) <= 32 ? `${w}:${h}` : `${(width / height).toFixed(2)}:1`;
}

export function projectNames(image: GalleryImage): string[] {
  const raw = image.projects ?? image.meta?.projects;
  const list = Array.isArray(raw) ? raw : [];
  const single = image.meta?.project_name;
  return [...list, single]
    .map((p) =>
      typeof p === "string" ? p : p && typeof p === "object" ? (p as { name?: string }).name : "",
    )
    .filter((name): name is string => !!name);
}

export function imagesLabel(count: number): string {
  return count === 1 ? "1 imagen" : `${count} imágenes`;
}
