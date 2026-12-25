import type { ButtonHTMLAttributes, ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Crop,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FileText,
  Hand,
  ImagePlus,
  Info,
  Layers,
  LayoutGrid,
  AlignStartHorizontal,
  Maximize2,
  MapPin,
  MessageSquare,
  Minus,
  MoreHorizontal,
  MousePointer2,
  PanelLeft,
  PenLine,
  Pin,
  Plus,
  Redo2,
  RotateCw,
  Scan,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  SquareStack,
  StickyNote,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { Popover } from "radix-ui";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { cn } from "@/lib/cn";
import type { StudioAsset, StudioNote, StudioPage } from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";

export type CanvasTool = "select" | "hand" | "mark";

/** Caja flotante del lienzo 4.4. */
export const FLOATING =
  "pointer-events-auto flex items-center gap-0.5 rounded-[13px] border border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)]/95 p-1 shadow-[0_5px_20px_rgba(0,0,0,0.27)]";

const Separator = () => <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-[var(--color-border-hi)]" />;

interface BarButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Nombre accesible y ayuda; con `text` visible, solo ayuda. */
  label: string;
  icon?: ReactNode;
  text?: string;
  active?: boolean;
}

/** `ref` y el resto de props pasan al botón: sirve de disparador de menús. */
export function BarButton({ label, icon, text, active, className, ...rest }: BarButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={text ? undefined : label}
      aria-pressed={active}
      className={cn(
        "inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-[9px] px-2 text-[12px] font-medium whitespace-nowrap max-md:h-10 max-md:min-w-10",
        "text-[var(--color-text-body)] transition-colors hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4 [&_svg]:shrink-0",
        active && "bg-[var(--color-noa)]/[0.12] text-[var(--color-noa)] hover:bg-[var(--color-noa)]/[0.18] hover:text-[var(--color-noa)]",
        className,
      )}
      {...rest}
    >
      {icon}
      {text}
    </button>
  );
}

/* ------------------------------------------------- barra superior: páginas y capas */

export function TopBar({
  compact,
  chatOpen,
  onToggleChat,
  pages,
  activeId,
  counts,
  onPage,
  onNewPage,
  onRenamePage,
  onRemovePage,
  onArrange,
  canArrange,
  layers,
}: {
  compact: boolean;
  chatOpen: boolean;
  onToggleChat: () => void;
  pages: StudioPage[];
  activeId: string;
  counts: ReadonlyMap<string, number>;
  onPage: (id: string) => void;
  onNewPage: () => void;
  onRenamePage: () => void;
  onRemovePage: () => void;
  onArrange: () => void;
  canArrange: boolean;
  layers: ReactNode;
}) {
  const page = pages.find((p) => p.id === activeId) ?? pages[0];
  const pieces = (id: string) => `${counts.get(id) ?? 0} ${counts.get(id) === 1 ? "pieza" : "piezas"}`;
  return (
    <div role="toolbar" aria-label="Páginas y capas" className={FLOATING}>
      <BarButton label={chatOpen ? "Ocultar chat" : "Abrir chat"} aria-expanded={chatOpen} icon={<PanelLeft />} onClick={onToggleChat} />
      <Dropdown
        align="start"
        trigger={
          <BarButton
            label="Páginas"
            aria-label={`Páginas: ${page.name}`}
            className="min-w-0 shrink"
            icon={
              <>
                {!compact && <FileText />}
                <span className="max-w-[17vw] truncate md:max-w-[150px]">{page.name}</span>
                <ChevronDown className="!size-3.5" />
              </>
            }
          />
        }
      >
        {pages.map((p) => (
          <DropdownItem
            key={p.id}
            onClick={() => onPage(p.id)}
            icon={<Check className={cn("size-4 text-[var(--color-noa)]", p.id !== page.id && "opacity-0")} />}
          >
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{p.name}</span>
              <span className="text-[11px] text-white/50">{pieces(p.id)}</span>
            </span>
          </DropdownItem>
        ))}
        <DropdownSeparator />
        <DropdownItem icon={<Plus className="size-4" />} onClick={onNewPage}>
          Nueva página
        </DropdownItem>
        <DropdownItem icon={<PenLine className="size-4" />} onClick={onRenamePage}>
          Renombrar página
        </DropdownItem>
        {pages.length > 1 && !counts.get(page.id) && (
          <DropdownItem icon={<Trash2 className="size-4" />} onClick={onRemovePage}>
            Quitar página vacía
          </DropdownItem>
        )}
      </Dropdown>
      <BarButton label="Nueva página" icon={<Plus />} onClick={onNewPage} />
      {!compact && <Separator />}
      {layers}
      <BarButton
        label="Ordenar en cuadrícula"
        icon={<LayoutGrid />}
        text={compact ? undefined : "Ordenar"}
        disabled={!canArrange}
        onClick={onArrange}
      />
    </div>
  );
}

