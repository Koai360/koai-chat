// node --test src/components/studio/noa44.board.test.mjs   (Node ≥ 24, sin dependencias)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activePage, addPoint, buildPlan, coverOf, isRetired, newProject, pageAssets, pagesOf, projectToJson, removeAsset,
  retireGalleryPieces, updateThread,
} from "../../lib/noa44StudioTypes.ts";
import {
  addNote, addPage, addVersion, alignRow, arrangeGrid, boxOf, creditsOf, drawNote, duplicatePieces, editNote, familyOf, moveBy,
  overlaps, placeBoxes, referencesFor, removePage, removePieces, resizeBox, shiftLayer, stackPieces, strokePath, withReferences,
} from "./board.ts";
import { EMPTY_HISTORY, applyStep, boardStep, forgetPieces, pushStep, redoStep, undoStep } from "./boardHistory.ts";
import { exportProblem, parseProject } from "./projectFile.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const piece = (id, extra = {}) => ({ id, name: id, src: PNG, width: 400, height: 300, x: 0, y: 0, ...extra });
function sample(...assets) {
  const p = newProject("Proyecto", "Cliente", "general", 1);
  return { ...p, assets };
}
const three = () => sample(piece("a", { sourceId: "g-a" }), piece("b", { x: 400, sourceId: "g-b" }), piece("c", { x: 800 }));
const ids = (list) => list.map((a) => a.id);
const byId = (p, id) => p.assets.find((a) => a.id === id);

/** Aplica un cambio y anota el paso, como hace el lienzo. */
function board(project) {
  const s = { p: project, h: EMPTY_HISTORY };
  s.do = (change) => {
    const next = change(s.p);
    const step = boardStep(s.p, next);
    s.p = next;
    if (step) s.h = pushStep(s.h, step);
  };
  s.undo = () => {
    const was = s.p;
    s.p = applyStep(s.p, s.h.undo.at(-1), "before");
    s.h = undoStep(s.h, boardStep(s.p, was));
  };
  s.redo = () => {
    const was = s.p;
    s.p = applyStep(s.p, s.h.redo.at(-1), "after");
    s.h = redoStep(s.h, boardStep(was, s.p));
  };
  s.retire = (marks) => {
    s.p = retireGalleryPieces(s.p, marks);
    s.h = forgetPieces(s.h, (a) => isRetired(marks, a));
  };
  return s;
}

test("redimensionar conserva la proporción y la esquina opuesta; libre no", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const se = resizeBox(box, "se", 100, 50);
  assert.deepEqual([se.x, se.y, se.w / se.h], [100, 100, 2]);
  assert.ok(se.w > 200);
  const nw = resizeBox(box, "nw", 40, 20);
  assert.ok(Math.abs(nw.x + nw.w - 300) < 1e-9 && Math.abs(nw.y + nw.h - 200) < 1e-9);
  assert.deepEqual(resizeBox(box, "se", 10, -30, true), { x: 100, y: 100, w: 210, h: 70 });
  const tiny = resizeBox(box, "se", -9999, -9999);
  assert.ok(tiny.w >= 24 && tiny.h > 0 && tiny.w / tiny.h === 2);
});

test("ordenar y alinear no dejan piezas encimadas", () => {
  const p = sample(...["a", "b", "c", "d"].map((id, i) => piece(id, { x: i * 5, y: i * 9, ...(i === 2 && { w: 700, h: 200 }) })));
  for (const out of [arrangeGrid(p, ["a", "b", "c", "d"]), alignRow(p, ["a", "b", "c", "d"])]) {
    const boxes = out.assets.map(boxOf);
    boxes.forEach((x, i) => boxes.slice(i + 1).forEach((y) => assert.ok(!overlaps(x, y))));
  }
  assert.equal(new Set(alignRow(p, ["a", "b"]).assets.slice(0, 2).map((a) => a.y)).size, 1);
});

