// node --test src/components/studio/noa44.retire.test.mjs   (Node ≥ 24, sin dependencias)
import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedNow } from "../../lib/sharedClock.ts";
import { addPoint, buildPlan, newProject, newThread, retireGalleryPieces } from "../../lib/noa44StudioTypes.ts";

const piece = (id, sourceId, extra = {}) => ({
  id, sourceId, name: `nombre de ${id}`, src: `https://cdn/${id}.png`, width: 10, height: 10, x: 0, y: 0, ...extra,
});

function sample() {
  const p = newProject("Proyecto", "Cliente", "general", 1);
  p.assets = [piece("a", "g-a"), piece("b", "g-b"), piece("c", undefined)];
  let t = { ...p.threads[0], selection: ["a", "b", "c"], draft: "pon @Imagen 1 sobre @imagen 2 y @Imagen 3; @Imagen 9" };
  t.direction = { ...t.direction, roles: { a: "Logo", b: "Fondo" }, keep: "no tocar @Imagen 2" };
  t = addPoint(t, "a", 0.5, 0.5).thread;
  t = addPoint(t, "b", 0.2, 0.2).thread;
  t.points[0].note = "marca en a";
  t.points[1].note = "como @Imagen 3";
  const sent = "cambia @Imagen 1 · Logo · nombre de a";
  t.messages = [{ id: "m", from: "user", at: 1, text: sent, plan: buildPlan({ ...p, threads: [t] }, t, sent) }];
  p.threads = [t, newThread("Hilo 2")];
  return p;
}
const retired = (entries) => new Map(Object.entries(entries));

test("retira la pieza con referencias, puntos, roles y plan; conserva lo demás", () => {
  const p = sample();
  const before = structuredClone(p);
  const out = retireGalleryPieces(p, retired({ "g-a": 100 }));
  const [t] = out.threads;
  assert.deepEqual(p, before); // puro
  assert.deepEqual(out.assets.map((a) => a.id), ["b", "c"]);
  assert.deepEqual(t.selection, ["b", "c"]);
  assert.deepEqual(t.points.map((x) => x.assetId), ["b"]);
  assert.deepEqual(t.direction.roles, { b: "Fondo" });
  const [m] = t.messages;
  assert.equal(m.text, "cambia @Imagen 1 · Logo · nombre de a");
  assert.deepEqual(m.plan.refs.map((r) => r.id), ["b", "c"]);
  assert.deepEqual(m.plan.points.map((x) => x.id), ["b"]);
  assert.ok(m.plan.instructions.startsWith("cambia @Imagen 1 · Logo · nombre de a\n@Imagen 1 · Logo · [imagen retirada]\n"));
  assert.ok(!m.plan.instructions.includes("marca en a"));
  assert.ok(m.plan.instructions.includes("Punto 2 en @Imagen 2 (20.00%, 20.00%) · como @Imagen 3"));
  assert.equal(out.name, "Proyecto");
  assert.equal(out.updatedAt, before.updatedAt);
  assert.equal(out.threads[1].id, before.threads[1].id);
});

test("lo que falta enviar sigue nombrando a las mismas imágenes", () => {
  const [t] = retireGalleryPieces(sample(), retired({ "g-a": 100 })).threads;
  assert.equal(t.draft, "pon [imagen retirada] sobre @Imagen 1 y @Imagen 2; @Imagen 9");
  assert.equal(t.points[0].note, "como @Imagen 2");
  assert.equal(t.direction.keep, "no tocar @Imagen 1");
});

test("una pieza tomada de un listado posterior a la retirada se queda", () => {
  const p = sample();
  p.assets[0].sourceAt = 101;
  assert.equal(retireGalleryPieces(p, retired({ "g-a": 100 })), p);
  p.assets[0].sourceAt = 100;
  assert.equal(retireGalleryPieces(p, retired({ "g-a": 100 })).assets.length, 2);
});

test("sin piezas alcanzadas, o en un proyecto privado, devuelve el mismo objeto", () => {
  const p = sample();
  assert.equal(retireGalleryPieces(p, retired({ otra: 100 })), p);
  assert.equal(retireGalleryPieces(p, retired({})), p);
  const secret = { ...sample(), zone: "private" };
  assert.equal(retireGalleryPieces(secret, retired({ "g-a": 100 })), secret);
});

test("la marca compartida crece siempre, aunque el reloj se atrase o escriba otra pestaña", (t) => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  t.after(() => delete globalThis.localStorage);
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const first = sharedNow();
  now = 500;
  const second = sharedNow();
  assert.ok(second > first);
  store.set("noa.clock", "5000"); // otra pestaña, con el reloj adelantado
  assert.ok(sharedNow() > 5000);
});
