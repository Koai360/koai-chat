/**
 * Lectura de una copia JSON editable (`projectToJson`). El archivo viene de fuera: se arma un proyecto
 * NUEVO solo con los campos conocidos y comprobados. Todos los ids se cambian (proyecto, hilos, piezas,
 * mensajes y puntos), así la copia no hereda cargos ni comparte imágenes guardadas con el original.
 */
import {
  AGENT_ENGINES,
  MAX_POINTS,
  MAX_REFS,
  ROLES,
  TOPAZ_MODELS,
  emptyBrand,
  isEngineId,
  newId,
  type AgentEngine,
  type BrandIdentity,
  type EngineId,
  type OutputSpec,
  type RefRole,
  type StudioAsset,
  type StudioMessage,
  type StudioNote,
  type StudioOperation,
  type StudioPage,
  type StudioPlan,
  type StudioPoint,
  type StudioProject,
  type StudioProposal,
  type StudioTask,
  type StudioThread,
  type StudioTool,
  type StudioToolProposal,
  type TaggedRef,
  type TopazModel,
} from "../../lib/noa44StudioTypes.ts";
import { NOTE_MAX, drawNote, noteLook, plainText } from "./noteArt.ts";

export const MAX_PROJECT_BYTES = 250 * 1024 * 1024;
const MAX_PAGES = 1000;
const MAX_ASSETS = 5000;
const MAX_THREADS = 2000;
const MAX_MESSAGES = 20_000;
/** Las únicas imágenes remotas que la app publicada puede mostrar (CSP) son las de la galería. */
const IMAGE_ORIGIN = "https://cdn.koai360.com";

class ProjectFileError extends Error {}
const fail = (why: string): never => {
  throw new ProjectFileError(why);
};

type Raw = Record<string, unknown>;
const object = (v: unknown, what: string): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : fail(`${what} no es válido.`));
const list = (v: unknown, max: number, what: string): unknown[] =>
  Array.isArray(v) && v.length <= max ? v : fail(`${what}: lista no válida o demasiado larga.`);
const text = (v: unknown, max: number): string => (typeof v === "string" ? plainText(v.slice(0, max)) : "");
const finite = (v: unknown, min: number, max: number, what: string): number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fail(`${what} fuera de rango.`);
/** Tamaño en el tablero: una tira muy larga se acota en vez de perder la copia entera. */
const side = (v: unknown): number => Math.min(20_000, Math.max(1, finite(v, 0, 1e9, "Tamaño")));
const id = (v: unknown, what: string): string => (typeof v === "string" && v && v.length <= 120 ? v : fail(`${what} sin identificador.`));
const color = (v: unknown, fallback: string): string => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

const DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|avif|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

function imageSrc(v: unknown): string {
  if (typeof v !== "string") return fail("Una pieza no tiene imagen.");
  if (DATA_IMAGE.test(v)) return v;
  try {
    if (new URL(v).origin === IMAGE_ORIGIN && v.length <= 4000) return v;
  } catch {
    // Cae al error común.
  }
  return fail("Una pieza tiene una imagen que no se puede usar.");
}

const parseBrand = (v: unknown): BrandIdentity => {
  const raw = v && typeof v === "object" ? (v as Raw) : {};
  const base = emptyBrand();
  return { name: text(raw.name, 48), ink: color(raw.ink, base.ink), accent: color(raw.accent, base.accent), paper: color(raw.paper, base.paper) };
};

const parseOutput = (v: unknown): OutputSpec => {
  const raw = object(v, "El formato de salida");
  return {
    format: oneOf(raw.format, ["png", "jpg", "svg"], "png"),
    width: Math.round(finite(raw.width, 1, 20_000, "Ancho de salida")),
    height: Math.round(finite(raw.height, 1, 20_000, "Alto de salida")),
    count: Math.round(finite(raw.count, 1, 20, "Cantidad")),
  };
};

const TASKS: readonly StudioTask[] = ["crear", "editar", "combinar", "zonas", "vectorizar", "ampliar", "fondo"];
const OPERATIONS: readonly StudioOperation[] = ["create", "edit", "mask", "generate_vector", "upscale", "remove_bg", "vectorize"];

/** Por qué una copia de este proyecto no se podría volver a importar, o `null`. */
export function exportProblem(p: StudioProject, bytes: number): string | null {
  if (bytes > MAX_PROJECT_BYTES) return `pesa más de ${MAX_PROJECT_BYTES / 1024 / 1024} MB`;
  const over = [
    [p.pages?.length ?? 0, MAX_PAGES, "páginas"],
    [p.assets.length, MAX_ASSETS, "piezas"],
    [p.threads.length, MAX_THREADS, "hilos"],
    [Math.max(...p.threads.map((t) => t.messages.length)), MAX_MESSAGES, "mensajes en un hilo"],
  ].find(([n, max]) => n > max);
  return over ? `tiene más de ${over[1]} ${over[2]}` : null;
}