test("capas: frente, fondo y de a un lugar, solo dentro de su página", () => {
  const p = three();
  assert.deepEqual(ids(stackPieces(p, ["a"], "front").assets), ["b", "c", "a"]);
  assert.deepEqual(ids(stackPieces(p, ["c"], "back").assets), ["c", "a", "b"]);
  assert.deepEqual(ids(shiftLayer(p, "a", 1).assets), ["b", "a", "c"]);
  assert.equal(shiftLayer(p, "c", 1), p);
  const paged = addPage(p);
  const other = { ...paged, assets: paged.assets.map((a) => (a.id === "b" ? { ...a, page: paged.activePageId } : a)) };
  assert.deepEqual(ids(shiftLayer(other, "a", 1).assets), ["c", "b", "a"]);
});

test("páginas: la primera es implícita, solo se quita una vacía", () => {
  const p = three();
  assert.equal(pagesOf(p).length, 1);
  const two = addPage(p);
  assert.equal(activePage(two).name, "Página 2");
  assert.equal(pageAssets(two, two.activePageId).length, 0);
  assert.equal(pageAssets(two, pagesOf(two)[0].id).length, 3);
  const back = removePage(two, two.activePageId);
  assert.equal(activePage(back).id, pagesOf(p)[0].id);
  assert.equal(removePage(two, pagesOf(two)[0].id), two);
});

test("referencias al elegir: siguen las de otra página y las que tienen puntos; las notas no entran", () => {
  let p = addPage(three());
  p = { ...p, assets: p.assets.map((a) => (a.id === "a" ? a : { ...a, page: p.activePageId })) };
  p = addNote(p, { kind: "note", text: "idea", color: "#effab5" }, { x: 0, y: 0 }).project;
  const note = p.assets.at(-1).id;
  const t = addPoint({ ...p.threads[0], selection: ["a", "b"] }, "b", 0.5, 0.5).thread;
  assert.deepEqual(referencesFor(p, t, ["c", note]), { selection: ["a", "b", "c"], full: false });
  assert.deepEqual(referencesFor(p, { ...t, points: [] }, []).selection, ["a"]);
  const many = sample(...Array.from({ length: 12 }, (_, i) => piece(`x${i}`)));
  const all = referencesFor(many, many.threads[0], ids(many.assets));
  assert.equal(all.selection.length, 10);
  assert.ok(all.full);
});

test("elegir otra pieza no cambia a quién nombra el borrador", () => {
  const p = three();
  const t = { ...p.threads[0], selection: ["a", "b"], draft: "cambia @Imagen 2" };
  const next = withReferences(t, referencesFor(p, t, ["c"]).selection);
  assert.deepEqual([next.selection, next.draft], [["b", "c"], "cambia @Imagen 1"]);
});

test("quitar una pieza nombrada lo dice en el texto; deshacer repone texto y orden", () => {
  const s = board(three());
  const thread = s.p.threads[0].id;
  s.p = updateThread(s.p, thread, (t) => ({ ...t, selection: ["a", "b"], draft: "@Imagen 1 sobre @Imagen 2" }));
  s.do((p) => removePieces(p, ["a"]));
  assert.equal(s.p.threads[0].draft, "[imagen retirada] sobre @Imagen 1");
  s.undo();
  assert.deepEqual([s.p.threads[0].draft, s.p.threads[0].selection], ["@Imagen 1 sobre @Imagen 2", ["a", "b"]]);
  s.redo();
  s.p = updateThread(s.p, thread, (t) => ({ ...t, draft: "solo @Imagen 1" }));
  s.undo();
  assert.equal(s.p.threads[0].draft, "solo @Imagen 2");
});

test("deshacer conserva las referencias elegidas después del paso", () => {
  const s = board(three());
  const thread = s.p.threads[0].id;
  s.p = updateThread(s.p, thread, (t) => ({ ...t, selection: ["a"] }));
  s.do((p) => {
    const { project, ids: copies } = duplicatePieces(p, ["a"]);
    return updateThread(project, thread, (t) => withReferences(t, copies));
  });
  s.p = updateThread(s.p, thread, (t) => withReferences(t, ["b"]));
  s.undo();
  assert.deepEqual(s.p.threads[0].selection, ["b", "a"]);
});

test("notas: texto ancho no se sale y medio emoji no rompe el dibujo", () => {
  const lines = (text) => decodeURIComponent(drawNote({ kind: "note", text, color: "#effab5" }).src).match(/<text/g).length - 1;
  assert.ok(lines("M".repeat(20)) >= 2);
  assert.equal(lines("hola que tal"), 1);
  assert.doesNotThrow(() => drawNote({ kind: "text", text: "a\ud83d\u0001", color: "#ffffff" }));
});

