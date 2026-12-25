import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { ArrowLeft, BarChart3, FileUp, Image as ImageIcon, Images, Plus, Search, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { coverOf, filterProjects, type StudioProject } from "@/lib/noa44StudioTypes";
import { FIELD, LABEL } from "./fieldStyles";
import { StudioDialog } from "./StudioDialog";

/** Búsqueda y posición de la visita: se recuperan al volver (solo en memoria de la sesión). */
const views = new Map<string, { query: string; scroll: number }>();

function viewFor(key: string) {
  let view = views.get(key);
  if (!view) views.set(key, (view = { query: "", scroll: 0 }));
  return view;
}

const keepView = (key: string, patch: Partial<{ query: string; scroll: number }>) => Object.assign(viewFor(key), patch);

export function ProjectsList({
  viewKey,
  projects,
  ready,
  onOpen,
  onTogglePin,
  onCreate,
  onImport,
  onDelete,
  onBack,
  onOpenGallery,
  onOpenConsumption,
}: {
  /** Cuenta: la búsqueda de una no aparece en otra. */
  viewKey: string;
  projects: StudioProject[];
  ready: boolean;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
  onCreate: (name: string, client: string) => void;
  /** Abre una copia JSON como proyecto nuevo. Falla con el motivo. */
  onImport: (file: File) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onBack: () => void;
  onOpenGallery: () => void;
  onOpenConsumption: () => void;
}) {
  const lastView = viewFor(viewKey);
  const [query, setQuery] = useState(lastView.query);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [importing, setImporting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Si otra pestaña lo borra o se retira con el modal abierto, se cierra solo.
  const deleting = projects.find((p) => p.id === deletingId);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const visible = filterProjects(projects, query);

  useLayoutEffect(() => {
    if (ready && scroller.current) scroller.current.scrollTop = lastView.scroll;
  }, [ready, lastView]);

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreate(name, client);
    setCreating(false);
    setName("");
    setClient("");
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      await onImport(file);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo importar la copia.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      ref={scroller}
      onScroll={(e) => keepView(viewKey, { scroll: e.currentTarget.scrollTop })}
      className="h-full overflow-y-auto overscroll-contain"
    >
      <div className="mx-auto w-full max-w-[1180px] px-3 sm:px-6 py-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          <IconButton label="Volver" icon={<ArrowLeft className="size-5" />} onClick={onBack} />
          <h1 className="flex-1 min-w-0 truncate font-[family-name:var(--font-display)] text-xl font-semibold">
            Creación de imágenes
          </h1>
          <IconButton label="Consumo" icon={<BarChart3 className="size-5" />} onClick={onOpenConsumption} />
          <IconButton label="Ir a Galería" icon={<Images className="size-5" />} onClick={onOpenGallery} />
        </div>

        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-white/40" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                keepView(viewKey, { query: e.target.value });
              }}
              placeholder="Buscar proyecto, hilo o mensaje"
              aria-label="Buscar proyectos"
              className={cn(FIELD, "pl-9")}
            />
          </label>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button
              variant="primary"
              size="md"
              type="button"
              aria-expanded={creating}
              data-new-project
              leadingIcon={<Plus className="size-4" />}
              onClick={() => setCreating((v) => !v)}
              disabled={!ready}
            >
              Nuevo proyecto
            </Button>
            <Button
              type="button"
              leadingIcon={<FileUp className="size-4" />}
              loading={importing}
              disabled={!ready}
              onClick={() => fileInput.current?.click()}
            >
              Importar copia
            </Button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void importFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {creating && (
          <form
            onSubmit={submit}
            onKeyDown={(e) => e.key === "Escape" && setCreating(false)}
            className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end rounded-[16px] border border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] p-4"
          >
            <label className={LABEL}>
              Nombre
              <input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={FIELD} />
            </label>
            <label className={LABEL}>
              Cliente
              <input maxLength={100} value={client} onChange={(e) => setClient(e.target.value)} className={FIELD} />
            </label>
            <Button type="submit" variant="primary">
              Abrir lienzo
            </Button>
          </form>
        )}

        {!ready ? (
          <div className="mt-4 grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-square w-full rounded-[12px]" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <p className="mt-10 text-center text-sm text-white/55">
            {query
              ? "No hay proyectos con esa búsqueda."
              : "Tu primer proyecto aparecerá aquí. Crea uno para empezar."}
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-4">
            {visible.map((p) => {
              const cover = coverOf(p);
              return (
                <li key={p.id} className="group/card relative min-w-0">
                  <button type="button" data-project-tile={p.id} onClick={() => onOpen(p.id)} title={p.name} className="group block w-full text-left">
                    <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-[var(--color-border-hi)] bg-[#060607] transition-colors group-hover:border-[var(--color-border-strong)] group-focus-visible:border-[var(--color-noa)]">
                      {cover ? (
                        <img src={cover.src} alt="" loading="lazy" decoding="async" className="size-full object-contain" />
                      ) : (
                        <ImageIcon className="size-6 text-white/30" />
                      )}
                    </span>
                    <span className="mt-1.5 block truncate text-[13px] text-white/90">{p.name}</span>
                    {(p.client || p.zone === "private") && (
                      <span className="block truncate text-[11px] text-white/50">
                        {p.zone === "private" ? "Privado · se descarta al salir" : p.client}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onTogglePin(p.id)}
                    aria-pressed={p.pinned}
                    aria-label={`${p.pinned ? "Desfijar" : "Fijar arriba"} · ${p.name}`}
                    className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/55 backdrop-blur max-md:size-10"
                  >
                    <Star className={cn("size-4", p.pinned ? "fill-[var(--color-noa)] text-[var(--color-noa)]" : "text-white/70")} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingId(p.id)}
                    aria-label={`Borrar proyecto · ${p.name}`}
                    className="absolute left-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/55 text-white/70 backdrop-blur transition-opacity hover:text-[var(--color-danger)] focus-visible:opacity-100 group-hover/card:opacity-100 max-md:size-10 pointer-fine:opacity-0"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {deleting && <DeleteDialog key={deleting.id} project={deleting} onDelete={onDelete} onClose={() => setDeletingId(null)} />}
    </div>
  );
}

function DeleteDialog({
  project,
  onDelete,
  onClose,
}: {
  project: StudioProject;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const remove = async () => {
    setBusy(true);
    setError(false);
    try {
      await onDelete(project.id);
      toast.success("Proyecto borrado");
      onClose();
    } catch (err) {
      console.warn("[Studio] delete failed", err);
      setError(true);
      setBusy(false);
    }
  };
  return (
    <StudioDialog
      title="Borrar proyecto"
      onClose={onClose}
      footer={
        <>
          <Button type="button" autoFocus onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="button" variant="danger" loading={busy} onClick={() => void remove()}>
            Borrar para siempre
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-white/80">
        <p>
          Se borra <strong className="text-white">{project.name}</strong> de este navegador, con{" "}
          {count(project.assets.length, "pieza", "piezas")} y {count(project.threads.length, "hilo", "hilos")}. No se puede deshacer.
        </p>
        <p className="text-white/55">Las imágenes de la Galería y el registro de consumo se conservan.</p>
        {project.threads.some((t) => t.pending) && (
          <p role="alert" className="text-[var(--color-warning)]">
            Tiene un envío sin confirmar: revisa el consumo antes de borrarlo.
          </p>
        )}
        {error && (
          <p role="alert" className="text-[var(--color-danger)]">
            No se pudo confirmar el borrado. Si el navegador lo termina, el proyecto saldrá solo de la lista; si sigue aquí, inténtalo de nuevo.
          </p>
        )}
      </div>
    </StudioDialog>
  );
}
