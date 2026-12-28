/**
 * Texto y notas del tablero: valores, reparto en líneas y dibujo. PURO (sin DOM ni red), para probarlo con
 * `node --test`. La imagen se deriva del texto y nunca se guarda: aquí el mismo texto da siempre las mismas medidas,
 * esté o no cargada la tipografía (`noteFonts.ts` la trae y la registra con `registerFace`).
 */
import type { BrandIdentity, NoteFont, NoteWeight, StudioNote } from "../../lib/noa44StudioTypes.ts";

export const NOTE_MAX = 190;
/** Ancho del dibujo de una nota y lo que ocupa en el tablero. */
const NOTE_WIDTH = 800;
const NOTE_BOARD = 264;
/** px del dibujo por px del tablero. */
export const UNIT = NOTE_WIDTH / NOTE_BOARD;

export const NOTE_WEIGHTS: readonly NoteWeight[] = [400, 600, 700, 800];
export const NOTE_SIZE = { min: 16, max: 144 };
export const NOTE_LINE = { min: 1, max: 1.8 };
export const NOTE_RADIUS = 32;

/** Ancho de cada carácter ASCII (del espacio a «~») en centésimas del tamaño de letra: el peso más ancho de la familia. */
const table = (widths: string) => widths.split(" ").map((n) => Number(n) / 100);

interface Family {
  label: string;
  /** Lo que se usa mientras carga, o si no carga. */
  fallback: string;
  /** Altura de la letra sobre y bajo la línea, en proporción al tamaño. */
  ascent: number;
  descent: number;
  widths: number[];
}

export const NOTE_FONTS: Record<NoteFont, Family> = {
  sans: {
    label: "DM Sans",
    fallback: "'DM Sans', Helvetica, Arial, sans-serif",
    ascent: 0.97,
    descent: 0.24,
    widths: table("27 32 38 87 61 92 79 21 41 41 52 59 26 58 26 43 71 37 58 61 66 63 64 54 64 64 26 29 59 59 59 54 105 72 65 74 71 59 56 78 72 28 55 66 57 89 74 79 62 79 64 61 61 69 71 103 68 64 59 39 43 39 69 74 24 59 66 61 66 61 38 60 63 28 28 59 28 95 63 62 66 66 42 54 44 63 57 83 58 61 50 48 28 48 59"),
  },
  display: {
    label: "Sora",
    fallback: "Sora, 'DM Sans', Helvetica, Arial, sans-serif",
    ascent: 0.97,
    descent: 0.22,
    widths: table("23 33 52 74 66 91 75 27 40 40 58 60 28 51 28 43 77 43 64 64 69 66 70 62 68 70 28 28 60 59 60 57 113 79 70 81 80 60 56 84 81 34 65 78 57 99 89 87 68 87 74 69 63 79 75 108 73 66 66 40 43 40 64 60 30 60 71 62 71 63 39 69 66 35 35 67 33 99 66 69 71 71 43 57 44 65 61 95 62 58 51 40 38 40 56"),
  },
  serif: {
    label: "Editorial Serif",
    fallback: "'Playfair Display', Georgia, 'Times New Roman', serif",
    ascent: 0.96,
    descent: 0.22,
    widths: table("25 30 40 64 60 75 92 22 33 33 50 59 28 50 28 38 66 39 54 50 54 48 58 48 58 57 30 30 61 65 61 53 89 68 69 72 80 65 60 75 82 39 38 74 62 95 73 81 66 81 71 60 69 70 68 99 71 64 61 34 38 34 54 60 30 53 60 50 61 51 36 57 62 33 31 60 32 91 62 57 61 60 48 47 36 62 52 80 55 53 48 35 27 35 68"),
  },
  condensed: {
    label: "Titular Condensado",
    fallback: "'Barlow Condensed', 'Avenir Next Condensed', 'Arial Narrow', Arial, sans-serif",
    ascent: 0.91,
    descent: 0.22,
    widths: table("20 29 39 63 46 79 63 19 35 35 37 45 23 34 24 45 46 30 46 45 51 45 46 43 45 45 30 25 45 45 45 47 77 51 48 47 48 45 43 48 49 24 47 51 44 56 53 48 48 47 49 46 49 48 51 71 49 50 42 36 45 36 44 44 24 46 46 45 46 45 31 46 46 23 23 47 22 69 46 46 46 46 34 43 30 46 46 64 47 45 38 37 21 37 50"),
  },
  mono: {
    label: "JetBrains Mono",
    fallback: "'JetBrains Mono', Menlo, Consolas, monospace",
    ascent: 0.97,
    descent: 0.24,
    widths: Array<number>(95).fill(0.6),
  },
};
export const NOTE_FONT_IDS = Object.keys(NOTE_FONTS) as NoteFont[];

