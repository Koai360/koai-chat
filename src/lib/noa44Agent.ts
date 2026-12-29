/**
 * NOA 4.4 · Modo Agente — lógica PURA (sin DOM, sin red): qué imágenes mira NOA, qué se le cuenta del hilo,
 * cómo se lee su respuesta y cómo una propuesta aprobada se convierte en un plan normal.
 *
 * El agente nunca genera ni cobra. Lo único que cobra es `submitStudioPlan`, con el plan que sale de `proposalPlan`.
 */
import {
  AGENT_ENGINES,
  OUTPUT_FORMATS,
  REMOVED_REF,
  SKETCH_SHEET,
  buildPlan,
  engineLabel,
  mentionedEngine,
  renumberMentions,
  isSvg,
  type AgentEngine,
  type BrandIdentity,
  type EngineId,
  type OutputSpec,
  type StudioAsset,
  type StudioMessage,
  type StudioPlan,
  type StudioProject,
  type StudioProposal,
  type StudioThread,
  type StudioTool,
  type StudioToolProposal,
  type StudioZone,
  type TaggedRef,
  type TopazModel,
} from "./noa44StudioTypes.ts";

/** Imágenes que NOA mira por mensaje. */
export const AGENT_MAX_REFS = 4;
export const AGENT_MAX_MESSAGE = 4000;
const MAX_PROMPT = 8000;
const MAX_SUMMARY = 2000;
const MAX_TURNS = 12;
const MAX_TURN = 2000;

export const AGENT_FORMATS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "9:16", "16:9"] as const;
export type AgentFormat = (typeof AGENT_FORMATS)[number];

export type CanvasCommand = "arrange" | "crop" | "rotate";

export interface AgentLook extends TaggedRef {
  name: string;
  role: string;
  width: number;
  height: number;
  /** Trazo del lápiz o boceto anotado: NOA lo lee como indicaciones, no como arte final. */
  isSketch: boolean;
  /** La eligió el lienzo, no la persona: si no se puede leer, la pregunta sigue sin ella. */
  optional: boolean;
}

export interface AgentTurn {
  role: "user" | "assistant";
  text: string;
  /** Imágenes de las que habla: si una deja de poder salir, el turno tampoco sale. */
  about: string[];
}

export interface AgentRequest {
  scope: StudioZone;
  message: string;
  history: AgentTurn[];
  refs: AgentLook[];
  canvasSummary: string;
  engine: AgentEngine;
  format: AgentFormat;
  brand: BrandIdentity;
}

export interface AgentTool {
  tool: StudioTool;
  tag: string;
  summary: string;
  scale?: 2 | 4;
  model?: TopazModel;
}

export interface AgentProposal {
  summary: string;
  prompt: string;
  engine: AgentEngine;
  format: AgentFormat;
  tags: string[];
  needsMask: boolean;
}

export type AgentAnswer =
  | { action: "reply"; reply: string }
  | { action: "canvas_action"; reply: string; command: CanvasCommand }
  | { action: "propose_render"; reply: string; proposal: AgentProposal }
  | { action: "tool_action"; reply: string; tool: AgentTool };

export const mentions = (text: string): number[] => [...new Set([...text.matchAll(/@imagen\s*(\d+)/gi)].map((m) => Number(m[1])))];
const tagNumber = (tag: string): number => Number(/(\d+)\s*$/.exec(tag)?.[1]);

/* ------------------------------------------------------------------ pregunta */

/**
 * Las imágenes de la pregunta: las que nombra o, si no nombra ninguna, las primeras referencias del hilo; sin
 * referencias, las primeras que se ven en el lienzo. El número es el mismo que muestra el compositor.
 */
