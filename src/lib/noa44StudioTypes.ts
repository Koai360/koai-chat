/**
 * NOA 4.4 · Creación de imágenes — tipos y helpers PUROS (sin DOM, sin red).
 *
 * El plan de Dirección de arte y el registro de consumo siguen el contrato de
 * `motor-noa.mjs` / `formato-eventos.json` del prototipo 4.4. Nada aquí llama a un
 * proveedor: el navegador nunca ve claves ni despacha trabajos facturables.
 */

export const MAX_REFS = 10;
export const MAX_POINTS = 10;
export const GROK_MAX_REFS = 5;
export const MAX_LEDGER_ROWS = 20_000;
export const MAX_LEDGER_BYTES = 8 * 1024 * 1024;

/* ------------------------------------------------------------------ motores */

export type EngineId =
  | "auto"
  | "gpt-image-2.6-flare"
  | "gpt-image-2.6-sunburst"
  | "gemini-nano-banana-3"
  | "flux-3-image"
  | "grok-imagine-image-2.0"
  | "recraftv4_vector"
  | ToolEngine
  /** De proyectos anteriores: se leen, pero ya no se eligen (ver `pickEngine`). */
  | "recraft"
  | "topaz";

export type TopazModel = "topaz-wonder-3.5" | "topaz-recover-3";
/** Motores de las herramientas sobre una imagen. El nombre es el que espera `/plans`. */
export type ToolEngine = TopazModel | "Recraft · quitar fondo" | "Recraft · vectorización";

export interface EngineInfo {
  id: EngineId;
  label: string;
  hint: string;
}

/** Los del selector: crean o editan una imagen. Ampliar, quitar el fondo y vectorizar son herramientas de la pieza. */
export const ENGINES: readonly EngineInfo[] = [
  { id: "auto", label: "Auto", hint: "NOA elige según la tarea: crear, editar, combinar o cambiar zonas." },
  { id: "gpt-image-2.6-flare", label: "GPT Image 2.6 Flare", hint: "Crear desde cero, sin referencias." },
  { id: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst", hint: "Editar con referencias y cambios por zonas marcadas." },
  { id: "gemini-nano-banana-3", label: "Nano Banana 3", hint: "Rápido y fotorrealista; combina varias imágenes en una." },
  { id: "flux-3-image", label: "FLUX 3", hint: "Catálogo y producto hasta 4K, texturas y ángulos." },
  { id: "grok-imagine-image-2.0", label: "Grok Imagine 2.0", hint: `Carteles y tipografía creativa; hasta ${GROK_MAX_REFS} imágenes.` },
  { id: "recraftv4_vector", label: "Recraft V4 Vector (SVG)", hint: "Logos, íconos y gráficos vectoriales desde cero, sin referencias." },
];

const OTHER_LABELS: Partial<Record<EngineId, string>> = {
  "topaz-wonder-3.5": "Topaz Wonder 3.5",
  "topaz-recover-3": "Topaz Recover 3",
  "Recraft · quitar fondo": "Recraft · Quitar fondo IA",
  "Recraft · vectorización": "Recraft · Vectorizar a SVG",
  recraft: "Recraft",
  topaz: "Topaz",
};

export const engineLabel = (id: EngineId): string => ENGINES.find((e) => e.id === id)?.label ?? OTHER_LABELS[id] ?? id;

/** Cualquiera que pueda traer un proyecto guardado, también los que ya no están en el selector. */
export const isEngineId = (v: unknown): v is EngineId =>
  ENGINES.some((e) => e.id === v) || (typeof v === "string" && Object.hasOwn(OTHER_LABELS, v));

/** El motor de un hilo tal como se puede elegir hoy: «Topaz» y «Recraft» de antes quedan en Auto. */
export const pickEngine = (id: EngineId): EngineId => (ENGINES.some((e) => e.id === id) ? id : "auto");

/* ------------------------------------------------------------------ salida */

/** Formatos del menú: nombre, proporción y medida en píxeles. */
export const OUTPUT_FORMATS: readonly (readonly [name: string, ratio: string, width: number, height: number])[] = [
  ["Catálogo", "4:3", 1600, 1200],
  ["Retrato", "3:4", 1200, 1600],
  ["Pantalla", "16:9", 1920, 1080],
  ["Póster", "2:3", 1200, 1800],
  ["Panorama", "21:9", 2520, 1080],
  ["Vertical largo", "9:21", 1080, 2520],
  ["Instagram", "4:5", 1440, 1800],
  ["Cuadrado", "1:1", 1440, 1440],
  ["Historias", "9:16", 1440, 2560],
  ["Google Ads", "1.91:1", 1200, 628],
  ["Mural", "30:23", 2400, 1840],
  ["Horizontal", "3:2", 1800, 1200],
];

const sameRatio = (width: number, height: number, w: number, h: number, margin: number) =>
  Math.abs((w * height) / (h * width) - 1) < margin;

export const formatOf = (width: number, height: number) =>
  OUTPUT_FORMATS.find(([, , w, h]) => sameRatio(width, height, w, h, 0.01));

/** Proporciones que admite cada motor; GPT Image recibe la medida en píxeles. */
export const ENGINE_RATIOS = {
  "gemini-nano-banana-3": ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
  "grok-imagine-image-2.0": ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "1:2", "2:1"],
  "flux-3-image": ["21:9", "2:1", "16:9", "3:2", "7:5", "4:3", "5:4", "1:1", "4:5", "3:4", "5:7", "2:3", "9:16", "1:2", "9:21"],
  recraftv4_vector: ["1:1", "2:1", "1:2", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "6:10", "14:10", "10:14", "16:9", "9:16"],
} as const satisfies Partial<Record<EngineId, readonly string[]>>;

/** Lo más grande que crea FLUX: su 4K, con el 10 % de margen del servidor. */
export const FLUX_MAX_PIXELS = 16_800_000 * 1.1;

/**
 * Tamaño para GPT Image: múltiplos de 16, lado ≤3840, hasta 3:1 y entre 655.360 y 8.294.400 píxeles.
 * Se busca entre los tamaños válidos el más parecido, para que redondear no rompa ningún límite.
 */
export function openAiSize(width: number, height: number): string {
  const ratio = width / height;
  if (Math.max(ratio, 1 / ratio) > 3)
    throw new Error("GPT Image admite como máximo una proporción de 3:1. Cambia la medida en Dirección.");
  const target = Math.min(8_294_400, Math.max(655_360, width * height));
  let best = "";
  let score = Infinity;
  for (let w = 16; w <= 3840; w += 16) {
    for (const h of [Math.floor(w / ratio / 16) * 16, Math.ceil(w / ratio / 16) * 16]) {
      const off = Math.abs(w / (h * ratio) - 1);
      if (h < 16 || h > 3840 || w > h * 3 || h > w * 3 || w * h < 655_360 || w * h > 8_294_400 || off > 0.02) continue;
      const next = Math.abs((w * h) / target - 1) + off * 5;
      if (next < score) [best, score] = [`${w}x${h}`, next];
    }
  }
  return best;
}

/** La proporción admitida más cercana, o `null`: el servidor rechaza una que se aparte más de 3 % de la salida. */
export function nearestRatio(width: number, height: number, options: readonly string[]): string | null {
  const off = (ratio: string) => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs((w * height) / (h * width) - 1);
  };
  const best = options.reduce((a, b) => (off(b) < off(a) ? b : a));
  return off(best) > 0.03 ? null : best;
}

/* ------------------------------------------------------------- modo Agente */

/** `agent`: NOA mira, responde y propone, sin cobrar. `image`: el texto va directo al motor. */
export type StudioMode = "agent" | "image";

/** Motores que nombra `POST /api/noa44/agent`. No son los de `/plans`: ver `noa44Agent.ts`. */
export const AGENT_ENGINES = [
  "auto",
  "gpt-image-2.6",
  "gpt-image-2.6-flare",
  "gpt-image-2.6-sunburst",
  "gemini-nano-banana-3",
  "flux-3-image",
  "grok-imagine-image-2.0",
  "recraftv4_vector",
] as const;
export type AgentEngine = (typeof AGENT_ENGINES)[number];

/** Imagen con la etiqueta que tenía en ese mensaje. Sin nombre: si se retira, aquí no queda nada suyo. */
export interface TaggedRef {
  id: string;
  tag: string;
}

/** Lo que NOA propone crear. No se envía ni se cobra hasta que la persona lo aprueba. */
export interface StudioProposal {
  summary: string;
  /** Nombra las imágenes con las etiquetas de `refs`; se renumeran al crear el plan. */
  prompt: string;
  engine: AgentEngine;
  width: number;
  height: number;
  refs: TaggedRef[];
  needsMask: boolean;
  /** Ausente: espera una decisión. */
  state?: "approved" | "discarded";
}

/** Herramienta de IA sobre UNA imagen, con el nombre que le da `POST /api/noa44/agent`. */
export type StudioTool = "upscale_topaz" | "remove_bg" | "vectorize_svg";

/** Herramienta que NOA propone usar. Como `StudioProposal`: ni se envía ni se cobra hasta que se aprueba. */
export interface StudioToolProposal {
  tool: StudioTool;
  summary: string;
  ref: TaggedRef;
  /** Medida de la imagen cuando NOA la vio. */
  width: number;
  height: number;
  /** Sólo al ampliar. */
  scale?: 2 | 4;
  model?: TopazModel;
  state?: "approved" | "discarded";
}

