import { listImages } from "@/lib/api";
import { cleanRetiredPieces, markRetiredPieces, releasePieces, reservedPieces } from "./studioStore";

/** Un pedido más nuevo puede seguir en curso en otra pestaña: su reserva no se suelta. */
const IN_FLIGHT = 60_000;

const signedInAs = (ownerKey: string) => {
  try {
    return (JSON.parse(localStorage.getItem("noa.user") ?? "null") as { id?: string } | null)?.id === ownerKey;
  } catch {
    return false;
  }
};

/**
 * Traslados y borrados de los que no se supo el resultado (se cerró la pestaña o se cortó la
 * respuesta): manda la galería general del servidor. Lo que ya no está ahí se retira de los
 * lienzos; lo que sigue ahí se queda. Devuelve los ids retirados. Sin conexión, falla y espera a
 * la próxima vez.
 */
export async function reconcileRetired(ownerKey: string): Promise<string[]> {
  const reserved = reservedPieces(ownerKey);
  if (!reserved.size) return [];
  const missing = new Set(reserved.keys());
  let before: string | undefined;
  do {
    const page = await listImages({ limit: 100, before });
    // Otra pestaña cambió de cuenta: este listado no dice nada de las piezas de esta.
    if (!signedInAs(ownerKey)) return [];
    for (const image of page.items) missing.delete(image.id);
    before = page.next_cursor || undefined;
  } while (before && missing.size);

  const settled = [...reserved].filter(([id, at]) => !missing.has(id) && Date.now() - at > IN_FLIGHT);
  releasePieces(ownerKey, settled.map(([id]) => id));
  if (!missing.size) return [];
  markRetiredPieces(ownerKey, [...missing]);
  await cleanRetiredPieces(ownerKey);
  return [...missing];
}