test("notas: se dibujan escapadas, sin src guardado, y no son portada ni referencia", () => {
  const note = { kind: "note", text: `<script>"x"&</script>`, color: "#effab5" };
  assert.ok(!decodeURIComponent(drawNote(note).src).includes("<script"));
  const { project, id } = addNote(three(), note, { x: 10, y: 10 });
  assert.equal(byId(project, id).src, "");
  assert.equal(coverOf(project).id, "c");
  const wide = placeBoxes(project, new Map([[id, { x: 0, y: 0, w: 500, h: 260 }]]));
  assert.equal(boxOf(byId(editNote(wide, id, { ...note, text: "otra" }), id)).w, 500);
});

test("versiones: familia, número y procedencia de la galería", () => {
  const cut = addVersion(three(), "a", "Recorte", { src: PNG, width: 100, height: 100 });
  const copy = byId(cut.project, cut.id);
  assert.deepEqual([copy.version, copy.root, copy.sourceId, copy.derivedFrom], [2, "a", undefined, "g-a"]);
  const dup = duplicatePieces(cut.project, [cut.id]);
  assert.deepEqual(familyOf(dup.project.assets, copy).map((a) => a.version ?? 1), [1, 2, 3]);
  assert.equal(addVersion(three(), "no", "Recorte"), null);
});

test("deshacer y rehacer: mover, tamaño, duplicar, quitar, página y puntos", () => {
  const s = board(three());
  const start = structuredClone(s.p);
  const thread = s.p.threads[0].id;
  s.do((p) => moveBy(p, ["a", "b"], 30, 40));
  s.do((p) => placeBoxes(p, new Map([["c", { x: 1, y: 2, w: 50, h: 60 }]])));
  s.do((p) => duplicatePieces(p, ["b"]).project);
  s.do((p) => updateThread(p, thread, (t) => addPoint(t, "a", 0.5, 0.5).thread));
  s.do((p) => removeAsset(p, "a"));
  s.do(addPage);
  const end = structuredClone(s.p);
  for (let i = 0; i < 6; i++) s.undo();
  assert.deepEqual(s.p.assets.map(boxOf), start.assets.map(boxOf));
  assert.deepEqual(ids(s.p.assets), ids(start.assets));
  assert.deepEqual(s.p.threads[0].points, []);
  assert.equal(pagesOf(s.p).length, 1);
  for (let i = 0; i < 6; i++) s.redo();
  assert.deepEqual(ids(s.p.assets), ids(end.assets));
  assert.equal(s.p.activePageId, end.activePageId);
  s.undo();
  s.undo();
  assert.deepEqual(ids(s.p.assets).slice(0, 3), ["a", "b", "c"]);
  assert.equal(s.p.threads[0].points[0].assetId, "a");
});

test("deshacer no pisa lo que llegó mientras tanto", () => {
  const s = board(three());
  const thread = s.p.threads[0].id;
  s.do((p) => moveBy(p, ["a"], 30, 0));
  s.p = updateThread(s.p, thread, (t) => ({ ...t, draft: "escribiendo", messages: [{ id: "m", from: "noa", text: "listo", at: 1 }] }));
  s.p = { ...s.p, assets: [...s.p.assets, piece("nueva")] };
  s.undo();
  assert.equal(byId(s.p, "a").x, 0);
  assert.equal(s.p.threads[0].draft, "escribiendo");
  assert.equal(s.p.threads[0].messages.length, 1);
  assert.ok(byId(s.p, "nueva"));
});

test("deshacer una pieza añadida y rehacer deja intacto el plan ya enviado con ella", () => {
  const s = board(three());
  const thread = s.p.threads[0].id;
  s.do((p) => ({ ...p, assets: [...p.assets, piece("nueva")] }));
  s.p = updateThread(s.p, thread, (t) => {
    const ready = { ...t, selection: ["nueva", "a"], direction: { ...t.direction, roles: { nueva: "Logo" } } };
    return { ...ready, messages: [{ id: "m", from: "user", text: "x", at: 1, plan: buildPlan({ ...s.p, threads: [ready] }, ready, "x") }] };
  });
  const sent = structuredClone(s.p.threads[0]);
  s.undo();
  assert.ok(!byId(s.p, "nueva"));
  s.redo();
  assert.deepEqual(s.p.threads[0], sent);
});