export type StudioZone = "general" | "private";

export const ROLES = [
  "Base",
  "Referencia",
  "Producto",
  "Color",
  "Estilo",
  "Fondo",
  "Iluminación",
  "Composición",
  "Logo",
  "Boceto / anotación",
] as const;
export type RefRole = (typeof ROLES)[number];

export interface StudioAsset {
  id: string;
  name: string;
  /** URL remota (galería) o data URL (archivo añadido desde el dispositivo). */
  src: string;
  width: number;
  height: number;
  /** Posición en el tablero (coordenadas del mundo, px). */
  x: number;
  y: number;
  /** Id en la galería cuando la pieza viene de allí. */
  sourceId?: string;
  /** Retiradas anteriores a la última vez que se comprobó que estaba en la galería general. */
  cleared?: string[];
  /**
   * Id en la galería de la imagen de la que salió esta copia (recorte, ajuste…). Sus píxeles son
   * los de aquella: si se retira de la galería, la copia se va con ella.
   */
  derivedFrom?: string;
  /** Página del tablero. Sin ella, o si ya no existe, está en la primera. */
  page?: string;
  /** Tamaño en el tablero si se cambió a mano; van juntos. */
  w?: number;
  h?: number;
  /** Oculta en el tablero (Capas). */
  hidden?: boolean;
  /** Texto o nota del tablero: se dibuja, no tiene `src` y nunca viaja como referencia. */
  note?: StudioNote;
  /** Primera versión de la familia, y número de esta dentro de ella. */
  root?: string;
  version?: number;
  /** Qué se hizo para obtener esta versión. */
  operation?: string;
  /** Trazo del lápiz, o una versión o copia suya. */
  sketch?: boolean;
  /** Con qué se pidió la imagen de la galería de la que sale (`name` lleva solo el comienzo). */
  prompt?: string;
  /** Id de la imagen en el servidor del estudio (subida o generada) y huella del `src` al que corresponde. */
  serverAssetId?: string;
  serverAssetKey?: string;
}

export type NoteFont = "sans" | "display" | "serif" | "condensed" | "mono";
export type NoteWeight = 400 | 600 | 700 | 800;

/** Lo opcional llegó después: una nota guardada sin nada de eso se dibuja como siempre. */
export interface StudioNote {
  kind: "note" | "text";
  text: string;
  /** De la letra en un texto; del papel en una nota. */
  color: string;
  font?: NoteFont;
  /** Tamaño de letra en px del tablero (16..144). */
  size?: number;
  weight?: NoteWeight;
  align?: "left" | "center" | "right";
  /** 1..1.8 */
  lineHeight?: number;
  /** Fondo de un texto; vacío = transparente. */
  bg?: string;
  /** Del fondo o del papel (0..100). */
  bgOpacity?: number;
  /** Esquinas del fondo o del papel (0..32). */
  radius?: number;
  shadow?: boolean;
}

