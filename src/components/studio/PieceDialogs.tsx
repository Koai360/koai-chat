import { useState, type SyntheticEvent } from "react";
import { Pencil, Scan, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  chargeTotals,
  formatUsd,
  galleryOrigin,
  type ChargeEvent,
  type StudioAsset,
  type StudioNote,
  type StudioProject,
} from "@/lib/noa44StudioTypes";
import { NOTE_MAX, familyOf, pieceSrc, versionOf } from "./board";
import { FIELD, LABEL, TEXTAREA } from "./fieldStyles";
import { StudioDialog } from "./StudioDialog";

const PAPERS = ["#effab5", "#d1ff03", "#44ddfc", "#ffd6e7", "#ffffff", "#1c1c1f"];

/** Texto o nota del lienzo: contenido y color. */
export function NoteDialog({
  kind,
  initial,
  onSave,
  onClose,
}: {
  kind: StudioNote["kind"];
  initial?: StudioNote;
  onSave: (note: StudioNote) => void;
  onClose: () => void;
}) {
  const isNote = kind === "note";
  const [text, setText] = useState(initial?.text ?? "");
  const [color, setColor] = useState(initial?.color ?? (isNote ? PAPERS[0] : "#ffffff"));
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onSave({ kind, text: text.trim(), color });
    onClose();
  };
  return (
    <StudioDialog title={isNote ? "Nota rápida" : "Texto del lienzo"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className={LABEL}>
          Contenido
          <textarea
            autoFocus
            required
            rows={4}
            maxLength={NOTE_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={TEXTAREA}
          />
        </label>
        <div role="group" aria-label={isNote ? "Papel" : "Color del texto"} className="flex flex-wrap items-center gap-2">
          {PAPERS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              className={cn(
                "size-8 rounded-full border border-[var(--color-border-hi)] max-md:size-10",
                color === c && "outline-2 outline-offset-2 outline-[var(--color-noa)]",
              )}
              style={{ background: c }}
            />
          ))}
          <input
            type="color"
            aria-label="Otro color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="size-8 cursor-pointer rounded-lg bg-transparent max-md:size-10"
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={!text.trim()}>
            {initial ? "Guardar" : "Añadir al lienzo"}
          </Button>
        </div>
      </form>
    </StudioDialog>
  );
}

const CHECKS = "repeating-conic-gradient(#26262c 0 25%, #353539 0 50%) 0 0 / 18px 18px";

/** Ficha de una imagen: sus versiones, un comparador, datos y lo que costó. */
export function PieceSheet({
  project,
  asset,
  ledger,
  onOpen,
  onRename,
  onLocate,
  onRemix,
  onClose,
}: {
  project: StudioProject;
  asset: StudioAsset;
  ledger: readonly ChargeEvent[];
  /** Ver la ficha de otra versión. */
  onOpen: (id: string) => void;
  onRename: () => void;
  onLocate: () => void;
  onRemix: () => void;
  onClose: () => void;
}) {
  const [divider, setDivider] = useState(48);
  const [againstId, setAgainstId] = useState("");
  const family = familyOf(project.assets, asset);
  const others = family.filter((a) => a !== asset);
  const against = others.find((a) => a.id === againstId) ?? others.filter((a) => versionOf(a) < versionOf(asset)).at(-1) ?? others[0];
  const charges = ledger.filter((c) => c.project_id === project.id && c.asset_id === asset.id);
  const totals = chargeTotals(charges);
  const label = (a: StudioAsset) => `V${versionOf(a)}${a.operation ? ` · ${a.operation}` : ""}`;
  const facts: [string, string][] = [
    ["Medidas", `${asset.width} × ${asset.height} px`],
    ["Versión", label(asset)],
    ["Origen", asset.sourceId ? "Galería" : galleryOrigin(asset) ? "Copia de una imagen de la galería" : "Archivo de este dispositivo"],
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

  return (
    <StudioDialog
      title={`Ficha · ${asset.name}`}
      onClose={onClose}
      footer={
        <>
          <Button type="button" leadingIcon={<Pencil className="size-4" />} onClick={onRename}>
            Renombrar
          </Button>
          <Button type="button" leadingIcon={<Scan className="size-4" />} onClick={onLocate}>
            Ver en el lienzo
          </Button>
          <Button type="button" variant="primary" leadingIcon={<Shuffle className="size-4" />} onClick={onRemix}>
            Remix
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {family.length > 1 && (
          <div role="group" aria-label="Versiones" className="flex gap-1.5 overflow-x-auto pb-1">
            {family.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={a === asset}
                onClick={() => a !== asset && onOpen(a.id)}
                className={cn(
                  "h-8 shrink-0 rounded-full border px-3 text-[12px] max-md:h-10",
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
        <div className="relative flex h-[34dvh] min-h-40 items-center justify-center overflow-hidden rounded-[12px]" style={{ background: CHECKS }}>
          {against && <img src={pieceSrc(against)} alt={label(against)} className="absolute inset-0 size-full object-contain" />}
          <div
            className="absolute inset-0"
            style={against ? { background: CHECKS, clipPath: `inset(0 0 0 ${divider}%)` } : undefined}
          >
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
                className="h-10 accent-[var(--color-noa)]"
              />
            </label>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
          {facts.map(([title, value]) => (
            <div key={title} className="min-w-0">
              <dt className="text-[11px] text-white/50">{title}</dt>
              <dd className="break-words text-white/90">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </StudioDialog>
  );
}