test("deshacer respeta lo que otra pestaña cambió en la misma pieza y sus páginas", () => {
  const s = board(three());
  s.do((p) => moveBy(p, ["a"], 30, 0));
  s.do(addPage);
  s.p = addPage(s.p);
  const other = s.p.pages.at(-1).id;
  s.p = { ...s.p, assets: s.p.assets.map((a) => (a.id === "a" ? { ...a, name: "otro nombre" } : a)) };
  s.undo();
  assert.deepEqual(s.p.pages.map((x) => x.id), ["pag-1", other]);
  s.undo();
  assert.deepEqual([byId(s.p, "a").x, byId(s.p, "a").name], [0, "otro nombre"]);
});

test("las flechas seguidas son un solo paso", () => {
  let p = three();
  let h = pushStep(EMPTY_HISTORY, boardStep(p, removeAsset(p, "c")));
  for (let i = 0; i < 80; i++) {
    const next = moveBy(p, ["a"], 8, 0);
    h = pushStep(h, { ...boardStep(p, next), nudge: { ids: "a", at: i * 30 } });
    p = next;
  }
  assert.equal(h.undo.length, 2);
  assert.equal(byId(applyStep(p, h.undo[1], "before"), "a").x, 0);
});

test("retirar de la galería: sale de toda página, copia derivada, plan y de deshacer/rehacer", () => {
  const s = board(three());
  const thread = s.p.threads[0].id;
  s.do((p) => moveBy(p, ["c"], 5, 5));
  s.do((p) => addVersion(p, "a", "Recorte", { src: PNG, width: 10, height: 10 }).project);
  s.do((p) => duplicatePieces(p, ["a"]).project);
  s.do((p) => updateThread(p, thread, (t) => addPoint(t, "a", 0.1, 0.1).thread));
  s.do((p) => removeAsset(p, "a"));
  s.undo();
  s.retire(new Map([["g-a", ["t"]]]));
  const none = () => assert.ok(!JSON.stringify(s.p).includes("g-a"));
  none();
  const text = JSON.stringify([...s.h.undo, ...s.h.redo].map((x) => [[...x.assets], [...x.pieces], x.order]));
  assert.ok(!text.includes("g-a") && !text.includes('"a"'));
  while (s.h.undo.length) s.undo(), none();
  while (s.h.redo.length) s.redo(), none();
  assert.equal(byId(s.p, "c").x, 805);
});

/* --------------------------------------------------------------- copia JSON */

function exported() {
  let p = addPage(three());
  p = addNote(p, { kind: "text", text: "hola", color: "#ffffff" }, { x: 0, y: 0 }).project;
  const t = { ...addPoint({ ...p.threads[0], selection: ["a", "b"] }, "b", 0.4, 0.6).thread, draft: "usa @Imagen 2", pending: "req-viejo" };
  t.points[0].note = "rojo";
  t.messages = [{ id: "m1", from: "user", text: "x", at: 5, plan: { ...buildPlan({ ...p, threads: [t] }, t, "x"), requestId: "req-viejo" } }];
  t.direction = { ...t.direction, roles: { b: "Logo" } };
  return { ...p, threads: [t] };
}
const parse = (text) => parseProject(text, text.length, 99);
const edited = (change) => {
  const file = JSON.parse(projectToJson(exported()));
  change(file.project, file);
  return JSON.stringify(file);
};

test("importar: proyecto nuevo equivalente, con otros ids y sin solicitudes pendientes", () => {
  const p = exported();
  const text = projectToJson(p);
  const copy = parse(text);
  assert.equal(copy.name, "Proyecto (copia)");
  assert.deepEqual([copy.assets.length, pagesOf(copy).length, activePage(copy).name], [4, 2, "Página 2"]);
  const [t] = copy.threads;
  assert.deepEqual(t.selection, copy.assets.slice(0, 2).map((a) => a.id));
  assert.equal(t.points[0].assetId, copy.assets[1].id);
  assert.equal(t.direction.roles[copy.assets[1].id], "Logo");
  assert.equal(t.messages[0].plan.refs[0].id, copy.assets[0].id);
  assert.equal(copy.assets[0].sourceId, "g-a");
  const out = JSON.stringify(copy);
  assert.ok(!out.includes("req-viejo") && !out.includes("pending"));
  for (const id of [p.id, p.threads[0].id, p.activePageId, t.points[0].id === p.threads[0].points[0].id ? t.points[0].id : p.id])
    assert.ok(!out.includes(id));
});

