import { projectNames } from "./imageMeta";
import type { GalleryImage } from "./types";

/** Nombres de los lienzos que usan las piezas; `null` mientras se comprueba. */
export type ProjectLookup = string[] | "unknown" | null;

/** Aviso previo: qué proyectos del lienzo pierden estas imágenes y qué se conserva. */
export function AffectedProjects({ images, lookup }: { images: GalleryImage[]; lookup: ProjectLookup }) {
  if (lookup === null) return <p role="status">Comprobando si algún lienzo usa estas imágenes…</p>;
  const names = [...new Set([...images.flatMap(projectNames), ...(lookup === "unknown" ? [] : lookup)])];
  return (
    <>
      {lookup === "unknown" && (
        <p role="alert" className="text-amber-300">
          No se pudo comprobar qué lienzos usan estas imágenes. Si alguno las tiene, también se retiran de ahí.
        </p>
      )}
      {names.length > 0 && (
        <>
          <p className="text-amber-300">Proyectos afectados: {names.map((name) => `«${name}»`).join(", ")}.</p>
          <p>
            Se retiran de esos lienzos junto con sus puntos y referencias. Los proyectos conservan su nombre, las demás
            imágenes y los mensajes de los hilos.
          </p>
        </>
      )}
    </>
  );
}
