import type { ButtonHTMLAttributes, ReactNode } from "react";
import {
  ArrowDown,
  ArrowUpRight,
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
  Highlighter,
  ImagePlus,
  Info,
  Layers,
  LayoutGrid,
  AlignStartHorizontal,
  Image as ImageIcon,
  Maximize,
  Maximize2,
  MessageCircle,
  Minus,
  MoreHorizontal,
  MousePointer2,
  PanelLeft,
  PenLine,
  Pencil,
  Pin,
  Plus,
  Redo2,
  RotateCw,
  Shuffle,
  SlidersHorizontal,
  Square,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { Popover } from "radix-ui";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { cn } from "@/lib/cn";
import type { BrandIdentity, StudioAsset, StudioNote, StudioPage } from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";
import { Swatch } from "./ColorField";
import { brandColors } from "./noteArt";
import { PEN_COLORS, PEN_WIDTHS, type Pen, type PenMode } from "./pen";
import { isSvg } from "./pieceFacts";

export type CanvasTool = "select" | "hand" | "mark" | "draw";

/** Caja flotante del lienzo 4.4. */
const BOX = "pointer-events-auto flex items-center border";
const FLOATING = `${BOX} gap-[2px] rounded-[13px] border-[#303036] bg-[#17171a]/[0.98] shadow-[0_5px_20px_#0004]`;
/** Las de arriba (páginas e historial): sin sombra y más bajas. */
const FLAT = `${BOX} gap-[2px] rounded-[11px] border-[#25252b] bg-[#111114]/90 p-[4px]`;

/**
 * Medidas de cada barra en el prototipo, con ratón; con el dedo todas dan 40 px o más.
 * `cn` no fusiona clases: cada botón usa UNA de estas y no se le pisa el tamaño después.
 */
const TOUCH = "max-md:h-[40px] max-md:min-w-[40px] md:pointer-coarse:h-[40px] md:pointer-coarse:min-w-[40px]";
const SIZES = {
  action: `${TOUCH} md:pointer-fine:h-[31px] md:pointer-fine:min-w-[31px] gap-[6px] rounded-[8px] px-[8px] [&_svg]:size-[16px]`,
  flat: `${TOUCH} md:pointer-fine:h-[29px] md:pointer-fine:min-w-[31px] gap-[7px] rounded-[8px] px-[7px] [&_svg]:size-[17px]`,
  tool: `${TOUCH} md:pointer-fine:h-[36px] md:pointer-fine:min-w-[36px] gap-[8px] rounded-[8px] px-[8px] [&_svg]:size-[18px]`,
  // 34 px a la vista y 44 para el dedo.
  tap: "relative h-[34px] gap-[7px] rounded-[8px] px-[10px] before:absolute before:-inset-y-[5px] before:inset-x-0 [&_svg]:size-[17px]",
  zoom: `${TOUCH} md:pointer-fine:h-[33px] md:pointer-fine:min-w-[27px] rounded-[8px] px-[5px] [&_svg]:size-[15px]`,
};
const TONES = {
  idle: "text-[#e4e4eb] hover:bg-white/[0.07] hover:text-white",
  lime: "bg-[#d1ff03]/[0.08] text-[#d1ff03]",
  white: "bg-[#dee6ff] text-[#10101a]",
};

const Separator = () => <span aria-hidden className="mx-[5px] h-[19px] w-px shrink-0 bg-[#303034]" />;

interface BarButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Nombre accesible y ayuda; con `text` visible, solo ayuda. */
  label: string;
  icon?: ReactNode;
  text?: string;
  active?: boolean;
  size?: keyof typeof SIZES;
  /** Color de lo que está activo. */
  tone?: "lime" | "white";
}

