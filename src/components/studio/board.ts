/**
 * Operaciones PURAS del tablero 4.4: posición, tamaño, orden, copias y páginas.
 * Sin DOM ni red, para probarlas con `node --test`.
 */
import {
  MAX_REFS,
  activePage,
  boardSize,
  engineLabel,
  galleryOrigin,
  isEngineId,
  mentionedReferences,
  newId,
  pageAssets,
  pageOf,
  pagesOf,
  removeAsset,
  renumberMentions,
  type StudioAsset,
  type StudioNote,
  type StudioPage,
  type StudioProject,
  type StudioThread,
} from "../../lib/noa44StudioTypes.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Corner = "nw" | "ne" | "sw" | "se";
export const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];

const MIN_SIDE = 24;
const MAX_SIDE = 9000;

export const boxOf = (a: StudioAsset): Box => ({ x: a.x, y: a.y, ...boardSize(a) });

export function boundsOf(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

export const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Estira desde una esquina con la opuesta fija. Conserva la proporción salvo que sea `free`. */
export function resizeBox(box: Box, corner: Corner, dx: number, dy: number, free = false): Box {
  const left = corner.endsWith("w");
  const top = corner.startsWith("n");
  const gx = left ? -dx : dx;
  const gy = top ? -dy : dy;
  const side = (n: number) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, n));
  let w: number;
  let h: number;
  if (free) {
    w = side(box.w + gx);
    h = side(box.h + gy);
  } else {
    const long = Math.max(box.w, box.h);
    const wanted = 1 + (gx * box.w + gy * box.h) / (box.w ** 2 + box.h ** 2);
    const k = Math.min(MAX_SIDE / long, Math.max(MIN_SIDE / long, wanted));
    w = box.w * k;
    h = box.h * k;
  }
  return { x: left ? box.x + box.w - w : box.x, y: top ? box.y + box.h - h : box.y, w, h };
}

/** Cambia posición (y tamaño, si viene) de las piezas que sigan en el proyecto. */
export function placeBoxes(p: StudioProject, boxes: ReadonlyMap<string, { x: number; y: number; w?: number; h?: number }>): StudioProject {
  return { ...p, assets: p.assets.map((a) => (boxes.has(a.id) ? { ...a, ...boxes.get(a.id) } : a)) };
}

export const moveBy = (p: StudioProject, ids: readonly string[], dx: number, dy: number): StudioProject =>
  placeBoxes(p, new Map(p.assets.filter((a) => ids.includes(a.id)).map((a) => [a.id, { x: a.x + dx, y: a.y + dy }])));

/** Cuadrícula desde la esquina de lo elegido, con aire para los títulos. */
export function arrangeGrid(p: StudioProject, ids: readonly string[]): StudioProject {
  const list = p.assets.filter((a) => ids.includes(a.id));
  if (!list.length) return p;
  const boxes = list.map(boxOf);
  const origin = boundsOf(boxes);
  const columns = Math.ceil(Math.sqrt(list.length * 1.4));
  const stepX = Math.max(...boxes.map((b) => b.w)) + 38;
  const stepY = Math.max(...boxes.map((b) => b.h)) + 64;
  return placeBoxes(
    p,
    new Map(list.map((a, i) => [a.id, { x: origin.x + (i % columns) * stepX, y: origin.y + Math.floor(i / columns) * stepY }])),
  );
}

/** Una fila: mismo borde superior y separación pareja, en el orden en que estaban. */
export function alignRow(p: StudioProject, ids: readonly string[]): StudioProject {
  const list = p.assets.filter((a) => ids.includes(a.id)).sort((a, b) => a.x - b.x);
  if (!list.length) return p;
  const origin = boundsOf(list.map(boxOf));
  let x = origin.x;
  const boxes = new Map<string, { x: number; y: number }>();
  for (const a of list) {
    boxes.set(a.id, { x, y: origin.y });
    x += boardSize(a).w + 32;
  }
  return placeBoxes(p, boxes);
}

/** Trae al frente o manda al fondo, sin cambiar el orden entre las movidas. */
export function stackPieces(p: StudioProject, ids: readonly string[], to: "front" | "back"): StudioProject {
  const moved = p.assets.filter((a) => ids.includes(a.id));
  const rest = p.assets.filter((a) => !ids.includes(a.id));
  return { ...p, assets: to === "front" ? [...rest, ...moved] : [...moved, ...rest] };
}

