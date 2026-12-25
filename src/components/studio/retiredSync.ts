import { getAuthToken, listImages } from "@/lib/api";
import { exclusive, markRetiredPieces, releaseReserved, reservedPieces, retiredTokens } from "./studioStore";

/** Un pedido más nuevo puede seguir en curso en otra pestaña: su pieza no entra al lienzo. */
const IN_FLIGHT = 5 * 60_000;
/** Sin respuesta, la duda se conserva y se vuelve a conciliar hasta que ya no pueda aplicarse. */
const GIVE_UP = 24 * 60 * 60_000;

/**
 * De quién es el token con el que saldría AHORA un pedido. No sirve `noa.user`: se guarda aparte y
 * podría no coincidir.
 */
function tokenOwner(): string | undefined {
  try {
    const payload = getAuthToken()!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(payload)) as { sub?: string }).sub;
  } catch {
    return undefined;
  }
}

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

/**
 * Traslados y borrados de los que no se supo el resultado (se cerró la pestaña o se cortó la
 * respuesta): lo confirma o lo descarta la galería general del servidor. Lo que ya no está ahí queda
 * marcado como retirado; lo que sigue ahí se queda. Devuelve los ids retirados: a quien llama le
 * toca limpiarlos del disco. Sin conexión, falla y espera a la próxima vez.
 *
 * `answered`: marcas cuyo pedido ya terminó con un error del servidor.
 */
export async function reconcileRetired(ownerKey: string, answered: ReadonlySet<string> = new Set()): Promise<string[]> {
  const reserved = reservedPieces(ownerKey);
  if (!reserved.length) return [];
  const missing = await missingFromGeneral(ownerKey, reserved.map((r) => r.id));
  for (const r of reserved) {
    if (missing.has(r.id)) markRetiredPieces(ownerKey, new Map([[r.id, [r.token]]]));
    else if (answered.has(r.token) || Date.now() - r.at > GIVE_UP) releaseReserved(ownerKey, r.id, r.token);
  }
  return [...missing];
}

/**
 * Trae una pieza de la galería general al lienzo. Va en la misma cola que los traslados y borrados
 * de todas las pestañas, y `place` guarda antes de soltarla: quien la retira después ya ve el
 * proyecto. Devuelve `false` si se está retirando o ya no está en la galería general.
 */
export function importPiece(
  ownerKey: string,
  sourceId: string,
  place: (cleared: string[]) => Promise<unknown>,
): Promise<boolean> {
  return exclusive(ownerKey, async () => {
    const reserved = () => reservedPieces(ownerKey).filter((r) => r.id === sourceId);
    if (reserved().length) {
      await reconcileRetired(ownerKey);
      if (reserved().some((r) => Date.now() - r.at < IN_FLIGHT)) return false;
    }
    // Se retiró alguna vez, o no se pudo saber: solo vale si el servidor dice que está. Las marcas
    // se leen ANTES de preguntar; una posterior la retira igual.
    const cleared = await retiredTokens(ownerKey, sourceId);
    if (cleared?.length !== 0 && (await missingFromGeneral(ownerKey, [sourceId])).size) return false;
    await place(cleared ?? []);
    return true;
  });
}
