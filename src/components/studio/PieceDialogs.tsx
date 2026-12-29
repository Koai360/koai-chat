import { useEffect, useState, type ReactNode, type SyntheticEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, Check, Copy, Download, Eraser, Maximize2, Pencil, Scan, Shuffle, Spline } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  SKETCH_SHEET,
  chargeTotals,
  formatUsd,
  galleryOrigin,
  type BrandIdentity,
  type ChargeEvent,
  type NoteFont,
  type StudioAsset,
  type StudioNote,
  type StudioProject,
} from "@/lib/noa44StudioTypes";
import { familyOf, pieceSrc, versionOf } from "./board";
import { ColorField } from "./ColorField";
import { FIELD, LABEL, TEXTAREA } from "./fieldStyles";
import {
  NOTE_FONTS,
  NOTE_FONT_IDS,
  NOTE_LINE,
  NOTE_MAX,
  NOTE_RADIUS,
  NOTE_SIZE,
  NOTE_WEIGHTS,
  TEXT_PRESETS,
  UNIT,
  drawNote,
  inkOn,
  lookOf,
  newLook,
  restyle,
} from "./noteArt";
import { useNoteFonts } from "./noteFonts";
import { formatBytes, formatName, isSvg, isSvgType, pieceOrigin, printSize } from "./pieceFacts";
import { inspectPiece, type Inspection } from "./pixels";
import { StudioDialog } from "./StudioDialog";

const CHECKS = "repeating-conic-gradient(#26262c 0 25%, #353539 0 50%) 0 0 / 18px 18px";

/* ------------------------------------------------------------- texto y notas */

const WEIGHT_NAMES = { 400: "Normal", 600: "Semi", 700: "Bold", 800: "Black" } as const;
const ALIGNS = [
  ["left", "Izquierda", <AlignLeft key="l" className="size-4" />],
  ["center", "Centro", <AlignCenter key="c" className="size-4" />],
  ["right", "Derecha", <AlignRight key="r" className="size-4" />],
] as const;

