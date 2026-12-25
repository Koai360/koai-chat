import { useState, type SyntheticEvent } from "react";
import { Check, ImagePlus, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { InlineConfirm, InlineRename } from "@/components/ui/InlineConfirm";
import { cn } from "@/lib/cn";
import type { BrandIdentity, StudioPoint, StudioProject, StudioThread } from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";
import { FIELD, LABEL } from "./fieldStyles";
import { StudioDialog } from "./StudioDialog";

/** Un solo campo de texto: nombre del proyecto o cliente. */
export function TextFieldDialog({
  title,
  label,
  initial,
  maxLength,
  required = false,
  onSave,
  onClose,
}: {
  title: string;
  label: string;
  initial: string;
  maxLength: number;
  required?: boolean;
  onSave: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (required && !value.trim()) return;
    onSave(value.trim());
    onClose();
  };
  return (
    <StudioDialog title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className={LABEL}>
          {label}
          <input
            autoFocus
            required={required}
            maxLength={maxLength}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={FIELD}
          />
        </label>
        <div className="flex justify-end">
          <Button type="submit" variant="primary">
            Guardar
          </Button>
        </div>
      </form>
    </StudioDialog>
  );
}

export function BrandDialog({
  brand,
  onSave,
  onClose,
}: {
  brand: BrandIdentity;
  onSave: (brand: BrandIdentity) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(brand);
  return (
    <StudioDialog
      title="Identidad de marca"
      onClose={onClose}
      footer={
        <Button
          type="button"
          variant="primary"
          onClick={() => {
            onSave(draft);
            onClose();
          }}
        >
          Guardar
        </Button>
      }
    >
      <div className="space-y-3">
        <label className={LABEL}>
          Nombre de la marca
          <input maxLength={48} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={FIELD} />
        </label>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["ink", "Tinta"],
              ["accent", "Acento"],
              ["paper", "Papel"],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className={LABEL}>
              {label}
              <input
                type="color"
                value={draft[field]}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
                className="h-10 w-full rounded-[10px] bg-transparent"
              />
            </label>
          ))}
        </div>
      </div>
    </StudioDialog>
  );
}

export function PointDialog({
  point,
  src,
  onSave,
  onRemove,
  onClose,
}: {
  point: StudioPoint;
  src: string;
  onSave: (note: string, tol: number) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState(point.note);
  const [tol, setTol] = useState(point.tol);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    onSave(note.trim(), tol);
    onClose();
  };
  return (
    <StudioDialog title={`Punto ${point.n}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex justify-center">
          <span className="relative inline-block">
            <img src={src} alt="" className="max-h-[32dvh] max-w-full rounded-lg" />
            <span
              className="absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-black/80 text-[12px] font-bold text-[var(--color-noa)]"
              style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
            >
              {point.n}
            </span>
          </span>
        </div>
        <label className={LABEL}>
          Cambio en esta zona
          <input autoFocus maxLength={90} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej. Gorra roja" className={FIELD} />
        </label>
        <label className={LABEL}>
          Tolerancia de color · {tol}
          <input type="range" min={10} max={180} value={tol} onChange={(e) => setTol(Number(e.target.value))} />
        </label>
        <div className="flex justify-between gap-2">
          <Button
            type="button"
            variant="danger"
            onClick={() => {
              onRemove();
              onClose();
            }}
          >
            Quitar punto
          </Button>
          <Button type="submit" variant="primary">
            Guardar
          </Button>
        </div>
      </form>
    </StudioDialog>
  );
}

export function ImagesDialog({
  project,
  selection,
  onToggle,
  onRemove,
  onAdd,
  onClose,
}: {
  project: StudioProject;
  selection: string[];
  onToggle: (assetId: string) => void;
  onRemove: (assetId: string) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const [removing, setRemoving] = useState<string | null>(null);
  return (
    <StudioDialog
      title={`Imágenes · ${project.assets.length}`}
      onClose={onClose}
      footer={
        <Button type="button" leadingIcon={<ImagePlus className="size-4" />} onClick={onAdd}>
          Añadir imagen
        </Button>
      }
    >
      {removing && (
        <InlineConfirm
          className="mb-3"
          question="¿Quitar la imagen del proyecto?"
          confirmLabel="Sí, quitar"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            onRemove(removing);
            setRemoving(null);
          }}
        />
      )}
      {!project.assets.length && <p className="text-sm text-white/50">Todavía no hay imágenes.</p>}
      <ul className="grid grid-cols-3 gap-2">
        {project.assets.map((a) => {
          const order = selection.indexOf(a.id);
          return (
            <li key={a.id} className="relative min-w-0">
              <button
                type="button"
                onClick={() => onToggle(a.id)}
                // Las notas no viajan como referencia.
                disabled={Boolean(a.note)}
                aria-pressed={order >= 0}
                className={cn(
                  "block aspect-square w-full overflow-hidden rounded-[10px] border-2 bg-[var(--color-bg)]",
                  order >= 0 ? "border-[var(--color-noa)]" : "border-transparent",
                )}
              >
                <img src={pieceSrc(a)} alt={a.name} loading="lazy" className="size-full object-contain" />
              </button>
              {order >= 0 && (
                <span className="pointer-events-none absolute left-1 top-1 rounded-md bg-[var(--color-noa)] px-1.5 text-[11px] font-semibold text-black">
                  {order + 1}
                </span>
              )}
              <IconButton
                size="sm"
                variant="filled"
                label={`Quitar ${a.name} del proyecto`}
                icon={<Trash2 className="size-3.5" />}
                onClick={() => setRemoving(a.id)}
                className="absolute right-1 top-1"
              />
              <p className="mt-1 truncate text-[11px] text-white/55" title={a.id}>
                {a.name}
              </p>
            </li>
          );
        })}
      </ul>
    </StudioDialog>
  );
}

export function ThreadsDialog({
  threads,
  activeId,
  onOpen,
  onNew,
  onRename,
  onClose,
}: {
  threads: StudioThread[];
  activeId: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, name: string) => void;
  onClose: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <StudioDialog
      title="Hilos del proyecto"
      onClose={onClose}
      footer={
        <Button
          type="button"
          leadingIcon={<Plus className="size-4" />}
          onClick={() => {
            onNew();
            onClose();
          }}
        >
          Nuevo hilo
        </Button>
      }
    >
      <ul className="space-y-1">
        {threads.map((t) => (
          <li key={t.id} className="flex items-center gap-1">
            {renaming === t.id ? (
              <InlineRename
                className="flex-1"
                placeholder="Nombre del hilo"
                value={t.name}
                onCancel={() => setRenaming(null)}
                onSubmit={(name) => {
                  onRename(t.id, name.slice(0, 80));
                  setRenaming(null);
                }}
              />
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onOpen(t.id);
                    onClose();
                  }}
                  aria-current={t.id === activeId}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-white/[0.06]"
                >
                  <Check className={cn("size-4 shrink-0 text-[var(--color-noa)]", t.id !== activeId && "opacity-0")} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{t.name}</span>
                    <span className="block truncate text-[11px] text-white/50">
                      {t.messages.at(-1)?.text ?? "Sin mensajes"}
                    </span>
                  </span>
                </button>
                <IconButton size="sm" label={`Renombrar ${t.name}`} icon={<Pencil className="size-3.5" />} onClick={() => setRenaming(t.id)} />
              </>
            )}
          </li>
        ))}
      </ul>
    </StudioDialog>
  );
}