test("importar conserva la conversación con NOA y sus propuestas, con las imágenes de la copia", () => {
  const p = exported();
  const offer = (refs, extra = {}) => ({ summary: "De noche", prompt: "Pasa @Imagen 2 a noche", engine: "gpt-image-2.6", width: 1080, height: 1350, refs, needsMask: true, ...extra });
  const b = { id: "b", tag: "@Imagen 2" };
  const [t] = p.threads;
  t.mode = "agent";
  t.messages = [
    { id: "q", from: "user", agent: true, text: "hazla de noche", at: 1, refs: [b] },
    { id: "r", from: "noa", agent: true, text: "Lista", at: 2, refs: [b], heard: ["b", "borrada"], proposal: offer([b]), note: "2 piezas ordenadas" },
    { id: "s", from: "noa", agent: true, text: "Otra", at: 3, refs: [{ id: "borrada", tag: "@Imagen 1" }], proposal: offer([{ id: "borrada", tag: "@Imagen 1" }]) },
    { id: "u", from: "noa", agent: true, text: "Hecha", at: 4, refs: [b], proposal: offer([b], { state: "approved" }) },
  ];
  const copy = parse(projectToJson(p));
  const [thread] = copy.threads;
  const mine = { id: copy.assets[1].id, tag: "@Imagen 2" };
  assert.equal(thread.mode, "agent");
  assert.ok(thread.messages.every((m) => m.agent));
  assert.deepEqual(thread.messages[1].proposal, offer([mine]));
  assert.equal(thread.messages[1].heard[0], mine.id);
  assert.equal(thread.messages[1].note, "2 piezas ordenadas");
  assert.deepEqual(thread.messages.map((m) => m.proposal?.state), [undefined, undefined, "discarded", "approved"]);
  assert.ok(!copy.assets.some((a) => a.id === thread.messages[2].refs[0].id));
  assert.ok(!JSON.stringify(copy).includes("borrada"));
});

test("importar rechaza lo que no es una copia válida", () => {
  const bad = [
    "{", "[]", "{}", edited((_, f) => (f.version = 2)), edited((p) => (p.zone = "private")),
    edited((p) => (p.assets[0].src = "javascript:alert(1)")), edited((p) => (p.assets[0].src = "https://otro.invalid/a.png")),
    edited((p) => (p.assets[0].src = "data:image/svg+xml,<svg/>")), edited((p) => (p.assets[0].x = "0")),
    edited((p) => (p.assets[1].id = p.assets[0].id)), edited((p) => (p.threads = [])), edited((p) => p.threads.push(p.threads[0])), edited((p) => (p.pages[1] = p.pages[0])), edited((p) => (p.assets = {})),
  ];
  for (const text of bad) assert.throws(() => parse(text), /./, text.slice(0, 60));
  assert.throws(() => parseProject("{}", 251 * 1024 * 1024, 1), /250 MB/);
});

test("importar acota un tamaño extremo en vez de rechazar la copia", () => {
  const copy = parse(edited((p) => Object.assign(p.assets[0], { w: 9000, h: 180000 })));
  assert.equal(copy.assets[0].h, 20000);
});

test("importar: imagen perdida, emoji cortado y muchas páginas no pierden la copia", () => {
  const copy = parse(edited((p) => {
    p.assets[0].src = "";
    p.assets[3].note.text = `${"x".repeat(189)}😀`;
    for (let i = 0; i < 150; i++) p.pages.push({ id: `extra-${i}`, name: "x" });
  }));
  assert.equal(copy.assets.length, 3);
  assert.deepEqual(copy.threads[0].selection, [copy.assets[0].id]);
  assert.equal(copy.assets[2].note.text, "x".repeat(189));
  const p = three();
  assert.equal(exportProblem(p, 1000), null);
  assert.match(exportProblem({ ...p, pages: Array(1001).fill({ id: "x", name: "x" }) }, 1000), /páginas/);
});