/** Opciones excluyentes en una fila. */
function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: readonly (readonly [value: T, name: string, icon?: ReactNode])[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[12px] font-medium text-white/65">{label}</span>
      <div className="flex gap-0.5 rounded-[10px] border border-[#303036] bg-[var(--color-bg-input)] p-[3px]">
        {options.map(([v, name, icon]) => (
          <button
            key={v}
            type="button"
            title={name}
            aria-label={icon ? name : undefined}
            aria-pressed={v === value}
            onClick={() => onChange(v)}
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-[7px] px-1.5 text-[12px] transition-colors max-md:h-[40px]",
              v === value ? "bg-[#dee6ff] font-semibold text-[#10101a]" : "text-white/75 hover:bg-white/[0.07] hover:text-white",
            )}
          >
            {icon ?? name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  show,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  /** El valor tal como se lee. */
  show: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className={LABEL}>
      <span className="flex justify-between gap-2">
        {label}
        <output className="tabular-nums text-white/90">{show}</output>
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={show}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-8 w-full accent-[var(--color-noa)] max-md:h-[40px]"
      />
    </label>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex min-h-9 w-full items-center justify-between gap-3 text-left text-[13px] text-white/90 max-md:min-h-[40px]"
    >
      {label}
      <span aria-hidden className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-[var(--color-noa)]" : "bg-[#303036]")}>
        <span className={cn("absolute left-0.5 top-0.5 size-4 rounded-full transition-transform", on ? "translate-x-4 bg-black" : "bg-white")} />
      </span>
    </button>
  );
}

/** Texto o nota del lienzo, con lo que se va a ver mientras se edita. */
export function NoteDialog({
  kind,
  initial,
  brand,
  onSave,
  onClose,
}: {
  kind: StudioNote["kind"];
  initial?: StudioNote;
  brand: BrandIdentity;
  onSave: (note: StudioNote) => void;
  onClose: () => void;
}) {
  const isNote = kind === "note";
  const [note, setNote] = useState<StudioNote>(() => initial ?? { kind, text: "", color: isNote ? "#effab5" : "#ffffff", ...newLook(kind) });
  const look = lookOf(note);
  const set = (change: Partial<StudioNote>) => setNote((now) => restyle(now, change));
  const empty = !note.text.trim();
  const preview: StudioNote = empty ? { ...note, text: isNote ? "Tu idea" : "Tu texto" } : note;
  useNoteFonts([preview]);
  const art = drawNote(preview);
  const applyPreset = ({ look: preset, badge }: (typeof TEXT_PRESETS)[number]) =>
    setNote((now) => restyle(now, {
      ...preset,
      ...(badge
        ? { bg: brand.accent, color: inkOn(brand.accent) }
        : // La letra de la etiqueta contrastaba con su fondo: sin él podría no verse.
          now.bg && now.color === inkOn(now.bg) && { color: "#ffffff" }),
    }));
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (empty) return;
    onSave({ ...note, text: note.text.trim() });
    onClose();
  };
  return (
    <StudioDialog
      wide
      title={isNote ? "Nota rápida" : "Texto del lienzo"}
      onClose={onClose}
      footer={
        <Button type="submit" form="nota-lienzo" variant="primary" disabled={empty}>
          {initial ? "Guardar" : "Añadir al lienzo"}
        </Button>
      }
    >
      <form id="nota-lienzo" onSubmit={submit} className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:gap-5">
        <div className="flex min-w-0 flex-col gap-3 max-md:sticky max-md:-top-4 max-md:z-10 max-md:-mx-5 max-md:-mt-4 max-md:bg-[var(--color-bg-elevated)] max-md:px-5 max-md:pb-2 max-md:pt-3 md:sticky md:top-0 md:self-start">
          <div
            role="img"
            aria-label="Vista previa"
            data-note-preview
            className="flex h-[24dvh] min-h-28 items-center justify-center overflow-hidden rounded-[12px] border border-[#25252b] p-4 md:h-[min(420px,54dvh)]"
            style={{ background: CHECKS }}
          >
            <img
              src={art.src}
              alt=""
              className={cn("max-h-full min-h-0 min-w-0 max-w-full object-contain", empty && "opacity-45")}
              style={{ width: art.width / UNIT }}
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-3.5">
          {!isNote && (
            <div role="group" aria-label="Estilos rápidos" className="flex flex-wrap gap-1.5">
              {TEXT_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="h-8 rounded-full border border-[#303036] px-3 text-[12px] text-white/85 hover:border-[#8bbaff] hover:text-white max-md:h-[40px]"
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <label className={LABEL}>
            Contenido
            <textarea
              autoFocus
              required
              rows={3}
              maxLength={NOTE_MAX}
              value={note.text}
              onChange={(e) => set({ text: e.target.value })}
              className={TEXTAREA}
            />
          </label>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className={LABEL}>
              Tipografía
              <select value={look.font} onChange={(e) => set({ font: e.target.value as NoteFont })} className={FIELD}>
                {NOTE_FONT_IDS.map((f) => (
                  <option key={f} value={f}>
                    {NOTE_FONTS[f].label}
                  </option>
                ))}
              </select>
            </label>
            <Slider label="Tamaño" show={`${look.size} px`} {...NOTE_SIZE} value={look.size} onChange={(size) => set({ size })} />
            <Segmented label="Peso" value={look.weight} options={NOTE_WEIGHTS.map((w) => [w, WEIGHT_NAMES[w]] as const)} onChange={(weight) => set({ weight })} />
            <Segmented label="Alineación" value={look.align} options={ALIGNS} onChange={(align) => set({ align })} />
            <Slider
              label="Interlineado"
              show={look.lineHeight.toFixed(2)}
              {...NOTE_LINE}
              step={0.05}
              value={look.lineHeight}
              onChange={(lineHeight) => set({ lineHeight })}
            />
            <div className="flex items-end">
              <Switch label="Sombra en la letra" on={look.shadow} onChange={(shadow) => set({ shadow })} />
            </div>
          </div>
          <ColorField
            label={isNote ? "Papel" : "Color del texto"}
            brand={brand}
            value={note.color}
            extra={isNote ? [["#effab5", "Papel clásico"], ["#ffd6e7", "Rosa"]] : undefined}
            onChange={(color) => set({ color })}
          />
          {!isNote && (
            <Switch label="Fondo o tarjeta" on={look.bg !== ""} onChange={(on) => set({ bg: on ? (inkOn(note.color) === "#ffffff" ? "#ffffff" : "#111114") : "" })} />
          )}
          {look.bg && !isNote && <ColorField label="Color del fondo" brand={brand} value={look.bg} onChange={(bg) => set({ bg })} />}
          {(isNote || look.bg) && (
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Slider label="Opacidad del fondo" show={`${look.bgOpacity} %`} min={0} max={100} value={look.bgOpacity} onChange={(bgOpacity) => set({ bgOpacity })} />
              <Slider label="Esquinas" show={`${look.radius} px`} min={0} max={NOTE_RADIUS} value={look.radius} onChange={(radius) => set({ radius })} />
            </div>
          )}
        </div>
      </form>
    </StudioDialog>
  );
}

/* --------------------------------------------------------------------- ficha */

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
    return true;
  } catch {
    toast.error("Este navegador no dejó copiar. Selecciónalo y cópialo a mano.");
    return false;
  }
}

const WHEN = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });

