import { listImages } from "@/lib/api";
import {
  cleanRetiredPieces,
  exclusive,
  markRetiredPieces,
  releasePieces,
  reservedPieces,
  retiredTokens,
} from "./studioStore";

/** Un pedido más nuevo puede seguir en curso en otra pestaña: su reserva no se suelta. */
const IN_FLIGHT = 60_000;

const signedInAs = (ownerKey: string) => {
  try {
    return (JSON.parse(localStorage.getItem("noa.user") ?? "null") as { id?: string } | null)?.id === ownerKey;
  } catch {
    return false;
  }
};

/** De estas piezas, las que el servidor ya no tiene en la galería general de la cuenta. */
async function missingFromGeneral(ownerKey: string, sourceIds: Iterable<string>): Promise<Set<string>> {
  const missing = new Set(sourceIds);
  let before: string | undefined;
  do {
    const page = await listImages({ limit: 100, before });
    if (!signedInAs(ownerKey)) throw new Error("Otra pestaña cambió de cuenta.");
    for (const image of page.items) missing.delete(image.id);
    before = page.next_cursor || undefined;
  } while (before && missing.size);
  return missing;
}

/**
 * Traslados y borrados de los que no se supo el resultado (se cerró la pestaña o se cortó la
 * respuesta): lo confirma o lo descarta la galería general del servidor. Lo que ya no está ahí se
 * retira de los lienzos; lo que sigue ahí se queda. Devuelve los ids retirados. Sin conexión,
 * falla y espera a la próxima vez.
 *
 * `answered`: marcas cuyo pedido ya terminó con un error del servidor.
 */
export async function reconcileRetired(ownerKey: string, answered: ReadonlySet<string> = new Set()): Promise<string[]> {
  const reserved = reservedPieces(ownerKey);
  if (!reserved.length) return [];
  const missing = await missingFromGeneral(ownerKey, reserved.map((r) => r.id));
  for (const r of reserved) {
    const piece = new Map([[r.id, [r.token]]]);
    if (missing.has(r.id)) markRetiredPieces(ownerKey, piece);
    else if (answered.has(r.token) || Date.now() - r.at > IN_FLIGHT) releasePieces(ownerKey, piece);
  }
  if (missing.size) await cleanRetiredPieces(ownerKey);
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
    const reserved = () => reservedPieces(ownerKey).some((r) => r.id === sourceId);
    if (reserved()) {
      await reconcileRetired(ownerKey);
      if (reserved()) return false;
    }
    // Se retiró alguna vez: solo vale si el servidor dice que volvió. Las marcas se leen ANTES de
    // preguntar; una posterior la retira igual.
    const cleared = await retiredTokens(ownerKey, sourceId);
    if (cleared.length && (await missingFromGeneral(ownerKey, [sourceId])).size) return false;
    await place(cleared);
    return true;
  });
}