/** Un lugar hacia el frente (1) o el fondo (-1) entre las piezas de su página. */
export function shiftLayer(p: StudioProject, id: string, by: 1 | -1): StudioProject {
  const asset = p.assets.find((a) => a.id === id);
  if (!asset) return p;
  const layers = pageAssets(p, pageOf(p, asset));
  const other = layers[layers.indexOf(asset) + by];
  if (!other) return p;
  return { ...p, assets: p.assets.map((a) => (a === asset ? other : a === other ? asset : a)) };
}

export const editPiece = (p: StudioProject, id: string, patch: Partial<StudioAsset>): StudioProject => ({
  ...p,
  assets: p.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)),
});

/**
 * Referencias que quedan al elegir `ids` en la página abierta. Siguen las que ya estaban, en su orden,
 * si se eligieron, tienen puntos, el texto las nombra o son de otra página. Una nota nunca es referencia.
 */
export function referencesFor(p: StudioProject, t: StudioThread, ids: readonly string[]): { selection: string[]; full: boolean } {
  const here = new Set(pageAssets(p, activePage(p).id).map((a) => a.id));
  const images = ids.filter((id) => p.assets.some((a) => a.id === id && !a.note));
  const named = mentionedReferences(t);
  const kept = t.selection.filter(
    (id) => images.includes(id) || !here.has(id) || named.has(id) || t.points.some((x) => x.assetId === id),
  );
  const wanted = [...kept, ...images.filter((id) => !kept.includes(id))];
  return { selection: wanted.slice(0, MAX_REFS), full: wanted.length > MAX_REFS };
}

/** Cambia las referencias; el texto sin enviar sigue nombrando a las mismas imágenes. */
export const withReferences = (t: StudioThread, selection: string[]): StudioThread =>
  renumberMentions({ ...t, selection }, t.selection, selection);

/** Quita piezas del proyecto, con el texto de cada hilo al día. */
export function removePieces(p: StudioProject, ids: readonly string[]): StudioProject {
  const before = new Map(p.threads.map((t) => [t.id, t.selection]));
  const next = ids.reduce(removeAsset, p);
  return { ...next, threads: next.threads.map((t) => renumberMentions(t, before.get(t.id) ?? [], t.selection)) };
}

/** Hueco libre junto a una pieza: a la derecha, a la izquierda, debajo; si no, al final de la página. */
function besides(from: Box, size: { w: number; h: number }, taken: readonly Box[]): { x: number; y: number } {
  const gapX = 38;
  const gapY = 64;
  const right = from.x + from.w + gapX;
  const below = from.y + from.h + gapY;
  const spots = [
    { x: right, y: from.y },
    { x: from.x - size.w - gapX, y: from.y },
    { x: from.x, y: below },
    { x: right, y: below },
  ];
  const free = spots.find((s) => !taken.some((b) => overlaps({ ...s, w: size.w + 18, h: size.h + 36 }, b)));
  if (free) return free;
  const all = boundsOf(taken);
  return { x: all.x, y: all.y + all.h + gapY };
}

/* --------------------------------------------------------------- versiones */

const rootOf = (a: StudioAsset) => a.root ?? a.id;
export const versionOf = (a: StudioAsset): number => a.version ?? 1;

const sizeName = (width: number, height: number) => {
  const side = Math.max(width, height);
  return side <= 1376 ? "1K" : side <= 2752 ? "2K" : "4K";
};

/**
 * Segunda línea de la etiqueta de cada pieza: con qué se hizo y a qué tamaño quedó. El motor es el que
 * contestó el servidor o, si no se reconoce, el del pedido; una versión hereda el de su original y dice qué se le hizo.
 */