export function agentLooks(
  project: StudioProject,
  thread: StudioThread,
  visible: readonly StudioAsset[],
  text: string,
): { refs: AgentLook[]; /** A qué imagen se refiere cada número. */ pool: string[]; problem?: string } {
  const byId = new Map(project.assets.map((a) => [a.id, a]));
  const chosen = thread.selection.filter((id) => byId.has(id));
  const pool = chosen.length ? chosen : visible.filter((a) => !a.note && !a.sketch).map((a) => a.id);
  if (text.includes(REMOVED_REF))
    return { refs: [], pool, problem: `Tu texto habla de una imagen que ya no está. Revísalo, borra «${REMOVED_REF}» y vuelve a preguntar. No se envió nada.` };
  const named = mentions(text).sort((a, b) => a - b);
  const missing = named.find((n) => !pool[n - 1]);
  if (missing !== undefined) return { refs: [], pool, problem: `Falta la referencia @Imagen ${missing}. Escribe @ para elegirla.` };
  if (named.length > AGENT_MAX_REFS)
    return { refs: [], pool, problem: `NOA mira hasta ${AGENT_MAX_REFS} imágenes por mensaje. Nombra menos y vuelve a preguntar.` };
  const drawing = named.find((n) => isSvg(byId.get(pool[n - 1])!));
  if (drawing !== undefined)
    return { refs: [], pool, problem: `@Imagen ${drawing} es un SVG y NOA sólo mira imágenes PNG, JPG o WebP. Nombra la original y vuelve a preguntar.` };
  // Las que nadie nombró y NOA no puede mirar se saltan, sin mover el número de las demás.
  const numbers = named.length ? named : pool.flatMap((id, i) => (isSvg(byId.get(id)!) ? [] : [i + 1])).slice(0, AGENT_MAX_REFS);
  return {
    pool,
    refs: numbers.map((n) => {
      const asset = byId.get(pool[n - 1])!;
      return {
        id: asset.id,
        tag: `@Imagen ${n}`,
        name: asset.name,
        role: thread.direction.roles[asset.id] ?? "",
        width: asset.width,
        height: asset.height,
        isSketch: Boolean(asset.sketch) || asset.operation === SKETCH_SHEET,
        optional: !named.length,
      };
    }),
  };
}

/**
 * La conversación previa. Los números cambian al cambiar las referencias, así que cada mención se traduce a la
 * etiqueta de AHORA. Lo dicho sobre una imagen que ya no está en el proyecto no sale: pudo pasar a privada.
 */
function agentHistory(project: StudioProject, thread: StudioThread, refs: readonly AgentLook[]): AgentRequest["history"] {
  const names = new Map(project.assets.map((a) => [a.id, a.name]));
  const now = new Map(refs.map((r) => [r.id, r.tag]));
  return thread.messages
    .flatMap((m, i) => {
      // Ni los errores ni la pregunta que terminó en uno.
      if (m.tone || (m.agent && m.from === "user" && thread.messages[i + 1]?.tone)) return [];
      const seen: TaggedRef[] = m.refs ?? m.plan?.refs ?? [];
      const about = [...new Set([...seen.map((r) => r.id), ...(m.heard ?? [])])];
      if (m.plan?.scrubbed || about.some((id) => !names.has(id))) return [];
      const { proposal: offer, toolProposal: tool } = m;
      const decided = (offer ?? tool)?.state;
      const state = decided === "approved" ? "aprobada" : decided === "discarded" ? "descartada" : "sin decidir";
      const text = [m.text, offer && `[Propuesta ${state}: ${offer.prompt}]`, tool && `[Herramienta ${state}: ${tool.summary}]`, m.note && `[${m.note}]`].filter(Boolean).join("\n");
      const retagged = text.replace(/@imagen\s*(\d+)/gi, (_, n: string) => {
        const id = seen.find((r) => tagNumber(r.tag) === Number(n))?.id;
        return (id && (now.get(id) ?? `«${names.get(id)}»`)) || "otra imagen";
      });
      return [{ role: m.from === "user" ? ("user" as const) : ("assistant" as const), text: retagged.slice(0, MAX_TURN), about }];
    })
    .slice(-MAX_TURNS);
}

/**
 * Lo que hay en la página, en texto: NOA sólo recibe los píxeles de unas pocas imágenes. De las que no se mandan va
 * sólo la medida: su nombre puede ser el pedido con que se crearon, y nadie comprobó que puedan salir.
 */
function canvasSummary(thread: StudioThread, page: string, visible: readonly StudioAsset[], refs: readonly AgentLook[]): string {
  const tags = new Map(refs.map((r) => [r.id, r.tag]));
  const { copy } = thread.direction;
  // Lo escrito sobre una imagen retirada no sale hasta que la persona lo revise.
  const clean = (text: string) => (text.includes(REMOVED_REF) ? "" : text.trim());
  const keep = clean(thread.direction.keep);
  return [
    `Página «${page}» · ${visible.length} ${visible.length === 1 ? "pieza visible" : "piezas visibles"}`,
    ...thread.points.filter((p) => tags.has(p.assetId)).map(
      (p) => `Punto ${p.n} en ${tags.get(p.assetId)} (${Math.round(p.x * 100)}%, ${Math.round(p.y * 100)}%)${clean(p.note) && `: ${clean(p.note)}`}`,
    ),
    keep && `Conservar: ${keep}`,
    copy.trim() && `Texto exacto: ${copy.trim()}`,
    ...visible.map((a) =>
      a.note ? `- Nota: ${a.note.text}` : `- ${tags.has(a.id) ? `${tags.get(a.id)} · «${a.name}»` : "Imagen sin enviar"} · ${a.width} × ${a.height}`,
    ),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_SUMMARY);
}

