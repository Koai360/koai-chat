/**
 * Deshacer y rehacer del tablero.
 *
 * Cada paso guarda SOLO lo que cambió (antes y después), no una foto del proyecto: entre medio puede
 * llegar una respuesta, otra pestaña puede guardar y la Galería puede retirar una pieza, y deshacer
 * un movimiento no debe pisar nada de eso. Vive en la memoria del lienzo abierto.
 *
 * Una pieza retirada de la Galería sale también de aquí (`forgetPieces`): deshacer no la devuelve.
 */
import {
  MAX_REFS,
  removeAsset,
  renumberMentions,
  type RefRole,
  type StudioAsset,
  type StudioMessage,
  type StudioPage,
  pagesOf,
  type StudioPoint,
  type StudioProject,
  type StudioThread,
} from "../../lib/noa44StudioTypes.ts";

interface Change<T> {
  before?: T;
  after?: T;
}
type Changes<T> = Map<string, Change<T>>;

interface ThreadChange {
  selection?: Change<string[]>;
  /** Quitar una referencia renumera el borrador: vuelve solo si nadie lo tocó después. */
  draft?: Change<string>;
  /** Enviar el boceto pasa al modo Agente: deshacerlo vuelve al de antes, si nadie lo cambió después. */
  mode?: Change<StudioThread["mode"]>;
  points: Changes<StudioPoint>;
  roles: Changes<RefRole>;
  /** Quitar una pieza limpia los planes ya enviados: volver los repone. */
  messages: Changes<StudioMessage>;
}

export interface BoardStep {
  assets: Changes<StudioAsset>;
  order?: Change<string[]>;
  pages?: { before: StudioPage[]; after: StudioPage[] };
  activePage?: Change<string | undefined>;
  threads: Map<string, ThreadChange>;
  /** Todas las piezas que había: para reconocer las que se retiren aunque el paso no las cambiara. */
  pieces: ReadonlyMap<string, StudioAsset>;
  /** Movimiento con el teclado: los seguidos sobre las mismas piezas son un solo paso. */
  nudge?: { ids: string; at: number };
}

export interface BoardHistory {
  undo: BoardStep[];
  redo: BoardStep[];
}

export const EMPTY_HISTORY: BoardHistory = { undo: [], redo: [] };
const MAX_STEPS = 50;
const NUDGE_MS = 1000;

const keyed = <T extends { id: string }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x]));

