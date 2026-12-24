import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { ArrowLeft, BarChart3, Image as ImageIcon, Images, Plus, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { filterProjects, type StudioProject } from "@/lib/noa44StudioTypes";
import { FIELD, LABEL } from "./fieldStyles";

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
  onBack: () => void;
  onOpenGallery: () => void;
  onOpenConsumption: () => void;
}) {
  const lastView = viewFor(viewKey);
  const [query, setQuery] = useState(lastView.query);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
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
              const cover = p.assets.at(-1);
              return (
                <li key={p.id} className="relative min-w-0">
                  <button type="button" data-project-tile={p.id} onClick={() => onOpen(p.id)} title={p.name} className="group block w-full text-left">
                    <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg-elevated)] group-hover:border-[var(--color-border-strong)] group-focus-visible:border-[var(--color-noa)]">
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
                    className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-black/55 backdrop-blur"
                  >
                    <Star className={cn("size-4", p.pinned ? "fill-[var(--color-noa)] text-[var(--color-noa)]" : "text-white/70")} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