/** El motor del hilo como lo nombra el agente; uno que ya no se elige es Auto. */
const agentEngine = (engine: EngineId): AgentEngine =>
  engine.startsWith("gpt-image-2.6") ? "gpt-image-2.6" : (AGENT_ENGINES.find((e) => e === engine) ?? "auto");

/** El formato del agente más parecido a la medida. */
export function agentFormat({ width, height }: Pick<OutputSpec, "width" | "height">): AgentFormat {
  const off = (format: string) => {
    const [w, h] = format.split(":").map(Number);
    return Math.abs(Math.log((width * h) / (height * w)));
  };
  return AGENT_FORMATS.reduce((a, b) => (off(b) < off(a) ? b : a));
}

/** La medida del menú para un formato del agente. */
export function menuSize(format: AgentFormat): { width: number; height: number } {
  const [, , width, height] = OUTPUT_FORMATS.find(([, ratio]) => ratio === format)!;
  return { width, height };
}

export const agentRequest = (
  project: StudioProject,
  thread: StudioThread,
  page: string,
  visible: readonly StudioAsset[],
  refs: AgentLook[],
  output: OutputSpec,
): AgentRequest => ({
  scope: project.zone,
  message: thread.draft.trim(),
  history: agentHistory(project, thread, refs),
  refs,
  canvasSummary: canvasSummary(thread, page, visible, refs),
  engine: agentEngine(thread.engine),
  format: agentFormat(output),
  brand: project.brand,
});

/* ----------------------------------------------------------------- respuesta */

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | undefined => options.find((o) => o === v);

/** Una herramienta sobre UNA imagen que NOA vio. */
function parseTool(raw: unknown, reply: string, tags: readonly string[]): AgentTool | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  const tool = oneOf<StudioTool>(t.tool, ["upscale_topaz", "remove_bg", "vectorize_svg"]);
  const tag = tags.find((x) => tagNumber(x) === tagNumber(text(t.ref_tag)));
  if (!tool || !tag) return null;
  const summary = text(t.summary) || reply;
  if (tool !== "upscale_topaz") return { tool, tag, summary };
  const scale = t.scale ?? 2;
  const model = oneOf<TopazModel>(t.model ?? "topaz-wonder-3.5", ["topaz-wonder-3.5", "topaz-recover-3"]);
  return (scale === 2 || scale === 4) && model ? { tool, tag, summary, scale, model } : null;
}

/** `null` si no cumple el contrato: nada a medias llega al hilo ni, menos, a una propuesta que cobra. */
export function parseAgentAnswer(raw: unknown, tags: readonly string[]): AgentAnswer | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const reply = text(r.reply);
  if (!reply) return null;
  if (r.action === "reply") return { action: "reply", reply };
  if (r.action === "canvas_action") {
    const command = oneOf<CanvasCommand>(r.canvas_command, ["arrange", "crop", "rotate"]);
    return command ? { action: "canvas_action", reply, command } : null;
  }
  if (r.action === "tool_action") {
    const tool = parseTool(r.tool_proposal, reply, tags);
    return tool && { action: "tool_action", reply, tool };
  }
  if (r.action !== "propose_render" || !r.proposal || typeof r.proposal !== "object") return null;
  const p = r.proposal as Record<string, unknown>;
  const prompt = text(p.prompt);
  const engine = oneOf<AgentEngine>(p.engine, AGENT_ENGINES);
  const format = oneOf(p.format, AGENT_FORMATS);
  if (!prompt || prompt.length > MAX_PROMPT || !engine || !format || !Array.isArray(p.ref_tags)) return null;
  const asked = new Set([...p.ref_tags.map((t) => tagNumber(String(t))), ...mentions(prompt)]);
  // Una imagen que NOA no vio no puede entrar en el pedido: quedaría apuntando a otra.
  if ([...asked].some((n) => !tags.some((t) => tagNumber(t) === n))) return null;
  // Un vector se crea desde cero: sólo quedan las que nombra el texto, para avisar.
  const vector = engine === "recraftv4_vector";
  const used = tags.filter((t) => (vector ? mentions(prompt).includes(tagNumber(t)) : asked.has(tagNumber(t))));
  return {
    action: "propose_render",
    reply,
    proposal: { summary: text(p.summary) || reply, prompt, engine, format, tags: used, needsMask: p.needs_mask === true && used.length > 0 && !vector },
  };
}