/** `ref` y el resto de props pasan al botón: sirve de disparador de menús. */
export function BarButton({ label, icon, text, active, size = "action", tone = "lime", className, ...rest }: BarButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={text ? undefined : label}
      aria-pressed={active}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap text-[12px] transition-colors disabled:pointer-events-none disabled:opacity-35 [&_svg]:shrink-0",
        SIZES[size],
        TONES[active ? tone : "idle"],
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
    <div role="toolbar" aria-label="Páginas y capas" className={FLAT}>
      {/* Con el chat a la vista se oculta desde su propia cabecera; el teléfono no la muestra. */}
      {(compact || !chatOpen) && (
        <BarButton
          label={chatOpen ? "Ocultar chat" : "Abrir chat"}
          aria-expanded={chatOpen}
          size="flat"
          icon={<PanelLeft />}
          onClick={onToggleChat}
        />
      )}
      <Dropdown
        align="start"
        trigger={
          <BarButton
            label="Páginas"
            aria-label={`Páginas: ${page.name}`}
            size="flat"
            className="!shrink min-w-0"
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
      <BarButton label="Nueva página" size="flat" icon={<Plus />} onClick={onNewPage} />
      {!compact && <Separator />}
      {layers}
      <BarButton
        label="Ordenar en cuadrícula"
        size="flat"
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
        <BarButton label="Capas" size="flat" icon={<Layers />} />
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
    <div role="toolbar" aria-label="Historial del lienzo" className={FLAT}>
      <BarButton label="Deshacer" size="flat" icon={<Undo2 />} disabled={!canUndo} onClick={onUndo} />
      <BarButton label="Rehacer" size="flat" icon={<Redo2 />} disabled={!canRedo} onClick={onRedo} />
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
      className={cn(FLOATING, "p-[4px] max-w-full overflow-x-auto [scrollbar-width:none]")}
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
          {action("download", isSvg(single) ? "Descargar SVG" : "Descargar PNG", <Download />, false)}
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

/** Piso de abajo: herramientas. Lo que se hace sobre las piezas (varias, marcar, chat) va en `TapBar`. */
export function ToolsBar({
  tool,
  compact,
  onTool,
  onNote,
  onAddImages,
  onCreate,
}: {
  tool: CanvasTool;
  compact: boolean;
  onTool: (tool: CanvasTool) => void;
  onNote: (kind: StudioNote["kind"]) => void;
  onAddImages: () => void;
  onCreate: () => void;
}) {
  const pick = (name: CanvasTool, label: string, icon: ReactNode) => (
    <BarButton
      label={label}
      icon={icon}
      active={tool === name}
      size="tool"
      tone="white"
      onClick={() => onTool(tool === name ? "select" : name)}
    />
  );
  return (
    <div role="toolbar" aria-label="Herramientas del lienzo" className={cn(FLOATING, "p-[5px]")}>
      {pick("select", "Seleccionar (V)", <MousePointer2 />)}
      {pick("hand", "Desplazar (H)", <Hand />)}
      <Separator />
      <BarButton label="Subir imágenes" size="tool" icon={<ImagePlus />} onClick={onAddImages} />
      <BarButton label="Texto (T)" size="tool" icon={<Type />} onClick={() => onNote("text")} />
      <BarButton label="Nota rápida" size="tool" icon={<StickyNote />} onClick={() => onNote("note")} />
      {pick("draw", "Lápiz (B)", <Pencil />)}
      <Separator />
      <BarButton
        label={compact ? "Crear imagen" : "Describir una imagen nueva en el chat"}
        size="tool"
        icon={<ImageIcon />}
        text={compact ? undefined : "Crear imagen"}
        onClick={onCreate}
      />
    </div>
  );
}

/** Piso de arriba: qué se hace con las piezas. */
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
    <div
      role="toolbar"
      aria-label="Selección"
      className={`${BOX} gap-[3px] rounded-[14px] border-[#303037] bg-[#151519]/[0.98] p-[4px] shadow-[0_3px_18px_#0006]`}
    >
      <BarButton label="Elegir varias piezas" icon={<Layers />} text="Varias" active={multi} size="tap" onClick={onMulti} />
      <BarButton
        label="Marcar zonas (M)"
        icon={<Pin />}
        text={tool === "mark" ? "Listo" : "Marcar"}
        active={tool === "mark"}
        size="tap"
        onClick={() => onTool(tool === "mark" ? "select" : "mark")}
      />
      <BarButton label="Escribir en el chat" icon={<MessageCircle />} text="Chat" size="tap" onClick={onChat} />
    </div>
  );
}

const PEN_MODES: readonly (readonly [mode: PenMode, label: string, icon: ReactNode])[] = [
  ["free", "Mano alzada", <Pencil key="f" />],
  ["arrow", "Flecha", <ArrowUpRight key="a" />],
  ["rect", "Rectángulo", <Square key="r" />],
  ["highlight", "Resaltador", <Highlighter key="h" />],
];

