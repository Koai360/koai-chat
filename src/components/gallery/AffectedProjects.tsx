import { projectNames } from "./imageMeta";
import type { GalleryImage } from "./types";

/** Nombres de los lienzos que usan las piezas; `null` mientras se comprueba. */
export type ProjectLookup = string[] | "unknown" | null;

/** Aviso previo: qué proyectos del lienzo pierden estas imágenes y qué se conserva. */
export function AffectedProjects({
  images,
  lookup,
  changed,
  onRetry,
}: {
  images: GalleryImage[];
  lookup: ProjectLookup;
  /** La lista cambió después de mostrarla: hay que volver a confirmar. */
  changed: boolean;
  onRetry: () => void;
}) {
  if (lookup === null) return <p role="status">Comprobando si algún lienzo usa estas imágenes…</p>;
  if (lookup === "unknown")
    return (
      <div role="alert" className="space-y-2 text-[var(--color-warning)]">
        <p>
          No se pudo comprobar qué lienzos usan estas imágenes. Cerrá otras pestañas de NOA o recargá si sigue pasando.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="h-11 px-4 rounded-full bg-[var(--color-hi)] hover:bg-[var(--color-border-strong)] text-white text-[14px] font-medium"
        >
          Reintentar
        </button>
      </div>
    );
  const names = [...new Set([...images.flatMap(projectNames), ...lookup])];
  return (
    <>
      {changed && (
        <p role="alert" className="text-[var(--color-warning)]">
          La lista de proyectos cambió mientras confirmabas. Revisala y volvé a confirmar.
        </p>
      )}
      {names.length > 0 && (
        <>
          <p className="text-[var(--color-warning)]">Proyectos afectados: {names.map((name) => `«${name}»`).join(", ")}.</p>
          <p>
            Se retiran de esos lienzos junto con sus puntos y referencias. Los proyectos conservan su nombre, las demás
            imágenes y los mensajes de los hilos.
          </p>
        </>
      )}
    </>
  );
}