/**
 * La propuesta como queda en el hilo. Si NOA respetó el formato activo se conserva la medida exacta que tenía, salvo
 * que la persona haya nombrado el formato: 21:9 le llega como 16:9, y «hazla en 16:9» no puede salir en 21:9.
 */
export function studioProposal(offer: AgentProposal, asked: AgentRequest, output: OutputSpec): StudioProposal {
  const size = menuSize(offer.format);
  const keeps = offer.format === asked.format && !asked.message.includes(offer.format);
  return {
    summary: offer.summary,
    prompt: offer.prompt,
    engine: offer.engine,
    width: keeps ? output.width : size.width,
    height: keeps ? output.height : size.height,
    refs: asked.refs.filter((r) => offer.tags.includes(r.tag)).map(({ id, tag }) => ({ id, tag })),
    needsMask: offer.needsMask,
  };
}

/** La herramienta como queda en el hilo, con la medida que tenía la imagen: si cambia, la tarjeta lo avisa. */
export function studioToolProposal({ tag, ...offer }: AgentTool, refs: readonly AgentLook[]): StudioToolProposal | null {
  const ref = refs.find((r) => r.tag === tag);
  return ref ? { ...offer, ref: { id: ref.id, tag }, width: ref.width, height: ref.height } : null;
}

/* ---------------------------------------------------------- propuesta → plan */

/**
 * Motor del agente → clave corta de `/plans`. `gpt-image-2.6` no existe allá: nunca se manda tal cual, y si es Flare o
 * Sunburst lo dice si hay referencias. FLUX y Recraft van con su nombre completo.
 */
export const PLAN_ENGINES: Partial<Record<AgentEngine, "auto" | NonNullable<StudioPlan["engineKey"]>>> = {
  auto: "auto",
  "gpt-image-2.6": "gpt",
  "gpt-image-2.6-flare": "gpt",
  "gpt-image-2.6-sunburst": "gpt",
  "gemini-nano-banana-3": "nbp",
  "grok-imagine-image-2.0": "grok",
};

/**
 * El plan de una propuesta y el hilo «como si» se hubiera escrito a mano. Sus imágenes pueden ser un subconjunto
 * (sólo @Imagen 2), y en el plan se numeran desde 1: cambian juntas la lista, las instrucciones y las zonas.
 */