test("importar ignora campos desconocidos y referencias que no existen", () => {
  const copy = parse(edited((p) => {
    p.rev = "x";
    p.extra = { a: 1 };
    p.assets[0].cleared = ["t"];
    p.threads[0].selection.push("fantasma");
    p.threads[0].points.push({ ...p.threads[0].points[0], n: 2, assetId: "fantasma" });
  }));
  assert.ok(!("rev" in copy) && !("extra" in copy) && !("cleared" in copy.assets[0]));
  assert.equal(copy.threads[0].selection.length, 2);
  assert.equal(copy.threads[0].points.length, 1);
});

test("ficha de la pieza: motor del pedido, procedencia y tamaño real", () => {
  const p = sample(
    piece("made", { width: 1254, height: 1254 }),
    piece("v2", { root: "made", version: 2, operation: "Recorte", width: 2048, height: 2048 }),
    piece("photo", { sourceId: "g-1", origin: "gallery" }),
    piece("mine", { sketch: true }),
    piece("file"),
  );
  p.threads[0].messages = [
    { id: "u", role: "user", text: "x", plan: { requestId: "r1", engine: "gpt-image-2.6-flare" } },
    { id: "n", role: "assistant", text: "ok", replyTo: "r1", result: { assetId: "made", detail: "gpt-image-2.6-flare · Costo pendiente de confirmar." } },
  ];
  p.assets.push(piece("mine2", { root: "mine", version: 2, operation: "Girar", sketch: true }), piece("old", { operation: "Generada" }));
  const credit = (id) => creditsOf(p, p.assets).get(id);
  assert.deepEqual(credit("made"), { source: "GPT Image 2.6 Flare", detail: "1K" });
  assert.deepEqual(credit("v2"), { source: "GPT Image 2.6 Flare", detail: "Recorte · 2K" });
  assert.equal(credit("mine").source, "Dibujo a mano");
  assert.deepEqual(credit("mine2"), { source: "Dibujo a mano", detail: "Girar · 1K" });
  assert.equal(credit("old").source, "Imagen generada");
  // Sin el original en el tablero, la versión conserva su motor.
  p.assets = p.assets.filter((a) => a.id !== "made");
  assert.equal(credit("v2").source, "GPT Image 2.6 Flare");
  assert.equal(credit("file").source, "Archivo");
  assert.equal(credit("photo").source, "Imagen de galería");
});

test("ficha: manda el motor que contestó el servidor, también en una copia sin el pedido", () => {
  const p = sample(piece("x", { operation: "Generada" }));
  p.threads[0].messages = [
    { id: "u", from: "user", text: "x", plan: { requestId: "r1", engine: "gpt-image-2.6-flare" } },
    { id: "n", from: "noa", text: "ok", replyTo: "r1", result: { assetId: "x", detail: "gemini-nano-banana-3 · Costo" } },
  ];
  assert.equal(creditsOf(p, p.assets).get("x").source, "Nano Banana 3");
  p.threads[0].messages = [{ id: "n", from: "noa", text: "ok", result: { assetId: "x", detail: "gemini-nano-banana-3 · Costo" } }];
  assert.equal(creditsOf(p, p.assets).get("x").source, "Nano Banana 3");
});

test("la portada no es un trazo si hay otra imagen", () => {
  const draw = piece("draw", { sketch: true });
  assert.equal(coverOf(sample(piece("a"), draw)).id, "a");
  const twice = duplicatePieces(sample(piece("a"), draw), ["draw"]).project;
  assert.equal(twice.assets.length, 3);
  assert.equal(coverOf(twice).id, "a");
  assert.equal(coverOf(sample(draw)).id, "draw");
});

test("trazo del lápiz: vacío, un punto y curva que termina donde se soltó", () => {
  assert.equal(strokePath([]), "");
  assert.equal(strokePath([{ x: 1, y: 2 }]), "M1.00 2.00");
  assert.equal(strokePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]), "M0.00 0.00 Q10.00 0.00 10.00 5.00 L10.00 10.00");
});