function changes<T>(before: ReadonlyMap<string, T>, after: ReadonlyMap<string, T>): Changes<T> {
  const out: Changes<T> = new Map();
  for (const [id, value] of before) if (after.get(id) !== value) out.set(id, { before: value, after: after.get(id) });
  for (const [id, value] of after) if (!before.has(id)) out.set(id, { after: value });
  return out;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const roleMap = (roles: Record<string, RefRole>) => new Map(Object.entries(roles));

/** Lo que cambió en el tablero entre dos versiones del proyecto, o `null` si nada. */
export function boardStep(before: StudioProject, after: StudioProject): BoardStep | null {
  const threads: BoardStep["threads"] = new Map();
  const later = keyed(after.threads);
  for (const t of before.threads) {
    const next = later.get(t.id);
    if (!next || next === t) continue;
    const change: ThreadChange = {
      points: changes(keyed(t.points), keyed(next.points)),
      roles: changes(roleMap(t.direction.roles), roleMap(next.direction.roles)),
      messages: changes(keyed(t.messages), keyed(next.messages)),
    };
    if (!sameList(t.selection, next.selection)) change.selection = { before: t.selection, after: next.selection };
    if (change.selection && t.draft !== next.draft) change.draft = { before: t.draft, after: next.draft };
    if (change.selection && t.mode !== next.mode) change.mode = { before: t.mode, after: next.mode };
    if (change.selection || change.points.size || change.roles.size || change.messages.size) threads.set(t.id, change);
  }
  const [had, has] = [keyed(before.assets), keyed(after.assets)];
  const step: BoardStep = { assets: changes(had, has), threads, pieces: new Map([...had, ...has]) };
  const [was, is] = [before.assets.map((a) => a.id), after.assets.map((a) => a.id)];
  if (!sameList(was, is)) step.order = { before: was, after: is };
  if (before.pages !== after.pages) step.pages = { before: pagesOf(before), after: pagesOf(after) };
  if (before.activePageId !== after.activePageId) step.activePage = { before: before.activePageId, after: after.activePageId };
  return step.assets.size || step.order || step.pages || step.activePage || threads.size ? step : null;
}

/** Repone solo los campos que el paso cambió: el resto pudo cambiarlo otra pestaña después. */
function restoreFields<T extends object>(now: T, then: T, other: T | undefined): T {
  const out = { ...now };
  for (const key of new Set([...Object.keys(then), ...Object.keys(other ?? {})]) as Set<keyof T>)
    if (then[key] !== other?.[key]) out[key] = then[key];
  return out;
}

/** Páginas del lado pedido, con las que se crearon por otro camino al final. */
function restorePages(now: StudioPage[], then: StudioPage[], other: StudioPage[]): StudioPage[] {
  const [current, was] = [keyed(now), keyed(other)];
  const listed = keyed(then);
  return [
    ...then.flatMap((x) => {
      const page = current.get(x.id);
      return page ? [restoreFields(page, x, was.get(x.id))] : was.has(x.id) ? [] : [x];
    }),
    ...now.filter((x) => !listed.has(x.id) && !was.has(x.id)),
  ];
}

/** Repone un lado del cambio. Lo que ya no está por otra razón no vuelve. */
function restore<T>(
  current: ReadonlyMap<string, T>,
  change: Changes<T>,
  side: keyof Change<T>,
  merge: (now: T, then: T, other: T | undefined) => T,
): Map<string, T> {
  const other = side === "before" ? "after" : "before";
  const out = new Map(current);
  for (const [id, c] of change) {
    const target = c[side];
    const now = out.get(id);
    if (target === undefined) out.delete(id);
    else if (now !== undefined) out.set(id, merge(now, target, c[other]));
    else if (c[other] === undefined) out.set(id, target);
  }
  return out;
}

/** Referencias tras el paso: entra y sale solo lo que el paso cambió; lo elegido después se queda. */
function restoreSelection(now: string[], then: string[], other: string[]): string[] {
  const next = now.filter((id) => then.includes(id) || !other.includes(id));
  next.push(...then.filter((id) => !other.includes(id) && !next.includes(id)));
  return next.length === then.length && next.every((id) => then.includes(id)) ? then : next;
}

export function applyStep(p: StudioProject, step: BoardStep, side: "before" | "after"): StudioProject {
  const other = side === "before" ? "after" : "before";
  const had = new Map(p.threads.map((t) => [t.id, t]));
  // Lo que el paso había añadido se quita con sus referencias, puntos y roles.
  const added = [...step.assets].filter(([, c]) => c[side] === undefined).map(([id]) => id);
  let next = added.reduce(removeAsset, p);

  const assets = restore(keyed(next.assets), step.assets, side, (now, then, other) => ({ ...restoreFields(now, then, other), cleared: now.cleared }));
  const order = step.order?.[side];
  let list = [...assets.values()];
  if (order) {
    const rank = new Map(order.map((id, i) => [id, i]));
    // Lo que el paso no conocía llegó después: al frente.
    list = list.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
  }
  next = { ...next, assets: list };
  if (step.pages) next = { ...next, pages: restorePages(pagesOf(next), step.pages[side], step.pages[other]) };
  if (step.activePage) next = { ...next, activePageId: step.activePage[side] };

  const known = new Set(list.map((a) => a.id));
  return {
    ...next,
    threads: next.threads.map((t) => {
      const change = step.threads.get(t.id);
      const was = had.get(t.id) ?? t;
      if (!change) return renumberMentions(t, was.selection, t.selection);
      const points = [...restore(keyed(t.points), change.points, side, (_, then) => then).values()].filter((x) => known.has(x.assetId));
      const { selection: refs } = change;
      const wanted = refs ? restoreSelection(t.selection, refs[side] ?? [], refs[other] ?? []) : t.selection;
      const pinned = new Set(points.map((x) => x.assetId));
      const all = [...new Set([...wanted.filter((id) => known.has(id)), ...pinned])];
      // Un punto siempre tiene su imagen entre las referencias, aunque estén completas.
      const room = MAX_REFS - pinned.size;
      const selection = all.length > MAX_REFS ? all.filter((id) => pinned.has(id) || all.filter((x) => !pinned.has(x)).indexOf(id) < room) : all;
      const roles = restore(roleMap(t.direction.roles), change.roles, side, (_, then) => then);
      const messages = restore(keyed(t.messages), change.messages, side, (_, then) => then);
      const next = {
        ...t,
        selection,
        points,
        direction: { ...t.direction, roles: Object.fromEntries([...roles].filter(([id]) => known.has(id))) },
        messages: [...messages.values()],
      };
      const renumbered = renumberMentions(next, was.selection, selection);
      const text = change.mode && was.mode === change.mode[other] ? { ...renumbered, mode: change.mode[side] } : renumbered;
      return change.draft && was.draft === change.draft[other] ? { ...text, draft: change.draft[side] ?? "" } : text;
    }),
  };
}

export function pushStep(h: BoardHistory, step: BoardStep): BoardHistory {
  const last = h.undo.at(-1);
  if (last?.nudge && step.nudge && !h.redo.length && last.nudge.ids === step.nudge.ids && step.nudge.at - last.nudge.at < NUDGE_MS) {
    const assets = new Map([...step.assets].map(([id, c]) => [id, { before: last.assets.get(id)?.before ?? c.before, after: c.after }]));
    return { undo: [...h.undo.slice(0, -1), { ...step, assets }], redo: [] };
  }
  return { undo: [...h.undo, step].slice(-MAX_STEPS), redo: [] };
}

/**
 * `undone`: lo que de verdad cambió al deshacer (`boardStep(después, antes)`). Quitar una pieza añadida
 * limpia también planes y referencias posteriores al paso; con esto rehacer los repone.
 */
export const undoStep = (h: BoardHistory, undone: BoardStep | null): BoardHistory => ({
  undo: h.undo.slice(0, -1),
  redo: undone ? [...h.redo, undone] : h.redo,
});
export const redoStep = (h: BoardHistory, redone: BoardStep | null): BoardHistory => ({
  undo: redone ? [...h.undo, redone] : h.undo,
  redo: h.redo.slice(0, -1),
});

/** Borra de todos los pasos las piezas que cumplan `gone`, con sus puntos, y los pasos que queden vacíos. */
export function forgetPieces(h: BoardHistory, gone: (a: StudioAsset) => boolean): BoardHistory {
  const ids = new Set<string>();
  for (const step of [...h.undo, ...h.redo])
    for (const [id, a] of step.pieces) if (gone(a)) ids.add(id);
  if (!ids.size) return h;

  const keep = (list?: string[]) => list?.filter((id) => !ids.has(id));
  const clean = (step: BoardStep): BoardStep | null => {
    const threads: BoardStep["threads"] = new Map();
    for (const [threadId, t] of step.threads) {
      // Sin `draft`: el de antes podía nombrar a la pieza retirada.
      const next: ThreadChange = {
        points: new Map([...t.points].filter(([, c]) => !ids.has((c.before ?? c.after)!.assetId))),
        roles: new Map([...t.roles].filter(([id]) => !ids.has(id))),
        // El plan guardado nombra a la pieza: se queda el del hilo, ya limpio.
        messages: new Map([...t.messages].filter(([, c]) => ![c.before, c.after].some((m) => m?.plan?.refs.some((r) => ids.has(r.id))))),
      };
      const selection = t.selection && { before: keep(t.selection.before), after: keep(t.selection.after) };
      if (selection && !sameList(selection.before ?? [], selection.after ?? [])) next.selection = selection;
      if (next.selection || next.points.size || next.roles.size || next.messages.size) threads.set(threadId, next);
    }
    const order = step.order && { before: keep(step.order.before), after: keep(step.order.after) };
    const out: BoardStep = {
      ...step,
      assets: new Map([...step.assets].filter(([id]) => !ids.has(id))),
      threads,
      pieces: new Map([...step.pieces].filter(([id]) => !ids.has(id))),
      order: order && !sameList(order.before ?? [], order.after ?? []) ? order : undefined,
    };
    return out.assets.size || out.order || out.pages || out.activePage || threads.size ? out : null;
  };
  const all = (steps: BoardStep[]) => steps.map(clean).filter((s) => s !== null);
  return { undo: all(h.undo), redo: all(h.redo) };
}