/** Lo del lápiz, encima del dock mientras se dibuja. En pantallas angostas va en dos renglones. */
export function PenBar({
  pen,
  brand,
  compact,
  strokes,
  busy,
  onPen,
  onUndo,
  onSend,
}: {
  pen: Pen;
  brand: BrandIdentity;
  compact: boolean;
  /** Trazos que hay en la página. */
  strokes: number;
  busy: boolean;
  onPen: (change: Partial<Pen>) => void;
  onUndo: () => void;
  onSend: () => void;
}) {
  const own = brandColors(brand);
  const same = (color: string) => color.toLowerCase() === pen.color.toLowerCase();
  const swatch = "size-[22px] pointer-coarse:size-[30px] max-md:size-[30px]";
  const shape = (
    <div className={cn("flex items-center gap-[2px]", compact && "flex-wrap justify-center")}>
      {PEN_MODES.map(([mode, label, icon]) => (
        <BarButton key={mode} label={label} icon={icon} active={pen.mode === mode} tone="white" onClick={() => onPen({ mode })} />
      ))}
      <Separator />
      {PEN_WIDTHS.map(([width, name]) => (
        <BarButton
          key={width}
          label={`${name} · ${width} px`}
          active={pen.width === width}
          tone="white"
          icon={<span aria-hidden className="w-[16px] rounded-full bg-current" style={{ height: Math.max(2, width * 0.6) }} />}
          onClick={() => onPen({ width })}
        />
      ))}
    </div>
  );
  const colors = (
    <div role="group" aria-label="Color del lápiz" className={cn("flex items-center gap-[7px] px-[5px] py-[4px]", compact && "min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]")}>
      {own.map(([c, name]) => (
        <Swatch key={c} color={c} name={`Marca · ${name}`} active={same(c)} onPick={(color) => onPen({ color })} className={swatch} />
      ))}
      <span aria-hidden className="h-[17px] w-px shrink-0 bg-[#303034]" />
      {PEN_COLORS.filter(([c]) => !own.some(([x]) => x.toLowerCase() === c)).map(([c, name]) => (
        <Swatch key={c} color={c} name={name} active={same(c)} onPick={(color) => onPen({ color })} className={swatch} />
      ))}
      <input
        type="color"
        aria-label="Otro color para el lápiz"
        title="Otro color"
        value={pen.color}
        onChange={(e) => onPen({ color: e.target.value })}
        className="size-[28px] shrink-0 cursor-pointer rounded-lg bg-transparent max-md:size-[34px]"
      />
    </div>
  );
  const actions = (
    <div className="flex shrink-0 items-center gap-[2px]">
      <BarButton label="Deshacer trazo" icon={<Undo2 />} disabled={!strokes || busy} onClick={onUndo} />
      <BarButton
        label="Enviar boceto al Agente"
        aria-label="Enviar boceto al Agente"
        icon={<Sparkles />}
        text={compact ? "Al Agente" : "Enviar boceto al Agente"}
        active={strokes > 0 && !busy}
        aria-pressed={undefined}
        disabled={!strokes || busy}
        onClick={onSend}
      />
    </div>
  );
  return (
    <div role="toolbar" aria-label="Lápiz" className={cn(FLOATING, "max-w-full p-[4px]", compact && "w-[366px] flex-col !items-stretch")}>
      {compact ? (
        <>
          <div className="flex justify-center">{shape}</div>
          <div className="flex min-w-0 items-center">
            {colors}
            {actions}
          </div>
        </>
      ) : (
        <>
          {shape}
          <Separator />
          {colors}
          <Separator />
          {actions}
        </>
      )}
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
    <div role="toolbar" aria-label="Zoom" className={cn(FLOATING, "p-[4px]")}>
      <BarButton label="Alejar" size="zoom" icon={<Minus />} onClick={() => onStep(1 / 1.25)} />
      <Dropdown
        side="top"
        trigger={
          <BarButton
            label="Elegir zoom"
            aria-label={`Zoom ${Math.round(zoom * 100)}%`}
            size="zoom"
            icon={<span className="min-w-[32px] text-center tabular-nums">{Math.round(zoom * 100)}%</span>}
          />
        }
      >
        {ZOOMS.map((k) => (
          <DropdownItem key={k} onClick={() => onZoom(k)}>
            {k * 100} %
          </DropdownItem>
        ))}
      </Dropdown>
      <BarButton label="Acercar" size="zoom" icon={<Plus />} onClick={() => onStep(1.25)} />
      <Separator />
      <BarButton label="Ver todo" size="zoom" icon={<Maximize />} onClick={onFit} />
    </div>
  );
}