export const isSvgType = (type: string) => /^image\/svg\+xml\b/i.test(type);
/** Lo que se sabe sin abrirla: una nota se dibuja en SVG pero se entrega en PNG. */
export const isSvg = (a: Pick<StudioAsset, "src" | "note">): boolean =>
  !a.note && (a.src.startsWith("data:") ? isSvgType(a.src.slice(5)) : /\.svg(?:[?#]|$)/i.test(a.src));

export interface StudioPage {
  id: string;
  name: string;
}

export interface StudioPoint {
  id: string;
  assetId: string;
  n: number;
  /** Coordenadas normalizadas 0..1 respecto a la imagen. */
  x: number;
  y: number;
  note: string;
  /** Tolerancia de color (10..180). */
  tol: number;
}

export interface BrandIdentity {
  name: string;
  ink: string;
  accent: string;
  paper: string;
}

export interface OutputSpec {
  format: "png" | "jpg" | "svg";
  width: number;
  height: number;
  count: number;
}

export interface ArtDirection {
  roles: Record<string, RefRole>;
  keep: string;
  copy: string;
  output: OutputSpec;
}

/**
 * Orden que se mandó a ejecutar. Se guarda ANTES de generar: repetir `body` con la misma llave devuelve su
 * estado y su imagen sin pagar otra vez.
 */
export interface StudioOrder {
  orderId: string;
  /** Cuerpo exacto de `POST /orders`: si cambia algo, el servidor lo toma por otro pedido. */
  body: Record<string, unknown>;
  at: number;
  /** Imagen de galería de la que sale: el resultado se retira con ella. */
  origin?: { id: string; cleared?: string[] };
}

/**
 * Mientras el servidor revisa las imágenes (hasta 8 min) la orden sigue «reservada» y todavía puede salir y cobrarse,
 * aunque se haya cortado la conexión. Pasado esto, una reservada ya no la ejecuta nadie.
 */
export const ORDER_LIMIT = 15 * 60_000;

/**
 * ¿Hay un pedido reciente sin desenlace? Crear otro encima puede terminar en dos cobros. Cuenta también el que
 * todavía no tiene orden (`pending`): puede estar saliendo desde un lienzo ya cerrado o desde otra pestaña.
 */
export const hasRecentOrder = (p: StudioProject, now = Date.now()): boolean =>
  p.threads.some((t) =>
    t.messages.some((m) => (m.order || (t.pending && m.plan?.requestId === t.pending)) && now - (m.order?.at ?? m.at) < ORDER_LIMIT),
  );

export interface StudioMessage {
  id: string;
  from: "user" | "noa";
  text: string;
  at: number;
  plan?: StudioPlan;
  /** `error`: no se envió o falló. `warning`: quedó sin confirmar. */
  tone?: "error" | "warning";
  /** Pieza que llegó con esta respuesta y su modelo y costo. */
  result?: { assetId: string; detail: string };
  /** Solicitud (`plan.requestId`) a la que responde. */
  replyTo?: string;
  /** En una copia importada (sin llaves): el mensaje con el pedido al que responde. */
  askedIn?: string;
  /** En el pedido: su orden, mientras no se sepa cómo terminó. */
  order?: StudioOrder;
  /** Pregunta o respuesta del modo Agente: no genera ni cobra. */
  agent?: true;
  /** Imágenes que NOA miró para este mensaje. */
  refs?: TaggedRef[];
  proposal?: StudioProposal;
  toolProposal?: StudioToolProposal;
  /** Todas las imágenes que NOA conocía al responder, incluidas las de la conversación: lo que dijo puede salir de cualquiera. */
  heard?: string[];
  /** Lo que NOA hizo en el lienzo. */
  note?: string;
  /** En un pedido que salió de una propuesta: el mensaje que la tiene. */
  offerId?: string;
}

export interface StudioThread {
  id: string;
  name: string;
  messages: StudioMessage[];
  draft: string;
  /** Referencias seleccionadas, en orden (@Imagen 1..10). */
  selection: string[];
  points: StudioPoint[];
  engine: EngineId;
  /** Ausente: el de fábrica (`threadMode`). */
  mode?: StudioMode;
  direction: ArtDirection;
  /** Id de la solicitud enviada cuya respuesta todavía no se registró. */
  pending?: string;
}

export interface StudioProject {
  id: string;
  /** Marca del último guardado (la pone el almacén). */
  rev?: string;
  /** Id del proyecto en el servidor; se crea al primer envío. */
  serverProjectId?: string;
  name: string;
  client: string;
  zone: StudioZone;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  brand: BrandIdentity;
  /** Piezas de TODAS las páginas, de la capa del fondo a la del frente. */
  assets: StudioAsset[];
  threads: StudioThread[];
  activeThreadId: string;
  /** Ausentes en los proyectos de una sola página. */
  pages?: StudioPage[];
  activePageId?: string;
}

export interface InitialAsset {
  id: string;
  url: string;
  prompt?: string;
  width?: number | null;
  height?: number | null;
  /** Obligatorio: una pieza privada que entre como general acabaría escrita en disco. */
  hidden: boolean;
}

export const newId = (prefix: string): string =>
  `${prefix}-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;

export const emptyBrand = (): BrandIdentity => ({ name: "", ink: "#000c2d", accent: "#d1ff03", paper: "#ffffff" });

export const emptyDirection = (): ArtDirection => ({
  roles: {},
  keep: "",
  copy: "",
  output: { format: "png", width: 1080, height: 1350, count: 1 },
});

export const newThread = (name: string, engine: EngineId = "auto"): StudioThread => ({
  id: newId("h"),
  name,
  messages: [],
  draft: "",
  selection: [],
  points: [],
  engine,
  direction: emptyDirection(),
});

export function newProject(name: string, client: string, zone: StudioZone, now: number): StudioProject {
  const thread = newThread("Hilo 1");
  return {
    id: newId("p"),
    name: name.trim().slice(0, 80) || "Sin título",
    client: client.trim().slice(0, 100),
    zone,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    brand: emptyBrand(),
    assets: [],
    threads: [thread],
    activeThreadId: thread.id,
  };
}

/** Lo normal es conversar con NOA. Un proyecto privado no sale a ningún proveedor: ahí no hay agente que ofrecer. */
export const threadMode = (p: Pick<StudioProject, "zone">, t: Pick<StudioThread, "mode">): StudioMode =>
  t.mode ?? (p.zone === "general" ? "agent" : "image");

export const activeThread = (p: StudioProject): StudioThread =>
  p.threads.find((t) => t.id === p.activeThreadId) ?? p.threads[0];

export const updateThread = (
  p: StudioProject,
  threadId: string,
  change: (t: StudioThread) => StudioThread,
): StudioProject => ({ ...p, threads: p.threads.map((t) => (t.id === threadId ? change(t) : t)) });

/* ------------------------------------------------------------------ tablero */

const BOARD_GAP = 40;
export const BOARD_CARD = 320;

/** Tamaño con el que una pieza se dibuja en el tablero (sin cambios a mano, lado mayor = BOARD_CARD). */
export function boardSize(a: Pick<StudioAsset, "width" | "height" | "w" | "h">): { w: number; h: number } {
  if (a.w && a.h) return { w: a.w, h: a.h };
  const w = a.width > 0 ? a.width : 1;
  const h = a.height > 0 ? a.height : 1;
  const scale = BOARD_CARD / Math.max(w, h);
  return { w: w * scale, h: h * scale };
}

/** Celda libre siguiente en una cuadrícula de 3 columnas. */
export function nextSlot(assets: readonly StudioAsset[]): { x: number; y: number } {
  const step = BOARD_CARD + BOARD_GAP;
  const taken = assets.map((a) => ({ ...boardSize(a), x: a.x, y: a.y }));
  for (let i = 0; ; i++) {
    const x = (i % 3) * step;
    const y = Math.floor(i / 3) * step;
    if (!taken.some((b) => b.x < x + BOARD_CARD && b.x + b.w > x && b.y < y + BOARD_CARD && b.y + b.h > y)) return { x, y };
  }
}

const FIRST_PAGE: StudioPage = { id: "pag-1", name: "Página 1" };

/** Siempre hay al menos una: los proyectos anteriores a las páginas tienen la primera implícita. */
export const pagesOf = (p: Pick<StudioProject, "pages">): StudioPage[] => (p.pages?.length ? p.pages : [FIRST_PAGE]);

export const activePage = (p: Pick<StudioProject, "pages" | "activePageId">): StudioPage => {
  const pages = pagesOf(p);
  return pages.find((x) => x.id === p.activePageId) ?? pages[0];
};

/** Página en la que está una pieza. */
export const pageOf = (p: Pick<StudioProject, "pages">, a: Pick<StudioAsset, "page">): string => {
  const pages = pagesOf(p);
  return (pages.find((x) => x.id === a.page) ?? pages[0]).id;
};

export const pageAssets = (p: StudioProject, pageId: string): StudioAsset[] =>
  p.assets.filter((a) => pageOf(p, a) === pageId);


/** Montaje de una imagen con lo que se rayó encima, hecho para que NOA lo mire. */
export const SKETCH_SHEET = "Boceto anotado";

/** Portada: la imagen más al frente (una nota no lo es; un trazo o un boceto, sólo si no hay otra). */
export const coverOf = (p: Pick<StudioProject, "assets">): StudioAsset | undefined => {
  const images = p.assets.filter((a) => !a.note);
  return images.filter((a) => !a.sketch && a.operation !== SKETCH_SHEET).at(-1) ?? images.at(-1);
};

/* ------------------------------------------------------------ referencias */

/** Alterna una referencia. Una pieza con puntos no se quita con un toque. */
export function toggleSelection(
  t: StudioThread,
  assetId: string,
): { thread: StudioThread; reason?: "full" | "has-points" } {
  if (t.selection.includes(assetId)) {
    if (t.points.some((p) => p.assetId === assetId)) return { thread: t, reason: "has-points" };
    return { thread: { ...t, selection: t.selection.filter((id) => id !== assetId) } };
  }
  if (t.selection.length >= MAX_REFS) return { thread: t, reason: "full" };
  return { thread: { ...t, selection: [...t.selection, assetId] } };
}

export function removeReference(t: StudioThread, assetId: string): StudioThread {
  return {
    ...t,
    selection: t.selection.filter((id) => id !== assetId),
    points: t.points.filter((p) => p.assetId !== assetId),
  };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export const nextPointNumber = (points: readonly StudioPoint[]): number | null => {
  for (let n = 1; n <= MAX_POINTS; n++) if (!points.some((p) => p.n === n)) return n;
  return null;
};

export function addPoint(
  t: StudioThread,
  assetId: string,
  x: number,
  y: number,
): { thread: StudioThread; point?: StudioPoint; reason?: "points-full" | "refs-full" } {
  const n = nextPointNumber(t.points);
  if (n === null) return { thread: t, reason: "points-full" };
  const selected = t.selection.includes(assetId);
  if (!selected && t.selection.length >= MAX_REFS) return { thread: t, reason: "refs-full" };
  const point: StudioPoint = { id: newId("m"), assetId, n, x: clamp01(x), y: clamp01(y), note: "", tol: 70 };
  return {
    point,
    thread: {
      ...t,
      selection: selected ? t.selection : [...t.selection, assetId],
      points: [...t.points, point],
    },
  };
}

/** Ocupa el lugar de una mención cuya imagen salió: lo que la rodea puede seguir hablando de ella. */
export const REMOVED_REF = "[imagen retirada]";

/** Saca de un plan ya enviado una pieza retirada y rehace el texto que se derivó de ella. */
function scrubPlan(plan: StudioPlan, assetId: string): StudioPlan {
  if (![...plan.refs, ...plan.points].some((x) => x.id === assetId)) return plan;
  const next = {
    ...plan,
    scrubbed: true as const,
    refs: plan.refs.filter((r) => r.id !== assetId),
    points: plan.points.filter((p) => p.id !== assetId),
  };
  return { ...next, instructions: planInstructions(next) };
}

/** Quita una pieza del proyecto y limpia referencias, puntos, roles y planes de todos los hilos. */
export function removeAsset(p: StudioProject, assetId: string): StudioProject {
  return {
    ...p,
    assets: p.assets.filter((a) => a.id !== assetId),
    threads: p.threads.map((t) => {
      const roles = { ...t.direction.roles };
      delete roles[assetId];
      return {
        ...removeReference(t, assetId),
        direction: { ...t.direction, roles },
        messages: t.messages.map((m) => (m.plan ? { ...m, plan: scrubPlan(m.plan, assetId) } : m)),
      };
    }),
  };
}

/* ------------------------------------- piezas que salieron de la galería */

/**
 * Id de galería → una marca única por cada vez que el servidor confirmó que pasó a privada o se
 * eliminó. Una pieza lleva las marcas que ya existían cuando se comprobó que estaba en la galería
 * general (`cleared`): si hay alguna que no conoce, se retiró después. Sin horas ni orden.
 */
export type RetiredPieces = ReadonlyMap<string, readonly string[]>;

/** Imagen de la galería de la que salen los píxeles de la pieza. */
export const galleryOrigin = (a: Pick<StudioAsset, "sourceId" | "derivedFrom">): string | undefined => a.sourceId ?? a.derivedFrom;

export const isRetired = (retired: RetiredPieces, a: StudioAsset): boolean => {
  const origin = galleryOrigin(a);
  return origin !== undefined && (retired.get(origin) ?? []).some((token) => !a.cleared?.includes(token));
};

/** Ids de las referencias que nombra lo que aún no se envió (`@Imagen N`). */
export function mentionedReferences(t: StudioThread): Set<string> {
  const text = [t.draft, t.direction.keep, ...t.points.map((p) => p.note)].join("\n");
  return new Set([...text.matchAll(/@imagen\s*(\d+)/gi)].flatMap((m) => t.selection[Number(m[1]) - 1] ?? []));
}

/** Al cambiar las referencias cambian los números: lo aún sin enviar sigue nombrando a las mismas imágenes. */
export function renumberMentions(t: StudioThread, before: readonly string[], after: readonly string[]): StudioThread {
  const fix = (text: string) =>
    text.replace(/@imagen\s*(\d+)/gi, (mention, n: string) => {
      const id = before[Number(n) - 1];
      if (!id) return mention;
      const next = after.indexOf(id) + 1;
      if (!next) return REMOVED_REF;
      return next === Number(n) ? mention : `@Imagen ${next}`;
    });
  return {
    ...t,
    draft: fix(t.draft),
    points: t.points.map((p) => ({ ...p, note: fix(p.note) })),
    direction: { ...t.direction, keep: fix(t.direction.keep) },
  };
}

/**
 * Retira de un proyecto general las piezas que pasaron a privadas o se eliminaron, con sus
 * referencias, puntos y roles. Quedan el proyecto, las otras piezas y los mensajes. La portada es
 * la última pieza, así que se recalcula sola. Sin cambios devuelve el MISMO objeto.
 */
export function retireGalleryPieces(p: StudioProject, retired: RetiredPieces): StudioProject {
  // Un proyecto privado nunca se escribe y se descarta al salir: puede tener piezas privadas.
  if (p.zone === "private" || !retired.size) return p;
  const gone = new Set(p.assets.filter((a) => isRetired(retired, a)).map((a) => a.id));
  if (!gone.size) return p;
  const known = new Set(p.assets.map((a) => a.id));
  const order = new Map(p.threads.map((t) => [t.id, t.selection.filter((id) => known.has(id))]));
  const cleaned = [...gone].reduce(removeAsset, p);
  return {
    ...cleaned,
    threads: cleaned.threads.map((t) => {
      const before = order.get(t.id) ?? [];
      // Una propuesta sin decidir que NOA escribió conociéndola puede describirla.
      const messages = t.messages.map((m) => {
        const { proposal, toolProposal: tool } = m;
        const touched = [...(proposal?.refs.map((r) => r.id) ?? []), ...(tool ? [tool.ref.id] : []), ...(m.heard ?? [])].some((id) => gone.has(id));
        if (!touched) return m;
        if (proposal && !proposal.state) return { ...m, proposal: { ...proposal, state: "discarded" as const } };
        return tool && !tool.state ? { ...m, toolProposal: { ...tool, state: "discarded" as const } } : m;
      });
      return renumberMentions({ ...t, messages }, before, before.filter((id) => !gone.has(id)));
    }),
  };
}

/* ------------------------------------------------------- plan de dirección */

export type StudioTask = "crear" | "editar" | "combinar" | "zonas" | "vectorizar" | "ampliar" | "fondo";

/** Lo que se aprobó, con el nombre de `POST /plans`: manda esto y el servidor no interpreta el texto. */
export type StudioOperation = "create" | "edit" | "mask" | "generate_vector" | "upscale" | "remove_bg" | "vectorize";

export interface PlanRef {
  id: string;
  tag: string;
  name: string;
  role: RefRole;
}

export interface StudioPlan {
  version: 1;
  projectId: string;
  threadId: string;
  client: string;
  scope: StudioZone;
  task: StudioTask;
  /** Falta en los planes de antes: ver `planOperation`. */
  operation?: StudioOperation;
  engine: Exclude<EngineId, "auto">;
  /** Id de modelo que espera `prepareRequest` de `motor-noa.mjs`. */
  model: string;
  /** Clave corta para `POST /plans` cuando el motor lo propuso NOA; sin ella va `engine`. */
  engineKey?: "gpt" | "nbp" | "grok";
  /** Lo pone el envío; sirve de llave de idempotencia. */
  requestId?: string;
  selection: "auto" | "explicit";
  source: string;
  refs: PlanRef[];
  points: { id: string; n: number; x: number; y: number; note: string; tolerance: number }[];
  brand: BrandIdentity;
  keep: string;
  copy: string;
  output: OutputSpec;
  qa: string[];
  errors: string[];
  warnings: string[];
  instructions: string;
  execution: "preview";
  /** Se le quitó una imagen retirada o borrada: su texto puede hablar de ella y no vuelve a salir. */
  scrubbed?: true;
}

const MENTIONS: [EngineId, RegExp][] = [
  ["auto", /@auto\b/i],
  ["gemini-nano-banana-3", /@(?:nano\s*banana|nbp)\b/i],
  ["gpt-image-2.6-flare", /@gpt(?:\s*image)?(?:\s*2\.6)?\s*flare\b/i],
  ["gpt-image-2.6-sunburst", /@gpt(?:\s*image)?(?:\s*2\.6)?\s*sunburst\b/i],
  // "@gpt" a secas: el modelo depende de si hay referencias (lo resuelve buildPlan).
  ["gpt-image-2.6-sunburst", /@gpt(?:\s*image)?\b/i],
  ["grok-imagine-image-2.0", /@grok\b/i],
  ["flux-3-image", /@flux\s*3?\b/i],
  // Lo que Recraft crea es un vector; vectorizar o quitar el fondo de una imagen se hace desde ella.
  ["recraftv4_vector", /@recraft\b/i],
  ["topaz", /@topaz\b/i],
];

/** Motor nombrado con @ en el mensaje (gana al selector). Primera mención. */
function firstMention(text: string): { id: EngineId; word: string } | null {
  let best: { at: number; id: EngineId; word: string } | null = null;
  for (const [id, re] of MENTIONS) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.at)) best = { at: m.index, id, word: m[0] };
  }
  return best;
}

export const mentionedEngine = (text: string): EngineId | null => firstMention(text)?.id ?? null;

function autoEngine(text: string, refs: number, points: number, output: OutputSpec): Exclude<EngineId, "auto"> {
  if (points) return "gpt-image-2.6-sunburst";
  if (refs >= 2) return "gemini-nano-banana-3";
  // Sólo un motor entrega SVG.
  if (output.format === "svg" && !refs) return "recraftv4_vector";
  const fits = output.width * output.height <= FLUX_MAX_PIXELS && nearestRatio(output.width, output.height, ENGINE_RATIOS["flux-3-image"]);
  if (fits && /cat[aá]logo|textura|[áa]ngulo de producto/i.test(text))
    return "flux-3-image";
  return refs ? "gpt-image-2.6-sunburst" : "gpt-image-2.6-flare";
}

/** Cómo se empieza un pedido: no cambia lo que se pide. Las comillas se quedan: lo citado es texto de la pieza, no una orden. */
const OPENING =
  /^(?:(?:@imagen\s*\d+|@[a-z]+|hola|noa|por favor|me|puedes|podr[ií]as|quiero|quisiera|necesito|hay que|vamos a|ahora|que|y|luego|despu[eé]s)(?![\wáéíóúñ])|[^\p{L}\p{N}@"'“”‘’«»])+/iu;
const TO_SVG = String.raw`(?:a|en|como)\s+(?:(?:un|formato|archivo)\s+)*(?:svg|vector(?:es)?)(?![\wáéíóúñ])`;
const WORD_END = String.raw`(?![\wáéíóúñ])`;
/** Una medida de archivo, la acepte Topaz o no: el pedido es el mismo. */
const SIZE = String.raw`(?:(?:\d+(?:[.,]\d+)?\s?(?:k|x|px|p[ií]xeles|dpi|%|veces)|[x×]\s?\d+|doble|triple|cu[aá]druple)(?![\wáéíóúñ])|\d+(?:[.,]\d+)?\s?[×%])`;
/** Lo que puede seguir a la medida de una imagen entera. «300 px por arriba», «el doble de luz» y «un 20 % el contraste» son otra cosa. */
const TAIL = String.raw`\s*(?:$|[,()]|(?:para|sin|y|con|por\s+favor|m[aá]s\s+grande|original)${WORD_END}|de\s+(?:su|lo|resoluci|ancho|alto|largo|lado)|del\s+(?:tama|original|ancho|alto|largo|lado|que))`;
const RESOLUTION = String.raw`(?:resoluci[oó]n|${SIZE}${TAIL})`;
const THE_IMAGE = String.raw`(?:(?:el|la|este|esta|mi)\s+)?(?:@imagen\s*\d+|foto(?:graf[ií]a)?|imagen|archivo|logo(?:tipo)?)${WORD_END}`;
const VECTORIZES = new RegExp(String.raw`^(?:vector[ií](?:za(?!d|ci)|ce)|(?:convi[eé]rt|convert[ií]|p[aá]sa)[^.\n]{0,40}?\s${TO_SVG})`, "i");
const ENLARGES = String.raw`^(?:ampl[ií][ae]|agr[aá]nda|aum[eé]nta|s[uú]be|esc[aá]la|upscale)[a-záéíóú]*`;
/** La imagen entera y en seguida cuánto o para qué. Nada en medio: «amplía el logo del vaso a 600 px» es otra cosa. */
const UPSCALES = new RegExp(
  String.raw`${ENLARGES}\s*(?:${THE_IMAGE})?\s*(?:$|para\s+(?!que)|hasta\s|sin\s+perder|(?:(?:a|al|el|la|un|una|su|en|por)\s+)*${RESOLUTION})`,
  "i",
);
/** «Aumenta el contraste» no habla del tamaño. */
const TONE = /^\S+\s+(?:(?:el|la|los|las|un|una|m[aá]s|poco|\d+\s?%)\s+)*(?:contraste|brillo|saturaci|luz|sombra|nitidez|volumen)/i;
const ENLARGING = new RegExp(ENLARGES, "i");
/**
 * Con la imagen elegida, Crear también sirve para editarla: sólo se frena si el pedido ENTERO es agrandarla o pasarla a
 * vector. Una palabra de más («…y pon una playa», «300 px hacia arriba», «a 2160 × 2160») puede ser una edición: se avisa.
 */
const PLEASE = String.raw`(?:[\s,]*(?:por\s+favor|gracias))?\s*$`;
/** «El logo» puede ser una parte del diseño: agrandarlo es editar. */
const ITSELF = String.raw`(?:\s*(?:(?:la|esta|mi)\s+)?(?:@imagen\s*\d+|foto(?:graf[ií]a)?|imagen)${WORD_END})?`;
const ONLY_BIGGER = new RegExp(
  String.raw`^(?:${ENLARGES.slice(1)}${ITSELF}|(?:(?:h[aá]z|d[aá]me|p[oó]n)?l[ao]s?)?(?=\s*(?:(?:en|a|al)\s+)?${SIZE}))` +
    String.raw`(?:\s*(?:(?:a|al|el|la|un|una|su|en|por|hasta)\s+)*(?:resoluci[oó]n|${SIZE}))?` +
    String.raw`(?:\s+m[aá]s\s+grande|(?:\s+del?(?:\s+(?:su|lo))?\s+(?:tama[ñn]o|ancho|alto|largo|lado|resoluci[oó]n|original)(?:\s+(?:mayor|actual|original|real))?))?` +
    String.raw`(?:\s+sin\s+(?:redibujar(?:la|lo)?|perder\s+[a-záéíóúñ]+|(?:cambiar|tocar)(?:la|lo|\s+nada)))?` +
    String.raw`(?:\s+para\s+imprimir(?:la|lo)?(?:\s+dentro\s+de\s+una?\s+[a-záéíóúñ]+)?)?${PLEASE}`,
  "i",
);
const ONLY_VECTOR = new RegExp(
  String.raw`^(?:vector[ií](?:za(?!d|ci)|ce)[a-záéíóú]*(?:\s*${THE_IMAGE})?(?:\s+${TO_SVG})?` +
    String.raw`|(?:(?:convi[eé]rt|convert[ií]|p[aá]sa)[a-záéíóú]*(?:\s*${THE_IMAGE})?|(?:h[aá]z|d[aá]me|p[oó]n)?l[ao]s?)?\s*${TO_SVG})${PLEASE}`,
  "i",
);
const CUTS_OUT = /^(?:qu[ií]ta|elim[ií]na|borra|remueve|saca)[a-záéíóú]*\s+(?:todo\s+)?el\s+fondo\b/i;

/** Las órdenes de un pedido, sin saludos. Sin imagen, lo que sigue a la primera frase suele ser el texto de la pieza. */
const orders = (text: string, withImage: boolean): string[] => {
  // El motor nombrado sale entero, con su versión: «@gpt sunburst», «@nano banana 3».
  const said = MENTIONS.reduce((left, [, re]) => left.replace(new RegExp(`${re.source}(?:\\s+(?:image|imagine|pro|lite|vector|v?\\d+(?:[.,]\\d+)?)(?![\\wáéíóúñ%×]))*`, "gi"), " "), text);
  const all = said.split(/[.!?;\n]+(?!\d)/).map((part) => part.replace(OPENING, "").trim()).filter(Boolean);
  return withImage ? all : all.slice(0, 1);
};

/**
 * El texto pide un trabajo sobre un archivo (ampliarlo, vectorizarlo o, sin imagen elegida, quitarle el fondo), y eso
 * no lo hace un motor que dibuja: se cobraría otra cosa. Sólo lo inequívoco; lo demás se avisa (`mayBeFileJob`).
 */
function fileJob(text: string, withImage: boolean): "Ampliar" | "Vectorizar a SVG" | "Quitar fondo" | null {
  const [order = "", ...more] = orders(text, withImage);
  if (withImage) return more.length ? null : ONLY_VECTOR.test(order) ? "Vectorizar a SVG" : ONLY_BIGGER.test(order) ? "Ampliar" : null;
  return VECTORIZES.test(order) ? "Vectorizar a SVG" : UPSCALES.test(order) ? "Ampliar" : CUTS_OUT.test(order) ? "Quitar fondo" : null;
}

/** Todo lo vectorial, menos «vectorizada al estilo…». */
const SPEAKS_OF_VECTOR = /(?<!\p{L})(?:vector(?!izad)\p{L}*|vectorizad[oa]\s+del?(?!\p{L})|svg(?!\p{L})|(?:a|en|como)\s+(?:curvas|traz(?:os|ados)|contornos)(?!\p{L}))/iu;
/** Sin confundir «una toma más amplia» ni «escala de grises». */
const SPEAKS_OF_SIZE = new RegExp(
  [
    String.raw`(?<!\p{L})(?:ampl(?:í|i(?:á|ar|al|en?(?!\p{L})|a\s+(?:el|la|esta|este|mi|@)))|agr[aá]nd|upscal|redimensi[oó]n|reescal|enlarg|resiz|bigger|larger|esc[aá]l(?:al[ao]|ar|á)|escala\s+(?!de(?!\p{L})))`,
    String.raw`(?:m[aá]s|foto|imagen|en)\s+grande|tama[ñn]o\s+(?:p[oó]ster|valla|real)|(?:mayor|m[aá]s)\s+tama|\p{L}+[ae]r?\s+la\s+(?:resoluci|calidad|definici)|(?:m[aá]s|mayor|mejor)\s+(?:alta\s+)?(?:resoluci|calidad|definici)|(?:resoluci[oó]n|calidad|definici[oó]n)\s+(?:m[aá]s|mayor)`,
    // Cualquier medida de archivo: 4K, 300 dpi, 6000 px, 2160x2160, x2.
    String.raw`(?<![\p{L}\p{N}])(?:[2-9]\s?k|\d+\s?(?:dpi|ppp|megap\p{L}*|mp)|(?:ultra\s*|full\s*)?hd|[x×]\s?\d+)(?!\p{L})|(?<!\p{N})\d{3,5}\s?(?:px|p[ií]xeles|de\s+(?:ancho|alto|largo))|\p{N}\s?[x×](?!\p{L})`,
    String.raw`(?:du|tri|cuadru)pl[ií][cq]\p{L}*|\p{N}\s?(?:por|by)\s?\d{2}|(?:doble|triple|\p{N}\s?(?:x|veces))\s+(?:de\s+|el\s+|m[aá]s\s+)?(?:grande|tama[ñn]o|resoluci|calidad|definici)|(?<!\p{N})\d{1,2}[.,]\d{3}(?!\p{N})`,
    String.raw`(?<!\p{L})(?:al\s+(?:doble|triple|cu[aá]druple|\d+\s?%)|(?:la|lo)\s+(?:quiero|necesito|quisiera)\s+(?:en|a|al|de)\s+\d)`,
    String.raw`(?<!\p{L})(?:aum[eé]nt|s[uú]b[ae]|haz|hac[eé]|ll[eé]va|p[aá]sa|p[oó]n)\p{L}*(?:\s+(?:la|el|esta|este|mi|@?imagen|foto|\d+))*\s+(?:a|al|en|un|hasta|por)?\s*${SIZE}(?!\s+(?:m[aá]s\s+)?(?:de|el|la|los|las)\s)`,
  ].join("|"),
  "iu",
);

/**
 * Habla de ampliar o de vectorizar y no es todo lo que pide: se crea, pero sabiendo qué se paga. Mira el texto entero y
 * es ancho a propósito: un aviso de más no cuesta nada; un cobro sin aviso, sí.
 */
function mayBeFileJob(text: string): "Ampliar" | "Vectorizar a SVG" | null {
  if (SPEAKS_OF_VECTOR.test(text)) return "Vectorizar a SVG";
  return SPEAKS_OF_SIZE.test(text) || orders(text, true).some((order) => ENLARGING.test(order) && !TONE.test(order)) ? "Ampliar" : null;
}

/** La operación de un plan; en los de antes sale de lo que llevan. */
export const planOperation = (plan: Pick<StudioPlan, "operation" | "engine" | "points" | "refs">): StudioOperation =>
  plan.operation ??
  (plan.points.length ? "mask" : plan.engine === "recraftv4_vector" ? "generate_vector" : plan.refs.length ? "edit" : "create");

/** Texto del encargo, derivado SOLO de los campos del plan: se puede rehacer si se retira una pieza. */
function planInstructions(plan: Omit<StudioPlan, "instructions">): string {
  const { refs, brand, output } = plan;
  return [
    plan.source,
    ...refs.map((r) => `${r.tag} · ${r.role} · ${r.name}`),
    ...plan.points.map(
      (p) =>
        `Punto ${p.n} en ${refs.find((r) => r.id === p.id)?.tag ?? "?"} (${(p.x * 100).toFixed(2)}%, ${(p.y * 100).toFixed(2)}%) · ${p.note || "Seguir la solicitud"}`,
    ),
    plan.keep,
    plan.copy ? `Texto exacto en capa separada · ${plan.copy}` : "",
    brand.name ? `Marca · ${brand.name} · ${[brand.ink, brand.accent, brand.paper].filter(Boolean).join(" · ")}` : "",
    `Salida · ${output.width} × ${output.height} px · ${output.format.toUpperCase()} · ${output.count} variante(s)`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildPlan(project: StudioProject, thread: StudioThread, text = thread.draft): StudioPlan {
  const source = text.trim();
  const byId = new Map(project.assets.map((a) => [a.id, a]));
  const refIds = thread.selection.filter((id) => byId.has(id));
  const refs: PlanRef[] = refIds.map((id, i) => ({
    id,
    tag: `@Imagen ${i + 1}`,
    name: byId.get(id)!.name,
    role: thread.direction.roles[id] ?? (i === 0 ? "Base" : "Referencia"),
  }));
  const points = thread.points.map((p) => ({ id: p.assetId, n: p.n, x: p.x, y: p.y, note: p.note, tolerance: p.tol }));
  const task: StudioTask = points.length ? "zonas" : refs.length > 1 ? "combinar" : refs.length ? "editar" : "crear";
  const mention = firstMention(source);
  const requested = mention?.id ?? pickEngine(thread.engine);
  // "@gpt" a secas (según la mención que ganó, no el resto del texto).
  const bareGpt = mention !== null && /^@gpt(?:\s*image)?$/i.test(mention.word);
  let output = thread.direction.output;
  const engine =
    requested === "auto"
      ? autoEngine(source, refs.length, points.length, output)
      : bareGpt && !refs.length && !points.length
        ? "gpt-image-2.6-flare"
        : requested;

  const errors: string[] = [];
  const warnings: string[] = [];
  if (!source && !points.some((p) => p.note.trim())) errors.push("Describe qué quieres crear o cambiar.");
  if (thread.selection.length > MAX_REFS || points.length > MAX_POINTS) errors.push("Divide el trabajo en dos solicitudes.");
  if (engine === "grok-imagine-image-2.0" && refs.length > GROK_MAX_REFS)
    errors.push(`Grok acepta hasta ${GROK_MAX_REFS} imágenes. Reduce la selección o cambia el motor.`);
  const vector = engine === "recraftv4_vector";
  if (engine === "topaz") errors.push("Topaz amplía una imagen que ya existe: elígela en el lienzo y toca «Ampliar».");
  if (vector && (refs.length || points.length))
    errors.push("Recraft V4 Vector crea desde cero, sin referencias: quítalas para usarlo o, para convertir una imagen, elígela y toca «Vectorizar a SVG».");
  // Con un texto exacto que agregar, ampliar ya no es todo el pedido.
  const copy = thread.direction.copy.trim();
  const job = points.length || (refs.length && (vector || copy)) ? null : fileJob(source, refs.length > 0);
  if (job)
    errors.push(
      refs.length
        ? `Para eso elige la imagen en el lienzo y toca «${job}»: este motor la volvería a dibujar.`
        : `Para eso añade la imagen al lienzo, elígela y toca «${job}»: sin ella se dibujaría una nueva.`,
    );
  const drawing = refs.find((r) => isSvg(byId.get(r.id)!));
  if (drawing && !vector)
    errors.push(`${drawing.tag} es un SVG y los motores no lo leen como referencia. Quítala o añade esa imagen en PNG, JPG o WebP.`);
  if (output.format === "svg" && !vector)
    errors.push(
      refs.length
        ? "Este motor no entrega SVG: elige PNG en Dirección o toca «Vectorizar a SVG» en la imagen."
        : `${engineLabel(engine)} no entrega SVG: elige PNG en Dirección o el motor Recraft V4 Vector.`,
    );
  if (project.zone === "private") errors.push("Los proyectos privados no se envían a proveedores externos.");
  if (points.some((p) => !refIds.includes(p.id))) errors.push("Hay un punto sin imagen de origen.");
  for (const m of source.matchAll(/@imagen\s*(\d+)/gi))
    if (!refs[Number(m[1]) - 1]) errors.push(`Falta la referencia ${m[0]}.`);
  if (points.length && !engine.startsWith("gpt-image"))
    warnings.push("La edición por zonas con máscara solo tiene adaptador para GPT Image.");

  if (engine === "gpt-image-2.6-flare" && (refs.length || points.length))
    warnings.push("Flare crea desde cero. Para editar con referencias usa Sunburst.");

  // También con puntos, y en sus notas: «amplíala al doble y borra la mancha» sale a la medida de Dirección, no al doble.
  const maybe = refs.length && !job && !vector ? mayBeFileJob([source, ...points.map((p) => p.note)].join("\n")) : null;
  if (maybe) warnings.push(`Crear vuelve a dibujar la imagen. Si solo quieres ${maybe === "Ampliar" ? "hacerla más grande" : "pasarla a vector"} sin cambiarla, elígela y toca «${maybe}».`);

  const { width: w, height: h } = output;
  if (engine.startsWith("gpt-image") && Math.max(w / h, h / w) <= 3) {
    const [realW, realH] = openAiSize(w, h).split("x").map(Number);
    const outside = w * h < 655_360 || w * h > 8_294_400 || Math.max(w, h) > 3840;
    // Dentro de sus límites sólo redondea a múltiplos de 16 (1080 → 1088): no cambia el encargo.
    if (outside || Math.abs(realW / w - 1) > 0.03 || Math.abs(realH / h - 1) > 0.03) warnings.push(`GPT Image no crea ${w} × ${h}: la imagen sale en ${realW} × ${realH} px.`);
  }

  const brand = project.brand;
  if (vector) output = { ...output, format: "svg" };
  // Grok no tiene 4:5, el formato de fábrica: se pide el vecino y se avisa, en vez de rechazar el envío.
  if (engine === "grok-imagine-image-2.0" && sameRatio(output.width, output.height, 4, 5, 0.03)) {
    output = { ...output, height: Math.round((output.width * 4) / 3) };
    warnings.push(`Grok no admite 4:5: la imagen se crea en 3:4 (${output.width} × ${output.height}).`);
  }
  const keep =
    thread.direction.keep.trim() ||
    "Conservar los elementos no solicitados, las proporciones y la identidad del producto. No redibujar logotipos ni inventar texto.";
  const qa = ["Revisar el encuadre y las medidas de salida", "Comparar producto, colores y logotipo con los originales"];
  if (copy) qa.push("Verificar letra por letra el texto aprobado y aplicarlo como capa final.");
  if (points.length) qa.push("Comparar las regiones no marcadas con la base y verificar cada cambio solicitado.");

  const plan: Omit<StudioPlan, "instructions"> = {
    version: 1,
    projectId: project.id,
    threadId: thread.id,
    client: project.client,
    scope: project.zone,
    task,
    operation: planOperation({ engine, points, refs }),
    engine,
    model: engine,
    selection: requested === "auto" ? "auto" : "explicit",
    source,
    refs,
    points,
    brand,
    keep,
    copy,
    output,
    qa,
    errors,
    warnings,
    execution: "preview",
  };
  return { ...plan, instructions: planInstructions(plan) };
}

/* ------------------------------------------------- herramientas de una pieza */

export const TOPAZ_MODELS: readonly { id: TopazModel; label: string; hint: string }[] = [
  { id: "topaz-wonder-3.5", label: "Wonder 3.5", hint: "Nitidez fiel para arte y producto." },
  { id: "topaz-recover-3", label: "Recover 3", hint: "Recupera fotos borrosas o degradadas." },
];
const TOPAZ_SIDE = 4096;
const TOPAZ_PIXELS = 24_000_000;
const RECRAFT_SIDES = [256, 4096] as const;
const RECRAFT_PIXELS = 16_000_000;

/** `done`: qué se le hizo a la versión nueva. */
export const TOOLS: Record<StudioTool, { operation: StudioOperation; task: StudioTask; done: string }> = {
  upscale_topaz: { operation: "upscale", task: "ampliar", done: "Ampliada con Topaz" },
  remove_bg: { operation: "remove_bg", task: "fondo", done: "Sin fondo · IA" },
  vectorize_svg: { operation: "vectorize", task: "vectorizar", done: "Vectorizada" },
};

export interface ToolChoice {
  tool: StudioTool;
  /** Sólo al ampliar: modelo y medida final. */
  model?: TopazModel;
  size?: { width: number; height: number };
}

/** La herramienta de un plan, o `undefined` si crea o edita. */
export const planTool = (plan: Pick<StudioPlan, "operation">): StudioTool | undefined =>
  (Object.keys(TOOLS) as StudioTool[]).find((tool) => TOOLS[tool].operation === plan.operation);

/** Lo que Topaz acepta entregar: más grande, dentro de sus topes y con la misma proporción (±0,5 %). */
const topazFits = (from: { width: number; height: number }, to: { width: number; height: number }): boolean =>
  to.width >= from.width &&
  to.height >= from.height &&
  to.width * to.height > from.width * from.height &&
  Math.max(to.width, to.height) <= TOPAZ_SIDE &&
  to.width * to.height <= TOPAZ_PIXELS &&
  // El servidor no recibe salidas de menos de 16 px.
  Math.min(to.width, to.height) >= 16 &&
  Math.abs((to.width * from.height) / (to.height * from.width) - 1) <= 0.005;

/** Tamaños que se pueden pedir a Topaz para esa imagen: 2×, 4× y 4K, sin los que no caben. */
export function topazSizes(from: { width: number; height: number }): { label: string; width: number; height: number }[] {
  const out: { label: string; width: number; height: number }[] = [];
  for (const [label, k] of [["2×", 2], ["4×", 4], ["4K", TOPAZ_SIDE / Math.max(from.width, from.height)]] as const) {
    const size = { width: Math.round(from.width * k), height: Math.round(from.height * k) };
    if (!topazFits(from, size)) continue;
    const same = out.find((s) => s.width === size.width && s.height === size.height);
    if (same) same.label = `${same.label} · ${label}`;
    else out.push({ label, ...size });
  }
  return out;
}

/** Por qué no se le puede aplicar a esa imagen; `null` si se puede. Se dice ANTES de ofrecer el cobro. */
export function toolProblem(zone: StudioZone, a: Pick<StudioAsset, "src" | "note" | "width" | "height">, tool: StudioTool): string | null {
  if (zone === "private") return "Los proyectos privados no salen a proveedores externos: aquí no se puede usar esta herramienta.";
  if (a.note) return "Una nota no es una imagen: elige una pieza del lienzo.";
  if (isSvg(a))
    return tool === "upscale_topaz"
      ? "Un SVG ya se amplía a cualquier tamaño sin perder nitidez: no hace falta Topaz."
      : tool === "vectorize_svg"
        ? "Esta imagen ya es un SVG."
        : "Un SVG no se puede procesar con Recraft: usa una imagen PNG, JPG o WebP.";
  if (a.src.startsWith("data:") && !/^data:image\/(?:png|jpeg|webp)\b/i.test(a.src)) return "Esta herramienta acepta imágenes PNG, JPG o WebP.";
  const [short, long] = [Math.min(a.width, a.height), Math.max(a.width, a.height)];
  const size = `Mide ${a.width} × ${a.height} px`;
  if (tool === "upscale_topaz") {
    if (a.width * a.height > TOPAZ_PIXELS) return `${size}: pasa de los 24 megapíxeles que acepta Topaz.`;
    if (long >= TOPAZ_SIDE) return `${size}: ya está en el máximo de ${TOPAZ_SIDE} px por lado que entrega Topaz.`;
    return topazSizes(a).length ? null : `${size}: ningún tamaño de Topaz conserva su proporción.`;
  }
  if (short < RECRAFT_SIDES[0]) return `${size}: Recraft necesita al menos ${RECRAFT_SIDES[0]} px por lado. Amplíala primero.`;
  if (long > RECRAFT_SIDES[1]) return `${size}: Recraft acepta hasta ${RECRAFT_SIDES[1]} px por lado. Usa una versión más pequeña.`;
  return a.width * a.height > RECRAFT_PIXELS ? `${size}: pasa de los 16 megapíxeles que acepta Recraft. Usa una versión más pequeña.` : null;
}

/** El plan de una herramienta sobre una pieza. No lleva nada del compositor: ni su texto, ni sus puntos, ni su dirección. */
export function toolPlan(project: StudioProject, threadId: string, asset: StudioAsset, { tool, model = "topaz-wonder-3.5", size }: ToolChoice): StudioPlan {
  const upscale = tool === "upscale_topaz";
  const engine: ToolEngine = upscale ? model : tool === "remove_bg" ? "Recraft · quitar fondo" : "Recraft · vectorización";
  const to = upscale && size ? size : asset;
  const problem = toolProblem(project.zone, asset, tool);
  const errors = problem ? [problem] : upscale && !(size && topazFits(asset, size)) ? ["Elige un tamaño que Topaz pueda entregar para esta imagen."] : [];
  const { operation, task } = TOOLS[tool];
  const plan: Omit<StudioPlan, "instructions"> = {
    version: 1,
    projectId: project.id,
    threadId,
    client: project.client,
    scope: project.zone,
    task,
    operation,
    engine,
    model: engine,
    selection: "explicit",
    source: upscale
      ? `Ampliar con ${engineLabel(engine)} a ${to.width} × ${to.height} px`
      : tool === "remove_bg"
        ? "Quitar el fondo con Recraft"
        : "Vectorizar a SVG con Recraft",
    refs: [{ id: asset.id, tag: "@Imagen 1", name: asset.name, role: "Base" }],
    points: [],
    brand: project.brand,
    keep: "",
    copy: "",
    output: { format: tool === "vectorize_svg" ? "svg" : "png", width: to.width, height: to.height, count: 1 },
    qa: ["Comparar con la original antes de entregar"],
    errors,
    warnings: [],
    execution: "preview",
  };
  return { ...plan, instructions: planInstructions(plan) };
}

/** Medida final y problemas de una herramienta propuesta por NOA, con la imagen como está AHORA. */
export function toolOffer(project: StudioProject, threadId: string, offer: StudioToolProposal): { plan?: StudioPlan; asset?: StudioAsset; problems: string[]; changed: boolean } {
  const asset = project.assets.find((a) => a.id === offer.ref.id);
  if (!asset) return { problems: ["La imagen de esta propuesta ya no está en el proyecto. Pídele otra a NOA."], changed: false };
  const k = offer.scale ?? 2;
  const size = { width: asset.width * k, height: asset.height * k };
  const plan = toolPlan(project, threadId, asset, { tool: offer.tool, model: offer.model, size });
  const tooBig = offer.tool === "upscale_topaz" && !toolProblem(project.zone, asset, offer.tool) && plan.errors.length > 0;
  return {
    asset,
    plan,
    problems: tooBig ? [`A ${k}× pasaría de ${TOPAZ_SIDE} px por lado. Toca «Ampliar» en la imagen para elegir otro tamaño.`] : plan.errors,
    changed: asset.width !== offer.width || asset.height !== offer.height,
  };
}

/* -------------------------------------------------------------------- envío */

/** Resultado de un envío al estudio del servidor. */
export interface SubmitPlanResult {
  /** Mensaje para el hilo. */
  text: string;
  /** Modelo y costo, para la tarjeta del resultado. */
  detail?: string;
  /**
   * `false`: no quedó nada pendiente en el servidor, así que borrador y puntos se conservan.
   * `true`: hubo resultado o pudo haberlo (no se reintenta solo).
   */
  sent: boolean;
  /** Se ejecutó y terminó sin imagen: pudo cobrarse, así que su propuesta no se vuelve a ofrecer. */
  ran?: true;
  /** `assetId` es el id del resultado en el servidor. */
  image?: { url: string; width: number; height: number; assetId: string };
  /** Movimiento de consumo tal como llegó: falta atarlo a los ids locales. */
  event?: ChargeEvent;
}

/** Qué pasó con una orden al volver a preguntar por ella. Nunca genera ni cobra. */
export interface RecoverResult extends SubmitPlanResult {
  /** `open`: todavía puede dar una imagen; se puede volver a preguntar. */
  state: "done" | "open" | "closed";
}

/** Lo que impide editar por zonas, dicho antes de preparar la máscara; `null` si se puede. */
export function maskProblem(plan: StudioPlan): string | null {
  if (plan.engine !== "gpt-image-2.6-sunburst")
    return `La edición por zonas sólo funciona con GPT Image 2.6 Sunburst, y este pedido usa ${engineLabel(plan.engine)}. Cambia el motor o quita los puntos.`;
  if (plan.points.some((p) => p.id !== plan.refs[0]?.id))
    return "Las zonas marcadas tienen que estar en @Imagen 1. Quita los puntos de las otras imágenes o elige primero la que quieres editar.";
  return null;
}

/* ------------------------------------------------------------- proyectos */

/** Fijados primero; dentro de cada grupo, actividad más reciente. */
export function filterProjects(projects: readonly StudioProject[], query: string): StudioProject[] {
  const q = query.trim().toLocaleLowerCase("es");
  const match = (p: StudioProject) =>
    !q ||
    [p.name, ...p.threads.map((t) => t.name), ...p.threads.map((t) => t.messages.at(-1)?.text ?? "")].some((s) =>
      s.toLocaleLowerCase("es").includes(q),
    );
  return projects
    .filter(match)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

/** Copia editable en JSON. No incluye el registro de cobros. */
export const projectToJson = (p: StudioProject): string =>
  JSON.stringify({ format: "noa-studio-project", version: 1, project: p }, null, 2);

export const fileSlug = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "proyecto";

/* ---------------------------------------------------------------- consumo */

export type ChargeStatus = "confirmed" | "estimated" | "pending";

/** Evento de consumo: mismas claves que `formato-eventos.json`. */
export interface ChargeEvent {
  provider: string;
  model: string;
  project_id: string;
  client: string;
  asset_id: string;
  request_id: string;
  event_id: string;
  occurred_at: string;
  status: ChargeStatus;
  operation: string;
  currency: "USD";
  cost_usd: number | null;
}

const RANK: Record<ChargeStatus, number> = { pending: 0, estimated: 1, confirmed: 2 };
const ISO_ZONED = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

const monthFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
});

/** Mes de facturación `AAAA-MM` en America/New_York. */
export function billingMonth(value: string | number): string {
  const t = new Date(value);
  if (!Number.isFinite(t.getTime())) throw new Error("Fecha de consumo no válida.");
  const parts = monthFormat.formatToParts(t);
  const part = (type: string) => parts.find((x) => x.type === type)!.value;
  return `${part("year")}-${part("month")}`;
}

export function parseCharge(raw: unknown): ChargeEvent {
  if (!raw || typeof raw !== "object") throw new Error("Cada movimiento debe ser un objeto.");
  const r = raw as Record<string, unknown>;
  const text = (key: string): string => {
    const v = r[key];
    if (typeof v !== "string" || !v.trim() || v.length > 180)
      throw new Error(`Falta el campo ${key} o tiene un formato incorrecto.`);
    return v;
  };
  const event_id = text("event_id");
  const request_id = text("request_id");
  const project_id = text("project_id");
  const provider = text("provider");
  const model = text("model");
  const occurred_at = text("occurred_at");
  const status = text("status") as ChargeStatus;
  if (r.currency !== "USD" || !Object.hasOwn(RANK, status) || !ISO_ZONED.test(occurred_at))
    throw new Error("Revisa moneda, estado y fecha ISO con zona horaria.");
  const [yy, mm, dd] = occurred_at.slice(0, 10).split("-").map(Number);
  if (mm < 1 || mm > 12 || dd < 1 || dd > new Date(Date.UTC(yy, mm, 0)).getUTCDate())
    throw new Error("Día fuera de rango.");
  if (!Number.isFinite(Date.parse(occurred_at))) throw new Error("Fecha de consumo no válida.");
  const cost = r.cost_usd ?? null;
  if (status === "pending" && cost !== null) throw new Error("Un importe pendiente debe ir sin monto.");
  if (status !== "pending" && (typeof cost !== "number" || !Number.isFinite(cost) || Math.abs(cost) > 900_000))
    throw new Error("Importe en USD no válido.");
  return {
    provider,
    model,
    project_id,
    client: String(r.client ?? "").slice(0, 100),
    asset_id: String(r.asset_id ?? "").slice(0, 120),
    request_id,
    event_id,
    occurred_at,
    status,
    operation: String(r.operation || "").slice(0, 100),
    currency: "USD",
    cost_usd: cost as number | null,
  };
}

/**
 * Lo que guarda el registro local. `*_from` anota de qué estado salió `client`/`operation`
 * cuando no es el de la fila; no forma parte del esquema de eventos y no se exporta.
 */
export interface LedgerCharge extends ChargeEvent {
  client_from?: ChargeStatus;
  operation_from?: ChargeStatus;
}

const FILLED = ["client", "operation"] as const;

/** Una fila ya guardada conserva sus anotaciones; las de un archivo se ignoran. */
function parseStored(row: LedgerCharge): LedgerCharge {
  const out: LedgerCharge = parseCharge(row);
  for (const field of FILLED) {
    const from = row[`${field}_from`];
    if (from && Object.hasOwn(RANK, from)) out[`${field}_from`] = from;
  }
  return out;
}

/**
 * Une por `(provider, event_id)` conservando el estado más definitivo.
 * Lanza (y no devuelve nada a medias) si el lote es inválido o contradictorio.
 */
export function mergeCharges(prev: readonly LedgerCharge[], added: unknown): LedgerCharge[] {
  if (!Array.isArray(added) || added.length > MAX_LEDGER_ROWS)
    throw new Error("Usa una lista de hasta 20 000 movimientos.");
  const items = new Map<string, LedgerCharge>();
  for (const row of [...prev.map(parseStored), ...added.map(parseCharge) as LedgerCharge[]]) {
    const key = JSON.stringify([row.provider, row.event_id]);
    const old = items.get(key);
    if (old) {
      const same =
        old.request_id === row.request_id &&
        old.project_id === row.project_id &&
        old.asset_id === row.asset_id &&
        old.model === row.model &&
        billingMonth(old.occurred_at) === billingMonth(row.occurred_at);
      if (!same) throw new Error("El mismo movimiento está vinculado a dos trabajos.");
      if (old.status === "confirmed" && row.status === "confirmed" && old.cost_usd !== row.cost_usd)
        throw new Error("Hay un importe confirmado en conflicto. Registra un ajuste con otro ID.");
    }
    if (!old) {
      items.set(key, row);
      continue;
    }
    // El estado más definitivo manda. Cliente y operación se completan desde cualquiera, y cada
    // uno vale según el estado del que salió: un estado superior gana llegue cuando llegue, y
    // entre dos del mismo estado gana el recién importado.
    const win = RANK[row.status] >= RANK[old.status] ? row : old;
    const merged: LedgerCharge = parseCharge(win);
    for (const field of FILLED) {
      const origin = (r: LedgerCharge) => r[`${field}_from`] ?? r.status;
      const source = !old[field] || (row[field] && RANK[origin(row)] >= RANK[origin(old)]) ? row : old;
      merged[field] = source[field];
      if (source[field] && origin(source) !== win.status) merged[`${field}_from`] = origin(source);
    }
    items.set(key, merged);
  }
  return [...items.values()];
}

/** Lee un archivo de eventos (lista u objeto con `events`) y lo une al registro. */
export function importCharges(prev: readonly LedgerCharge[], fileText: string, bytes: number): LedgerCharge[] {
  if (bytes > MAX_LEDGER_BYTES) throw new Error("El archivo supera los 8 MB.");
  let data: unknown;
  try {
    data = JSON.parse(fileText.replace(/^\ufeff/, ""));
  } catch {
    throw new Error("El archivo no es un JSON válido.");
  }
  const list = Array.isArray(data) ? data : (data as { events?: unknown } | null)?.events;
  if (!Array.isArray(list) || list.length > MAX_LEDGER_ROWS)
    throw new Error("Usa una lista de hasta 20 000 movimientos.");
  const merged = mergeCharges(prev, list);
  if (merged.length > MAX_LEDGER_ROWS) throw new Error("El registro superaría los 20 000 movimientos.");
  return merged;
}

/** Escala entera (1e10) para sumar sin errores de coma flotante. */
const SCALE = 10_000_000_000;

export function sumUsd(rows: readonly ChargeEvent[], status: "confirmed" | "estimated"): number {
  let total = 0n;
  for (const r of rows) if (r.status === status) total += BigInt(Math.round((r.cost_usd ?? 0) * SCALE));
  return Number(total) / SCALE;
}

export interface ChargeTotals {
  confirmed: number;
  estimated: number;
  /** Cantidad de movimientos sin importe. */
  pending: number;
  requests: number;
}

export const chargeTotals = (rows: readonly ChargeEvent[]): ChargeTotals => ({
  confirmed: sumUsd(rows, "confirmed"),
  estimated: sumUsd(rows, "estimated"),
  pending: rows.filter((r) => r.status === "pending").length,
  requests: new Set(rows.map((r) => JSON.stringify([r.provider, r.request_id]))).size,
});

export type ChargeGroup = "model" | "client" | "project" | "month";

export function groupCharges(
  rows: readonly ChargeEvent[],
  by: ChargeGroup,
): { key: string; totals: ChargeTotals }[] {
  const groups = new Map<string, ChargeEvent[]>();
  for (const r of rows) {
    const key =
      by === "client"
        ? r.client || "Sin cliente"
        : by === "project"
          ? r.project_id
          : by === "month"
            ? billingMonth(r.occurred_at)
            : `${r.provider} · ${r.model}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  return [...groups]
    .map(([key, list]) => ({ key, totals: chargeTotals(list) }))
    .sort((a, b) => b.totals.confirmed - a.totals.confirmed || a.key.localeCompare(b.key, "es"));
}

export const formatUsd = (n: number): string =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 10,
  }).format(n);