/** Capas de la página, de arriba abajo: elegir, ocultar y reordenar. */
export function LayersPopover({
  layers,
  picked,
  onPick,
  onToggleHidden,
  onShift,
}: {
  /** De la capa del fondo a la del frente. */
  layers: StudioAsset[];
  picked: string[];
  onPick: (id: string) => void;
  onToggleHidden: (id: string) => void;
  onShift: (id: string, by: 1 | -1) => void;
}) {
  const small =
    "flex size-8 shrink-0 items-center justify-center rounded-lg text-white/65 hover:bg-white/[0.08] hover:text-white disabled:opacity-25 max-md:size-10";
  return (
    <Popover.Root modal>
      <Popover.Trigger asChild>
        <BarButton label="Capas" icon={<Layers />} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          collisionPadding={8}
          data-layers
          aria-label="Capas"
          className="z-50 flex max-h-[min(460px,var(--radix-popover-content-available-height))] w-[300px] max-w-[94vw] flex-col rounded-[14px] border border-[var(--color-border-hi)] bg-[var(--color-bg-overlay)] p-1.5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] outline-none"
        >
          <p className="px-2 pb-1.5 pt-1 text-[12px] font-medium text-[var(--color-text-subtle)]">Capas · de arriba abajo</p>
          {!layers.length && <p className="px-2 pb-2 text-[13px] text-white/50">Esta página está vacía.</p>}
          <ul className="min-h-0 overflow-y-auto overscroll-contain">
            {[...layers].reverse().map((a, i) => (
              <li
                key={a.id}
                className={cn("flex items-center rounded-lg", picked.includes(a.id) && "bg-[var(--color-hi)]")}
              >
                <button
                  type="button"
                  onClick={() => onPick(a.id)}
                  disabled={a.hidden}
                  aria-pressed={picked.includes(a.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[13px] hover:bg-white/[0.05] disabled:opacity-45"
                >
                  <img src={pieceSrc(a)} alt="" className="size-8 shrink-0 rounded-md bg-black object-cover" />
                  <span className="truncate">{a.name}</span>
                </button>
                <button type="button" className={small} disabled={i === 0} aria-label={`Subir ${a.name}`} onClick={() => onShift(a.id, 1)}>
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  className={small}
                  disabled={i === layers.length - 1}
                  aria-label={`Bajar ${a.name}`}
                  onClick={() => onShift(a.id, -1)}
                >
                  <ArrowDown className="size-3.5" />
                </button>
                <button type="button" className={small} aria-label={`${a.hidden ? "Mostrar" : "Ocultar"} ${a.name}`} onClick={() => onToggleHidden(a.id)}>
                  {a.hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function HistoryBar({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  return (
    <div role="toolbar" aria-label="Historial del lienzo" className={FLOATING}>
      <BarButton label="Deshacer" icon={<Undo2 />} disabled={!canUndo} onClick={onUndo} />
      <BarButton label="Rehacer" icon={<Redo2 />} disabled={!canRedo} onClick={onRedo} />
    </div>
  );
}

/* ----------------------------------------------------- acciones de la selección */

export type PieceAction =
  | "adjust"
  | "scale"
  | "cut"
  | "crop"
  | "remix"
  | "sheet"
  | "note"
  | "rename"
  | "rotate"
  | "flip"
  | "vector"
  | "front"
  | "back"
  | "hide"
  | "download"
  | "reference"
  | "align"
  | "arrange"
  | "duplicate"
  | "remove"
  | "export";

export function ActionBar({
  picked,
  compact,
  busy,
  onAction,
}: {
  picked: StudioAsset[];
  compact: boolean;
  /** Hay una imagen preparándose. */
  busy: boolean;
  onAction: (action: PieceAction) => void;
}) {
  const action = (name: PieceAction, label: string, icon: ReactNode, text = true) => (
    <BarButton label={label} icon={icon} text={text && !compact ? label : undefined} disabled={busy} onClick={() => onAction(name)} />
  );
  const item = (name: PieceAction, label: string, icon: ReactNode, danger = false) => (
    <DropdownItem icon={icon} variant={danger ? "danger" : "default"} onClick={() => onAction(name)}>
      {label}
    </DropdownItem>
  );
  const single = picked.length === 1 ? picked[0] : null;
  const isNote = Boolean(single?.note);
  return (
    <div
      role="toolbar"
      aria-label={single ? "Acciones de la pieza" : `Acciones de ${picked.length} piezas`}
      className={cn(FLOATING, "max-w-full overflow-x-auto [scrollbar-width:none]")}
    >
      {single ? (
        <>
          {isNote ? (
            action("note", "Editar texto", <PenLine />)
          ) : (
            <>
              {action("adjust", "Editar", <SlidersHorizontal />)}
              {action("scale", "Ampliar", <Maximize2 />)}
              {action("cut", "Quitar fondo", <Eraser />)}
              {action("crop", "Recortar", <Crop />)}
              {action("remix", "Remix", <Shuffle />)}
              {action("sheet", "Ficha y versiones", <Info />, false)}
            </>
          )}
          <Dropdown trigger={<BarButton label="Más herramientas" icon={<MoreHorizontal />} disabled={busy} />}>
            {item("duplicate", "Duplicar", <Copy className="size-4" />)}
            {!isNote && item("rename", "Cambiar nombre", <PenLine className="size-4" />)}
            {!isNote && item("rotate", "Girar 90°", <RotateCw className="size-4" />)}
            {!isNote && item("flip", "Voltear horizontalmente", <FlipHorizontal2 className="size-4" />)}
            {!isNote && item("vector", "Preparar vectorización (SVG)", <Sparkles className="size-4" />)}
            {item("front", "Traer al frente", <ArrowUp className="size-4" />)}
            {item("back", "Enviar al fondo", <ArrowDown className="size-4" />)}
            {item("hide", "Ocultar", <EyeOff className="size-4" />)}
            <DropdownSeparator />
            {item("remove", "Quitar del proyecto", <Trash2 className="size-4" />, true)}
          </Dropdown>
          <Separator />
          {action("download", "Descargar PNG", <Download />, false)}
          {!isNote && action("reference", "Usar como referencia", <Pin />, false)}
        </>
      ) : (
        <>
          {action("align", "Alinear", <AlignStartHorizontal />)}
          {action("arrange", "Ordenar", <LayoutGrid />)}
          {action("reference", "Referencias", <Pin />)}
          {action("duplicate", "Duplicar", <Copy />, false)}
          {action("remove", "Quitar", <Trash2 />, false)}
          {action("export", "Exportar selección", <Download />, false)}
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------- herramientas y zoom */

const markButton = (tool: CanvasTool, onTool: (tool: CanvasTool) => void) => (
  <BarButton
    label="Marcar zonas (M)"
    icon={<MapPin />}
    text={tool === "mark" ? "Listo" : "Marcar"}
    active={tool === "mark"}
    onClick={() => onTool(tool === "mark" ? "select" : "mark")}
  />
);

/** Con `touch`, marcar y elegir varias están en `TapBar`. */
export function ToolsBar({
  tool,
  touch,
  onTool,
  onNote,
  onAddImages,
  onCreate,
}: {
  tool: CanvasTool;
  touch: boolean;
  onTool: (tool: CanvasTool) => void;
  onNote: (kind: StudioNote["kind"]) => void;
  onAddImages: () => void;
  onCreate: () => void;
}) {
  return (
    <div role="toolbar" aria-label="Herramientas del lienzo" className={FLOATING}>
      <BarButton label="Seleccionar (V)" icon={<MousePointer2 />} active={tool === "select"} onClick={() => onTool("select")} />
      <BarButton label="Desplazar (H)" icon={<Hand />} active={tool === "hand"} onClick={() => onTool("hand")} />
      {!touch && markButton(tool, onTool)}
      <Separator />
      <BarButton label="Texto (T)" icon={<Type />} onClick={() => onNote("text")} />
      <BarButton label="Nota rápida" icon={<StickyNote />} onClick={() => onNote("note")} />
      <BarButton label="Añadir imagen" icon={<ImagePlus />} onClick={onAddImages} />
      {!touch && (
        <>
          <Separator />
          <BarButton label="Describir una imagen nueva en el chat" icon={<Sparkles />} text="Crear" onClick={onCreate} />
        </>
      )}
    </div>
  );
}

export function TapBar({
  tool,
  multi,
  onTool,
  onMulti,
  onChat,
}: {
  tool: CanvasTool;
  multi: boolean;
  onTool: (tool: CanvasTool) => void;
  onMulti: () => void;
  onChat: () => void;
}) {
  return (
    <div role="toolbar" aria-label="Selección táctil" className={FLOATING}>
      <BarButton label="Elegir varias piezas" icon={<SquareStack />} text="Varias" active={multi} onClick={onMulti} />
      {markButton(tool, onTool)}
      <BarButton label="Escribir en el chat" icon={<MessageSquare />} text="Chat" onClick={onChat} />
    </div>
  );
}

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2];

export function ZoomBar({
  zoom,
  onZoom,
  onStep,
  onFit,
}: {
  zoom: number;
  onZoom: (k: number) => void;
  onStep: (factor: number) => void;
  onFit: () => void;
}) {
  return (
    <div role="toolbar" aria-label="Zoom" className={FLOATING}>
      <BarButton label="Alejar" icon={<Minus />} onClick={() => onStep(1 / 1.25)} />
      <Dropdown
        side="top"
        trigger={
          <BarButton
            label="Elegir zoom"
            aria-label={`Zoom ${Math.round(zoom * 100)}%`}
            className="px-1"
            icon={<span className="min-w-[42px] text-center tabular-nums">{Math.round(zoom * 100)}%</span>}
          />
        }
      >
        {ZOOMS.map((k) => (
          <DropdownItem key={k} onClick={() => onZoom(k)}>
            {k * 100} %
          </DropdownItem>
        ))}
      </Dropdown>
      <BarButton label="Acercar" icon={<Plus />} onClick={() => onStep(1.25)} />
      <Separator />
      <BarButton label="Ver todo" icon={<Scan />} onClick={onFit} />
    </div>
  );
}
