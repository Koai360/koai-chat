import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BarChart3, ChevronDown, Download, Image as ImageIcon, Images, LayoutGrid, MessagesSquare, Palette, Pencil, RotateCcw, SlidersHorizontal, User } from "lucide-react";
import { Dialog } from "radix-ui";
import { toast } from "sonner";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { NoaAnimatedLogo, type NoaLogoState } from "@/components/brand/NoaAnimatedLogo";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { claimOffer, offerIsFree, settleOffer, studioAssetKey, studioRenderOptions, type StudioAgentResult, type StudioSubmitContext, type StudioSubmitInput } from "@/lib/api";
import {
  AGENT_MAX_MESSAGE,
  AGENT_MAX_REFS,
  agentLooks,
  mentions,
  agentRequest,
  decideOffer,
  editProposal,
  menuSize,
  proposalPlan,
  studioProposal,
  studioToolProposal,
  type AgentFormat,
  type AgentRequest,
  type CanvasCommand,
} from "@/lib/noa44Agent";
import {
  MAX_POINTS,
  MAX_REFS,
  SKETCH_SHEET,
  TOOLS,
  activePage,
  activeThread,
  addPoint,
  buildPlan,
  fileSlug,
  galleryOrigin,
  isRetired,
  hasRecentOrder,
  maskProblem,
  mentionedReferences,
  newId,
  newThread,
  nextSlot,
  pageAssets,
  pageOf,
  pagesOf,
  pickEngine,
  planTool,
  type StudioTool,
  projectToJson,
  removeReference,
  renumberMentions,
  threadMode,
  toggleSelection,
  toolOffer,
  toolPlan,
  updateThread,
  type ChargeEvent,
  type OutputSpec,
  type RecoverResult,
  type RetiredPieces,
  type StudioAsset,
  type StudioMessage,
  type StudioNote,
  type StudioOrder,
  type StudioPlan,
  type StudioPoint,
  type StudioProject,
  type StudioProposal,
  type StudioThread,
  type SubmitPlanResult,
  type ToolChoice,
} from "@/lib/noa44StudioTypes";
import { ArtDirectionPanel } from "./ArtDirectionPanel";
import {
  addNote,
  addPage,
  addVersion,
  alignRow,
  arrangeGrid,
  besides,
  boundsOf,
  boxOf,
  creditsOf,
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
import { ActionBar, HistoryBar, LayersPopover, PenBar, TopBar, type CanvasTool, type PieceAction } from "./CanvasBars";
import { ConsumptionPanel } from "./ConsumptionPanel";
import { ImageToolDialog, type ImageTask } from "./ImageToolDialog";
import { MaskDialog } from "./MaskDialog";
import { useNoteFonts } from "./noteFonts";
import { sketchScene, type Pen } from "./pen";
import { NoteDialog, PieceSheet } from "./PieceDialogs";
import { isSvg } from "./pieceFacts";
import { dataUrl, montagePng, pieceBytes, pieceFile, strokePng, turnPiece } from "./pixels";
import { BrandDialog, ImagesDialog, PointDialog, TextFieldDialog, ThreadsDialog } from "./ProjectDialogs";
import { exportProblem } from "./projectFile";
import { StudioBusy } from "./StudioBusy";
import { StudioCanvas } from "./StudioCanvas";
import { StudioChat } from "./StudioChat";
import { StudioChatSplit } from "./StudioChatSplit";
import { shortcutBlocked } from "./shortcuts";
import { IMAGE_ACCEPT, downloadFile, downloadText, readImageFile } from "./studioFiles";
import type { SaveOutcome } from "./studioStore";
import { useBackLayer } from "./useBackLayer";

/** Lado mayor del boceto que mira NOA: el servidor lo reduce a 1024 px, y un PNG más grande solo pesa. */
const SKETCH_SIDE = 1536;
/** El servidor acepta 12 MB de imágenes por pregunta: las originales van mientras quepan. */
const SKETCH_BYTES = 11 * 1024 * 1024;
/** Papel del boceto: deja ver un trazo claro y uno oscuro. */
const SKETCH_PAPER = "#3a3a42";

const inFlight = new Set<string>();
/** Proyectos que todavía no existen en el servidor y tienen un envío o una pregunta creándolos: a la vez saldrían dos. */
const starting = new Set<string>();

/** Si el hilo aún tiene nombre genérico («Hilo 1»), toma un título legible del primer mensaje. */
function autoThreadName(current: string, messageText: string): string {
  if (!/^Hilo \d+$/.test(current.trim())) return current;
  const cleaned = messageText.replace(/\s+/g, " ").trim();
  if (!cleaned) return current;
  const withoutLeadRef = cleaned.replace(/^(?:@Imagen\s+\d+\s*,?\s*)+/i, "").trim();
  const base = withoutLeadRef || cleaned;
  return base.length > 60 ? `${base.slice(0, 59).trimEnd()}…` : base;
}

/** Imagen que acompaña a la solicitud, en el orden de `plan.refs`. */
export interface PlanInput extends StudioSubmitInput {
  tag: string;
}

/** Lo que el lienzo sabe del envío; la página añade de quién es la sesión y cómo medir. */
export type CanvasSubmitContext = Omit<StudioSubmitContext, "owner" | "isOwner" | "heldBack" | "inTurn" | "measure"> & {
  /** La pieza sigue en el proyecto. */
  isPresent: (assetId: string) => boolean;
  /** Imagen de galería de la que sale una pieza, con las retiradas que ya se conocían. */
  originsOf: (assetId: string) => { origin: string; cleared?: string[] }[];
};

/** Le pregunta a NOA por lo que hay en el lienzo. No genera ni cobra. */
export type AskAgent = (
  request: AgentRequest,
  inputs: PlanInput[],
  context: Omit<CanvasSubmitContext, "onOrder" | "mask" | "heard">,
) => Promise<StudioAgentResult>;

export type RecoverOrder = (order: StudioOrder, plan: StudioPlan) => Promise<RecoverResult>;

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
  /** Confirmar la zona antes de cobrar; `shown` es lo que se va a editar tal como se vio. */
  | { mask: StudioPoint[]; shown: string; output: OutputSpec; proposal?: string }
  | { point: number }
  | { newNote: StudioNote["kind"]; at: { x: number; y: number } }
  /** Sobre una pieza: se cierra solo si la pieza desaparece. */
  | { piece: string; task: ImageTask | "sheet" | "name" | "note"; /** Directo a la versión con IA. */ ai?: true }
  | null;

export type ProjectUpdater = (change: (p: StudioProject) => StudioProject, options?: { touch?: boolean }) => void;

/** Todo lo que se aprueba con la máscara: el pedido completo de ese hilo y los píxeles de la base. */
const maskKey = (p: StudioProject, plan: StudioPlan) =>
  JSON.stringify([plan, p.assets.find((a) => a.id === plan.refs[0]?.id)?.src]);

const WORKING: Record<StudioTool, string> = {
  upscale_topaz: "Ampliando con Topaz…",
  remove_bg: "Quitando el fondo…",
  vectorize_svg: "Vectorizando a SVG…",
};

/** Lienzo a pantalla completa de un proyecto. */
export function StudioWorkspace({
  ownerKey,
  project,
  projects,
  ledger,
  retired,
  update,
  onImportEvents,
  onSubmitPlan,
  onAskAgent,
  onRecoverOrder,
  saveNow,
  onSettle,
  onSubmitted,
  onPlace,
  onOpenConsumption,
  notice,
  onClose,
}: {
  ownerKey: string;
  project: StudioProject;
  projects: StudioProject[];
  ledger: ChargeEvent[];
  /** Piezas que salieron de la galería general: deshacer no las devuelve. */
  retired: RetiredPieces;
  update: ProjectUpdater;
  onImportEvents: (text: string, bytes: number) => Promise<ChargeEvent[]>;
  onSubmitPlan?: SubmitPlan;
  onAskAgent?: AskAgent;
  /** Pregunta por una orden ya enviada, sin generar ni cobrar. */
  onRecoverOrder?: RecoverOrder;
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
  /** Sin elegir color, el lápiz usa el acento de la marca. */
  const [penSet, setPenSet] = useState<Omit<Pen, "color"> & { color?: string }>({ mode: "free", width: 5 });
  const pen: Pen = { ...penSet, color: penSet.color ?? project.brand.accent };
  const [collapsed, setCollapsed] = useState(false);
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const [working, setWorking] = useState(false);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const wide = useMediaQuery("(min-width: 768px)");
  /** Envío en curso desde este montaje. */
  const sending = useRef<string | null>(null);
  /** Hilo del envío en curso. */
  const sendingIn = useRef("");
  /** Hilo que espera una respuesta de NOA. La llave es síncrona: un doble toque no pregunta dos veces. */
  const [asking, setAsking] = useState<string | null>(null);
  const consulting = useRef(false);
  /** Se está tomando una propuesta: un doble toque no es otro intento. */
  const claiming = useRef(false);
  /** Falso al salir del lienzo: una respuesta que llega después no puede abrir nada en él. */
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const [recovering, setRecovering] = useState<string | null>(null);
  /** Falso cuando el lienzo es tan bajo que la tarjeta de «generando» no se dibuja. */
  const [busyFits, setBusyFits] = useState(true);
  /** Cómo terminó lo último que se pidió aquí: lo cuenta el logotipo. */
  const [outcome, setOutcome] = useState<NoaLogoState>("idle");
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
  useNoteFonts(useMemo(() => project.assets.flatMap((a) => (a.note ? [a.note] : [])), [project.assets]));
  const credits = useMemo(() => creditsOf(project, shown), [project, shown]);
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
  /** Propuestas aprobadas en otra copia: al chocar dos pestañas la copia conserva el mensaje, pero ya se usó. */
  const usedOffers = useMemo(
    () =>
      new Set(
        projects
          .filter((p) => p.id !== project.id)
          .flatMap((p) => p.threads.flatMap((t) => t.messages.flatMap((m) => ((m.proposal ?? m.toolProposal)?.state === "approved" && !offerIsFree(ownerKey, m.id) ? [m.id] : [])))),
      ),
    [projects, project.id, ownerKey],
  );
  const markMode = tool === "mark";
  /** Marcar y dibujar piden el lienzo entero: en el teléfono la conversación se aparta. */
  const alone = !wide && (markMode || tool === "draw");
  const plan = buildPlan(project, thread);
  const busy = Boolean(thread.pending);
  /** En vuelo desde ESTE montaje o desde uno anterior de la misma sesión. */
  const live = Boolean(thread.pending && inFlight.has(thread.pending));

  const sentPlan = thread.messages.find((m) => m.plan?.requestId === thread.pending && thread.pending)?.plan;
  const sentTool = sentPlan && planTool(sentPlan);
  const busyTitle = sentTool && WORKING[sentTool];
  /** La orden sigue abierta en el servidor: se puede preguntar por ella. */
  const recoverable = thread.messages.some((m) => m.order && m.plan?.requestId === thread.pending) ? thread.pending : undefined;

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
    if (alone) setTool("select");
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
  const ask = (assetId: string, instruction: (tag: string) => string) => {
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
      return { ...next, draft: t.draft.trim() ? `${t.draft.trimEnd()}\n${line}` : line };
    });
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
  /** Deja una versión nueva, girada o volteada, junto a la original. */
  const turn = async (piece: StudioAsset, action: "rotate" | "flip") => {
    const image = await turnPiece(piece, action);
    trackAdd((p) => {
      const added = addVersion(p, piece.id, action === "rotate" ? "Giro de 90°" : "Volteada", image);
      return added && { project: added.project, ids: [added.id] };
    });
  };
  const download = (name: string, make: () => Promise<{ blob: Blob; extension: string }>) => {
    if (project.zone === "private") {
      toast.info("Un proyecto privado no se exporta: quedaría sin cifrar en el dispositivo.");
      return;
    }
    void work(async () => {
      const { blob, extension } = await make();
      await downloadFile(new File([blob], `${fileSlug(name)}.${extension}`, { type: blob.type }));
    });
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
      case "vector":
      case "sheet":
      case "note":
        return setPanel({ piece: first.id, task: action });
      case "rename":
        return setPanel({ piece: first.id, task: "name" });
      case "remix":
        return ask(first.id, (tag) => `Crea una variación de ${tag}: `);
      case "rotate":
      case "flip":
        return void work(() => turn(first, action));
      case "front":
      case "back":
        return track((p) => stackPieces(p, ids, action));
      case "hide":
        return track((p) => editPiece(p, first.id, { hidden: true }));
      case "download":
        return download(first.name, () => pieceFile(first));
      case "export":
        return download(`${project.name} seleccion`, async () => ({ blob: await montagePng(chosen), extension: "png" }));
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
      else if (key === "b") setTool(tool === "draw" ? "select" : "draw");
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

  /**
   * El trazo del lápiz queda como una pieza más, transparente, donde se dibujó. No cambia las referencias:
   * lo que se paga sigue siendo lo que estaba elegido. El lápiz sigue en la mano, para rayar varias cosas seguidas.
   */
  const sketch = (path: { x: number; y: number }[], width: number, scale: number) => {
    try {
      const { box, ...image } = strokePng(path, { mode: pen.mode, width, scale, color: pen.color });
      const id = newId("a");
      track((p) => ({ ...p, assets: [...p.assets, { id, name: "Boceto", sketch: true, page: page.id, ...image, ...box }] }));
      drawn.current.push(id);
      setPicked([id]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar el trazo.");
    }
  };

  const strokes = shown.filter((a) => a.sketch);
  /** En el orden en que se dibujaron: en Capas se pueden reordenar. */
  const drawn = useRef<string[]>([]);
  const undoStroke = () => {
    const last = drawn.current.flatMap((id) => strokes.find((a) => a.id === id) ?? []).at(-1) ?? strokes.at(-1);
    if (last) track((p) => removePieces(p, [last.id]));
  };
  /**
   * Junta en un PNG lo rayado con lo que hay debajo y lo deja como referencia del modo Agente, con el pedido escrito.
   * No envía nada: la persona lo revisa y pregunta.
   */
  const sendSketch = () => {
    if (project.zone === "private") {
      toast.info("Los proyectos privados no salen a proveedores externos: este boceto no se puede enviar a NOA.");
      return;
    }
    const { bases, strokes: over } = sketchScene(shown, picked);
    const pieces = [...bases, ...over];
    if (!over.length) return;
    // Los píxeles de una imagen de la galería se retiran con ella, y una pieza recuerda una sola.
    const from = [...new Map(pieces.flatMap((a) => (galleryOrigin(a) ? [[galleryOrigin(a)!, a] as const] : []))).values()];
    if (from.length > 1) {
      toast.warning("El boceto toca varias imágenes de la galería. Elige una sola y vuelve a enviarlo.");
      return;
    }
    const threadId = thread.id;
    // La original limpia va también: lo que se cree después no sale de la rayada.
    const clean = bases.filter((a) => !a.note && !isSvg(a)).slice(0, MAX_REFS);
    /** Las que nombra un texto: son las que NOA mira. */
    const named = (t: StudioThread) => new Set(mentions(t.draft).flatMap((n) => t.selection[n - 1] ?? []));
    const weighed = project.assets.filter((a) => clean.includes(a) || (!a.note && named(thread).has(a.id)));
    void work(async () => {
      const blob = await montagePng(pieces, { max: SKETCH_SIDE, background: SKETCH_PAPER });
      const { width, height } = await createImageBitmap(blob);
      const src = await dataUrl(blob);
      const bytes = new Map(await Promise.all(weighed.map(async (a) => [a.id, await pieceBytes(a)] as const)));
      const fresh = newId("a");
      let problem = "";
      let sheetId = "";
      track((p) => {
        const t = p.threads.find((x) => x.id === threadId);
        // Preparar la imagen tarda: si algo se retiró mientras tanto, no sale.
        if (!t || pieces.some((a) => !p.assets.some((x) => x.id === a.id))) {
          problem = "El boceto cambió mientras se preparaba. Vuelve a enviarlo.";
          return p;
        }
        // El mismo boceto otra vez es la misma pieza, salvo que salga de otra imagen de la galería: se retira con la suya.
        const known = p.assets.find((a) => a.operation === SKETCH_SHEET && a.src === src && galleryOrigin(a) === (from[0] && galleryOrigin(from[0])));
        sheetId = known?.id ?? fresh;
        const talked = named(t);
        let looks = AGENT_MAX_REFS - new Set([...talked, sheetId]).size;
        if (looks < 0) {
          problem = `NOA mira hasta ${AGENT_MAX_REFS} imágenes por mensaje y tu texto ya las nombra. Quita una mención para enviar el boceto.`;
          return p;
        }
        let free = MAX_REFS - new Set([...t.selection, sheetId]).size;
        if (free < 0) {
          problem = `Máximo ${MAX_REFS} referencias. Quita una para enviar el boceto.`;
          return p;
        }
        let spare = SKETCH_BYTES - blob.size - [...talked].reduce((sum, id) => sum + (id === sheetId ? 0 : (bytes.get(id) ?? 0)), 0);
        const under = clean.flatMap(({ id }) => {
          if (talked.has(id)) return [id];
          const size = bytes.get(id) ?? 0;
          const listed = t.selection.includes(id);
          if (!looks || size > spare || (!listed && !free)) return [];
          looks -= 1;
          spare -= size;
          if (!listed) free -= 1;
          return [id];
        });
        const selection = [...new Set([...t.selection, ...under, sheetId])];
        const area = boundsOf(pieces.map(boxOf));
        const pageId = pageOf(p, pieces[0]);
        const sheet: StudioAsset = {
          id: sheetId,
          name: SKETCH_SHEET,
          operation: SKETCH_SHEET,
          src,
          width,
          height,
          page: pageId,
          w: area.w,
          h: area.h,
          ...besides(area, area, pageAssets(p, pageId).map(boxOf)),
          ...(from[0] && { derivedFrom: galleryOrigin(from[0]), cleared: from[0].cleared }),
        };
        const next = known ? p : { ...p, assets: [...p.assets, sheet] };
        return updateThread(next, threadId, (now) => {
          const tag = (id: string) => `@Imagen ${selection.indexOf(id) + 1}`;
          const line = `${tag(sheetId)} es mi boceto${under.length ? ` sobre ${under.map(tag).join(", ")}` : ""}: las flechas señalan, los recuadros encierran y el resaltado marca lo que quiero cambiar. Interpreta lo que rayé y dime qué propones.`;
          return {
            ...now,
            mode: "agent",
            selection,
            direction: { ...now.direction, roles: { ...now.direction.roles, [sheetId]: "Boceto / anotación" } },
            draft: now.draft.includes(line) ? now.draft : now.draft.trim() ? `${now.draft.trimEnd()}\n${line}` : line,
          };
        });
      });
      if (problem) {
        toast.warning(problem);
        return;
      }
      setTool("select");
      setPicked([sheetId]);
      toast.success("Boceto listo en el chat. Revísalo y envíalo: preguntar no genera ni cobra.");
      focusPrompt();
    });
  };

  /**
   * Coloca el resultado en la página activa y anota su costo. No entra en deshacer: ya se pagó. Devuelve la pieza;
   * si la imagen ya estaba (llegó también por otro camino), no la repite.
   */
  const receive = async (result: SubmitPlanResult, request: StudioPlan, origin: StudioOrder["origin"]) => {
    const { image, event } = result;
    if (!image) return undefined;
    const serverAssetKey = await studioAssetKey(image.url);
    const assetId = current.current.assets.find((a) => a.serverAssetId === image.assetId)?.id ?? newId("a");
    onPlace(request.requestId!, (p) => {
      if (p.assets.some((a) => a.serverAssetId === image.assetId)) return p;
      const made = {
        id: assetId,
        src: image.url,
        width: image.width,
        height: image.height,
        serverAssetId: image.assetId,
        serverAssetKey,
        // Sale de una imagen de la galería: si aquella pasa a privada o se borra, esta se va con ella.
        ...(origin && { derivedFrom: origin.id, cleared: origin.cleared }),
      };
      const tool = planTool(request);
      // Lo que devuelve una herramienta es una versión de su imagen y queda junto a ella, a la vista.
      const version = tool && addVersion(p, request.refs[0]?.id ?? "", TOOLS[tool].done, made);
      if (version)
        return {
          ...version.project,
          assets: version.project.assets.map((a) => (a.id === version.id ? { ...a, ...made, hidden: undefined, sketch: undefined } : a)),
        };
      const pageId = activePage(p).id;
      const piece: StudioAsset = {
        ...made,
        name: request.source.slice(0, 60) || "Imagen generada",
        page: pageId,
        ...nextSlot(pageAssets(p, pageId)),
        operation: tool ? TOOLS[tool].done : "Generada",
      };
      return { ...p, assets: [...p.assets, piece] };
    });
    if (event) {
      const text = JSON.stringify({ events: [{ ...event, project_id: request.projectId, asset_id: assetId }] });
      // Si el consumo ya lo trajo, se queda como estaba.
      await onImportEvents(text, new TextEncoder().encode(text).length).catch((err) => console.warn("[Studio] charge", err));
    }
    return assetId;
  };

  /** Mensaje de NOA que cierra (o deja abierta) una solicitud. */
  const answerTo = (requestId: string, reply: SubmitPlanResult, assetId?: string): StudioMessage => ({
    id: newId("msg"),
    at: Date.now(),
    from: "noa",
    text: reply.text,
    replyTo: requestId,
    ...(!assetId && { tone: reply.sent ? "warning" : "error" }),
    ...(assetId && { result: { assetId, detail: reply.detail ?? "" } }),
  });
  /** Ya se sabe cómo terminó: la orden no hace falta más. */
  const withoutOrder = (messages: StudioMessage[], requestId: string) =>
    messages.map((m) => (m.order && m.plan?.requestId === requestId ? { ...m, order: undefined } : m));

  /** El motivo queda en la conversación y lo escrito sigue en su campo. */
  const refuse = (text: string, agent?: true) => {
    openChat();
    setOutcome("error");
    editThread((t) => {
      const last = t.messages.at(-1);
      return last?.tone === "error" && last.text === text
        ? t
        : { ...t, messages: [...t.messages, { id: newId("msg"), at: Date.now(), from: "noa", tone: "error", text, ...(agent && { agent }) }] };
    });
  };

  /** Lo que acompaña a las imágenes `ids` al salir del lienzo, para crear o para preguntar. */
  const outgoing = (ids: string[], tags: string[]) => {
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    const inputs: PlanInput[] = ids.map((id, i) => {
      const { sourceId, src, serverAssetId, serverAssetKey } = assets.get(id)!;
      return { id, tag: tags[i], sourceId, src, serverAssetId, serverAssetKey };
    });
    const context: Omit<CanvasSubmitContext, "onOrder" | "mask"> = {
      originsOf: (id) => {
        const asset = current.current.assets.find((a) => a.id === id);
        const from = asset && galleryOrigin(asset);
        return from ? [{ origin: from, cleared: asset.cleared }] : [];
      },
      project: { localId: project.id, name: project.name, client: project.client, brand: project.brand, serverProjectId: project.serverProjectId },
      isPresent: (id) => current.current.assets.some((a) => a.id === id),
      // Se anotan en el acto: un fallo posterior no crea otro proyecto ni vuelve a subir lo mismo.
      onProject: (serverProjectId) => update((p) => ({ ...p, serverProjectId }), { touch: false }),
      onAsset: (id, serverAssetId, serverAssetKey) =>
        update((p) => ({ ...p, assets: p.assets.map((a) => (a.id === id ? { ...a, serverAssetId, serverAssetKey } : a)) }), {
          touch: false,
        }),
    };
    return { inputs, context };
  };

  /** Lo que NOA pidió hacer en el lienzo. Se hace con las herramientas de siempre y se deshace igual. */
  const runCommand = async (command: CanvasCommand, looked: string[], pageId: string): Promise<{ note: string } | { problem: string }> => {
    if (command === "arrange") {
      const ids = pageAssets(current.current, pageId).filter((a) => !a.hidden).map((a) => a.id);
      if (ids.length < 2) return { problem: "Hacen falta al menos dos piezas visibles en esta página para ordenarlas. No cambié nada." };
      track((p) => arrangeGrid(p, ids));
      return { note: `${ids.length} piezas ordenadas. Puedes deshacerlo.` };
    }
    const target = looked.length === 1 ? current.current.assets.find((a) => a.id === looked[0]) : undefined;
    if (!target) return { problem: "No sé cuál: elige una sola imagen en el lienzo o nómbrala con @ y repítelo. No cambié nada." };
    if (command === "rotate") {
      try {
        await turn(target, "rotate");
      } catch (err) {
        return { problem: `${err instanceof Error ? err.message : "No se pudo girar la imagen."} No cambié nada.` };
      }
      return { note: `«${target.name}» girada 90° en una versión nueva. Puedes deshacerlo.` };
    }
    if (!open.current) return { note: `Para encuadrar «${target.name}», selecciónala y toca «Recortar».` };
    // El encuadre lo decide la persona. Si ya abrió otra cosa, no se le tapa.
    setPanel((now) => now ?? { piece: target.id, task: "crop" });
    return { note: `Ajusta el encuadre de «${target.name}» y guárdalo: queda como versión nueva.` };
  };

  /** Modo Agente: le pregunta a NOA. Aquí no se genera ni se cobra; como mucho, vuelve con una propuesta. */
  const consult = async () => {
    const draft = thread.draft;
    if (consulting.current || !draft.trim()) return;
    if (project.zone !== "general") return refuse("Los proyectos privados no salen a proveedores externos. No se envió nada.", true);
    if (!onAskAgent) return refuse("El modo Agente todavía no está conectado. No se envió nada.", true);
    if (draft.trim().length > AGENT_MAX_MESSAGE)
      return refuse(`El mensaje pasa de ${AGENT_MAX_MESSAGE} caracteres. Acórtalo y vuelve a preguntar.`, true);
    if (starting.has(project.id) && !project.serverProjectId) {
      toast.info("Este proyecto se está preparando. Pregunta de nuevo en unos segundos.");
      return;
    }
    const look = agentLooks(project, thread, shown, draft);
    if (look.problem) return refuse(look.problem, true);
    const threadId = thread.id;
    const pageId = page.id;
    const { output } = plan;
    const request = agentRequest(project, thread, page.name, shown, look.refs, output);
    const { inputs, context } = outgoing(look.refs.map((r) => r.id), look.refs.map((r) => r.tag));
    const say = (message: Omit<StudioMessage, "id" | "at" | "agent">, change: (t: StudioThread) => StudioThread = (t) => t) =>
      editThread((t) => ({ ...change(t), messages: [...t.messages, { ...message, agent: true, id: newId("msg"), at: Date.now() }] }), true, threadId);
    const heard = [...new Set([...look.refs.map((r) => r.id), ...request.history.flatMap((turn) => turn.about)])];
    const tagged = (refs: typeof look.refs) => (refs.length ? { refs: refs.map(({ id, tag }) => ({ id, tag })) } : {});

    consulting.current = true;
    if (!project.serverProjectId) starting.add(project.id);
    setAsking(threadId);
    setOutcome("idle");
    // También lo que escribe la persona: pregunta sobre lo que se viene hablando, aunque no nombre la imagen.
    say({ from: "user", text: request.message, ...tagged(look.refs), ...(heard.length > 0 && { heard }) }, (t) => ({
      ...t,
      name: autoThreadName(t.name, request.message),
      draft: "",
    }));
    try {
      const reply = await onAskAgent(request, inputs, context);
      if (!reply.ok) {
        setOutcome("error");
        say({ from: "noa", tone: "error", text: reply.text }, (t) =>
          // Lo escrito vuelve a su campo, nombrando a las mismas imágenes.
          t.draft
            ? t
            : {
                ...t,
                draft: renumberMentions(
                  { ...t, draft, points: [], direction: { ...t.direction, keep: "" } },
                  look.pool,
                  t.selection.length ? t.selection : look.pool,
                ).draft,
              },
        );
        return;
      }
      const { answer, refs } = reply;
      const looked = { ...tagged(refs), ...(heard.length > 0 && { heard }) };
      /** Una imagen que conocía salió mientras respondía: lo que propone puede describirla. */
      const stale = () => heard.some((id) => !current.current.assets.some((a) => a.id === id)) && { state: "discarded" as const };
      const tool = answer.action === "tool_action" ? studioToolProposal(answer.tool, refs) : null;
      if (answer.action === "canvas_action") {
        const done = await runCommand(answer.command, refs.map((r) => r.id), pageId);
        // Si no se pudo, la respuesta de NOA («listo, ordené…») sería falsa.
        say({ from: "noa", text: "problem" in done ? done.problem : answer.reply, ...("note" in done && { note: done.note }), ...looked });
      } else
        say({
          from: "noa",
          text: answer.reply,
          ...looked,
          ...(answer.action === "propose_render" && {
            proposal: {
              ...fitted(studioProposal(answer.proposal, { ...request, refs }, output), answer.proposal.format),
              ...stale(),
            },
          }),
          ...(tool && { toolProposal: { ...tool, ...stale() } }),
        });
      setOutcome("done");
    } catch (err) {
      console.warn("[Studio] agent", err);
      setOutcome("error");
      say({ from: "noa", tone: "error", text: "No pude completar la respuesta. No hubo cargos: vuelve a preguntar." });
    } finally {
      consulting.current = false;
      starting.delete(project.id);
      setAsking(null);
      // Se guarda aunque ya no se esté en el estudio.
      onSubmitted?.();
    }
  };
  /** Si el motor propuesto no hace la medida exacta del hilo, la del menú: la tarjeta no deja cambiarla. */
  const fitted = (offer: StudioProposal, format: AgentFormat): StudioProposal => {
    try {
      const { engine, output } = proposalPlan(current.current, thread, offer).plan;
      studioRenderOptions(engine, output.width, output.height);
      return offer;
    } catch {
      return { ...offer, ...menuSize(format) };
    }
  };

  /** La persona aprobó una propuesta: desde aquí es un envío normal, con su cobro. */
  const approve = (message: StudioMessage) => {
    if (message.toolProposal) return void send({ messageId: message.id });
    const offer = message.proposal;
    if (!offer || offer.state) return;
    if (offer.needsMask && !proposalPlan(project, thread, offer, message.heard).plan.points.length) {
      // Con varias no se elige por la persona: la marcada es la que se edita.
      const only = offer.refs.length === 1 && project.assets.find((a) => a.id === offer.refs[0].id);
      if (only) locate(only);
      setTool("mark");
      toast.info(`Marca en ${offer.refs.map((r) => r.tag).join(" o ")} la zona que cambia y vuelve a tocar «Crear en el lienzo». Todavía no se cobró nada.`);
      return;
    }
    void send({ messageId: message.id });
  };

  /** Confirmó una herramienta con IA en su diálogo: desde aquí es un envío normal, con su cobro. */
  const runTool = (asset: StudioAsset, choice: ToolChoice, size: { width: number; height: number }) => {
    setPanel(null);
    openChat();
    void send({ tool: toolPlan(project, thread.id, { ...asset, ...size }, choice) });
  };

  /**
   * `approved`: la máscara que se confirmó y lo que se veía al confirmarla.
   * `messageId`: el mensaje con lo que se aprobó (una imagen o una herramienta).
   * `tool`: la herramienta que se confirmó en su diálogo. Sin ninguno de los dos se envía lo escrito en el campo.
   */
  const send = async ({ approved, messageId, tool }: { approved?: { mask: Blob; shown: string }; messageId?: string; tool?: StudioPlan } = {}) => {
    if (thread.pending || consulting.current || claiming.current) return;
    const asked = messageId ? thread.messages.find((m) => m.id === messageId) : undefined;
    const offer = asked?.proposal;
    // Una herramienta no manda texto de la conversación: sólo depende de su imagen.
    const heard = asked?.toolProposal ? undefined : asked?.heard;
    const decided = offer ?? asked?.toolProposal;
    // Ya aprobada (aquí o en otra copia), descartada o retirada: no se envía de nuevo.
    if (messageId && (!decided || decided.state || usedOffers.has(messageId))) return;
    /** Lo que se envía es lo escrito en el campo: se vacía al salir y vuelve si no se envió. */
    const composed = !messageId && !tool;
    if (sending.current) {
      // Un doble toque en el mismo hilo no es otro pedido.
      if (sendingIn.current !== thread.id) refuse("Todavía se está creando la imagen de otra conversación. Espera a que termine: no se envió este pedido ni hubo cargos.");
      return;
    }
    const draft = thread.draft;
    const chosenTool = asked?.toolProposal ? toolOffer(project, thread.id, asked.toolProposal) : null;
    if (chosenTool && !chosenTool.plan) return refuse(chosenTool.problems.join(" "));
    const toolRequest = tool ?? chosenTool?.plan;
    const { plan: next, thread: source, summary } = toolRequest
      ? // Una herramienta no usa ni gasta lo que haya en el compositor.
        { plan: toolRequest, thread: { ...thread, points: [] }, summary: "" }
      : offer
        ? proposalPlan(project, thread, offer, heard)
        : { plan: buildPlan(project, thread), thread, summary: "" };
    if (next.errors.length) return refuse(next.errors.join(" "));
    // El resultado sólo puede recordar una imagen de galería de la que salió (para retirarse con ella).
    const chosen = new Set(next.refs.map((r) => galleryOrigin(project.assets.find((a) => a.id === r.id)!)).filter(Boolean));
    if (onSubmitPlan && chosen.size > 1) return refuse("Por ahora combina como máximo una imagen de la galería por solicitud.");
    if (onSubmitPlan && saveNow && hasRecentOrder(project))
      return refuse(
        "Hay un pedido reciente de este proyecto sin resolver, y todavía puede salir y cobrarse. Toca «Recuperar resultado» en esa conversación antes de crear otro. No se envió este pedido ni hubo cargos.",
      );
    if (starting.has(project.id) && !project.serverProjectId)
      return refuse("Este proyecto se está preparando en el servidor. Espera unos segundos y vuelve a crear: no se envió este pedido ni hubo cargos.");
    // Otra pestaña pudo cambiar el pedido con la máscara abierta: sin puntos también se comprueba.
    if (approved && approved.shown !== maskKey(project, next))
      return refuse("El pedido cambió mientras mirabas la máscara. Vuelve a revisarlo: no se subió ni se cobró nada.");
    if (onSubmitPlan && saveNow && next.points.length) {
      const problem = maskProblem(next);
      if (problem) return refuse(problem);
      if (!approved)
        return setPanel({ mask: source.points, shown: maskKey(project, next), output: source.direction.output, proposal: messageId });
    }
    const threadId = thread.id;
    const append = (message: Omit<StudioMessage, "id" | "at">) =>
      editThread((t) => ({ ...t, messages: [...t.messages, { ...message, id: newId("msg"), at: Date.now() }] }), true, threadId);

    let requestId = newId("req");
    if (messageId && onSubmitPlan && saveNow) {
      claiming.current = true;
      const claim = await claimOffer(ownerKey, messageId)
        .catch(() => ({ problem: "storage" as const }))
        .finally(() => (claiming.current = false));
      if ("problem" in claim) {
        if (claim.problem === "storage")
          return refuse("Este navegador no pudo anotar el pedido, y sin eso podría cobrarse dos veces. No se envió ni hubo cargos: libera espacio o recarga.");
        // Todavía puede quedar libre: aquí no se anota como aprobada.
        if (claim.problem === "busy")
          return refuse("Esta propuesta se está enviando desde otra pestaña, o quedó sin respuesta allá. Revisa esa conversación: desde aquí no se envió ni hubo cargos.");
        editThread((t) => decideOffer(t, messageId, "approved"), true, threadId);
        return refuse("Esta propuesta ya se aprobó en otra pestaña o en otra copia del proyecto: no la envié de nuevo. Si quieres otra imagen, pídesela a NOA.");
      }
      requestId = claim.requestId;
    }
    const request: StudioPlan = { ...next, requestId };
    const userText = summary || next.source || next.points.map((p) => `${p.n}. ${p.note}`).join("\n");
    append({ from: "user", text: userText, plan: request, ...(messageId && { offerId: messageId, heard }) });
    editThread((t) => ({ ...t, name: autoThreadName(t.name, userText), ...(composed && { draft: "" }) }), false, threadId);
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
    const sentPoints = new Set(source.points.map((p) => p.id));
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    const { inputs, context: shared } = outgoing(request.refs.map((r) => r.id), request.refs.map((r) => r.tag));
    const from = request.refs.map((r) => assets.get(r.id)!).find((a) => galleryOrigin(a));
    const origin = from && { id: galleryOrigin(from)!, cleared: from.cleared };
    /** El servidor ya reservó una orden con esta llave. */
    let reserved = false;
    /** El proyecto cambió en otra pestaña: aquí queda una copia, y la original pudo haber usado la propuesta. */
    let clashed = false;
    const context: CanvasSubmitContext = {
      ...shared,
      // La propuesta pudo salir también de imágenes que no lleva: si una se retiró, no se envía.
      heard,
      // En el disco ANTES de generar: si la respuesta se pierde, con esto se recupera la imagen sin pagarla otra vez.
      onOrder: async (order) => {
        reserved = true;
        const ticket: StudioOrder = { ...order, at: Date.now(), origin };
        editThread(
          (t) => {
            // Un intento anterior de la misma propuesta pudo llevar la misma llave.
            const at = t.messages.map((m) => m.plan?.requestId).lastIndexOf(requestId);
            return { ...t, messages: t.messages.map((m, i) => (i === at ? { ...m, order: ticket } : m)) };
          },
          false,
          threadId,
        );
        return (await saveNow()) === "saved";
      },
      mask: approved?.mask,
    };
    sending.current = requestId;
    sendingIn.current = threadId;
    inFlight.add(requestId);
    if (!project.serverProjectId) starting.add(project.id);
    setOutcome("idle");
    // La propuesta se da por usada junto con la llave: si la pestaña muere, no se puede crear dos veces.
    editThread((t) => ({ ...(messageId ? decideOffer(t, messageId, "approved") : t), pending: requestId }), true, threadId);
    /** Responde y libera la llave. Lo que no se envió devuelve el borrador; lo enviado se lleva sus puntos. */
    const settle = (reply: SubmitPlanResult, assetId?: string) => {
      if (messageId) noteOffer(messageId, requestId, reply, reserved, clashed);
      if (sending.current === requestId) setOutcome(assetId ? "done" : "error");
      onSettle(requestId, (t) => {
        const back = composed && !reply.sent && !t.draft && draft;
        const reopens = messageId && !reply.sent && !reply.ran;
        const text = `${reply.text}${back ? " Tu texto volvió al campo de abajo." : reopens && !clashed ? " La propuesta sigue disponible." : ""}`;
        // Lo que no se envió se puede volver a aprobar.
        const messages = reopens ? decideOffer(t, messageId, undefined).messages : t.messages;
        return {
          ...t,
          pending: undefined,
          // Si cambiaron las referencias a mitad, @Imagen N sigue nombrando a las mismas.
          draft: back
            ? renumberMentions(
                { ...t, draft, points: [], direction: { ...t.direction, keep: "" } },
                request.refs.map((r) => r.id),
                t.selection,
              ).draft
            : t.draft,
          // Solo los puntos enviados: los marcados mientras se esperaba se quedan.
          points: reply.sent ? t.points.filter((p) => !sentPoints.has(p.id)) : t.points,
          messages: [
            // Sin imagen y con la orden viva, se conserva para poder recuperarla.
            ...(assetId || !reply.sent ? withoutOrder(messages, requestId) : messages),
            answerTo(requestId, { ...reply, text }, assetId),
          ],
        };
      });
    };
    try {
      // La llave queda escrita ANTES de enviar: si la pestaña muere, se sabe que hubo un envío.
      const outcome = await saveNow();
      if (outcome !== "saved") {
        clashed = outcome === "conflict";
        settle({
          sent: false,
          text:
            clashed && messageId
              ? "No se envió: este proyecto cambió en otra pestaña y esto es una copia. Si la propuesta ya se aprobó allá, aquí no se puede repetir."
              : "No se envió: no se pudo guardar la solicitud. Revisa el aviso y vuelve a intentarlo.",
        });
        return;
      }
      const reply = await onSubmitPlan(request, inputs, context);
      if (typeof reply !== "object") settle({ sent: true, text: reply || "Solicitud enviada." });
      else settle(reply, await receive(reply, request, origin));
    } catch {
      // Puede haber habido cargo: no se reintenta solo.
      settle({ sent: true, text: "No pude confirmar el envío. Revisa el consumo antes de reintentar." });
    } finally {
      inFlight.delete(requestId);
      starting.delete(project.id);
      if (sending.current === requestId) sending.current = null;
      onSubmitted?.();
    }
  };

  /** Lo que sepan las otras pestañas y copias: libre sólo si seguro no se ejecutó. */
  const noteOffer = (messageId: string, requestId: string, reply: SubmitPlanResult, reserved: boolean, clashed = false) =>
    void settleOffer(ownerKey, messageId, requestId, clashed ? "undo" : reply.sent || reply.ran ? "used" : "free", reserved).catch((err) =>
      console.warn("[Studio] offer", err),
    );

  /** Trae el resultado de una orden ya enviada. Sólo pregunta: no puede generar ni cobrar. */
  const recover = async (requestId: string) => {
    const asked = thread.messages.find((m) => m.order && m.plan?.requestId === requestId);
    if (recovering || !onRecoverOrder || !asked?.order || !asked.plan) return;
    const threadId = thread.id;
    setRecovering(requestId);
    try {
      const reply = await onRecoverOrder(asked.order, asked.plan);
      const assetId = await receive(reply, asked.plan, asked.order.origin);
      const settled = reply.state !== "open";
      // El envío original sigue esperando en esta pestaña: escribir aquí chocaría con su respuesta.
      if (!settled && inFlight.has(requestId)) {
        toast.info(reply.text);
        return;
      }
      // Llegó por aquí: si la respuesta original sigue colgada, ya no bloquea ni repite nada.
      if (settled && sending.current === requestId) sending.current = null;
      if (settled) setOutcome(assetId ? "done" : "error");
      if (settled && asked.offerId) noteOffer(asked.offerId, requestId, reply, true);
      editThread(
        (t) => {
          // Se resolvió por otro lado mientras se preguntaba.
          if (!t.messages.some((m) => m.order && m.plan?.requestId === requestId)) return t;
          // Nunca se ejecutó: su propuesta se puede volver a aprobar.
          if (settled && !assetId && !reply.sent && !reply.ran && asked.offerId) t = decideOffer(t, asked.offerId, undefined);
          return {
            ...t,
            pending: settled && t.pending === requestId ? undefined : t.pending,
            messages: [
              // Preguntar varias veces no llena el hilo con la misma respuesta.
              ...(settled ? withoutOrder(t.messages, requestId) : t.messages.filter((m) => m.replyTo !== requestId || m.text !== reply.text)),
              answerTo(requestId, reply, assetId),
            ],
          };
        },
        true,
        threadId,
      );
      onSubmitted?.();
    } finally {
      setRecovering(null);
    }
  };

  /** Vuelve a dejar en el campo lo que se pidió, con las imágenes que sigan en el proyecto y sus zonas. */
  const reuse = ({ plan: old, heard }: StudioMessage) => {
    if (!old) return;
    const tool = planTool(old);
    if (tool) {
      // Se elige otra vez en su diálogo: nada se cobra al tocar «Reutilizar».
      const target = project.assets.find((a) => a.id === old.refs[0]?.id);
      if (!target) toast.info("La imagen de ese pedido ya no está en el proyecto.");
      else setPanel({ piece: target.id, task: ({ upscale_topaz: "scale", remove_bg: "cut", vectorize_svg: "vector" } as const)[tool], ai: true });
      return;
    }
    if (heard?.some((id) => !project.assets.some((a) => a.id === id))) {
      toast.info("Ese pedido salió de una conversación sobre una imagen que ya no está. Escríbelo de nuevo.");
      return;
    }
    const { draft: written, points: marked, selection: chosen, engine: used } = thread;
    if ((written.trim() && written !== old.source) || marked.length)
      toast.info("Se reemplazó lo que tenías preparado.", {
        action: {
          label: "Deshacer",
          onClick: () => editThread((t) => ({ ...withReferences(t, chosen), draft: written, points: marked, engine: used }), true, thread.id),
        },
      });
    editThread((t) => {
      const before = old.refs.map((r) => r.id);
      const selection = before.filter((id) => project.assets.some((a) => a.id === id));
      const zones = old.points
        .filter((p) => selection.includes(p.id))
        .map((p) => ({ id: newId("m"), assetId: p.id, n: p.n, x: p.x, y: p.y, note: p.note, tol: p.tolerance }));
      const { draft, points } = renumberMentions(
        { ...t, draft: old.source, points: zones, direction: { ...t.direction, keep: "" } },
        before,
        selection,
      );
      return {
        ...withReferences(t, selection),
        points,
        draft,
        engine: old.selection === "auto" ? "auto" : pickEngine(old.engine),
      };
    });
    focusPrompt();
  };

  /** Cambia la arroba recién escrita (en `at`) por el número de la imagen, que pasa a ser referencia si no lo era. */
  const mention = (assetId: string, at: number) => {
    if (!thread.selection.includes(assetId) && thread.selection.length >= MAX_REFS) {
      toast.warning(`Máximo ${MAX_REFS} referencias.`);
      return;
    }
    editReference(assetId, (t) => {
      const ready = t.selection.includes(assetId) ? t : toggleSelection(t, assetId).thread;
      if (t.draft[at] !== "@") return ready;
      return { ...ready, draft: `${t.draft.slice(0, at)}@Imagen ${ready.selection.indexOf(assetId) + 1} ${t.draft.slice(at + 1)}` };
    });
  };

  const setOutput = (change: Partial<OutputSpec>) =>
    editThread((t) => ({ ...t, direction: { ...t.direction, output: { ...t.direction.output, ...change } } }));

  const newConversation = () =>
    update((p) => {
      const next = { ...newThread(`Hilo ${p.threads.length + 1}`, thread.engine), mode: thread.mode };
      return { ...p, threads: [...p.threads, next], activeThreadId: next.id };
    });

  const deleteConversation = (id: string) => {
    const targetThread = project.threads.find((t) => t.id === id);
    if (!targetThread) return;
    if (asking === id || targetThread.pending) {
      toast.info("Espera a que termine el envío de esta conversación antes de eliminarla.");
      return;
    }
    update((p) => {
      const left = p.threads.filter((t) => t.id !== id);
      if (left.length === 0) {
        const fresh = { ...newThread("Hilo 1", targetThread.engine), mode: targetThread.mode };
        return { ...p, threads: [fresh], activeThreadId: fresh.id };
      }
      return { ...p, threads: left, activeThreadId: p.activeThreadId === id ? left[0].id : p.activeThreadId };
    });
    toast.success("Conversación eliminada. Tus imágenes y la marca siguen en el proyecto.");
  };

  const exportJson = () => {
    if (project.zone === "private") {
      toast.info("Un proyecto privado no se exporta: quedaría sin cifrar en el dispositivo.");
      return;
    }
    const copy = projectToJson(project);
    const problem = exportProblem(project, copy.length);
    if (problem) toast.warning(`La copia ${problem}: NOA no podrá importarla. Reparte el trabajo en varios proyectos.`);
    void downloadText(`${fileSlug(project.name)}-NOA.json`, copy, "application/json");
  };

  const target = typeof panel === "object" ? panel : null;
  const point = target && "point" in target ? thread.points.find((p) => p.n === target.point) : undefined;
  const piece = target && "piece" in target ? project.assets.find((a) => a.id === target.piece) : undefined;
  const task = target && "piece" in target ? target.task : null;
  const aiFirst = Boolean(target && "piece" in target && target.ai);
  /** Por qué no se puede pedir ahora otra cosa que se cobre: se dice antes de tocar el botón. */
  const waiting = busy || project.threads.some((t) => t.pending && inFlight.has(t.pending))
    ? "Hay otro pedido en curso. Espera a que termine para no pagar dos veces."
    : asking !== null
      ? "NOA está respondiendo. Espera a que termine."
      : null;
  const mask = target && "mask" in target ? target : null;
  const maskBase = mask && project.assets.find((a) => a.id === mask.mask[0]?.assetId);
  // Se retiró su imagen: si no, el próximo punto con ese número lo abriría solo.
  if (target && (("point" in target && !point) || ("piece" in target && !piece) || ("mask" in target && !maskBase))) setPanel(null);
  /** Si una pieza se retira con un panel abierto, este se rehace: su copia tenía los @Imagen viejos. */
  const refs = thread.selection.join(" ");
  const closePanel = () => setPanel(null);
  const pickFiles = () => fileInput.current?.click();
  const openConsumption = () => {
    setPanel("consumption");
    onOpenConsumption?.();
  };
  const saved = project.zone === "private" ? "Privado" : notice || !saveNow ? "Sin guardar" : "Guardado";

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
      <header className="nx-head">
        <button type="button" className="nx-btn nx-back" aria-label="Volver" title="Volver" onClick={close}>
          <ArrowLeft />
        </button>
        <NoaAnimatedLogo id="studioLogo" variant="studio" decorative state={live ? "tool" : asking ? "thinking" : outcome} />
        <b>Creación de imágenes</b>
        <i className="nx-sep" />
        <Dropdown
          align="start"
          trigger={
            <button type="button" className="nx-btn nx-project" title={[project.name, project.client].filter(Boolean).join(" · ")}>
              <span id="nxTitle">{project.name}</span>
              <ChevronDown />
              <SlidersHorizontal className="nx-gear" />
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
            onClick={openConsumption}
          >
            Consumo
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem
            icon={<Download className="size-4" />}
            onClick={exportJson}
          >
            Exportar JSON (copia editable)
          </DropdownItem>
        </Dropdown>
        <small id="nxSave">{saved === "Guardado" ? "Guardado local" : saved}</small>
        <button type="button" id="nxBudget44" className="nx-btn" title="Consumo de imágenes" onClick={openConsumption}>
          <BarChart3 />
          Consumo
        </button>
        <span className="flex-1 max-md:hidden" />
        <button type="button" className="nx-btn nx-wide" title="Volver a la lista de proyectos" onClick={close}>
          <LayoutGrid />
          Proyectos
        </button>
        <button
          type="button"
          className="nx-btn nx-files"
          aria-label="Imágenes del proyecto"
          title="Imágenes del proyecto"
          onClick={() => setPanel("images")}
        >
          <ImageIcon />
        </button>
        <button type="button" id="nxBrand" className="nx-btn" title="Identidad de marca" onClick={() => setPanel("brand")}>
          <b style={{ background: project.brand.accent, color: project.brand.ink }}>{(project.brand.name || "K").charAt(0).toUpperCase()}</b>
          <span>{project.brand.name || "Marca"}</span>
          <ChevronDown />
        </button>
        <button type="button" className="nx-btn nx-export" title="Exportar copia editable" onClick={exportJson}>
          <Download />
          Exportar
        </button>
      </header>
      {notice && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-3 py-1 text-[12px] text-[var(--color-warning)]">
          {notice}
        </p>
      )}

      <StudioChatSplit
        focused={markMode || tool === "draw"}
        collapsed={collapsed}
        // Generando, el teléfono enseña el lienzo: ahí está el aviso.
        roomy={!project.assets.length && !live}
        onCollapsed={setCollapsed}
        canvas={
          <StudioCanvas
            key={page.id}
            assets={shown}
            empty={!layers.length}
            picked={picked}
            selection={thread.selection}
            points={thread.points}
            credits={credits}
            pen={pen}
            penBar={(compact) => (
              <PenBar
                pen={pen}
                brand={project.brand}
                compact={compact}
                strokes={strokes.length}
                busy={working}
                onPen={(change) => setPenSet((now) => ({ ...now, ...change }))}
                onUndo={undoStroke}
                onSend={sendSketch}
              />
            )}
            tool={tool}
            multi={multi}
            top={(compact) => (
              <TopBar
                // La cabecera del chat, con su propio botón, sólo se ve desde 768 px.
                compact={compact || !wide}
                chatOpen={!collapsed && !alone}
                onToggleChat={() => (collapsed || alone ? openChat() : setCollapsed(true))}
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
            onDraw={sketch}
            onOpenSheet={(id) => setPanel({ piece: id, task: "sheet" })}
            onNote={(kind, at) => setPanel({ newNote: kind, at })}
            onEditNote={(id) => setPanel({ piece: id, task: "note" })}
            onAddImages={pickFiles}
            onDropFiles={(files) => void addImages(Array.from(files))}
            onChat={focusPrompt}
            onBusyFits={setBusyFits}
            busy={
              live && (
                <StudioBusy title={busyTitle} detail="Puede tardar unos minutos. Si sales del lienzo, sigue en el servidor.">
                  {recoverable && (
                    <button type="button" disabled={recovering !== null} onClick={() => void recover(recoverable)}>
                      <RotateCcw />
                      {recovering === recoverable ? "Consultando…" : "Recuperar resultado"}
                    </button>
                  )}
                </StudioBusy>
              )
            }
          />
        }
        chat={
          <StudioChat
            project={project}
            thread={thread}
            plan={plan}
            busy={busy}
            asking={asking === null ? null : asking === thread.id ? "here" : "elsewhere"}
            mode={threadMode(project, thread)}
            onMode={(mode) => editThread((t) => ({ ...t, mode }))}
            onAsk={() => void consult()}
            onApprove={approve}
            onProposal={(messageId, change) => editThread((t) => editProposal(t, messageId, change))}
            onDiscardTool={(messageId) => editThread((t) => decideOffer(t, messageId, "discarded"))}
            unconfirmed={busy && !live}
            busyTitle={busyTitle}
            recoverHere={!busyFits}
            recovering={recovering}
            saved={saved}
            onDismissPending={() => {
              const requestId = thread.pending!;
              editThread((t) => ({
                ...t,
                pending: undefined,
                // Con la orden anotada se deja a mano la forma de recuperarla.
                messages: t.messages.some((m) => m.order && m.plan?.requestId === requestId)
                  ? [...t.messages, answerTo(requestId, { sent: true, text: "Lo marcaste como revisado. Si la imagen aparece en el servidor, todavía puedes traerla." })]
                  : t.messages,
              }));
            }}
            onRecover={(requestId) => void recover(requestId)}
            onAddImages={pickFiles}
            onMark={() => {
              if (!shown.some((a) => !a.note)) toast.info("Primero añade la imagen que quieres marcar.");
              else setTool("mark");
            }}
            onMention={mention}
            onOutput={setOutput}
            onReuse={reuse}
            usedOffers={usedOffers}
            onOpenPiece={(id) => {
              const target = project.assets.find((a) => a.id === id);
              if (target) locate(target);
            }}
            onThreads={() => setPanel("threads")}
            onNewThread={newConversation}
            onResources={() => setPanel("images")}
            onCollapse={() => setCollapsed(true)}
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
          busyThreadId={asking}
          onClose={closePanel}
          onOpen={(id) => update((p) => ({ ...p, activeThreadId: id }), { touch: false })}
          onNew={newConversation}
          onRename={(id, name) => editThread((t) => ({ ...t, name }), true, id)}
          onDelete={deleteConversation}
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
          brand={project.brand}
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
          brand={project.brand}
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
          onDownload={() => download(piece.name, () => pieceFile(piece))}
          onRemix={() => ask(piece.id, (tag) => `Crea una variación de ${tag}: `)}
          onTool={(task) => setPanel({ piece: piece.id, task })}
          onClose={closePanel}
        />
      )}
      {piece && (task === "adjust" || task === "scale" || task === "cut" || task === "crop" || task === "vector") && (
        <ImageToolDialog
          key={`${piece.id} ${task}`}
          zone={project.zone}
          asset={piece}
          task={task}
          startAi={aiFirst}
          waiting={waiting}
          onRun={(choice, size) => runTool(piece, choice, size)}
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
      {mask && maskBase && (
        <MaskDialog
          asset={maskBase}
          points={mask.mask}
          output={mask.output}
          onConfirm={(blob) => {
            closePanel();
            void send({ approved: { mask: blob, shown: mask.shown }, messageId: mask.proposal });
          }}
          onClose={closePanel}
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
