/**
 * Herramientas de imagen que corren ENTERAS en este navegador: no llaman a ningún proveedor ni cuestan
 * nada. Cada una devuelve una imagen nueva; la original no se toca.
 */
import { fetchImageBlob } from "@/lib/api";
import type { StudioAsset } from "@/lib/noa44StudioTypes";
import { boundsOf, boxOf, pieceSrc, type Box } from "./board";
import { loadNoteFace } from "./noteFonts";
import { penAlpha, penShape, type PenMode } from "./pen";
import { dataUrlBytes, dominantColors, isSvg, isSvgType } from "./pieceFacts";

/** Tope de los lienzos de iOS: por encima salen vacíos sin avisar. */
export const MAX_PIXELS = 16_777_216;

export interface Loaded {
  image: HTMLImageElement;
  width: number;
  height: number;
  type: string;
  blob?: Blob;
}

export interface Rendered {
  src: string;
  width: number;
  height: number;
}

const decode = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("No se pudo abrir la imagen."));
    image.src = src;
  });

/** Abre los píxeles de una pieza. Las del CDN pasan por la API: directo, el navegador no deja leerlas. */
export async function loadPixels(a: StudioAsset): Promise<Loaded> {
  if (a.note) await loadNoteFace(a.note);
  const src = pieceSrc(a);
  if (src.startsWith("data:")) {
    const image = await decode(src);
    return { image, width: a.note ? a.width : image.naturalWidth, height: a.note ? a.height : image.naturalHeight, type: /^data:([^;,]+)/.exec(src)?.[1] ?? "" };
  }
  const blob = await fetchImageBlob(src).catch(() => {
    throw new Error("No se pudo descargar la imagen. Revisa la conexión.");
  });
  const url = URL.createObjectURL(blob);
  try {
    const image = await decode(url);
    return { image, width: image.naturalWidth, height: image.naturalHeight, type: blob.type, blob };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function surface(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  if (canvas.width * canvas.height > MAX_PIXELS) throw new Error("La imagen es demasiado grande para trabajarla en este navegador.");
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("Este navegador no pudo preparar la imagen.");
  g.imageSmoothingQuality = "high";
  return [canvas, g];
}

export const toBlob = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo crear la imagen."))), type, 0.95),
  );

/** Una foto sigue en JPG (sin transparencia que perder); el resto, en PNG. */
export async function render(canvas: HTMLCanvasElement, from: Loaded, transparent = false): Promise<Rendered> {
  const blob = await toBlob(canvas, from.type === "image/jpeg" && !transparent ? "image/jpeg" : "image/png");
  return { src: await dataUrl(blob), width: canvas.width, height: canvas.height };
}

export const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo crear la imagen."));
    reader.readAsDataURL(blob);
  });

/* ------------------------------------------------------------------- ficha */

export interface Inspection {
  colors: string[];
  bytes: number;
  type: string;
}

/** Abre una pieza y saca lo que solo dicen sus píxeles: paleta, peso y formato. */
export async function inspectPiece(a: StudioAsset): Promise<Inspection> {
  const from = await loadPixels(a);
  const k = Math.min(1, 160 / Math.max(from.width, from.height));
  const [canvas, g] = surface(from.width * k, from.height * k);
  // Sin suavizar: al reducir no se inventan colores intermedios.
  g.imageSmoothingEnabled = false;
  g.drawImage(from.image, 0, 0, canvas.width, canvas.height);
  return {
    colors: dominantColors(g.getImageData(0, 0, canvas.width, canvas.height).data),
    bytes: from.blob?.size ?? dataUrlBytes(pieceSrc(a)),
    type: from.type,
  };
}

/* ------------------------------------------------------------------ ajustes */

export interface Adjust {
  bright: number;
  contrast: number;
  saturation: number;
}

/** En porcentaje, 100 = igual. A mano: Safari no tiene `ctx.filter`. */
export function adjustPixels(data: Uint8ClampedArray, { bright, contrast, saturation }: Adjust) {
  const b = bright / 100;
  const c = contrast / 100;
  const s = saturation / 100;
  const tone = (v: number) => (v * b - 127.5) * c + 127.5;
  for (let i = 0; i < data.length; i += 4) {
    const red = tone(data[i]);
    const green = tone(data[i + 1]);
    const blue = tone(data[i + 2]);
    const grey = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    data[i] = grey + (red - grey) * s;
    data[i + 1] = grey + (green - grey) * s;
    data[i + 2] = grey + (blue - grey) * s;
  }
}

/* -------------------------------------------------------------- quitar fondo */

/**
 * Vuelve transparente el fondo liso conectado a los bordes, o a `seed` (índice de píxel) si se tocó un
 * color. Devuelve cuántos píxeles borró.
 */
