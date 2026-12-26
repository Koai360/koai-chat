// node --test src/components/studio/noa44.mask.test.mjs   (Node ≥ 24, sin dependencias)
// Zona editable de la máscara: círculo, color contiguo y convenio de transparencia.
import assert from "node:assert/strict";
import { test } from "node:test";
import { circleZone, floodZone, maskPixels, shrinkZone, tintPixels, zoneArea } from "./mask.ts";

/** `#` rojo, `.` azul, ` ` transparente. */
function image(rows) {
  const [w, h] = [rows[0].length, rows.length];
  const data = new Uint8ClampedArray(w * h * 4);
  [...rows.join("")].forEach((c, i) => data.set(c === "#" ? [200, 0, 0, 255] : c === "." ? [0, 0, 200, 255] : [0, 0, 0, 0], i * 4));
  return { w, h, data, zone: new Uint8Array(w * h) };
}
const show = ({ zone, w }) => [...zone].map((v) => (v ? "x" : "-")).join("").match(new RegExp(`.{${w}}`, "g"));

test("el color contiguo no salta a otra figura igual ni en diagonal", () => {
  const img = image(["##.#", "##.#", "..#."]);
  floodZone(img.zone, img.data, img.w, img.h, { x: 0, y: 0, tolerance: 40 });
  assert.deepEqual(show(img), ["xx--", "xx--", "----"]);
});

test("con tolerancia de sobra toma todo lo opaco; un punto sobre transparente no toma nada", () => {
  const img = image(["#. ", "#. "]);
  floodZone(img.zone, img.data, img.w, img.h, { x: 0, y: 0, tolerance: 400 });
  assert.deepEqual(show(img), ["xx-", "xx-"]);
  const none = image(["#. "]);
  floodZone(none.zone, none.data, none.w, none.h, { x: 1, y: 0, tolerance: 400 });
  assert.equal(zoneArea(none.zone), 0);
});

test("el círculo no se sale de la imagen ni pasa de una fila a otra", () => {
  const img = image([".....", ".....", ".....", ".....", "....."]);
  circleZone(img.zone, 5, 5, { x: 0.5, y: 0.5 }, 1);
  assert.deepEqual(show(img), ["-----", "--x--", "-xxx-", "--x--", "-----"]);
  img.zone.fill(0);
  circleZone(img.zone, 5, 5, { x: 1, y: 1 }, 1);
  assert.deepEqual(show(img), ["-----", "-----", "-----", "----x", "---xx"]);
});

test("la vista previa reducida conserva dónde está la zona", () => {
  assert.deepEqual([...shrinkZone(Uint8Array.of(1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1), 4, 4, 2, 2)], [1, 0, 0, 1]);
});

test("transparente = editable; la vista previa pinta exactamente lo mismo", () => {
  const zone = Uint8Array.of(1, 0);
  const out = new Uint8ClampedArray(8);
  maskPixels(zone, out);
  assert.deepEqual([out[3], out[7]], [0, 255]);
  const tint = new Uint8ClampedArray(8);
  tintPixels(zone, tint);
  assert.deepEqual([tint[3] > 0, tint[7]], [true, 0]);
});
