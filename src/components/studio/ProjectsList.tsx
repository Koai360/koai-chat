import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { ArrowLeft, Folder, Image as ImageIcon, MoreHorizontal, Plus, Search, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dropdown, DropdownItem } from "@/components/ui/Dropdown";
import { Skeleton } from "@/components/ui/Skeleton";
import { coverOf, filterProjects, type StudioProject } from "@/lib/noa44StudioTypes";
import { StudioDialog } from "./StudioDialog";
import "@/components/gallery/artPage.css";

type Order = "recent" | "pinned" | "name";

interface ShelfView {
  query: string;
  order: Order;
  scroll: number;
}

/** Búsqueda, orden y posición de la visita: se recuperan al volver (solo en memoria de la sesión). */
const views = new Map<string, ShelfView>();

function viewFor(key: string) {
  let view = views.get(key);
  if (!view) views.set(key, (view = { query: "", order: "recent", scroll: 0 }));
  return view;
}

const keepView = (key: string, patch: Partial<ShelfView>) => Object.assign(viewFor(key), patch);

/** La búsqueda ya viene con los fijados arriba y lo último primero. */
function arrange(projects: StudioProject[], order: Order): StudioProject[] {
  if (order === "pinned") return projects.filter((p) => p.pinned);
  if (order === "name") return [...projects].sort((a, b) => a.name.localeCompare(b.name, "es"));
  return projects;
}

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
  const [order, setOrder] = useState(lastView.order);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [importing, setImporting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Si otra pestaña lo borra o se retira con el modal abierto, se cierra solo.
  const deleting = projects.find((p) => p.id === deletingId);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const visible = arrange(filterProjects(projects, query), order);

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
      className="art-page"
      data-page="library"
    >
      <header className="art-header">
        <div className="art-bar">
          <button type="button" className="art-back" aria-label="Volver" title="Volver" onClick={onBack}>
            <ArrowLeft aria-hidden />
          </button>
          <h1 className="display">Creación de imágenes</h1>
          <div className="art-tools">
            <button type="button" className="art-pill" aria-label="Galería" title="Ir a Galería" onClick={onOpenGallery}>
              <ImageIcon aria-hidden />
              <span>Galería</span>
            </button>
          </div>
        </div>
      </header>

      <div className="art-content">
        <div className="art-sub">
          <h2>Proyectos recientes</h2>
          <button
            type="button"
            className="art-pill art-lime"
            aria-expanded={creating}
            data-new-project
            onClick={() => setCreating((v) => !v)}
            disabled={!ready}
          >
            <Plus aria-hidden />
            Nuevo proyecto
          </button>
        </div>

        {creating && (
          <form onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setCreating(false)} className="art-form">
            <label>
              Nombre
              <input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Cliente
              <input maxLength={100} value={client} onChange={(e) => setClient(e.target.value)} />
            </label>
            <div>
              <button type="button" className="art-pill" onClick={() => setCreating(false)}>
                Cancelar
              </button>
              <button type="submit" className="art-pill art-lime">
                Abrir lienzo
              </button>
            </div>
          </form>
        )}

        <div className="art-search">
          <label className="art-query">
            <Search aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                keepView(viewKey, { query: e.target.value });
              }}
              placeholder="Buscar proyecto o mensaje"
              aria-label="Buscar proyectos"
            />
          </label>
          <div className="art-order">
            <select
              value={order}
              onChange={(e) => {
                const next = e.target.value as Order;
                setOrder(next);
                keepView(viewKey, { order: next });
              }}
              aria-label="Orden"
            >
              <option value="recent">Recientes</option>
              <option value="pinned">Fijados</option>
              <option value="name">Nombre</option>
            </select>
          </div>
        </div>

        {!ready ? (
          <div className="art-shelf">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="aspect-square w-full rounded-[16px]" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <p className="py-10 text-center text-[14px] text-[#a5a5ae]">
            {query
              ? "No hay proyectos con esa búsqueda."
              : projects.length
                ? "Todavía no fijaste ningún proyecto: toca la estrella de una tarjeta."
                : "Tu primer proyecto aparecerá aquí. Crea uno para empezar."}
          </p>
        ) : (
          <ul className="art-shelf">
            {visible.map((p) => {
              const cover = coverOf(p);
              return (
                <li key={p.id} className="art-project">
                  <button type="button" data-project-tile={p.id} onClick={() => onOpen(p.id)} title={p.name}>
                    <span className="art-cover">
                      {cover ? <img src={cover.src} alt="" loading="lazy" decoding="async" /> : <ImageIcon className="size-7" aria-hidden />}
                    </span>
                    <strong>{p.name}</strong>
                    {(p.client || p.zone === "private") && (
                      <small>{p.zone === "private" ? "Privado · se descarta al salir" : p.client}</small>
                    )}
                  </button>
                  <button
                    type="button"
                    className="art-round art-pin"
                    onClick={() => onTogglePin(p.id)}
                    aria-pressed={p.pinned}
                    aria-label={`${p.pinned ? "Desfijar" : "Fijar arriba"} · ${p.name}`}
                    title={p.pinned ? "Desfijar" : "Fijar arriba"}
                  >
                    <Star aria-hidden />
                  </button>
                  <Dropdown
                    trigger={
                      <button type="button" className="art-more" aria-label={`Opciones · ${p.name}`} title="Opciones">
                        <MoreHorizontal aria-hidden />
                      </button>
                    }
                  >
                    <DropdownItem icon={<Star className="size-4" />} onClick={() => onTogglePin(p.id)}>
                      {p.pinned ? "Desfijar" : "Fijar arriba"}
                    </DropdownItem>
                    <DropdownItem icon={<Trash2 className="size-4" />} variant="danger" onClick={() => setDeletingId(p.id)}>
                      Borrar proyecto
                    </DropdownItem>
                  </Dropdown>
                </li>
              );
            })}
          </ul>
        )}

        <footer className="art-foot">
          <small>
            Guardado local en este navegador.{" "}
            <button type="button" className="art-link" aria-label="Consumo" onClick={onOpenConsumption}>
              Ver consumo
            </button>
          </small>
          <button
            type="button"
            className="art-pill art-soft"
            title="Abrir una copia guardada en JSON"
            disabled={!ready || importing}
            onClick={() => fileInput.current?.click()}
          >
            <Folder aria-hidden />
            {importing ? "Abriendo…" : "Abrir copia"}
          </button>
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
        </footer>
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
