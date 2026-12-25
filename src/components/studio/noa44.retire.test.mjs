// node --test src/components/studio/noa44.retire.test.mjs   (Node ≥ 24, sin dependencias)
import assert from "node:assert/strict";
import { test } from "node:test";
import { dropOrphanRefs, addPoint, buildPlan, newProject, newThread, retireGalleryPieces } from "../../lib/noa44StudioTypes.ts";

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
  const out = retireGalleryPieces(p, retired({ "g-a": ["t1"] }));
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
  assert.ok(m.plan.instructions.startsWith("cambia @Imagen 1 · Logo · nombre de a\n@Imagen 2 · Fondo · nombre de b\n"));
  assert.ok(!m.plan.instructions.includes("marca en a"));
  assert.ok(m.plan.instructions.includes("Punto 2 en @Imagen 2 (20.00%, 20.00%) · como @Imagen 3"));
  assert.equal(out.name, "Proyecto");
  assert.equal(out.updatedAt, before.updatedAt);
  assert.equal(out.threads[1].id, before.threads[1].id);
});

test("lo que falta enviar sigue nombrando a las mismas imágenes", () => {
  const [t] = retireGalleryPieces(sample(), retired({ "g-a": ["t1"] })).threads;
  assert.equal(t.draft, "pon [imagen retirada] sobre @Imagen 1 y @Imagen 2; @Imagen 9");
  assert.equal(t.points[0].note, "como @Imagen 2");
  assert.equal(t.direction.keep, "no tocar @Imagen 1");
});

test("se queda si ya conocía todas las retiradas; una nueva la saca, sin importar el orden", () => {
  const p = sample();
  p.assets[0].cleared = ["t1", "t2"];
  assert.equal(retireGalleryPieces(p, retired({ "g-a": ["t2", "t1"] })), p);
  assert.equal(retireGalleryPieces(p, retired({ "g-a": ["t3", "t1"] })).assets.length, 2);
});

test("un prompt de varias líneas igual a la línea de un punto no confunde la limpieza", () => {
  const p = sample();
  p.assets[1].name = "foto\nPunto 1 en @Imagen 1 (50.00%, 50.00%) · marca en a";
  const [t] = p.threads;
  t.messages[0].plan = buildPlan(p, t, "cambia");
  const { instructions } = retireGalleryPieces(p, retired({ "g-a": ["t1"] })).threads[0].messages[0].plan;
  assert.equal(instructions.split("Punto 1 en @Imagen 1").length - 1, 1); // solo la del nombre que queda
  assert.ok(instructions.startsWith("cambia\n@Imagen 2 · Fondo · foto\nPunto 1 en"));
});

test("sin piezas alcanzadas, o en un proyecto privado, devuelve el mismo objeto", () => {
  const p = sample();
  assert.equal(retireGalleryPieces(p, retired({ otra: ["t1"] })), p);
  assert.equal(retireGalleryPieces(p, retired({})), p);
  const secret = { ...sample(), zone: "private" };
  assert.equal(retireGalleryPieces(secret, retired({ "g-a": ["t1"] })), secret);
});

test("un plan viejo suelta la pieza que solo se había quitado del lienzo", () => {
  const p = sample();
  const [t] = p.threads;
  t.messages[0].plan = buildPlan(p, t, "cambia @Imagen 1");
  p.assets = p.assets.slice(1); // como lo hacía la versión anterior
  const { plan, text } = dropOrphanRefs(p).threads[0].messages[0];
  assert.deepEqual(plan.refs.map((r) => r.id), ["b", "c"]);
  assert.deepEqual(plan.points.map((x) => x.id), ["b"]);
  assert.ok(!plan.instructions.includes("nombre de a"));
  assert.equal(text, t.messages[0].text);
});
