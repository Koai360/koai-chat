/**
 * Máscara de la edición por zonas, a partir de los puntos marcados. Parte PURA (sin DOM): se prueba con Node.
 *
 * Cada punto abarca un círculo de radio ajustable y, si se pide, el color parecido que lo rodea sin cortes
 * (tolerancia del punto), con el mismo criterio que el prototipo y el motor del servidor.
 */
export interface MaskPoint {
  x: number;
  y: number;
  /** Distancia de color admitida. */
  tolerance: number;
}

/** Píxel que cae bajo una coordenada 0..1. */
const pixelAt = (v: number, size: number) => Math.min(size - 1, Math.floor(v * size));

/** Marca en `zone` el color continuo alrededor del punto (4 vecinos). */
export function floodZone(zone: Uint8Array, data: Uint8ClampedArray, w: number, h: number, point: MaskPoint): void {
  const seed = pixelAt(point.y, h) * w + pixelAt(point.x, w);
  // Un punto sobre transparente no tiene color que seguir: le queda su círculo.
  if (!data[seed * 4 + 3]) return;
  const [r, g, b] = [data[seed * 4], data[seed * 4 + 1], data[seed * 4 + 2]];
  const limit = point.tolerance ** 2;
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let count = 0;
  const visit = (j: number) => {
    if (seen[j]) return;
    seen[j] = 1;
    const p = j * 4;
    if (!data[p + 3] || (data[p] - r) ** 2 + (data[p + 1] - g) ** 2 + (data[p + 2] - b) ** 2 > limit) return;
    zone[j] = 1;
    queue[count++] = j;
  };
  visit(seed);
  for (let i = 0; i < count; i++) {
    const j = queue[i];
    const x = j % w;
    if (x) visit(j - 1);
    if (x < w - 1) visit(j + 1);
    if (j >= w) visit(j - w);
    if (j < w * (h - 1)) visit(j + w);
  }
}

/** Marca en `zone` un círculo de `radius` píxeles. */
export function circleZone(zone: Uint8Array, w: number, h: number, point: Pick<MaskPoint, "x" | "y">, radius: number): void {
  const cx = pixelAt(point.x, w);
  const cy = pixelAt(point.y, h);
  for (let y = Math.max(0, Math.ceil(cy - radius)); y <= Math.min(h - 1, cy + radius); y++) {
    const half = Math.sqrt(radius ** 2 - (y - cy) ** 2);
    zone.fill(1, y * w + Math.max(0, Math.ceil(cx - half)), y * w + Math.min(w - 1, Math.floor(cx + half)) + 1);
  }
}

/** La misma zona a otro tamaño (píxel más cercano). */
export function shrinkZone(zone: Uint8Array, w: number, h: number, toW: number, toH: number): Uint8Array {
  const out = new Uint8Array(toW * toH);
  for (let y = 0; y < toH; y++) {
    const row = pixelAt((y + 0.5) / toH, h) * w;
    for (let x = 0; x < toW; x++) out[y * toW + x] = zone[row + pixelAt((x + 0.5) / toW, w)];
  }
  return out;
}

/** Píxeles editables. */
export const zoneArea = (zone: Uint8Array): number => zone.reduce((sum, v) => sum + v, 0);

/** Convenio de OpenAI: transparente = se puede editar; opaco = se conserva. */
export function maskPixels(zone: Uint8Array, out: Uint8ClampedArray): void {
  for (let i = 0; i < zone.length; i++) out[i * 4 + 3] = zone[i] ? 0 : 255;
}

/** Lo mismo que se va a mandar, pintado en lima sobre la base. */
export function tintPixels(zone: Uint8Array, out: Uint8ClampedArray): void {
  for (let i = 0; i < zone.length; i++) if (zone[i]) out.set([209, 255, 3, 175], i * 4);
}