/** JSON compacto, partido si hace falta para que cada archivo se pueda volver a importar. */
export function chargesToJsonFiles(rows: readonly ChargeEvent[]): string[] {
  // `parseCharge` deja solo los campos del esquema: las anotaciones locales no salen.
  const text = JSON.stringify({ events: rows.map(parseCharge) });
  if (rows.length < 2 || new TextEncoder().encode(text).length <= MAX_LEDGER_BYTES) return [text];
  const half = Math.ceil(rows.length / 2);
  return [...chargesToJsonFiles(rows.slice(0, half)), ...chargesToJsonFiles(rows.slice(half))];
}

const CSV_COLUMNS = [
  "provider",
  "model",
  "project_id",
  "client",
  "asset_id",
  "request_id",
  "event_id",
  "occurred_at",
  "status",
  "operation",
  "currency",
  "cost_usd",
] as const;

/** CSV para revisión. Las celdas de texto que una hoja leería como fórmula van con apóstrofo. */
export function chargesToCsv(rows: readonly ChargeEvent[]): string {
  const cell = (v: string | number | null): string => {
    if (v === null) return "";
    if (typeof v === "number") return String(v);
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [CSV_COLUMNS.join(","), ...rows.map((r) => CSV_COLUMNS.map((c) => cell(r[c])).join(","))].join("\r\n");
}

/** Datos FICTICIOS para "Ver ejemplo". Nunca se guardan en el registro real. */
export function sampleCharges(now: number): ChargeEvent[] {
  const occurred_at = `${billingMonth(now)}-08T15:00:00Z`;
  const rows: [string, string, string, string, ChargeStatus, number | null][] = [
    ["ejemplo-producto-a", "Taller ficticio", "OpenAI", "gpt-image-2.6-flare", "confirmed", 0.0625],
    ["ejemplo-producto-a", "Taller ficticio", "Google", "gemini-nano-banana-3", "confirmed", 0.045],
    ["ejemplo-anuncios", "Taller ficticio", "xAI", "grok-imagine-image-2.0", "estimated", 0.051],
    ["ejemplo-campana-b", "Café ficticio", "BFL", "flux-3-image", "pending", null],
    ["ejemplo-campana-b", "Café ficticio", "OpenAI", "gpt-image-2.6-sunburst", "confirmed", 0.071],
  ];
  return rows.map(([project_id, client, provider, model, status, cost_usd], i) => ({
    provider,
    model,
    project_id,
    client,
    asset_id: `ejemplo-pieza-${i + 1}`,
    request_id: `ejemplo-solicitud-${i + 1}`,
    event_id: `ejemplo-movimiento-${i + 1}`,
    occurred_at,
    status,
    operation: "crear",
    currency: "USD",
    cost_usd,
  }));
}
