const KEY = "noa.clock";
let last = 0;

/**
 * Marca de orden compartida por las pestañas: siempre mayor que las anteriores, aunque el reloj del
 * equipo se atrase. Sirve para saber si un listado se pidió antes o después de una retirada.
 */
export function sharedNow(): number {
  let stored = 0;
  try {
    stored = Number(localStorage.getItem(KEY)) || 0;
  } catch {
    // Sin localStorage vale solo para esta pestaña.
  }
  last = Math.max(Date.now(), last + 1, stored + 1);
  try {
    localStorage.setItem(KEY, String(last));
  } catch {
    // Ídem.
  }
  return last;
}