/** Antes de leer el archivo: uno enorme agotaría la memoria. */
export function checkProjectSize(bytes: number) {
  if (bytes > MAX_PROJECT_BYTES) fail(`La copia supera los ${MAX_PROJECT_BYTES / 1024 / 1024} MB.`);
}

/** Copia un proyecto exportado. Lanza un error legible si la estructura no es la de NOA. */
export function parseProject(fileText: string, bytes: number, now: number): StudioProject {
  checkProjectSize(bytes);
  let data: unknown;
  try {
    data = JSON.parse(fileText.replace(/^\ufeff/, ""));
  } catch {
    return fail("El archivo no es un JSON válido.");
  }
  const file = object(data, "El archivo");
  if (file.format !== "noa-studio-project" || file.version !== 1) return fail("El archivo no es una copia editable de un proyecto de NOA.");
  const raw = object(file.project, "El proyecto");
  if (raw.zone !== "general") return fail("Solo se pueden importar proyectos generales.");

  /** Un id nuevo por cada uno del archivo, el mismo siempre que se repita. */
  const fresh = (prefix: string) => {
    const known = new Map<string, string>();
    return (old: string) => {
      const next = known.get(old) ?? newId(prefix);
      known.set(old, next);
      return next;
    };
  };
  const projectId = newId("p");
  const pageId = fresh("pag");
  const assetId = fresh("a");
  const threadId = fresh("h");

  const seen = new Set<string>();
  /** Dos con el mismo id quedarían editándose a la vez. */
  const once = (key: string, what: string) => {
    if (seen.has(`${what} ${key}`)) return fail(`${what} repetido en la copia.`);
    seen.add(`${what} ${key}`);
    return key;
  };

  const pages: StudioPage[] = (raw.pages === undefined ? [] : list(raw.pages, MAX_PAGES, "Páginas")).map((v) => {
    const page = object(v, "Una página");
    return { id: pageId(once(id(page.id, "Una página"), "Identificador de página")), name: text(page.name, 60) || "Página" };
  });

  const known = new Set<string>();
  const assets = list(raw.assets, MAX_ASSETS, "Piezas").flatMap((v): StudioAsset[] => {
    const a = object(v, "Una pieza");
    const old = id(a.id, "Una pieza");
    if (known.has(old)) return fail("Hay dos piezas con el mismo identificador.");
    known.add(old);
    // Su imagen ya faltaba en el navegador del que salió la copia: se importa lo demás.
    if (a.note === undefined && a.src === "") return [];
    const rawNote = a.note === undefined ? undefined : object(a.note, "Una nota");
    const note: StudioNote | undefined = rawNote && {
      kind: oneOf(rawNote.kind, ["note", "text"], "note"),
      text: text(rawNote.text, NOTE_MAX),
      color: color(rawNote.color, "#effab5"),
      ...noteLook(rawNote),
    };
    // Las medidas de un texto salen de su dibujo: uno muy largo no invalida la copia.
    const drawn = note && drawNote(note);
    const sized = a.w !== undefined || a.h !== undefined;
    return [{
      id: assetId(old),
      name: text(a.name, 160) || "Imagen",
      src: note ? "" : imageSrc(a.src),
      width: drawn?.width ?? finite(a.width, 1, 60_000, "Ancho de una pieza"),
      height: drawn?.height ?? finite(a.height, 1, 60_000, "Alto de una pieza"),
      x: finite(a.x, -1e7, 1e7, "Posición"),
      y: finite(a.y, -1e7, 1e7, "Posición"),
      ...(sized && { w: side(a.w), h: side(a.h) }),
      ...(typeof a.page === "string" && { page: pageId(a.page) }),
      ...(a.hidden === true && { hidden: true }),
      ...(note && { note }),
      // Con ellos la copia obedece las retiradas de la Galería. Las marcas conocidas las pone quien importa.
      ...(a.sourceId !== undefined && { sourceId: id(a.sourceId, "Una pieza de la galería") }),
      ...(a.derivedFrom !== undefined && { derivedFrom: id(a.derivedFrom, "Una pieza de la galería") }),
      ...(typeof a.root === "string" && { root: assetId(a.root) }),
      ...(a.version !== undefined && { version: Math.round(finite(a.version, 1, 1e6, "Versión")) }),
      ...(typeof a.operation === "string" && { operation: text(a.operation, 80) }),
      ...(a.sketch === true && { sketch: true }),
      ...(typeof a.prompt === "string" && a.prompt && { prompt: text(a.prompt, 8000) }),
    }];
  });
  const imageIds = new Set(assets.filter((a) => !a.note).map((a) => a.id));
  const image = (v: unknown): string | null => {
    const mapped = typeof v === "string" && known.has(v) ? assetId(v) : null;
    return mapped && imageIds.has(mapped) ? mapped : null;
  };

  /** Un plan ya enviado, sin su llave: repetirla sería repetir una solicitud del original. */
  const parsePlan = (v: unknown, thread: string): StudioPlan => {
    const plan = object(v, "Un plan");
    const engine = plan.engine;
    if (!isEngineId(engine) || engine === "auto") return fail("Un plan usa un motor desconocido.");
    return {
      version: 1,
      projectId,
      threadId: thread,
      client: text(plan.client, 100),
      scope: "general",
      task: oneOf(plan.task, TASKS, "crear"),
      ...(OPERATIONS.includes(plan.operation as StudioOperation) && { operation: plan.operation as StudioOperation }),
      engine,
      model: text(plan.model, 120),
      selection: oneOf(plan.selection, ["auto", "explicit"], "auto"),
      source: text(plan.source, 8000),
      refs: list(plan.refs, 50, "Referencias").flatMap((r) => {
        const ref = object(r, "Una referencia");
        const target = image(ref.id);
        return target ? [{ id: target, tag: text(ref.tag, 40), name: text(ref.name, 160), role: oneOf<RefRole>(ref.role, ROLES, "Referencia") }] : [];
      }),
      points: list(plan.points, 50, "Puntos").flatMap((r) => {
        const point = object(r, "Un punto");
        const target = image(point.id);
        return target
          ? [{
              id: target,
              n: finite(point.n, 1, MAX_POINTS, "Punto"),
              x: finite(point.x, 0, 1, "Punto"),
              y: finite(point.y, 0, 1, "Punto"),
              note: text(point.note, 200),
              tolerance: finite(point.tolerance, 0, 255, "Tolerancia"),
            }]
          : [];
      }),
      brand: parseBrand(plan.brand),
      keep: text(plan.keep, 4000),
      copy: text(plan.copy, 4000),
      output: parseOutput(plan.output),
      qa: list(plan.qa, 20, "Revisión").map((x) => text(x, 400)),
      errors: [],
      warnings: list(plan.warnings, 20, "Avisos").map((x) => text(x, 400)),
      instructions: text(plan.instructions, 40_000),
      execution: "preview",
      ...(plan.scrubbed === true && { scrubbed: true }),
    };
  };

  /** Una imagen que ya no está conserva su lugar con un id sin dueño: lo dicho sobre ella no vuelve a salir. */
  const parseTagged = (v: unknown): TaggedRef[] =>
    list(v, MAX_REFS, "Referencias").map((r) => {
      const ref = object(r, "Una referencia");
      return { id: image(ref.id) ?? newId("gone"), tag: text(ref.tag, 40) };
    });
  const parseProposal = (v: unknown): StudioProposal => {
    const offer = object(v, "Una propuesta");
    const refs = parseTagged(offer.refs);
    const state = offer.state === "approved" ? "approved" : offer.state === "discarded" || refs.some((r) => !imageIds.has(r.id)) ? "discarded" : undefined;
    return {
      summary: text(offer.summary, 2000),
      prompt: text(offer.prompt, 8000),
      engine: oneOf<AgentEngine>(offer.engine, AGENT_ENGINES, "auto"),
      width: finite(offer.width, 64, 8192, "Medida"),
      height: finite(offer.height, 64, 16384, "Medida"),
      refs,
      needsMask: offer.needsMask === true && refs.length > 0,
      ...(state && { state }),
    };
  };
  const parseTool = (v: unknown): StudioToolProposal => {
    const offer = object(v, "Una herramienta propuesta");
    const [ref] = parseTagged([offer.ref]);
    const tools: readonly StudioTool[] = ["upscale_topaz", "remove_bg", "vectorize_svg"];
    const tool = oneOf<StudioTool>(offer.tool, tools, "upscale_topaz");
    // Lo que no se entiende no se adivina: aprobarlo se cobra.
    const clear =
      offer.tool === tool && (tool !== "upscale_topaz" || ((offer.scale === 2 || offer.scale === 4) && TOPAZ_MODELS.some((m) => m.id === offer.model)));
    const state = offer.state === "approved" ? "approved" : offer.state === "discarded" || !clear || !imageIds.has(ref.id) ? "discarded" : undefined;
    return {
      tool,
      summary: text(offer.summary, 2000),
      ref,
      width: finite(offer.width, 1, 60_000, "Medida"),
      height: finite(offer.height, 1, 60_000, "Medida"),
      ...(tool === "upscale_topaz" && {
        scale: offer.scale === 4 ? (4 as const) : (2 as const),
        model: oneOf<TopazModel>(offer.model, ["topaz-wonder-3.5", "topaz-recover-3"], "topaz-wonder-3.5"),
      }),
      ...(state && { state }),
    };
  };

  const threads = list(raw.threads, MAX_THREADS, "Hilos").map((v): StudioThread => {
    const t = object(v, "Un hilo");
    const thread = threadId(once(id(t.id, "Un hilo"), "Identificador de hilo"));
    const direction = object(t.direction, "La dirección de arte");
    const roles: Record<string, RefRole> = {};
    for (const [key, role] of Object.entries(object(direction.roles ?? {}, "Los roles"))) {
      const target = image(key);
      if (target && ROLES.includes(role as RefRole)) roles[target] = role as RefRole;
    }
    const numbers = new Set<number>();
    const points = list(t.points, MAX_POINTS, "Puntos").flatMap((r): StudioPoint[] => {
      const point = object(r, "Un punto");
      const target = image(point.assetId);
      const n = finite(point.n, 1, MAX_POINTS, "Punto");
      if (!target || !Number.isInteger(n) || numbers.has(n)) return [];
      numbers.add(n);
      return [{
        id: newId("m"),
        assetId: target,
        n,
        x: finite(point.x, 0, 1, "Punto"),
        y: finite(point.y, 0, 1, "Punto"),
        note: text(point.note, 200),
        tol: finite(point.tol, 10, 180, "Tolerancia"),
      }];
    });
    const selection = list(t.selection, MAX_REFS, "Referencias").map(image).filter((x) => x !== null);
    const talk = list(t.messages, MAX_MESSAGES, "Mensajes").map((r) => ({ m: object(r, "Un mensaje"), id: newId("msg") }));
    /** El mensaje que pidió cada cosa, por su llave o por su id: las llaves no se copian y la relación se conserva. */
    const askers = new Map(
      talk.flatMap(({ m, id }) => {
        const key = m.plan && typeof m.plan === "object" ? (m.plan as Raw).requestId : undefined;
        return [m.id, key].flatMap((k) => (typeof k === "string" && k && m.plan ? [[k, id] as const] : []));
      }),
    );
    return {
      id: thread,
      name: text(t.name, 80) || "Hilo",
      // Ni `pending` ni la orden se copian: esa solicitud es del original.
      messages: talk.map(({ m, id }): StudioMessage => {
        const asker = [m.replyTo, m.askedIn].flatMap((k) => (typeof k === "string" && askers.get(k)) || [])[0];
        const result = m.result === undefined ? undefined : object(m.result, "Un resultado");
        const shown = result && image(result.assetId);
        return {
          id,
          from: m.from === "user" ? "user" : "noa",
          text: text(m.text, 40_000),
          at: finite(m.at, 0, 8.64e15, "Fecha"),
          ...(m.plan !== undefined && { plan: parsePlan(m.plan, thread) }),
          ...((m.tone === "error" || m.tone === "warning") && { tone: m.tone }),
          ...(m.agent === true && { agent: true }),
          ...(m.refs !== undefined && { refs: parseTagged(m.refs) }),
          ...(m.heard !== undefined && { heard: list(m.heard, MAX_ASSETS, "Imágenes").map((known) => image(known) ?? newId("gone")) }),
          ...(m.proposal !== undefined && { proposal: parseProposal(m.proposal) }),
          ...(m.toolProposal !== undefined && { toolProposal: parseTool(m.toolProposal) }),
          ...(typeof m.note === "string" && { note: text(m.note, 400) }),
          ...(result && shown && { result: { assetId: shown, detail: text(result.detail, 200) } }),
          ...(asker && { askedIn: asker }),
        };
      }),
      draft: text(t.draft, 4000),
      selection: [...new Set([...selection, ...points.map((x) => x.assetId)])].slice(0, MAX_REFS),
      points,
      engine: isEngineId(t.engine) ? (t.engine as EngineId) : "auto",
      ...((t.mode === "agent" || t.mode === "image") && { mode: t.mode }),
      direction: { roles, keep: text(direction.keep, 4000), copy: text(direction.copy, 4000), output: parseOutput(direction.output) },
    };
  });
  if (!threads.length) return fail("El proyecto no tiene hilos.");

  const active = typeof raw.activeThreadId === "string" ? threadId(raw.activeThreadId) : "";
  return {
    id: projectId,
    name: `${text(raw.name, 70).trim() || "Proyecto"} (copia)`,
    client: text(raw.client, 100),
    zone: "general",
    pinned: false,
    createdAt: now,
    updatedAt: now,
    brand: parseBrand(raw.brand),
    assets,
    threads,
    activeThreadId: threads.some((t) => t.id === active) ? active : threads[0].id,
    ...(pages.length && { pages, activePageId: typeof raw.activePageId === "string" ? pageId(raw.activePageId) : pages[0].id }),
  };
}
