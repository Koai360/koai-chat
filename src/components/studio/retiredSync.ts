import { tokenOwner } from "@/hooks/useAuth";
import { listImages } from "@/lib/api";
import { exclusive, markRetiredPieces, releasePieces, reservedPieces, retiredTokens } from "./studioStore";

/** De estas piezas, las que el servidor ya no tiene en la galería general de la cuenta. */
async function missingFromGeneral(ownerKey: string, sourceIds: Iterable<string>): Promise<Set<string>> {
  const missing = new Set(sourceIds);
  let before: string | undefined;
  do {
    // `listImages` lee el token en el acto: el listado es de la cuenta que se acaba de comprobar.
    if (tokenOwner() !== ownerKey) throw new Error("La sesión es de otra cuenta.");
    const page = await listImages({ limit: 100, before });
    for (const image of page.items) missing.delete(image.id);
    before = page.next_cursor || undefined;
  } while (before && missing.size);
  return missing;
}

/** Dentro del turno (`exclusive`): ver `reconcileRetired`. */
async function reconcile(ownerKey: string, answered: ReadonlySet<string>): Promise<string[]> {
  // Con el pedido en curso, lo resuelve la pestaña que lo hizo.
  const doubts = (await reservedPieces(ownerKey)).filter((r) => !r.live);
  if (!doubts.length) return [];
  const missing = await missingFromGeneral(ownerKey, doubts.map((r) => r.id));
  for (const r of doubts) {
    const piece = new Map([[r.id, [r.token]]]);
    if (missing.has(r.id)) markRetiredPieces(ownerKey, piece);
    else if (answered.has(r.token)) releasePieces(ownerKey, piece);
  }
  return [...missing];
}

/**
 * Traslados y borrados de los que no se supo el resultado (se cerró la pestaña o se cortó la
 * respuesta): lo confirma o lo descarta la galería general del servidor. Lo que ya no está ahí queda
 * marcado como retirado; lo que sigue ahí se queda, y la duda también: si más tarde sale de ahí, se
 * retira. Devuelve los ids retirados: a quien llama le toca limpiarlos del disco. Sin conexión,
 * falla y espera a la próxima vez.
 *
 * En el mismo turno que las importaciones: un listado atrasado no alcanza a una pieza que volvió a
 * General y entró al lienzo después.
 *
 * `answered`: marcas cuyo pedido ya terminó con un error del servidor.
 */
export async function reconcileRetired(ownerKey: string, answered: ReadonlySet<string> = new Set()): Promise<string[]> {
  if (!(await reservedPieces(ownerKey)).length) return [];
  return exclusive(ownerKey, () => reconcile(ownerKey, answered));
}

/**
 * Trae una pieza de la galería general al lienzo. Va en la misma cola que los traslados y borrados
 * de todas las pestañas, y `place` guarda antes de soltarla: quien la retira después ya ve el
 * proyecto. Devuelve `false` si se está retirando o ya no está en la galería general; falla si no se
 * pudo comprobar.
 */
export function importPiece(
  ownerKey: string,
  sourceId: string,
  place: (cleared: string[]) => Promise<unknown>,
): Promise<boolean> {
  return exclusive(ownerKey, async () => {
    const doubts = (await reservedPieces(ownerKey)).filter((r) => r.id === sourceId);
    if (doubts.some((r) => r.live)) return false;
    if (doubts.length) await reconcile(ownerKey, new Set());
    // Se retiró alguna vez, o este navegador no guarda nada: solo vale si el servidor dice que está.
    // Las marcas se leen ANTES de preguntar; una posterior la retira igual.
    const cleared = await retiredTokens(ownerKey, sourceId);
    if (cleared?.length !== 0 && (await missingFromGeneral(ownerKey, [sourceId])).size) return false;
    await place(cleared ?? []);
    return true;
  });
}
