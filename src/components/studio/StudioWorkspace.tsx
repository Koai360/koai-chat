import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BarChart3, ChevronDown, Download, Images, MessagesSquare, Palette, Pencil, User } from "lucide-react";
import { Dialog } from "radix-ui";
import { toast } from "sonner";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { IconButton } from "@/components/ui/IconButton";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { studioAssetKey, type StudioSubmitContext, type StudioSubmitInput } from "@/lib/api";
import {
  MAX_POINTS,
  MAX_REFS,
  activePage,
  activeThread,
  addPoint,
  buildPlan,
  fileSlug,
  galleryOrigin,
  isRetired,
  mentionedReferences,
  newId,
  newThread,
  nextSlot,
  pageAssets,
  pageOf,
  pagesOf,
  projectToJson,
  removeReference,
  renumberMentions,
  toggleSelection,
  updateThread,
  type ChargeEvent,
  type RetiredPieces,
  type StudioAsset,
  type StudioMessage,
  type StudioNote,
  type StudioPlan,
  type StudioProject,
  type StudioThread,
  type SubmitPlanResult,
} from "@/lib/noa44StudioTypes";
import { ArtDirectionPanel } from "./ArtDirectionPanel";
import {
  addNote,
  addPage,
  addVersion,
  alignRow,
  arrangeGrid,
  duplicatePieces,
  editNote,
  editPiece,
  moveBy,
  pieceSrc,
  placeBoxes,
  referencesFor,
  removePage,
  removePieces,
  renamePage,
  shiftLayer,
  stackPieces,
  withReferences,
} from "./board";
import { EMPTY_HISTORY, applyStep, boardStep, forgetPieces, pushStep, redoStep, undoStep, type BoardStep } from "./boardHistory";
import { ActionBar, HistoryBar, LayersPopover, TopBar, type CanvasTool, type PieceAction } from "./CanvasBars";
import { ConsumptionPanel } from "./ConsumptionPanel";
import { ImageToolDialog, type ImageTask } from "./ImageToolDialog";
import { NoteDialog, PieceSheet } from "./PieceDialogs";
import { montagePng, piecePng, turnPiece } from "./pixels";
import { BrandDialog, ImagesDialog, PointDialog, TextFieldDialog, ThreadsDialog } from "./ProjectDialogs";
import { exportProblem } from "./projectFile";
import { StudioCanvas } from "./StudioCanvas";
import { StudioChat } from "./StudioChat";
import { StudioChatSplit } from "./StudioChatSplit";
import { shortcutBlocked } from "./shortcuts";
import { IMAGE_ACCEPT, downloadFile, downloadText, readImageFile } from "./studioFiles";
import type { SaveOutcome } from "./studioStore";
import { useBackLayer } from "./useBackLayer";

const inFlight = new Set<string>();

/** Imagen que acompaña a la solicitud, en el orden de `plan.refs`. */
export interface PlanInput extends StudioSubmitInput {
  tag: string;
}

/** Lo que el lienzo sabe del envío; la página añade de quién es la sesión y cómo medir. */
export type CanvasSubmitContext = Omit<StudioSubmitContext, "isOwner" | "measure"> & {
  /** Imágenes de galería de las que salen las referencias, con las retiradas que ya se conocían. */
  origins: { origin: string; cleared?: string[] }[];
};

export type SubmitPlan = (
  plan: StudioPlan,
  inputs: PlanInput[],
  context: CanvasSubmitContext,
) => Promise<SubmitPlanResult | string | void>;

type Panel =
  | "images"
  | "threads"
  | "client"
  | "rename"
  | "brand"
  | "consumption"
  | "direction"
  | "page"
  | { point: number }
  | { newNote: StudioNote["kind"]; at: { x: number; y: number } }
  /** Sobre una pieza: se cierra solo si la pieza desaparece. */
  | { piece: string; task: ImageTask | "sheet" | "name" | "note" }
  | null;

export type ProjectUpdater = (change: (p: StudioProject) => StudioProject, options?: { touch?: boolean }) => void;