export function cutBackground(data: Uint8ClampedArray, w: number, h: number, tolerance: number, seed: number | null): number {
  const total = w * h;
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let count = 0;
  const colorAt = (j: number) => [data[j * 4], data[j * 4 + 1], data[j * 4 + 2]];
  const middle = Math.floor(h / 2) * w;
  const targets = (
    seed !== null ? [seed] : [0, w - 1, total - w, total - 1, w >> 1, total - w + (w >> 1), middle, middle + w - 1]
  ).map(colorAt);
  const visit = (j: number) => {
    if (seen[j]) return;
    seen[j] = 1;
    const p = j * 4;
    let diff = Infinity;
    for (const [r, g, b] of targets) diff = Math.min(diff, (data[p] - r) ** 2 + (data[p + 1] - g) ** 2 + (data[p + 2] - b) ** 2);
    if (diff <= tolerance ** 2 || data[p + 3] === 0) {
      data[p + 3] = 0;
      queue[count++] = j;
    } else if (diff < (tolerance + 14) ** 2) data[p + 3] *= (Math.sqrt(diff) - tolerance) / 14;
  };
  if (seed !== null) visit(seed);
  else {
    for (let x = 0; x < w; x++) {
      visit(x);
      visit(total - w + x);
    }
    for (let y = 0; y < total; y += w) {
      visit(y);
      visit(y + w - 1);
    }
  }
  for (let i = 0; i < count; i++) {
    const j = queue[i];
    if (j % w) visit(j - 1);
    if (j % w < w - 1) visit(j + 1);
    if (j >= w) visit(j - w);
    if (j < total - w) visit(j + w);
  }
  return count;
}

/* ----------------------------------------------------------- giro y montaje */

export async function turnPiece(a: StudioAsset, how: "rotate" | "flip"): Promise<Rendered> {
  const from = await loadPixels(a);
  const rotate = how === "rotate";
  const [canvas, g] = surface(rotate ? from.height : from.width, rotate ? from.width : from.height);
  g.translate(canvas.width, 0);
  if (rotate) g.rotate(Math.PI / 2);
  else g.scale(-1, 1);
  g.drawImage(from.image, 0, 0, from.width, from.height);
  return render(canvas, from);
}

/** Los bytes de una data URL. Sin `fetch`: la política de seguridad de la app no lo permite. */
function dataBlob(src: string): Blob {
  const comma = src.indexOf(",");
  const [head, body] = [src.slice(5, comma), src.slice(comma + 1)];
  const bytes = /;base64$/i.test(head) ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
  return new Blob([bytes], { type: head.split(";")[0] });
}

/** Una pieza lista para descargar: un SVG sigue siendo SVG, con sus trazos; lo demás, en PNG. */
export async function pieceFile(a: StudioAsset): Promise<{ blob: Blob; extension: "svg" | "png" }> {
  if (!a.note) {
    const blob = a.src.startsWith("data:")
      ? isSvgType(a.src.slice(5)) && dataBlob(a.src)
      : isSvg(a) && (await fetchImageBlob(a.src).catch(() => { throw new Error("No se pudo descargar la imagen. Revisa la conexión."); }));
    if (blob && isSvgType(blob.type)) return { blob, extension: "svg" };
  }
  return { blob: await piecePng(a), extension: "png" };
}

/** Lo que pesa el archivo de una pieza (0 si no se pudo leer). */
export const pieceBytes = async (a: StudioAsset): Promise<number> =>
  a.src.startsWith("data:") ? dataUrlBytes(a.src) : fetchImageBlob(a.src).then((blob) => blob.size, () => 0);

/** Una pieza en PNG, a su resolución original. */
export async function piecePng(a: StudioAsset): Promise<Blob> {
  const from = await loadPixels(a);
  if (from.blob?.type === "image/png") return from.blob;
  // Un texto muy grande se dibuja a cualquier tamaño: se entrega al mayor que admite el navegador.
  const k = a.note ? Math.min(1, Math.sqrt((MAX_PIXELS * 0.98) / (from.width * from.height))) : 1;
  const [canvas, g] = surface(from.width * k, from.height * k);
  g.drawImage(from.image, 0, 0, canvas.width, canvas.height);
  return toBlob(canvas, "image/png");
}

/** Varias piezas en una imagen con las posiciones y tamaños del tablero, sobre transparente o sobre un color. */
export async function montagePng(assets: StudioAsset[], { max = 6000, background }: { max?: number; background?: string } = {}): Promise<Blob> {
  const loaded = await Promise.all(assets.map(loadPixels));
  const bounds: Box = boundsOf(assets.map(boxOf));
  const scale = Math.min(
    max / Math.max(bounds.w, bounds.h),
    Math.sqrt((MAX_PIXELS * 0.98) / (bounds.w * bounds.h)),
    Math.max(...assets.map((a, i) => loaded[i].width / boxOf(a).w)),
  );
  const [canvas, g] = surface(bounds.w * scale, bounds.h * scale);
  if (background) {
    g.fillStyle = background;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  assets.forEach((a, i) => {
    const box = boxOf(a);
    g.drawImage(loaded[i].image, (box.x - bounds.x) * scale, (box.y - bounds.y) * scale, box.w * scale, box.h * scale);
  });
  return toBlob(canvas, "image/png");
}

/** Un trazo del lápiz (en coordenadas del tablero) como PNG transparente, con el lugar que ocupa. */
export function strokePng(
  points: readonly { x: number; y: number }[],
  { mode = "free", width, color, scale }: { mode?: PenMode; width: number; color: string; scale: number },
): Rendered & { box: Box } {
  const { d, solid, box } = penShape(mode, points, width);
  // Al doble de lo que se vio, sin pasar de 4096 px por lado.
  const k = Math.min(scale * 2, 4096 / Math.max(box.w, box.h));
  const [canvas, g] = surface(box.w * k, box.h * k);
  g.scale(k, k);
  g.translate(-box.x, -box.y);
  g.strokeStyle = g.fillStyle = color;
  g.globalAlpha = penAlpha(mode);
  g.lineWidth = width;
  g.lineCap = g.lineJoin = "round";
  const path = new Path2D(d);
  if (solid) g.fill(path);
  g.stroke(path);
  return { src: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height, box };
}