/* ------------------------------------------------------------------ valores */

type Look = Required<Omit<StudioNote, "kind" | "text" | "color">>;

export const newLook = (kind: StudioNote["kind"]): Look => ({
  font: "sans",
  size: kind === "note" ? 24 : 44,
  weight: 700,
  align: "left",
  lineHeight: kind === "note" ? 1.25 : 1.15,
  bg: "",
  bgOpacity: 100,
  radius: kind === "note" ? 6 : 12,
  shadow: false,
});

const LOOK_KEYS = Object.keys(newLook("text")) as (keyof Look)[];
/** Guardada antes de que hubiera tipografías: conserva su dibujo tal cual. */
const isPlain = (note: StudioNote) => LOOK_KEYS.every((k) => note[k] === undefined);

/** Cambia una nota. Una antigua conserva su dibujo mientras no se le toque la letra o el diseño. */
export const restyle = (note: StudioNote, change: Partial<StudioNote>): StudioNote =>
  LOOK_KEYS.some((k) => k in change) ? { ...note, ...lookOf(note), ...change } : { ...note, ...change };

/** Todos los valores de una nota. Una antigua dice los que hacen que se siga viendo casi igual al editarla. */
export function lookOf(note: StudioNote): Look {
  if (isPlain(note)) return { ...newLook(note.kind), size: Math.round(PLAIN_SIZE / UNIT), lineHeight: 1.25 };
  const own = Object.fromEntries(LOOK_KEYS.flatMap((k) => (note[k] === undefined ? [] : [[k, note[k]]])));
  return { ...newLook(note.kind), ...own };
}

export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** Los valores conocidos y en rango de algo que viene de fuera (una copia importada). */
export function noteLook(raw: Record<string, unknown>): Partial<Look> {
  const out: Partial<Look> = {};
  const number = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
  const font = NOTE_FONT_IDS.find((f) => f === raw.font);
  const weight = NOTE_WEIGHTS.find((w) => w === raw.weight);
  const align = (["left", "center", "right"] as const).find((a) => a === raw.align);
  const size = number(raw.size, NOTE_SIZE.min, NOTE_SIZE.max);
  const lineHeight = number(raw.lineHeight, NOTE_LINE.min, NOTE_LINE.max);
  const bgOpacity = number(raw.bgOpacity, 0, 100);
  const radius = number(raw.radius, 0, NOTE_RADIUS);
  if (font) out.font = font;
  if (weight) out.weight = weight;
  if (align) out.align = align;
  if (size !== undefined) out.size = size;
  if (lineHeight !== undefined) out.lineHeight = lineHeight;
  if (raw.bg === "" || isHex(raw.bg)) out.bg = raw.bg;
  if (bgOpacity !== undefined) out.bgOpacity = bgOpacity;
  if (radius !== undefined) out.radius = radius;
  if (typeof raw.shadow === "boolean") out.shadow = raw.shadow;
  return out;
}

export const TEXT_PRESETS: readonly { name: string; look: Partial<Look>; badge?: true }[] = [
  { name: "Titular", look: { font: "display", size: 72, weight: 800, lineHeight: 1.05, align: "left", bg: "" } },
  { name: "Subtítulo", look: { font: "sans", size: 36, weight: 600, lineHeight: 1.2, align: "left", bg: "" } },
  { name: "Cuerpo", look: { font: "sans", size: 20, weight: 400, lineHeight: 1.45, align: "left", bg: "" } },
  // El fondo es el acento de la marca y la letra, la que contraste: los pone quien conoce el proyecto.
  { name: "Etiqueta / Badge", look: { font: "sans", size: 18, weight: 700, lineHeight: 1.2, align: "center", bgOpacity: 100, radius: 32, shadow: false }, badge: true },
];

