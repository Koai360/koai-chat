import { tokenOwner } from "@/hooks/useAuth";
import { listImages } from "@/lib/api";
import type { RetiredPieces } from "@/lib/noa44StudioTypes";
import { exclusive, markRetiredPieces, releasePieces, reservedPieces, retiredTokens } from "./studioStore";

/** Se consulta con el turno tomado: ni una página colgada ni una galería enorme lo retienen de más. */
const PAGE_TIMEOUT = 10_000;
const LIST_TIMEOUT = 60_000;

/**
 * El servidor pide «anteriores a esta fecha»: con dos piezas del mismo instante a cada lado del corte
 * se saltaría la segunda. Un milisegundo más tarde, la página siguiente repite el borde.
 */
const afterCursor = (cursor: string) => new Date(Date.parse(cursor) + 1).toISOString().replace("Z", "+00:00");

/** De estas piezas, las que el servidor ya no tiene en la galería general de la cuenta. */
async function missingFromGeneral(ownerKey: string, sourceIds: Iterable<string>): Promise<Set<string>> {
  const missing = new Set(sourceIds);
  const total = AbortSignal.timeout(LIST_TIMEOUT);
  let before: string | undefined;
  do {
    total.throwIfAborted();
    // `listImages` lee el token en el acto: el listado es de la cuenta que se acaba de comprobar.
    if (tokenOwner() !== ownerKey) throw new Error("La sesión es de otra cuenta.");
    const page = await listImages({ limit: 100, before, signal: AbortSignal.timeout(PAGE_TIMEOUT) });
    for (const image of page.items) missing.delete(image.id);
    const next = page.next_cursor ? afterCursor(page.next_cursor) : undefined;
    // Más piezas del mismo instante que las que entran en una página: no se puede afirmar nada.
    if (next && next === before) throw new Error("El listado no avanza.");
    before = next;
  } while (before && missing.size);
  return missing;
}

/** Dentro del turno (`exclusive`): ver `reconcileRetired`. */
async function reconcile(ownerKey: string, answered: RetiredPieces): Promise<string[]> {
  // Con el pedido en curso, lo resuelve la pestaña que lo hizo.
  const doubts = (await reservedPieces(ownerKey)).filter((r) => !r.live);
  if (!doubts.length) return [];
  const missing = await missingFromGeneral(ownerKey, doubts.map((r) => r.id));
  for (const r of doubts) {
    const piece = new Map([[r.id, [r.token]]]);
    if (missing.has(r.id)) markRetiredPieces(ownerKey, piece);
    else if (answered.get(r.id)?.includes(r.token)) releasePieces(ownerKey, piece);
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
 * `answered`: reservas cuyo pedido ya terminó con un error del servidor.
 */
export async function reconcileRetired(ownerKey: string, answered: RetiredPieces = new Map()): Promise<string[]> {
  if (!(await reservedPieces(ownerKey)).length) return [];
  return exclusive(ownerKey, () => reconcile(ownerKey, answered));
}

/**
 * Antes de abrir una copia JSON: de sus piezas de la galería, cuáles ya no están en la galería general
 * (o se están retirando) y qué marcas conocía este navegador de las demás. En el mismo turno que
 * `importPiece`, y `place` guarda antes de soltarlo. Falla si no se pudo comprobar.
 */
export function importCopy(
  ownerKey: string,
  sourceIds: string[],
  place: (missing: ReadonlySet<string>, cleared: ReadonlyMap<string, string[]>) => Promise<unknown>,
): Promise<void> {
  return exclusive(ownerKey, async () => {
    const wanted = new Set(sourceIds);
    const doubts = (await reservedPieces(ownerKey)).filter((r) => wanted.has(r.id));
    if (doubts.some((r) => !r.live)) await reconcile(ownerKey, new Map());
    const cleared = new Map<string, string[]>();
    for (const id of wanted) cleared.set(id, (await retiredTokens(ownerKey, id)).tokens);
    const missing = await missingFromGeneral(ownerKey, wanted);
    for (const r of doubts) if (r.live) missing.add(r.id);
    await place(missing, cleared);
  });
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
    if (doubts.length) await reconcile(ownerKey, new Map());
    // Se retiró alguna vez, o este navegador no guarda nada: solo vale si el servidor dice que está.
    // Las marcas se leen ANTES de preguntar; una posterior la retira igual.
    const { tokens, complete } = await retiredTokens(ownerKey, sourceId);
    if ((tokens.length || !complete) && (await missingFromGeneral(ownerKey, [sourceId])).size) return false;
    await place(tokens);
    return true;
  });
}
