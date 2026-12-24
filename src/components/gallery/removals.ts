import type { GalleryImage } from "./types";

export type GalleryView = "all" | "private";

/**
 * Traslados y borrados confirmados por el servidor. Vive en el módulo porque quien
 * confirma puede ser una Galería ya desmontada y quien tiene que enterarse es la
 * que está en pantalla, quizá con una carga pedida antes de la confirmación.
 */
type Listener = (owner: string, from: GalleryView, ids: ReadonlySet<string>) => void;

const confirmedAt = new Map<string, number>();
const listeners = new Set<Listener>();
let confirmations = 0;

const key = (owner: string, from: GalleryView, id: string) => `${owner}\n${from}\n${id}`;

export const currentOwner = () => localStorage.getItem("noa.user") ?? "";

/** Se toma antes de pedir una carga: lo confirmado después no está en su respuesta. */
export const loadMark = () => confirmations;

export function confirmRemoval(owner: string, from: GalleryView, ids: string[]) {
  confirmations++;
  for (const id of ids) confirmedAt.set(key(owner, from, id), confirmations);
  const gone = new Set(ids);
  listeners.forEach((listener) => listener(owner, from, gone));
}

/**
 * Saca de una respuesta lo que se confirmó después de pedirla. Una carga pedida
 * después de la confirmación no se filtra: ahí manda el servidor.
 */
export function stillPresent(
  owner: string,
  from: GalleryView,
  list: GalleryImage[],
  since: number,
) {
  return list.filter((i) => (confirmedAt.get(key(owner, from, i.id)) ?? 0) <= since);
}

export function onRemoval(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