/* ------------------------------------------------------------------ colores */

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Letra que se lee sobre un color; si es translúcido, contando el tablero que se ve detrás. */
export const inkOn = (hex: string, opacity = 100): string => {
  const board = channels("#0d0d10");
  const [r, g, b] = channels(hex).map((c, i) => (c * opacity + board[i] * (100 - opacity)) / 100);
  return r * 0.299 + g * 0.587 + b * 0.114 > 146 ? "#121016" : "#ffffff";
};

/** Los tres colores de la marca del cliente, sin repetidos. */
export const brandColors = (brand: BrandIdentity): (readonly [color: string, name: string])[] => {
  const all = [
    [brand.ink, "Tinta"],
    [brand.accent, "Acento"],
    [brand.paper, "Papel"],
  ] as const;
  return all.filter(([c], i) => isHex(c) && all.findIndex(([x]) => x.toLowerCase() === c.toLowerCase()) === i);
};

/* ------------------------------------------------------------------- líneas */

const WIDE = /[\p{Extended_Pictographic}\u2e80-\uffdc]/u;

/** Ancho aproximado de un carácter en negrita, en proporción al tamaño de letra. Tira a ancho: no recorta. */
const plainWidth = (c: string): number => {
  if (WIDE.test(c)) return 1.25;
  if (/[MWmw@%]/.test(c)) return 0.98;
  if (/\p{Lu}/u.test(c)) return 0.76;
  return /[ijltfrI.,:;'!|()[\]{} -]/.test(c) ? 0.42 : 0.63;
};

/** Ancho real en la familia. Una letra con tilde mide lo que su letra; de lo que no se conoce, lo más ancho. */
const fontWidth = (family: Family) => (c: string) => {
  if (WIDE.test(c)) return 1.25;
  if (/\p{M}/u.test(c)) return 0;
  const code = c.normalize("NFD").charCodeAt(0);
  return family.widths[code - 32] ?? Math.max(...family.widths);
};

type Measure = (c: string) => number;
const widthOf = (text: string, measure: Measure) => [...text].reduce((n, c) => n + measure(c), 0);

/** Parte en líneas de `max` (en tamaños de letra); una palabra más larga se corta. */
function noteLines(text: string, max: number, measure: Measure): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (line && widthOf(`${line} ${word}`, measure) > max) {
        lines.push(line);
        line = "";
      } else if (line) line += " ";
      for (const c of word) {
        if (line && widthOf(line + c, measure) > max) {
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

/* ------------------------------------------------------------------- dibujo */

/** Tipografías ya cargadas, como data URL: un SVG usado de imagen no ve las de la página. */
const faces = new Map<string, string>();
const faceKey = (font: NoteFont, weight: NoteWeight) => `${font} ${weight}`;
export const registerFace = (font: NoteFont, weight: NoteWeight, dataUrl: string) => void faces.set(faceKey(font, weight), dataUrl);
export const hasFace = (font: NoteFont, weight: NoteWeight) => faces.has(faceKey(font, weight));

export interface NoteArt {
  width: number;
  height: number;
  src: string;
}
const drawn = new WeakMap<StudioNote, { face: string | undefined; art: NoteArt }>();

/** Tipografía que lleva incrustada una nota. Una guardada antes no lleva ninguna: su dibujo no cambia de letra. */
export function faceOf(note: StudioNote): { font: NoteFont; weight: NoteWeight } | null {
  if (isPlain(note)) return null;
  const { font, weight } = lookOf(note);
  return { font, weight };
}

/** Medidas y dibujo de una nota. */
export function drawNote(note: StudioNote): NoteArt {
  const { font, weight } = lookOf(note);
  const face = faceOf(note) ? faces.get(faceKey(font, weight)) : undefined;
  const known = drawn.get(note);
  if (known && known.face === face) return known.art;
  const { width, height, body } = isPlain(note) ? plainBody(note) : styledBody(note);
  const own = face ? "NotaNOA, " : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (face ? `<style>@font-face{font-family:NotaNOA;font-weight:${weight};src:url(${face}) format("woff2")}</style>` : "") +
    `<g font-family="${own}${NOTE_FONTS[font].fallback}" font-weight="${weight}">${body}</g></svg>`;
  const art = { width, height, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
  drawn.set(note, { face, art });
  return art;
}

type Body = { width: number; height: number; body: string };
const PLAIN_SIZE = 58;

/** El dibujo de antes, sin tocar una medida: las notas guardadas llevan su alto calculado con él. */
function plainBody(note: StudioNote): Body {
  const isNote = note.kind === "note";
  const pad = isNote ? 48 : 8;
  const lines = noteLines(plainText(note.text), (NOTE_WIDTH - pad * 2) / PLAIN_SIZE, plainWidth);
  const top = isNote ? 104 : 8;
  const height = Math.round(Math.max(isNote ? 420 : 0, top + lines.length * PLAIN_SIZE * 1.25 + pad));
  const ink = isNote ? inkOn(note.color) : note.color;
  return {
    width: NOTE_WIDTH,
    height,
    body:
      (isNote
        ? `<rect width="100%" height="100%" rx="18" fill="${xml(note.color)}"/><text x="${pad}" y="70" font-size="26" fill="${ink}" opacity=".7">IDEA</text>`
        : "") +
      lines
        .map((l, i) => `<text x="${pad}" y="${top + PLAIN_SIZE * (0.9 + i * 1.25)}" font-size="${PLAIN_SIZE}" fill="${xml(ink)}">${xml(l)}</text>`)
        .join(""),
  };
}

function styledBody(note: StudioNote): Body {
  const isNote = note.kind === "note";
  const look = lookOf(note);
  const family = NOTE_FONTS[look.font];
  const size = look.size * UNIT;
  const measure = fontWidth(family);
  const card = isNote ? note.color : look.bg;
  // Con interlineado cerrado, tildes y colas salen de su renglón: el borde les deja lugar.
  const spill = (Math.max(0, family.ascent + family.descent - look.lineHeight) / 2) * size;
  const air = size * (look.shadow && !card ? 0.22 : 0.08);
  const padX = isNote ? 48 : card ? size * 0.55 : air;
  const padY = (isNote ? 48 : card ? size * 0.28 : air) + spill;
  // Letra grande, renglón más ancho: si no, entraría una sílaba por línea.
  const widest = Math.max(isNote ? NOTE_BOARD : 640, look.size * (isNote ? 9 : 12)) * UNIT;
  const lines = noteLines(plainText(note.text), (widest - padX * 2) / size / 1.01, measure);
  const width = Math.ceil(isNote ? widest : Math.max(...lines.map((l) => widthOf(l, measure))) * size * 1.01 + padX * 2);
  const top = isNote ? 104 + spill : padY;
  const height = Math.ceil(Math.max(isNote ? 420 : 0, top + lines.length * size * look.lineHeight + padY));
  const ink = isNote ? inkOn(card, look.bgOpacity) : note.color;
  const [x, anchor] = look.align === "center" ? [width / 2, "middle"] : look.align === "right" ? [width - padX, "end"] : [padX, "start"];
  const first = top + size * ((look.lineHeight - family.ascent - family.descent) / 2 + family.ascent);
  const n = (v: number) => Number(v.toFixed(2));
  return {
    width,
    height,
    body:
      (look.shadow
        ? `<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${n(size * 0.03)}" stdDeviation="${n(size * 0.055)}" flood-color="${inkOn(ink)}" flood-opacity=".6"/></filter>`
        : "") +
      (card
        ? `<rect width="100%" height="100%" rx="${n(Math.min(look.radius * UNIT, width / 2, height / 2))}" fill="${xml(card)}" fill-opacity="${look.bgOpacity / 100}"/>`
        : "") +
      `<g fill="${xml(ink)}" text-anchor="${anchor}"${look.shadow ? ` filter="url(#s)"` : ""}>` +
      (isNote ? `<text x="${n(x)}" y="70" font-size="26" opacity=".7">IDEA</text>` : "") +
      lines.map((l, i) => `<text x="${n(x)}" y="${n(first + i * size * look.lineHeight)}" font-size="${n(size)}">${xml(l)}</text>`).join("") +
      "</g>",
  };
}