export function proposalPlan(
  project: StudioProject,
  thread: StudioThread,
  offer: StudioProposal,
  /** Todo lo que NOA conocía al escribirla (`StudioMessage.heard`): su texto puede salir de cualquiera de ellas. */
  heard: readonly string[] = [],
): { plan: StudioPlan; thread: StudioThread; summary: string } {
  const errors: string[] = [];
  const present = new Set(project.assets.map((a) => a.id));
  if (offer.refs.some((r) => !present.has(r.id))) errors.push("Una imagen de esta propuesta ya no está en el proyecto. Pídele otra a NOA.");
  else if (heard.some((id) => !present.has(id)))
    errors.push("NOA escribió esta propuesta conociendo una imagen que ya no está en el proyecto. Pídele otra.");
  const before: string[] = [];
  for (const r of offer.refs) before[tagNumber(r.tag) - 1] = r.id;
  for (const n of mentions(offer.prompt))
    if (!before[n - 1]) errors.push(`@Imagen ${n} no es parte de esta propuesta: quítala del texto o pídele otra a NOA.`);

  const { format } = thread.direction.output;
  // Pidió SVG en Dirección y NOA dejó el motor abierto: desde cero, sólo uno lo entrega.
  const named = mentionedEngine(offer.prompt);
  const open = named ? named === "auto" : offer.engine === "auto";
  const chosen: AgentEngine = !open ? offer.engine : format === "svg" && !offer.refs.length ? "recraftv4_vector" : "auto";
  // Un vector se crea desde cero: las imágenes que NOA miró sin nombrarlas en el pedido no van. Manda el motor escrito en el texto.
  const vector = (named && named !== "auto" ? named : chosen) === "recraftv4_vector";
  const ids = offer.refs.filter((r) => !vector || mentions(offer.prompt).includes(tagNumber(r.tag))).map((r) => r.id);
  const points = thread.points.filter((p) => ids.includes(p.assetId));
  // La máscara se aplica a la primera imagen: la marcada pasa adelante.
  const base = points[0]?.assetId;
  const selection = base ? [base, ...ids.filter((id) => id !== base)] : ids;
  const blank = { ...thread, points: [], direction: { ...thread.direction, keep: "" } };
  const renumber = (text: string) => renumberMentions({ ...blank, draft: text }, before, selection).draft;
  const draft = renumber(offer.prompt);
  // Las notas de las zonas y «Conservar» se escribieron con los números del compositor.
  const rest = renumberMentions({ ...thread, draft: "", points }, thread.selection, selection);
  /** Lo escrito sobre una imagen que salió, o que no va en este pedido, no se envía hasta que la persona lo revise. */
  const review = (where: string, written: string, sent: string) => {
    if (written.includes(REMOVED_REF))
      errors.push(`${where} habla de una imagen que ya no está: revísalo y borra «${REMOVED_REF}» antes de crear.`);
    else if (sent.includes(REMOVED_REF)) errors.push(`${where} nombra una imagen que no es parte de esta propuesta: cámbialo antes de crear.`);
  };
  review("El texto de la propuesta", offer.prompt, "");
  review("«Conservar», en Dirección de arte,", thread.direction.keep, rest.direction.keep);
  review("«Texto exacto», en Dirección de arte,", thread.direction.copy, "");
  points.forEach((p, i) => review(`La nota del punto ${p.n}`, p.note, rest.points[i].note));

  // «Auto» se resuelve aquí como lo haría el servidor: por una palabra suelta («textura») iría a otro.
  const wanted = PLAN_ENGINES[chosen];
  const key = wanted !== "auto" ? wanted : selection.length > 1 && !points.length ? "nbp" : "gpt";
  const engine: EngineId =
    chosen === "flux-3-image" || chosen === "recraftv4_vector"
      ? chosen
      : key === "nbp"
        ? "gemini-nano-banana-3"
        : key === "grok"
          ? "grok-imagine-image-2.0"
          : selection.length
            ? "gpt-image-2.6-sunburst"
            : "gpt-image-2.6-flare";
  const request: StudioThread = {
    ...thread,
    draft,
    selection,
    points: rest.points,
    engine,
    direction: {
      ...rest.direction,
      output: { format: format !== "svg" ? format : vector ? "svg" : "png", width: offer.width, height: offer.height, count: 1 },
    },
  };
  const plan = buildPlan(project, request);
  // El cambio de tipo de archivo se ve antes de aprobar el cobro.
  if (format === "svg" && plan.output.format !== "svg")
    plan.warnings.push(`En Dirección pediste SVG y ${engineLabel(plan.engine)} entrega ${plan.output.format.toUpperCase()}. Para un SVG, pídele a NOA un vector desde cero o usa «Vectorizar a SVG» en la imagen.`);
  return {
    thread: request,
    summary: renumber(offer.summary),
    // Si al editar el texto se nombró otro motor (@grok), manda ese.
    plan: { ...plan, ...(plan.engine === engine && key && { engineKey: key }), errors: [...errors, ...plan.errors] },
  };
}

const editMessage = (t: StudioThread, messageId: string, change: (m: StudioMessage) => StudioMessage): StudioThread => ({
  ...t,
  messages: t.messages.map((m) => (m.id === messageId ? change(m) : m)),
});

/** El mensaje con su propuesta cambiada; los demás, iguales. */
export const editProposal = (t: StudioThread, messageId: string, change: Partial<StudioProposal>): StudioThread =>
  editMessage(t, messageId, (m) => (m.proposal ? { ...m, proposal: { ...m.proposal, ...change } } : m));

/** Aprueba, descarta o vuelve a ofrecer lo que propone un mensaje, sea una imagen o una herramienta. */
export const decideOffer = (t: StudioThread, messageId: string, state: StudioProposal["state"]): StudioThread =>
  editMessage(t, messageId, (m) =>
    m.proposal ? { ...m, proposal: { ...m.proposal, state } } : m.toolProposal ? { ...m, toolProposal: { ...m.toolProposal, state } } : m,
  );