export function creditsOf(p: StudioProject, assets: readonly StudioAsset[]): Map<string, { source: string; detail: string }> {
  const messages = p.threads.flatMap((t) => t.messages);
  const asked = new Map(messages.flatMap((m) => (m.plan?.requestId ? [[m.plan.requestId, m.plan.engine] as const] : [])));
  const engines = new Map<string, string>();
  for (const { result, replyTo } of messages) {
    if (!result) continue;
    const used = result.detail.split(" · ")[0];
    const engine = isEngineId(used) ? used : asked.get(replyTo ?? "");
    if (engine) engines.set(result.assetId, engineLabel(engine));
  }
  const byId = new Map(p.assets.map((a) => [a.id, a]));
  return new Map(
    assets.map((a) => {
      // El original pudo borrarse del tablero: su respuesta sigue en la conversación.
      const first = byId.get(rootOf(a)) ?? a;
      const source =
        engines.get(a.id) ??
        engines.get(rootOf(a)) ??
        (a.sketch ? "Dibujo a mano" : first.operation === "Generada" ? "Imagen generada" : galleryOrigin(a) ? "Imagen de galería" : "Archivo");
      const made = versionOf(a) > 1 && a.operation ? `${a.operation} · ` : "";
      return [a.id, { source, detail: made + sizeName(a.width, a.height) }];
    }),
  );
}

/** Trazo suave que pasa por el medio de cada par de puntos. Sirve para el SVG y para el lienzo. */
export function strokePath(points: readonly { x: number; y: number }[]): string {
  const [first, ...rest] = points;
  if (!first) return "";
  const n = (v: number) => v.toFixed(2);
  let d = `M${n(first.x)} ${n(first.y)}`;
  rest.forEach((p, i) => {
    const next = rest[i + 1];
    d += next ? ` Q${n(p.x)} ${n(p.y)} ${n((p.x + next.x) / 2)} ${n((p.y + next.y) / 2)}` : ` L${n(p.x)} ${n(p.y)}`;
  });
  return d;
}

/** Todas las versiones de una pieza, de la primera a la última. */
export const familyOf = (assets: readonly StudioAsset[], a: StudioAsset): StudioAsset[] =>
  assets.filter((x) => rootOf(x) === rootOf(a)).sort((x, y) => versionOf(x) - versionOf(y));

/**
 * Añade una versión nueva junto a la pieza de la que sale. Con `image` son píxeles nuevos: deja de
 * ser la imagen de la galería, pero conserva de cuál salió.
 */
export function addVersion(
  p: StudioProject,
  sourceId: string,
  operation: string,
  image?: Pick<StudioAsset, "src" | "width" | "height">,
): { project: StudioProject; id: string } | null {
  const source = p.assets.find((a) => a.id === sourceId);
  if (!source) return null;
  const base: StudioAsset = image ? { ...source, ...image, sourceId: undefined, derivedFrom: galleryOrigin(source) } : source;
  const box = boxOf(source);
  // Mismo ancho que la original: se comparan a la misma escala.
  const size = image ? { w: box.w, h: (box.w * image.height) / image.width } : { w: box.w, h: box.h };
  const page = pageOf(p, source);
  const copy: StudioAsset = {
    ...base,
    id: newId("a"),
    page,
    ...size,
    ...besides(box, size, pageAssets(p, page).map(boxOf)),
    root: rootOf(source),
    version: Math.max(...familyOf(p.assets, source).map(versionOf)) + 1,
    operation,
  };
  return { project: { ...p, assets: [...p.assets, copy] }, id: copy.id };
}

/** Copia las piezas elegidas junto a cada original. */
export function duplicatePieces(p: StudioProject, ids: readonly string[]): { project: StudioProject; ids: string[] } {
  let project = p;
  const copies: string[] = [];
  for (const id of ids) {
    const added = addVersion(project, id, "Duplicado");
    if (!added) continue;
    project = added.project;
    copies.push(added.id);
  }
  return { project, ids: copies };
}

/* ----------------------------------------------------------------- páginas */

/** Página nueva y abierta. */
export function addPage(p: StudioProject): StudioProject {
  const pages = pagesOf(p);
  const taken = new Set(pages.map((x) => x.name));
  let n = pages.length + 1;
  while (taken.has(`Página ${n}`)) n++;
  const page: StudioPage = { id: newId("pag"), name: `Página ${n}` };
  return { ...p, pages: [...pages, page], activePageId: page.id };
}

export const renamePage = (p: StudioProject, id: string, name: string): StudioProject => ({
  ...p,
  pages: pagesOf(p).map((x) => (x.id === id ? { ...x, name: name.trim().slice(0, 60) || x.name } : x)),
});

/** Solo una página vacía, y nunca la última que queda. */
export function removePage(p: StudioProject, id: string): StudioProject {
  const pages = pagesOf(p);
  if (pages.length < 2 || !pages.some((x) => x.id === id) || pageAssets(p, id).length) return p;
  const rest = pages.filter((x) => x.id !== id);
  return { ...p, pages: rest, activePageId: activePage(p).id === id ? rest[0].id : p.activePageId };
}

