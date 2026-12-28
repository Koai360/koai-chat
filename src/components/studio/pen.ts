/** Lápiz del lienzo: modos, forma de cada trazo y qué se le manda a NOA. PURO, para probarlo con `node --test`. */
import type { StudioAsset } from "../../lib/noa44StudioTypes.ts";
import { boundsOf, boxOf, overlaps, strokePath, type Box } from "./board.ts";

export type PenMode = "free" | "arrow" | "rect" | "highlight";

export interface Pen {
  mode: PenMode;
  color: string;
  /** px de pantalla. */
  width: number;
}

export const PEN_WIDTHS: readonly (readonly [width: number, name: string])[] = [
  [2, "Fino"],
  [5, "Medio"],
  [10, "Grueso"],
  [20, "Marcador"],
];
export const PEN_COLORS: readonly (readonly [color: string, name: string])[] = [
  ["#d1ff03", "Lima"],
  ["#ffffff", "Blanco"],
  ["#ff4d5a", "Rojo corrección"],
  ["#44ddfc", "Azul"],
  ["#111114", "Negro"],
];
export const HIGHLIGHT_ALPHA = 0.38;
export const penAlpha = (mode: PenMode) => (mode === "highlight" ? HIGHLIGHT_ALPHA : 1);

interface Point {
  x: number;
  y: number;
}

/**
 * Lo que se dibuja, en un solo trazado: así el resaltador no se oscurece donde se cruza. `solid`: además se
 * rellena (la punta de la flecha). `box`: lo que ocupa, con el grosor incluido.
 */
export function penShape(mode: PenMode, points: readonly Point[], width: number): { d: string; solid: boolean; box: Box } {
  const around = (list: readonly Point[], pad: number): Box => {
    const area = boundsOf(list.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
    return { x: area.x - pad, y: area.y - pad, w: area.w + pad * 2, h: area.h + pad * 2 };
  };
  const [a, b] = [points[0], points[points.length - 1]];
  const n = (v: number) => v.toFixed(2);
  if (mode === "arrow") {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const head = Math.min(width * 4, length * 0.6);
    const base = { x: b.x - ux * head, y: b.y - uy * head };
    const half = head * 0.42;
    const left = { x: base.x - uy * half, y: base.y + ux * half };
    const right = { x: base.x + uy * half, y: base.y - ux * half };
    return {
      d: `M${n(a.x)} ${n(a.y)} L${n(base.x)} ${n(base.y)} M${n(left.x)} ${n(left.y)} L${n(b.x)} ${n(b.y)} L${n(right.x)} ${n(right.y)} Z`,
      solid: true,
      box: around([a, b, left, right], width),
    };
  }
  if (mode === "rect") {
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
    const [w, h] = [Math.abs(b.x - a.x), Math.abs(b.y - a.y)];
    const r = Math.min(width * 2.2, w / 2, h / 2);
    const turn = (dx: number, dy: number) => `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
    return {
      d: `M${n(x + r)} ${n(y)} h${n(w - r * 2)} ${turn(r, r)} v${n(h - r * 2)} ${turn(-r, r)} h${n(r * 2 - w)} ${turn(-r, -r)} v${n(r * 2 - h)} ${turn(r, -r)} Z`,
      solid: false,
      box: around([a, b], width),
    };
  }
  return { d: strokePath(points), solid: false, box: around(points, width * 1.5) };
}

/**
 * Lo que entra en el boceto para NOA: los trazos a la vista, encima de todo, y las imágenes que tocan. Si se
 * eligieron imágenes, manda esa elección y van solo sus trazos.
 */
export function sketchScene(visible: readonly StudioAsset[], picked: readonly string[]): { bases: StudioAsset[]; strokes: StudioAsset[] } {
  const all = visible.filter((a) => a.sketch);
  const touches = (a: StudioAsset, b: StudioAsset) => overlaps(boxOf(a), boxOf(b));
  const chosen = visible.filter((a) => !a.sketch && !a.note && picked.includes(a.id));
  const over = all.filter((s) => chosen.some((a) => touches(a, s)));
  if (over.length) {
    const notes = visible.filter((a) => a.note && chosen.some((b) => touches(a, b)));
    return { bases: visible.filter((a) => chosen.includes(a) || notes.includes(a)), strokes: over };
  }
  return { bases: visible.filter((a) => !a.sketch && all.some((s) => touches(a, s))), strokes: all };
}