/** Ficha de una imagen: versiones y comparador, con qué se hizo, sus colores y lo que pide la imprenta. */
export function PieceSheet({
  project,
  asset,
  ledger,
  onOpen,
  onRename,
  onLocate,
  onDownload,
  onRemix,
  onTool,
  onClose,
}: {
  project: StudioProject;
  asset: StudioAsset;
  ledger: readonly ChargeEvent[];
  /** Ver la ficha de otra versión. */
  onOpen: (id: string) => void;
  onRename: () => void;
  onLocate: () => void;
  onDownload: () => void;
  onRemix: () => void;
  /** Abre la herramienta sobre esta imagen: todavía no hace ni cobra nada. */
  onTool: (task: "scale" | "cut" | "vector") => void;
  onClose: () => void;
}) {
  const [divider, setDivider] = useState(48);
  const [againstId, setAgainstId] = useState("");
  const [seen, setSeen] = useState<Inspection | "error" | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    inspectPiece(asset).then(
      (result) => alive && setSeen(result),
      () => alive && setSeen("error"),
    );
    return () => void (alive = false);
  }, [asset]);

  const family = familyOf(project.assets, asset);
  const others = family.filter((a) => a !== asset);
  const against = others.find((a) => a.id === againstId) ?? others.filter((a) => versionOf(a) < versionOf(asset)).at(-1) ?? others[0];
  const charges = ledger.filter((c) => c.project_id === project.id && c.asset_id === asset.id);
  const totals = chargeTotals(charges);
  const origin = pieceOrigin(project, asset, ledger);
  const label = (a: StudioAsset) => `V${versionOf(a)}${a.operation ? ` · ${a.operation}` : ""}`;
  const read = seen !== "error" ? seen : null;
  const vector = isSvg(asset) || Boolean(read && isSvgType(read.type));
  const pending = seen === "error" ? "No se pudo leer" : "Leyendo…";
  const production: [string, string][] = [
    ["Medidas", `${asset.width} × ${asset.height} px`],
    ["Formato", vector ? "SVG" : read ? formatName(read.type) : pending],
    ["Peso", read ? formatBytes(read.bytes) : pending],
    ["Tamaño máximo de impresión", vector ? "Vector escalable (infinito)" : printSize(asset.width, asset.height)],
  ];
  const facts: [string, string | undefined][] = [
    ["Motor", origin.engine && `${origin.engine}${origin.inherited ? " (la original)" : ""}`],
    ["Creada", origin.at ? `${WHEN.format(origin.at)} (Miami)` : undefined],
    ["Versión", label(asset)],
    [
      "Origen",
      asset.sourceId
        ? "Galería"
        : asset.sketch || asset.operation === SKETCH_SHEET
          ? "Dibujada en el lienzo"
          : origin.engine && !origin.inherited
            ? "Creada en este proyecto"
            : galleryOrigin(asset)
              ? "Copia de una imagen de la galería"
              : origin.engine
                ? "Creada en este proyecto"
                : "Archivo de este dispositivo",
    ],
    ["Cliente", project.client || "Sin asignar"],
    [
      "Consumo",
      charges.length
        ? [
            totals.confirmed > 0 && `${formatUsd(totals.confirmed)} confirmado`,
            totals.estimated > 0 && `${formatUsd(totals.estimated)} estimado`,
          ]
            .filter(Boolean)
            .join(" · ") || "Pendiente de confirmar"
        : "Sin cargos registrados",
    ],
    ["ID de imagen", asset.id],
  ];
  const list = (rows: readonly [string, string | undefined][]) => (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
      {rows.map(
        ([title, value]) =>
          value && (
            <div key={title} className={cn("min-w-0", title.startsWith("Tamaño") && "col-span-2")}>
              <dt className="text-[11px] text-white/50">{title}</dt>
              <dd className="break-words text-white/90">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );

  return (
    <StudioDialog
      wide
      title={`Ficha · ${asset.name}`}
      onClose={onClose}
      footer={
        <>
          <Button type="button" size="sm" className="max-md:h-[40px]" leadingIcon={<Pencil className="size-4" />} onClick={onRename}>
            Renombrar
          </Button>
          <Button type="button" size="sm" className="max-md:h-[40px]" leadingIcon={<Scan className="size-4" />} onClick={onLocate}>
            Ver en el lienzo
          </Button>
          <Button type="button" size="sm" className="max-md:h-[40px]" title={vector ? "Descargar SVG" : "Descargar PNG"} leadingIcon={<Download className="size-4" />} onClick={onDownload}>
            Descargar
          </Button>
          <Button type="button" size="sm" variant="primary" className="max-md:h-[40px]" leadingIcon={<Shuffle className="size-4" />} onClick={onRemix}>
            Remix
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2 md:gap-5">
        <div className="flex min-w-0 flex-col gap-3">
          {family.length > 1 && (
            <div role="group" aria-label="Versiones" className="flex gap-1.5 overflow-x-auto pb-1">
              {family.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={a === asset}
                  onClick={() => a !== asset && onOpen(a.id)}
                  className={cn(
                    "h-8 shrink-0 rounded-full border px-3 text-[12px] max-md:h-[40px]",
                    a === asset
                      ? "border-[var(--color-noa)] bg-[var(--color-noa)] font-semibold text-black"
                      : "border-[var(--color-border-hi)] text-white/80 hover:bg-white/[0.06]",
                  )}
                >
                  {label(a)}
                </button>
              ))}
            </div>
          )}
          <div
            className="relative flex h-[34dvh] min-h-40 items-center justify-center overflow-hidden rounded-[12px] md:h-auto md:min-h-[300px] md:flex-1"
            style={{ background: CHECKS }}
          >
            {against && <img src={pieceSrc(against)} alt={label(against)} className="absolute inset-0 size-full object-contain" />}
            <div className="absolute inset-0" style={against ? { background: CHECKS, clipPath: `inset(0 0 0 ${divider}%)` } : undefined}>
              <img src={pieceSrc(asset)} alt={label(asset)} className="size-full object-contain" />
            </div>
            {against && (
              <span aria-hidden className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[var(--color-noa)]" style={{ left: `${divider}%` }} />
            )}
          </div>
          {against && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={LABEL}>
                Comparar con
                <select value={against.id} onChange={(e) => setAgainstId(e.target.value)} className={FIELD}>
                  {others.map((a) => (
                    <option key={a.id} value={a.id}>
                      {label(a)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                Desliza para comparar
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={divider}
                  onChange={(e) => setDivider(Number(e.target.value))}
                  className="h-10 max-md:h-[40px] accent-[var(--color-noa)]"
                />
              </label>
            </div>
          )}
          <section aria-label="Paleta dominante" className="flex flex-col gap-2">
            <h3 className="text-[12px] font-medium text-white/65">Paleta dominante</h3>
            {read?.colors.length ? (
              <div className="grid grid-cols-3 gap-1.5">
                {read.colors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title="Copiar color"
                    aria-label={`Copiar ${c.toUpperCase()}`}
                    onClick={() => void copyText(c.toUpperCase(), `${c.toUpperCase()} copiado`)}
                    className="flex h-10 max-md:h-[40px] min-w-0 items-center gap-2 rounded-[10px] border border-[#25252b] bg-[#111114] pl-1.5 pr-2 text-left hover:border-[#8bbaff]"
                  >
                    <span aria-hidden className="size-7 shrink-0 rounded-[7px] border border-white/15" style={{ background: c }} />
                    <span className="truncate font-[family-name:var(--font-mono)] text-[11.5px] text-white/90">{c.toUpperCase()}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-white/50">{read ? "Sin colores: la imagen es transparente." : seen ? "No se pudieron leer los colores." : "Leyendo colores…"}</p>
            )}
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <section aria-label="Herramientas" className="flex flex-col gap-2">
            <h3 className="text-[12px] font-medium text-white/65">Herramientas</h3>
            <div className={cn("grid gap-1.5", vector ? "grid-cols-2" : "grid-cols-3")}>
              {(
                [
                  ["scale", "Ampliar", Maximize2],
                  ["cut", "Quitar fondo", Eraser],
                  ...(vector ? [] : ([["vector", "Vectorizar a SVG", Spline]] as const)),
                ] as const
              ).map(([task, name, Icon]) => (
                <button
                  key={task}
                  type="button"
                  onClick={() => onTool(task)}
                  className="flex min-h-[58px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[10px] border border-[#303036] bg-[#17171a] px-1.5 py-2 text-center text-[12px] leading-tight text-white/90 hover:border-[#8bbaff]"
                >
                  <Icon aria-hidden className="size-4 text-[#8bbaff]" />
                  {name}
                </button>
              ))}
            </div>
          </section>
          {origin.prompt && (
            <section aria-label="Prompt" className="rounded-[12px] border border-[#25252b] bg-[#111114]">
              <header className="flex items-center justify-between gap-2 border-b border-[#25252b] py-1.5 pl-3 pr-1.5">
                <h3 className="text-[12px] font-medium text-white/65">{origin.inherited ? "Prompt de la original" : "Prompt"}</h3>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(origin.prompt!, "Prompt copiado").then((ok) => {
                      if (!ok) return;
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1600);
                    })
                  }
                  className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] text-[#8bbaff] hover:bg-white/[0.06] max-md:h-[40px]"
                >
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? "Copiado" : "Copiar prompt"}
                </button>
              </header>
              <p className="max-h-36 select-text overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-[13px] leading-relaxed text-white/90">{origin.prompt}</p>
            </section>
          )}
          {origin.refs.length > 0 && (
            <section aria-label="Referencias usadas">
              <h3 className="mb-1.5 text-[12px] font-medium text-white/65">Referencias usadas</h3>
              <ul className="flex flex-wrap gap-1.5">
                {origin.refs.map((r) => (
                  <li key={r.tag} className="max-w-full truncate rounded-full border border-[#303036] px-2.5 py-1 text-[12px] text-white/85">
                    <b className="font-semibold text-[#8bbaff]">{r.tag}</b> · {r.name}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Producción" className="rounded-[12px] border border-[#25252b] bg-[#111114] p-3">
            <h3 className="mb-2.5 text-[12px] font-medium text-white/65">Producción e imprenta</h3>
            {list(production)}
          </section>
          {list(facts)}
        </div>
      </div>
    </StudioDialog>
  );
}