/* ------------------------------------------------------------ texto y notas */

export const NOTE_MAX = 190;
const NOTE_WIDTH = 800;

/** Contraste del texto de una nota sobre su papel. */
const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 146 ? "#121016" : "#ffffff";
};

/** Ancho aproximado de un carácter en negrita, en proporción al tamaño de letra. Tira a ancho: no recorta. */
const charWidth = (c: string): number => {
  if (/[\p{Extended_Pictographic}\u2e80-\uffdc]/u.test(c)) return 1.25;
  if (/[MWmw@%]/.test(c)) return 0.98;
  if (/\p{Lu}/u.test(c)) return 0.76;
  return /[ijltfrI.,:;'!|()[\]{} -]/.test(c) ? 0.42 : 0.63;
};
const textWidth = (text: string) => [...text].reduce((n, c) => n + charWidth(c), 0);

/** Parte en líneas de `max` (en tamaños de letra); una palabra más larga se corta. */
function noteLines(text: string, max: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (line && textWidth(`${line} ${word}`) > max) {
        lines.push(line);
        line = "";
      } else if (line) line += " ";
      for (const c of word) {
        if (line && textWidth(line + c) > max) {
          lines.push(line);
          line = "";
        }
        line += c;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Sin medio emoji ni caracteres de control: con ellos el dibujo falla entero. */
export const plainText = (s: string): string => s.replace(/\p{Cs}|[^\n\t\P{Cc}]|[\ufffe\uffff]/gu, "");

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Medidas y dibujo de una nota. La imagen se deriva del texto: nunca se guarda. */
export function drawNote(note: StudioNote): { width: number; height: number; src: string } {
  const isNote = note.kind === "note";
  const size = 58;
  const pad = isNote ? 48 : 8;
  const lines = noteLines(plainText(note.text), (NOTE_WIDTH - pad * 2) / size);
  const top = isNote ? 104 : 8;
  const height = Math.round(Math.max(isNote ? 420 : 0, top + lines.length * size * 1.25 + pad));
  const ink = isNote ? inkOn(note.color) : note.color;
  const font = `font-family="DM Sans, Helvetica, Arial, sans-serif"`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${NOTE_WIDTH}" height="${height}" viewBox="0 0 ${NOTE_WIDTH} ${height}">` +
    (isNote
      ? `<rect width="100%" height="100%" rx="18" fill="${xml(note.color)}"/><text x="${pad}" y="70" ${font} font-size="26" font-weight="700" fill="${ink}" opacity=".7">IDEA</text>`
      : "") +
    lines
      .map((l, i) => `<text x="${pad}" y="${top + size * (0.9 + i * 1.25)}" ${font} font-size="${size}" font-weight="700" fill="${xml(ink)}">${xml(l)}</text>`)
      .join("") +
    "</svg>";
  return { width: NOTE_WIDTH, height, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
}

/** Lo que se pinta de una pieza: su imagen o el dibujo de la nota. */
export const pieceSrc = (a: StudioAsset): string => (a.note ? drawNote(a.note).src : a.src);

export const noteName = (note: StudioNote): string => note.text.replace(/\s+/g, " ").trim().slice(0, 38).replace(/\p{Cs}/gu, "");

/** Nota nueva centrada en un punto del tablero. */
export function addNote(p: StudioProject, note: StudioNote, at: { x: number; y: number }): { project: StudioProject; id: string } {
  const { width, height } = drawNote(note);
  const w = 264;
  const h = (w * height) / width;
  const asset: StudioAsset = {
    id: newId("a"),
    name: noteName(note),
    src: "",
    width,
    height,
    w,
    h,
    x: at.x - w / 2,
    y: at.y - h / 2,
    page: activePage(p).id,
    note,
  };
  return { project: { ...p, assets: [...p.assets, asset] }, id: asset.id };
}

/** Cambia el texto o el color y conserva el ancho que tenía en el tablero. */
export function editNote(p: StudioProject, id: string, note: StudioNote): StudioProject {
  const asset = p.assets.find((a) => a.id === id);
  if (!asset) return p;
  const { width, height } = drawNote(note);
  const { w } = boardSize(asset);
  return editPiece(p, id, { note, name: noteName(note), width, height, w, h: (w * height) / width });
}