/** Lienzo a pantalla completa de un proyecto. */
export function StudioWorkspace({
  project,
  projects,
  ledger,
  retired,
  update,
  onImportEvents,
  onSubmitPlan,
  saveNow,
  onSettle,
  onSubmitted,
  onPlace,
  onOpenConsumption,
  notice,
  onClose,
}: {
  project: StudioProject;
  projects: StudioProject[];
  ledger: ChargeEvent[];
  /** Piezas que salieron de la galería general: deshacer no las devuelve. */
  retired: RetiredPieces;
  update: ProjectUpdater;
  onImportEvents: (text: string, bytes: number) => Promise<ChargeEvent[]>;
  onSubmitPlan?: SubmitPlan;
  /** Guardado inmediato; ausente si no hay almacenamiento persistente. */
  saveNow?: () => Promise<SaveOutcome>;
  onSettle: (requestId: string, change: (t: StudioThread) => StudioThread) => void;
  /** Terminó un envío: guardar ya y traer el consumo. */
  onSubmitted?: () => void;
  /** Cambia el proyecto que espera esta solicitud (también si en el camino nació una copia). */
  onPlace: (requestId: string, change: (p: StudioProject) => StudioProject) => void;
  onOpenConsumption?: () => void;
  /** Aviso de almacenamiento (sin persistencia, privado…). */
  notice: string | null;
  onClose: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [multi, setMulti] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const [working, setWorking] = useState(false);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const wide = useMediaQuery("(min-width: 768px)");
  const sending = useRef(false);
  /** Para revisar, a mitad de un envío, que las referencias sigan en el proyecto. */
  const current = useRef(project);
  useLayoutEffect(() => {
    current.current = project;
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const close = useBackLayer(onClose);
  const thread = activeThread(project);
  const page = activePage(project);
  const layers = useMemo(() => pageAssets(project, page.id), [project, page.id]);
  const shown = useMemo(() => layers.filter((a) => !a.hidden), [layers]);
  /** Lo elegido en el tablero, que no es lo mismo que las referencias del hilo. */
  const [picks, setPicks] = useState({ thread: thread.id, page: page.id, ids: thread.selection });
  if (picks.thread !== thread.id || picks.page !== page.id)
    setPicks({ thread: thread.id, page: page.id, ids: picks.thread !== thread.id ? thread.selection : [] });
  const picked = picks.ids.filter((id) => shown.some((a) => a.id === id));
  const setPicked = (ids: string[]) => setPicks((now) => ({ ...now, ids }));
  // Una pieza retirada en la Galería sale también de deshacer y rehacer.
  const [purged, setPurged] = useState(retired);
  if (purged !== retired) {
    setPurged(retired);
    if (project.zone !== "private") setHistory((h) => forgetPieces(h, (a) => isRetired(retired, a)));
  }
  const markMode = tool === "mark";
  const plan = buildPlan(project, thread);
  const busy = Boolean(thread.pending);
  /** En vuelo desde ESTE montaje o desde uno anterior de la misma sesión. */
  const live = Boolean(thread.pending && inFlight.has(thread.pending));

  const editThread = (change: (t: StudioThread) => StudioThread, touch = false, threadId = thread.id) =>
    update((p) => updateThread(p, threadId, change), { touch });

  /** Sobre lo vigente: si la pieza se retiró a mitad del gesto, no vuelve como referencia. */
  const editReference = (assetId: string, change: (t: StudioThread) => StudioThread) =>
    update((p) => (p.assets.some((a) => a.id === assetId) ? updateThread(p, thread.id, change) : p), { touch: false });

  /** Cambia el tablero dejando un paso para deshacer. */
  const track = (change: (p: StudioProject) => StudioProject, nudge?: BoardStep["nudge"]) => {
    const steps: (BoardStep | null)[] = [];
    update((p) => {
      const next = change(p);
      steps.push(boardStep(p, next));
      return next;
    });
    const step = steps.at(-1);
    if (step) setHistory((h) => pushStep(h, { ...step, nudge }));
  };
  /** Añade piezas y las deja elegidas, en el mismo paso: deshacer devuelve también las referencias. */
  const trackAdd = (change: (p: StudioProject) => { project: StudioProject; ids: string[] } | null) => {
    let ids: string[] = [];
    track((p) => {
      const added = change(p);
      if (!added) return p;
      ids = added.ids;
      // Una nota no es referencia: las que había siguen.
      if (added.project.assets.every((a) => a.note || !ids.includes(a.id))) return added.project;
      return updateThread(added.project, thread.id, (t) => withReferences(t, referencesFor(added.project, t, ids).selection));
    });
    if (ids.length) setPicked(ids);
  };
  /** Aplica un paso y devuelve el inverso exacto de lo que cambió. */
  const applyBoard = (step: BoardStep, side: "before" | "after") => {
    const steps: (BoardStep | null)[] = [];
    update((p) => {
      const next = applyStep(p, step, side);
      steps.push(side === "before" ? boardStep(next, p) : boardStep(p, next));
      return next;
    });
    return steps.at(-1) ?? null;
  };
  const undo = () => {
    const step = history.undo.at(-1);
    if (!step) return;
    const undone = applyBoard(step, "before");
    setHistory((h) => undoStep(h, undone));
  };
  const redo = () => {
    const step = history.redo.at(-1);
    if (!step) return;
    const redone = applyBoard(step, "after");
    setHistory((h) => redoStep(h, redone));
  };

  /** Elige piezas; las imágenes elegidas pasan a ser las referencias de esta página. */
  const choose = (ids: string[]) => {
    setPicked(ids);
    if (referencesFor(project, thread, ids).full) toast.warning(`Máximo ${MAX_REFS} referencias: las demás solo quedan elegidas.`);
    update((p) => updateThread(p, thread.id, (t) => withReferences(t, referencesFor(p, t, ids).selection)), { touch: false });
  };
  const tap = (assetId: string | null, additive: boolean) => {
    if (!assetId) {
      if (!additive) choose([]);
      return;
    }
    const drop = additive ? picked.includes(assetId) : picked.length === 1 && picked[0] === assetId;
    if (drop && (thread.points.some((p) => p.assetId === assetId) || mentionedReferences(thread).has(assetId)))
      toast.info("Sigue como referencia: tiene puntos o el texto la nombra. Quítala desde el chat.");
    if (additive) choose(drop ? picked.filter((id) => id !== assetId) : [...picked, assetId]);
    else choose(drop ? [] : [assetId]);
  };
  const discard = (ids: string[]) => {
    if (!ids.length) return;
    track((p) => removePieces(p, ids));
    toast(ids.length === 1 ? "Pieza quitada. Puedes deshacerlo." : `${ids.length} piezas quitadas. Puedes deshacerlo.`);
  };
  const duplicate = () => trackAdd((p) => duplicatePieces(p, picked));

  const openChat = () => {
    setCollapsed(false);
    if (markMode && !wide) setTool("select");
  };
  /** Tras el cierre del diálogo o menú, que devuelve el foco a su botón. */
  const focusPrompt = () => {
    openChat();
    setTimeout(() => {
      const el = prompt.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 80);
  };
  /** Deja una instrucción escrita en el chat, sin pisar el borrador ni enviar nada. */
  const ask = (assetId: string, instruction: (tag: string) => string, format?: "svg") => {
    setPanel(null);
    const ready = thread.selection.includes(assetId) ? thread : toggleSelection(thread, assetId).thread;
    if (!ready.selection.includes(assetId)) {
      toast.warning(`Máximo ${MAX_REFS} referencias. Quita una para usar esta.`);
      return;
    }
    editReference(assetId, (t) => {
      const next = t.selection.includes(assetId) ? t : toggleSelection(t, assetId).thread;
      const n = next.selection.indexOf(assetId) + 1;
      if (!n) return t;
      const line = instruction(`@Imagen ${n}`);
      const direction = format ? { ...t.direction, output: { ...t.direction.output, format } } : t.direction;
      return { ...next, direction, draft: t.draft.trim() ? `${t.draft.trimEnd()}\n${line}` : line };
    });
    if (format) toast.info("La salida de este hilo quedó en SVG. Se cambia en Dirección.");
    focusPrompt();
  };

  /** Abre la página de una pieza, la muestra y la deja elegida. */
  const locate = (piece: StudioAsset) => {
    const pageId = pageOf(project, piece);
    update(
      (p) => ({ ...(piece.hidden ? editPiece(p, piece.id, { hidden: false }) : p), pages: pagesOf(p), activePageId: pageId }),
      { touch: false },
    );
    setPicks({ thread: thread.id, page: pageId, ids: [piece.id] });
  };

  /** Trabajo local con píxeles: uno a la vez y con el motivo si falla. */
  const work = async (run: () => Promise<void>) => {
    setWorking(true);
    try {
      await run();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo preparar la imagen.");
    } finally {
      setWorking(false);
    }
  };
  const exportPng = (name: string, make: () => Promise<Blob>) => {
    if (project.zone === "private") {
      toast.info("Un proyecto privado no se exporta: quedaría sin cifrar en el dispositivo.");
      return;
    }
    void work(async () => downloadFile(new File([await make()], `${fileSlug(name)}.png`, { type: "image/png" })));
  };

  const act = (action: PieceAction) => {
    const chosen = shown.filter((a) => picked.includes(a.id));
    const [first] = chosen;
    if (!first) return;
    const ids = chosen.map((a) => a.id);
    switch (action) {
      case "adjust":
      case "scale":
      case "cut":
      case "crop":
      case "sheet":
      case "note":
        return setPanel({ piece: first.id, task: action });
      case "rename":
        return setPanel({ piece: first.id, task: "name" });
      case "remix":
        return ask(first.id, (tag) => `Crea una variación de ${tag}: `);
      case "vector":
        return ask(first.id, (tag) => `Vectoriza ${tag} en SVG sin rediseñarla.`, "svg");
      case "rotate":
      case "flip":
        return void work(async () => {
          const image = await turnPiece(first, action);
          trackAdd((p) => {
            const added = addVersion(p, first.id, action === "rotate" ? "Giro de 90°" : "Volteada", image);
            return added && { project: added.project, ids: [added.id] };
          });
        });
      case "front":
      case "back":
        return track((p) => stackPieces(p, ids, action));
      case "hide":
        return track((p) => editPiece(p, first.id, { hidden: true }));
      case "download":
        return exportPng(first.name, () => piecePng(first));
      case "export":
        return exportPng(`${project.name} seleccion`, () => montagePng(chosen));
      case "reference":
        // Lo elegido ya entra como referencia; aquí se confirma y se pasa a escribir.
        choose(ids);
        return focusPrompt();
      case "align":
        return track((p) => alignRow(p, ids));
      case "arrange":
        return track((p) => arrangeGrid(p, ids));
      case "duplicate":
        return duplicate();
      case "remove":
        return discard(ids);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === "z") (e.shiftKey ? redo : undo)();
        else if (key === "y") redo();
        else if (key === "d" && picked.length) duplicate();
        else if (key === "a") choose(shown.map((a) => a.id));
        else return;
      } else if (key === "m") setTool(markMode ? "select" : "mark");
      else if (key === "v") setTool("select");
      else if (key === "h") setTool("hand");
      else if (!picked.length) return;
      else if (key === "delete" || key === "backspace") discard(picked);
      else if (key.startsWith("arrow")) {
        const by = e.shiftKey ? 32 : 8;
        const [dx, dy] = key === "arrowleft" ? [-by, 0] : key === "arrowright" ? [by, 0] : key === "arrowup" ? [0, -by] : [0, by];
        track((p) => moveBy(p, picked, dx, dy), { ids: picked.join(" "), at: e.timeStamp });
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** Desde «Imágenes»: solo cambia la referencia, esté en la página que esté. */
  const toggle = (assetId: string) => {
    const result = toggleSelection(thread, assetId);
    if (result.reason === "full") toast.warning(`Máximo ${MAX_REFS} referencias.`);
    else if (result.reason === "has-points") toast.info("Tiene puntos: quita la referencia desde el chat.");
    else setPicked(result.thread.selection);
    editReference(assetId, (t) => withReferences(t, toggleSelection(t, assetId).thread.selection));
  };

  const mark = (assetId: string, x: number, y: number) => {
    if (project.assets.some((a) => a.id === assetId && a.note)) {
      toast.info("Las notas no se marcan: elige una imagen.");
      return;
    }
    const result = addPoint(thread, assetId, x, y);
    if (!result.point) {
      toast.warning(result.reason === "points-full" ? `Máximo ${MAX_POINTS} puntos.` : `Máximo ${MAX_REFS} referencias.`);
      return;
    }
    // Sobre el hilo vigente: una respuesta que llegue a la vez no se pierde.
    track((p) => (p.assets.some((a) => a.id === assetId) ? updateThread(p, thread.id, (t) => addPoint(t, assetId, x, y).thread) : p));
  };

  const addImages = async (files: readonly File[]) => {
    if (!files.length) return;
    const added: Omit<StudioAsset, "x" | "y">[] = [];
    // Leerlas tarda: van a la página donde se soltaron, aunque se abra otra.
    const startPage = page.id;
    for (const file of files) {
      try {
        added.push({ id: newId("a"), ...(await readImageFile(file)) });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "No se pudo añadir la imagen.");
      }
    }
    if (!added.length) return;
    track((p) => {
      const pageId = pagesOf(p).some((x) => x.id === startPage) ? startPage : activePage(p).id;
      const assets = [...p.assets];
      for (const a of added) assets.push({ ...a, page: pageId, ...nextSlot(pageAssets({ ...p, assets }, pageId)) });
      return { ...p, assets };
    });
  };

  /** Coloca el resultado en la página activa y anota su costo. No entra en deshacer: ya se pagó. */
  const receive = async (result: SubmitPlanResult, request: StudioPlan, origin: StudioAsset | undefined) => {
    const { image, event } = result;
    if (!image) return;
    const assetId = newId("a");
    const serverAssetKey = await studioAssetKey(image.url);
    onPlace(request.requestId!, (p) => {
      const pageId = activePage(p).id;
      const piece: StudioAsset = {
        id: assetId,
        name: request.source.slice(0, 60) || "Imagen generada",
        src: image.url,
        width: image.width,
        height: image.height,
        page: pageId,
        ...nextSlot(pageAssets(p, pageId)),
        operation: "Generada",
        serverAssetId: image.assetId,
        serverAssetKey,
        // Sale de una imagen de la galería: si aquella pasa a privada o se borra, esta se va con ella.
        ...(origin && { derivedFrom: galleryOrigin(origin), cleared: origin.cleared }),
      };
      return { ...p, assets: [...p.assets, piece] };
    });
    if (!event) return;
    const text = JSON.stringify({ events: [{ ...event, project_id: request.projectId, asset_id: assetId }] });
    // Si el consumo ya lo trajo, se queda como estaba.
    await onImportEvents(text, new TextEncoder().encode(text).length).catch((err) => console.warn("[Studio] charge", err));
  };

  const send = async () => {
    if (sending.current || thread.pending) return;
    const draft = thread.draft;
    const next = buildPlan(project, thread);
    if (next.errors.length) {
      toast.error(next.errors.join(" "));
      return;
    }
    // El resultado sólo puede recordar una imagen de galería de la que salió (para retirarse con ella).
    const chosen = new Set(next.refs.map((r) => galleryOrigin(project.assets.find((a) => a.id === r.id)!)).filter(Boolean));
    if (onSubmitPlan && chosen.size > 1) {
      toast.error("Por ahora combina como máximo una imagen de la galería por solicitud.");
      return;
    }
    const threadId = thread.id;
    const append = (message: Omit<StudioMessage, "id" | "at">) =>
      editThread((t) => ({ ...t, messages: [...t.messages, { ...message, id: newId("msg"), at: Date.now() }] }), true, threadId);

    const requestId = newId("req");
    const request: StudioPlan = { ...next, requestId };
    append({ from: "user", text: next.source || next.points.map((p) => `${p.n}. ${p.note}`).join("\n"), plan: request });
    editThread((t) => ({ ...t, draft: "" }), false, threadId);
    // Sin almacenamiento persistente no hay dónde anotar la llave: no se envía nada facturable.
    if (!onSubmitPlan || !saveNow) {
      append({
        from: "noa",
        text: `Plan preparado (vista previa). No se generó ninguna imagen ni hubo cargos: ${
          onSubmitPlan ? "este navegador no permite guardar la solicitud" : "la ejecución todavía no está conectada"
        }.`,
      });
      return;
    }
    const sentPoints = new Set(thread.points.map((p) => p.id));
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    const inputs: PlanInput[] = request.refs.map((r) => {
      const asset = assets.get(r.id)!;
      const { sourceId, src, serverAssetId, serverAssetKey } = asset;
      return { id: r.id, tag: r.tag, sourceId, src, serverAssetId, serverAssetKey };
    });
    const origin = request.refs.map((r) => assets.get(r.id)!).find((a) => galleryOrigin(a));
    const context: CanvasSubmitContext = {
      origins: request.refs.flatMap((r) => {
        const asset = assets.get(r.id)!;
        const from = galleryOrigin(asset);
        return from ? [{ origin: from, cleared: asset.cleared }] : [];
      }),
      project: { name: project.name, client: project.client, brand: project.brand, serverProjectId: project.serverProjectId },
      isPresent: (id) => current.current.assets.some((a) => a.id === id),
      // Se anotan en el acto: un fallo posterior no crea otro proyecto ni vuelve a subir lo mismo.
      onProject: (serverProjectId) => update((p) => ({ ...p, serverProjectId }), { touch: false }),
      onAsset: (id, serverAssetId, serverAssetKey) =>
        update((p) => ({ ...p, assets: p.assets.map((a) => (a.id === id ? { ...a, serverAssetId, serverAssetKey } : a)) }), {
          touch: false,
        }),
    };
    sending.current = true;
    inFlight.add(requestId);
    editThread((t) => ({ ...t, pending: requestId }), true, threadId);
    /** Responde y libera la llave; `done` son los puntos que ya viajaron, `restore` el borrador a devolver. */
    const settle = (text: string, done?: Set<string>, restore?: string) =>
      onSettle(requestId, (t) => ({
        ...t,
        pending: undefined,
        // Si cambiaron las referencias a mitad, @Imagen N sigue nombrando a las mismas.
        draft:
          t.draft ||
          renumberMentions(
            { ...t, draft: restore ?? "", points: [], direction: { ...t.direction, keep: "" } },
            request.refs.map((r) => r.id),
            t.selection,
          ).draft,
        // Solo los puntos enviados: los marcados mientras se esperaba se quedan.
        points: done ? t.points.filter((p) => !done.has(p.id)) : t.points,
        messages: [...t.messages, { id: newId("msg"), at: Date.now(), from: "noa", text }],
      }));
    try {
      // La llave queda escrita ANTES de enviar: si la pestaña muere, se sabe que hubo un envío.
      if ((await saveNow()) !== "saved") {
        settle("No se envió: no se pudo guardar la solicitud. Revisa el aviso y vuelve a intentarlo.");
        return;
      }
      const reply = await onSubmitPlan(request, inputs, context);
      if (typeof reply !== "object") settle(reply || "Solicitud enviada.", sentPoints);
      else {
        await receive(reply, request, origin);
        settle(reply.text, reply.sent ? sentPoints : undefined, reply.sent ? undefined : draft);
      }
    } catch {
      // Puede haber habido cargo: no se reintenta solo.
      settle("No pude confirmar el envío. Revisa el consumo antes de reintentar.");
    } finally {
      inFlight.delete(requestId);
      sending.current = false;
      onSubmitted?.();
    }
  };

  const target = typeof panel === "object" ? panel : null;
  const point = target && "point" in target ? thread.points.find((p) => p.n === target.point) : undefined;
  const piece = target && "piece" in target ? project.assets.find((a) => a.id === target.piece) : undefined;
  const task = target && "piece" in target ? target.task : null;
  // Se retiró su imagen: si no, el próximo punto con ese número lo abriría solo.
  if (target && (("point" in target && !point) || ("piece" in target && !piece))) setPanel(null);
  /** Si una pieza se retira con un panel abierto, este se rehace: su copia tenía los @Imagen viejos. */
  const refs = thread.selection.join(" ");
  const closePanel = () => setPanel(null);
  const pickFiles = () => fileInput.current?.click();

  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          data-studio-workspace
          // Se cierra solo con "Volver" o "atrás"; un toque en un aviso no lo cierra.
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Vuelve a la ficha del proyecto (aunque se haya creado desde el formulario). Si la
            // búsqueda la oculta, a «Nuevo proyecto».
            const tile = document.querySelector<HTMLElement>(`[data-project-tile="${CSS.escape(project.id)}"]`);
            (tile ?? document.querySelector<HTMLElement>("[data-new-project]"))?.focus();
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            if (tool !== "select") setTool("select");
            else if (multi) setMulti(false);
            else setPicked([]);
          }}
          className="fixed inset-x-0 top-0 z-40 flex flex-col bg-[var(--color-bg)] text-white outline-none"
          style={{ height: "var(--vvh, 100dvh)", transform: "translateY(var(--vv-shift, 0px))" }}
        >
          <Dialog.Title className="sr-only">Lienzo de {project.name}</Dialog.Title>
      <header className="flex shrink-0 items-center gap-1 border-b border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] px-2 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))]">
        <IconButton label="Volver" icon={<ArrowLeft className="size-5" />} onClick={close} />
        <Dropdown
          align="start"
          trigger={
            <button type="button" className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-left hover:bg-white/[0.06]">
              <span className="min-w-0">
                <span className="block truncate font-[family-name:var(--font-display)] text-[14px] font-semibold">
                  {project.name}
                </span>
                <span className="block truncate text-[11px] text-white/50">
                  {[thread.name, project.client].filter(Boolean).join(" · ")}
                </span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-white/60" />
            </button>
          }
        >
          <DropdownItem icon={<Images className="size-4" />} onClick={() => setPanel("images")}>
            Imágenes
          </DropdownItem>
          <DropdownItem icon={<MessagesSquare className="size-4" />} onClick={() => setPanel("threads")}>
            Hilos
          </DropdownItem>
          <DropdownItem icon={<User className="size-4" />} onClick={() => setPanel("client")}>
            Cliente
          </DropdownItem>
          <DropdownItem icon={<Pencil className="size-4" />} onClick={() => setPanel("rename")}>
            Renombrar
          </DropdownItem>
          <DropdownItem icon={<Palette className="size-4" />} onClick={() => setPanel("brand")}>
            Identidad de marca
          </DropdownItem>
          <DropdownItem
            icon={<BarChart3 className="size-4" />}
            onClick={() => {
              setPanel("consumption");
              onOpenConsumption?.();
            }}
          >
            Consumo
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem
            icon={<Download className="size-4" />}
            onClick={() => {
              if (project.zone === "private") toast.info("Un proyecto privado no se exporta: quedaría sin cifrar en el dispositivo.");
              else {
                const copy = projectToJson(project);
                const problem = exportProblem(project, copy.length);
                if (problem) toast.warning(`La copia ${problem}: NOA no podrá importarla. Reparte el trabajo en varios proyectos.`);
                void downloadText(`${fileSlug(project.name)}-NOA.json`, copy, "application/json");
              }
            }}
          >
            Exportar JSON (copia editable)
          </DropdownItem>
        </Dropdown>
      </header>
      {notice && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-3 py-1 text-[12px] text-[var(--color-warning)]">
          {notice}
        </p>
      )}

      <StudioChatSplit
        markMode={markMode}
        collapsed={collapsed}
        onCollapsed={setCollapsed}
        canvas={
          <StudioCanvas
            key={page.id}
            assets={shown}
            empty={!layers.length}
            picked={picked}
            selection={thread.selection}
            points={thread.points}
            tool={tool}
            multi={multi}
            top={(compact) => (
              <TopBar
                compact={compact}
                chatOpen={!collapsed && !(markMode && !wide)}
                onToggleChat={() => (collapsed || (markMode && !wide) ? openChat() : setCollapsed(true))}
                pages={pagesOf(project)}
                activeId={page.id}
                counts={new Map(pagesOf(project).map((x) => [x.id, pageAssets(project, x.id).length]))}
                onPage={(id) => update((p) => ({ ...p, pages: pagesOf(p), activePageId: id }), { touch: false })}
                onNewPage={() => track(addPage)}
                onRenamePage={() => setPanel("page")}
                onRemovePage={() => track((p) => removePage(p, page.id))}
                canArrange={shown.length > 1}
                onArrange={() => track((p) => arrangeGrid(p, shown.map((a) => a.id)))}
                layers={
                  <LayersPopover
                    layers={layers}
                    picked={picked}
                    onPick={(id) => tap(id, multi)}
                    onToggleHidden={(id) => track((p) => editPiece(p, id, { hidden: !p.assets.find((a) => a.id === id)?.hidden }))}
                    onShift={(id, by) => track((p) => shiftLayer(p, id, by))}
                  />
                }
              />
            )}
            history={<HistoryBar canUndo={history.undo.length > 0} canRedo={history.redo.length > 0} onUndo={undo} onRedo={redo} />}
            action={(compact) => (
              <ActionBar picked={shown.filter((a) => picked.includes(a.id))} compact={compact} busy={working} onAction={act} />
            )}
            onTool={setTool}
            onMulti={() => setMulti((v) => !v)}
            onTap={tap}
            onPick={(ids, additive) => choose(additive ? [...new Set([...picked, ...ids])] : ids)}
            // Una pieza retirada entre los dos toques no vuelve como referencia.
            onRestore={(picks) => {
              setPicked(picks.picked);
              update(
                (p) =>
                  updateThread(p, thread.id, (t) => withReferences(t, picks.selection.filter((id) => p.assets.some((a) => a.id === id)))),
                { touch: false },
              );
            }}
            onAddPoint={mark}
            onEditPoint={(n) => setPanel({ point: n })}
            onMove={(ids, dx, dy) => {
              track((p) => moveBy(p, ids, dx, dy));
              if (!ids.every((id) => picked.includes(id))) choose(ids);
            }}
            onResize={(id, box) => track((p) => placeBoxes(p, new Map([[id, box]])))}
            onOpenSheet={(id) => setPanel({ piece: id, task: "sheet" })}
            onNote={(kind, at) => setPanel({ newNote: kind, at })}
            onEditNote={(id) => setPanel({ piece: id, task: "note" })}
            onAddImages={pickFiles}
            onDropFiles={(files) => void addImages(Array.from(files))}
            onChat={focusPrompt}
          />
        }
        chat={
          <StudioChat
            project={project}
            thread={thread}
            plan={plan}
            busy={busy}
            unconfirmed={busy && !live}
            onDismissPending={() => editThread((t) => ({ ...t, pending: undefined }))}
            onDraft={(draft) => editThread((t) => ({ ...t, draft }))}
            onSend={() => void send()}
            onRemoveRef={(id) => track((p) => updateThread(p, thread.id, (t) => {
              const next = removeReference(t, id);
              return renumberMentions(next, t.selection, next.selection);
            }))}
            onEditPoint={(n) => setPanel({ point: n })}
            onEngine={(engine) => editThread((t) => ({ ...t, engine }))}
            onDirection={() => setPanel("direction")}
            prompt={prompt}
          />
        }
      />

      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          void addImages(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />

      {panel === "images" && (
        <ImagesDialog
          project={project}
          selection={thread.selection}
          onToggle={toggle}
          onRemove={(id) => track((p) => removePieces(p, [id]))}
          onAdd={pickFiles}
          onClose={closePanel}
        />
      )}
      {panel === "threads" && (
        <ThreadsDialog
          threads={project.threads}
          activeId={thread.id}
          onClose={closePanel}
          onOpen={(id) => update((p) => ({ ...p, activeThreadId: id }), { touch: false })}
          onNew={() =>
            update((p) => {
              const next = newThread(`Hilo ${p.threads.length + 1}`, thread.engine);
              return { ...p, threads: [...p.threads, next], activeThreadId: next.id };
            })
          }
          onRename={(id, name) => editThread((t) => ({ ...t, name }), true, id)}
        />
      )}
      {panel === "client" && (
        <TextFieldDialog
          title="Cliente"
          label="Nombre del cliente"
          initial={project.client}
          maxLength={100}
          onSave={(client) => update((p) => ({ ...p, client }))}
          onClose={closePanel}
        />
      )}
      {panel === "rename" && (
        <TextFieldDialog
          title="Renombrar proyecto"
          label="Nombre"
          initial={project.name}
          maxLength={80}
          required
          onSave={(name) => update((p) => ({ ...p, name }))}
          onClose={closePanel}
        />
      )}
      {panel === "page" && (
        <TextFieldDialog
          title="Renombrar página"
          label="Nombre de la página"
          initial={page.name}
          maxLength={60}
          required
          onSave={(name) => track((p) => renamePage(p, page.id, name))}
          onClose={closePanel}
        />
      )}
      {target && "newNote" in target && (
        <NoteDialog
          kind={target.newNote}
          onSave={(note) =>
            trackAdd((p) => {
              const added = addNote(p, note, target.at);
              return { project: added.project, ids: [added.id] };
            })
          }
          onClose={closePanel}
        />
      )}
      {piece?.note && task === "note" && (
        <NoteDialog
          key={piece.id}
          kind={piece.note.kind}
          initial={piece.note}
          onSave={(note) => track((p) => editNote(p, piece.id, note))}
          onClose={closePanel}
        />
      )}
      {piece && task === "name" && (
        <TextFieldDialog
          key={piece.id}
          title="Renombrar pieza"
          label="Nombre de la pieza"
          initial={piece.name}
          maxLength={80}
          required
          onSave={(name) => track((p) => editPiece(p, piece.id, { name }))}
          onClose={closePanel}
        />
      )}
      {piece && task === "sheet" && (
        <PieceSheet
          key={piece.id}
          project={project}
          asset={piece}
          ledger={ledger}
          onOpen={(id) => setPanel({ piece: id, task: "sheet" })}
          onRename={() => setPanel({ piece: piece.id, task: "name" })}
          onLocate={() => {
            closePanel();
            locate(piece);
          }}
          onRemix={() => ask(piece.id, (tag) => `Crea una variación de ${tag}: `)}
          onClose={closePanel}
        />
      )}
      {piece && (task === "adjust" || task === "scale" || task === "cut" || task === "crop") && (
        <ImageToolDialog
          key={`${piece.id} ${task}`}
          asset={piece}
          task={task}
          onSave={(image, operation) => {
            closePanel();
            trackAdd((p) => {
              const added = addVersion(p, piece.id, operation, image);
              return added && { project: added.project, ids: [added.id] };
            });
            toast.success("Versión nueva junto a la original");
          }}
          onAsk={(instruction) => ask(piece.id, instruction)}
          onClose={closePanel}
        />
      )}
      {panel === "brand" && (
        <BrandDialog brand={project.brand} onSave={(brand) => update((p) => ({ ...p, brand }))} onClose={closePanel} />
      )}
      {panel === "consumption" && (
        <ConsumptionPanel
          ledger={ledger}
          projects={projects}
          initialProjectId={project.id}
          onImport={onImportEvents}
          onClose={closePanel}
        />
      )}
      {panel === "direction" && (
        <ArtDirectionPanel
          key={refs}
          project={project}
          thread={thread}
          onClose={closePanel}
          onApply={(direction, brand, engine) => {
            update((p) => {
              // El panel copia los roles al abrirse: los de una pieza retirada después no vuelven.
              const roles = Object.fromEntries(Object.entries(direction.roles).filter(([id]) => p.assets.some((a) => a.id === id)));
              return updateThread({ ...p, brand }, thread.id, (t) => ({ ...t, direction: { ...direction, roles }, engine }));
            });
            closePanel();
            toast.success("Dirección guardada en este hilo");
          }}
        />
      )}
      {point && (
        <PointDialog
          key={`${point.id} ${refs}`}
          point={point}
          src={pieceSrc(project.assets.find((a) => a.id === point.assetId)!)}
          onClose={closePanel}
          onSave={(note, tol) =>
            track((p) =>
              updateThread(p, thread.id, (t) => ({ ...t, points: t.points.map((x) => (x.id === point.id ? { ...x, note, tol } : x)) })),
            )
          }
          onRemove={() => track((p) => updateThread(p, thread.id, (t) => ({ ...t, points: t.points.filter((x) => x.id !== point.id) })))}
        />
      )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
