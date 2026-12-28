/** Datos de una pieza para diseño e imprenta. PURO, para probarlo con `node --test`. */
import {
  engineLabel,
  isEngineId,
  type ChargeEvent,
  type StudioAsset,
  type StudioProject,
} from "../../lib/noa44StudioTypes.ts";
import { rootOf } from "./board.ts";

/* ------------------------------------------------------------- procedencia */

export interface PieceOrigin {
  engine?: string;
  /** Milisegundos. */
  at?: number;
  prompt?: string;
  refs: { tag: string; name: string }[];
  /** Los datos son de la primera versión: esta se hizo a partir de ella en el lienzo. */
  inherited: boolean;
}

/** Con qué se hizo una pieza: su respuesta en la conversación; si se borró, lo que diga el consumo. */
export function pieceOrigin(p: StudioProject, a: StudioAsset, ledger: readonly ChargeEvent[]): PieceOrigin {
  const messages = p.threads.flatMap((t) => t.messages);
  for (const id of new Set([a.id, rootOf(a)])) {
    const inherited = id !== a.id;
    const reply = messages.filter((m) => m.result?.assetId === id).at(-1);
    const charge = ledger.find((c) => c.project_id === p.id && c.asset_id === id);
    if (!reply && !charge) continue;
    const talk = p.threads.find((t) => reply && t.messages.includes(reply))?.messages ?? [];
    // Una copia importada no guarda las llaves; si es de antes, su pedido es el último antes de la respuesta.
    const asked = reply?.replyTo || reply?.askedIn
      ? messages.find((m) => (reply.replyTo ? m.plan?.requestId === reply.replyTo : m.id === reply.askedIn))
      : talk.slice(0, reply && talk.indexOf(reply)).filter((m) => m.plan).at(-1);
    const plan = asked?.plan;
    const used = reply?.result?.detail.split(" · ")[0];
    const engine = isEngineId(used) ? used : (plan?.engine ?? charge?.model);
    return {
      engine: isEngineId(engine) ? engineLabel(engine) : engine,
      at: reply?.at ?? (Date.parse(charge!.occurred_at) || undefined),
      prompt: plan?.source || a.prompt,
      refs: plan?.refs.map(({ tag, name }) => ({ tag, name })) ?? [],
      inherited,
    };
  }
  return { prompt: a.prompt, refs: [], inherited: Boolean(a.prompt && !a.sourceId) };
}

/* ----------------------------------------------------------------- archivo */

export const isSvgType = (type: string) => /^image\/svg\+xml\b/i.test(type);
/** Lo que se sabe sin abrirla: una nota se dibuja en SVG pero se entrega en PNG. */
export const isSvg = (a: Pick<StudioAsset, "src" | "note">): boolean =>
  !a.note && (a.src.startsWith("data:") ? isSvgType(a.src.slice(5)) : /\.svg(?:[?#]|$)/i.test(a.src));

export const formatName = (type: string): string =>
  isSvgType(type) ? "SVG" : type === "image/jpeg" ? "JPG" : /^image\/(\w+)/.exec(type)?.[1].toUpperCase() ?? "Imagen";

export const formatBytes = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Bytes que ocupa lo que lleva una data URL. */
export function dataUrlBytes(src: string): number {
  const comma = src.indexOf(",");
  const body = src.slice(comma + 1);
  if (!/;base64$/i.test(src.slice(0, comma))) return new TextEncoder().encode(decodeURIComponent(body)).length;
  return Math.floor((body.length * 3) / 4) - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0);
}

const DPI = 300;
/** Lo más grande que se imprime sin perder nitidez, en pulgadas y centímetros. */
export function printSize(width: number, height: number): string {
  const [w, h] = [width / DPI, height / DPI];
  const n = (v: number) => v.toFixed(v < 1 ? 2 : 1);
  return `${n(w)} × ${n(h)} in · ${n(w * 2.54)} × ${n(h * 2.54)} cm @ ${DPI} DPI`;
}

/* ------------------------------------------------------------------ paleta */

/**
 * De 1 a `max` colores que dominan en unos píxeles RGBA, del que más ocupa al que menos. Son colores que ESTÁN en
 * la imagen (el más repetido de cada grupo), no promedios: el lima de un logotipo sale con su valor exacto.
 */
export function dominantColors(data: Uint8ClampedArray, max = 6): string[] {
  interface Group { n: number; r: number; g: number; b: number; exact: Map<number, number> }
  const groups = new Map<number, Group>();
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const group = groups.get(key) ?? { n: 0, r: 0, g: 0, b: 0, exact: new Map<number, number>() };
    groups.set(key, group);
    group.n++;
    group.r += r;
    group.g += g;
    group.b += b;
    const rgb = (r << 16) | (g << 8) | b;
    group.exact.set(rgb, (group.exact.get(rgb) ?? 0) + 1);
    total++;
  }
  const colors = [...groups.values()]
    .map(({ n, r, g, b, exact }) => ({
      n,
      mean: [r / n, g / n, b / n],
      hex: [...exact].reduce((a, x) => (x[1] > a[1] ? x : a))[0].toString(16).padStart(6, "0"),
    }))
    .sort((a, b) => b.n - a.n);
  // Primero, tonos bien distintos; si la imagen tiene pocos, se aceptan más parecidos hasta llegar a cuatro.
  let best: { n: number; mean: number[]; hex: string }[] = [];
  for (const apart of [64, 44, 28]) {
    const kept: typeof best = [];
    for (const c of colors) {
      const near = kept.find((k) => Math.hypot(...k.mean.map((v, i) => v - c.mean[i])) < apart);
      if (near) near.n += c.n;
      else kept.push({ ...c });
    }
    best = kept.filter((k) => k.n >= total * 0.01).sort((a, b) => b.n - a.n).slice(0, max);
    if (best.length >= 4) break;
  }
  return best.map((c) => `#${c.hex}`);
}
