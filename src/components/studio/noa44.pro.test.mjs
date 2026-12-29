// node --test src/components/studio/noa44.pro.test.mjs   (Node ≥ 24, sin dependencias)
// Lienzo Pro: texto profesional, formas del lápiz y datos de la ficha.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLES, SKETCH_SHEET, buildPlan, coverOf, newProject, projectToJson, toolPlan } from "../../lib/noa44StudioTypes.ts";
import { addNote, boxOf, editNote, placeBoxes } from "./board.ts";
import { applyStep, boardStep } from "./boardHistory.ts";
import { NOTE_FONT_IDS, TEXT_PRESETS, UNIT, brandColors, drawNote, hasFace, inkOn, lookOf, newLook, noteLook, registerFace, restyle } from "./noteArt.ts";
import { penAlpha, penShape, sketchScene } from "./pen.ts";
import { dataUrlBytes, dominantColors, formatBytes, formatName, isSvg, pieceOrigin, printSize } from "./pieceFacts.ts";
import { parseProject } from "./projectFile.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const piece = (id, extra = {}) => ({ id, name: id, src: PNG, width: 400, height: 300, x: 0, y: 0, ...extra });
const sample = (...assets) => ({ ...newProject("Proyecto", "Cliente", "general", 1), assets });
const svg = (note) => decodeURIComponent(drawNote(note).src.split(",").slice(1).join(","));
const texts = (note) => [...svg(note).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
const byId = (p, id) => p.assets.find((a) => a.id === id);

/* ------------------------------------------------------------------- texto */

test("una nota de antes se dibuja con las mismas medidas y no gana campos", () => {
  const old = { kind: "note", text: "Idea para la portada", color: "#effab5" };
  const drawing = svg(old);
  assert.deepEqual([drawNote(old).width, drawNote(old).height], [800, 420]);
  assert.match(drawing, /font-size="58"/);
  assert.match(drawing, /rx="18" fill="#effab5"/);
  assert.match(drawing, />IDEA</);
  const text = { kind: "text", text: "hola", color: "#ffffff" };
  assert.deepEqual([drawNote(text).width, drawNote(text).height], [800, 89]);
  assert.deepEqual(noteLook(old), {});
  // Al editarla arranca con una letra equivalente, no con la de fábrica.
  assert.equal(lookOf(old).size, 19);
  assert.equal(lookOf({ ...text, weight: 400 }).size, 44);
  assert.deepEqual([newLook("text").size, newLook("note").size], [44, 24]);
});

test("el dibujo respeta tipografía, tamaño, peso, alineación, fondo y sombra", () => {
  const note = { kind: "text", text: "Gran <apertura>", color: "#d1ff03", font: "serif", size: 40, weight: 800, align: "right", lineHeight: 1.2, bg: "#000c2d", bgOpacity: 60, radius: 32, shadow: true };
  const out = svg(note);
  assert.match(out, /Playfair Display/);
  assert.match(out, /font-weight="800"/);
  assert.match(out, new RegExp(`font-size="${(40 * UNIT).toFixed(2)}"`));
  assert.match(out, /text-anchor="end"/);
  assert.match(out, /fill="#000c2d" fill-opacity="0.6"/);
  assert.match(out, /feDropShadow/);
  assert.match(out, /&#60;apertura&#62;/);
  // La píldora nunca pasa de media altura.
  const rx = Number(/rx="([\d.]+)"/.exec(out)[1]);
  assert.ok(rx <= drawNote(note).height / 2 && rx > 40);
  assert.doesNotMatch(svg({ ...note, bg: "", shadow: false }), /<rect|filter/);
  assert.match(svg({ ...note, align: "center" }), /text-anchor="middle"/);
});

test("las líneas no se salen, no pierden letras y una tilde mide como su letra", () => {
  const long = "Ñandúes ágiles según el catálogo de otoño ".repeat(4).trim();
  for (const font of NOTE_FONT_IDS)
    for (const size of [16, 44, 144]) {
      const note = { kind: "text", text: long, color: "#ffffff", font, size, weight: 800 };
      const lines = texts(note);
      assert.equal(lines.join(" "), long);
      assert.ok(drawNote(note).width <= Math.max(640, size * 12) * UNIT + 1, `${font} ${size}`);
    }
  const width = (text) => drawNote({ kind: "text", text, color: "#ffffff", size: 44 }).width;
  assert.equal(width("canción"), width("cancion"));
  assert.ok(width("WWWW") > width("iiii") * 2);
  assert.equal(texts({ kind: "text", text: "x".repeat(190), color: "#ffffff", size: 60 }).join(""), "x".repeat(190));
});

test("la caja cubre tildes y colas aunque el interlineado sea cerrado", () => {
  const note = { kind: "text", text: "ÁÑgjq", color: "#ffffff", size: 100, lineHeight: 1 };
  const baseline = Number(/<text x="[\d.]+" y="([\d.]+)"/.exec(svg(note))[1]);
  const size = 100 * UNIT;
  assert.ok(baseline - size * 0.97 >= 0);
  assert.ok(baseline + size * 0.24 <= drawNote(note).height);
});

test("la tipografía viaja dentro del dibujo cuando ya cargó, sin cambiar las medidas", () => {
  const note = { kind: "text", text: "hola", color: "#ffffff", font: "mono", weight: 600 };
  const before = drawNote(note);
  assert.equal(drawNote(note), before);
  registerFace("mono", 600, "data:font/woff2;base64,AAAA");
  assert.ok(hasFace("mono", 600) && !hasFace("mono", 700));
  const after = drawNote(note);
  assert.deepEqual([after.width, after.height], [before.width, before.height]);
  assert.match(svg(note), /@font-face\{font-family:NotaNOA;font-weight:600;src:url\(data:font\/woff2;base64,AAAA\)/);
});

test("editar conserva la escala que se le dio en el tablero", () => {
  const note = { kind: "text", text: "Hola", color: "#ffffff", ...newLook("text") };
  const { project, id } = addNote(sample(), note, { x: 0, y: 0 });
  const { w, h } = boxOf(byId(project, id));
  const twice = placeBoxes(project, new Map([[id, { x: 0, y: 0, w: w * 2, h: h * 2 }]]));
  const longer = { ...note, text: "Hola a todos" };
  const edited = boxOf(byId(editNote(twice, id, longer), id));
  const natural = drawNote(longer);
  assert.ok(Math.abs(edited.w - (natural.width / UNIT) * 2) < 0.01);
  assert.ok(Math.abs(edited.w / edited.h - natural.width / natural.height) < 1e-6);
});

test("exportar e importar conserva el aspecto; lo inválido se descarta y lo extremo se acota", () => {
  const look = { font: "condensed", size: 72, weight: 800, align: "center", lineHeight: 1.05, bg: "#d1ff03", bgOpacity: 80, radius: 20, shadow: true };
  let p = addNote(sample(), { kind: "text", text: "Oferta", color: "#111114", ...look }, { x: 0, y: 0 }).project;
  p = addNote(p, { kind: "note", text: "vieja", color: "#effab5" }, { x: 0, y: 0 }).project;
  const text = projectToJson(p);
  const copy = parseProject(text, text.length, 9);
  assert.deepEqual(copy.assets[0].note, p.assets[0].note);
  assert.deepEqual(copy.assets[1].note, { kind: "note", text: "vieja", color: "#effab5" });
  assert.deepEqual(noteLook({ font: "comic", size: 9999, weight: 500, align: "x", lineHeight: 0, bg: `"/><script>`, bgOpacity: -4, radius: NaN, shadow: "sí" }), {
    size: 144, lineHeight: 1, bgOpacity: 0,
  });
});

test("importar conserva la operación y la herramienta propuesta; si algo no se entiende, no queda para aprobar", () => {
  const p = sample(piece("a"));
  const [thread] = p.threads;
  const good = { tool: "upscale_topaz", summary: "Ampliar", ref: { id: "a", tag: "@Imagen 1" }, width: 400, height: 300, scale: 4, model: "topaz-recover-3" };
  const read = (extra) => {
    const plan = toolPlan(p, thread.id, p.assets[0], { tool: "remove_bg" });
    const messages = [{ id: "m1", at: 1, from: "user", text: "Quitar", plan }, { id: "m2", at: 2, from: "noa", agent: true, text: "Lista", toolProposal: { ...good, ...extra } }];
    const text = projectToJson({ ...p, threads: [{ ...thread, messages }] });
    return parseProject(text, text.length, 9);
  };
  const copy = read();
  const [asked, offered] = copy.threads[0].messages;
  assert.deepEqual([asked.plan.operation, asked.plan.engine], ["remove_bg", "Recraft · quitar fondo"]);
  assert.deepEqual(offered.toolProposal, { ...good, ref: { id: copy.assets[0].id, tag: "@Imagen 1" } });
  for (const bad of [{ tool: "borrar_todo" }, { scale: 3 }, { model: "topaz-9" }, { ref: { id: "otra", tag: "@Imagen 1" } }])
    assert.equal(read(bad).threads[0].messages[1].toolProposal.state, "discarded", JSON.stringify(bad));
});

test("estilos rápidos y colores: marca sin repetir y letra que contrasta", () => {
  assert.deepEqual(TEXT_PRESETS.map((p) => p.name), ["Titular", "Subtítulo", "Cuerpo", "Etiqueta / Badge"]);
  assert.deepEqual(brandColors({ name: "", ink: "#000C2D", accent: "#d1ff03", paper: "#000c2d" }).map((c) => c[1]), ["Tinta", "Acento"]);
  assert.equal(inkOn("#d1ff03"), "#121016");
  assert.equal(inkOn("#000c2d"), "#ffffff");
  // Papel claro casi transparente: se ve el tablero oscuro.
  assert.equal(inkOn("#effab5", 10), "#ffffff");
});

/* ------------------------------------------------------------------- lápiz */

const numbers = (d) => [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

test("formas del lápiz: flecha con punta en el destino, rectángulo redondeado y resaltador translúcido", () => {
  const points = [{ x: 0, y: 0 }, { x: 70, y: 5 }, { x: 100, y: 0 }];
  const arrow = penShape("arrow", points, 5);
  assert.ok(arrow.solid);
  assert.match(arrow.d, /L100\.00 0\.00/);
  assert.ok(arrow.box.x <= -2.5 && arrow.box.x + arrow.box.w >= 102.5 && arrow.box.h >= 5 * 4 * 0.84);
  assert.ok(numbers(arrow.d).every(Number.isFinite));
  // Al revés también, y sin punto intermedio que la tuerza.
  assert.doesNotMatch(arrow.d, /70/);

  const rect = penShape("rect", [{ x: 80, y: 60 }, { x: 0, y: 0 }], 4);
  assert.match(rect.d, /^M8\.80 0\.00 .*a8\.80/);
  assert.ok(!rect.solid && rect.d.endsWith("Z"));
  assert.deepEqual(rect.box, { x: -4, y: -4, w: 88, h: 68 });
  assert.ok(numbers(penShape("rect", [{ x: 5, y: 5 }, { x: 5, y: 40 }], 4).d).every(Number.isFinite));
  assert.ok(numbers(penShape("arrow", [{ x: 5, y: 5 }, { x: 5, y: 5 }], 4).d).every(Number.isFinite));

  assert.equal(penAlpha("highlight"), 0.38);
  assert.equal(penAlpha("free"), 1);
  assert.equal(penShape("highlight", points, 20).d, penShape("free", points, 20).d);
});

test("boceto para NOA: lo rayado encima de lo que toca, y lo elegido manda", () => {
  const a = piece("a", { w: 100, h: 100 });
  const b = piece("b", { x: 300, w: 100, h: 100 });
  const lejos = piece("lejos", { x: 900, w: 100, h: 100 });
  const s1 = piece("s1", { x: 20, y: 20, w: 30, h: 30, sketch: true });
  const s2 = piece("s2", { x: 320, y: 20, w: 30, h: 30, sketch: true });
  const note = piece("n", { x: 10, y: 60, w: 50, h: 20, note: { kind: "text", text: "x", color: "#ffffff" } });
  const ids = ({ bases, strokes }) => [bases.map((x) => x.id), strokes.map((x) => x.id)];
  const all = [s1, a, b, lejos, s2, note];
  assert.deepEqual(ids(sketchScene(all, ["s2"])), [["a", "b"], ["s1", "s2"]]);
  assert.deepEqual(ids(sketchScene(all, ["a"])), [["a", "n"], ["s1"]]);
  // Elegir una sin rayas no deja el boceto vacío.
  assert.deepEqual(ids(sketchScene(all, ["lejos"])), [["a", "b"], ["s1", "s2"]]);
  assert.deepEqual(ids(sketchScene([a], [])), [[], []]);
  assert.ok(ROLES.includes("Boceto / anotación"));
});

/* ------------------------------------------------------------------- ficha */

const pixels = (...runs) => new Uint8ClampedArray(runs.flatMap(([n, ...rgba]) => Array.from({ length: n }, () => (rgba.length === 3 ? [...rgba, 255] : rgba)).flat()));

test("paleta: colores exactos, del que más ocupa al que menos, sin lo transparente", () => {
  const data = pixels([500, 0, 12, 45], [300, 209, 255, 3], [150, 255, 255, 255], [40, 200, 85, 61], [900, 9, 9, 9, 0]);
  assert.deepEqual(dominantColors(data), ["#000c2d", "#d1ff03", "#ffffff", "#c8553d"]);
  // Ruido alrededor de un color liso: gana el valor que más se repite.
  assert.equal(dominantColors(pixels([400, 209, 255, 3], [90, 210, 254, 5], [80, 206, 250, 2]))[0], "#d1ff03");
  assert.deepEqual(dominantColors(pixels([10, 1, 2, 3, 0])), []);
  const many = pixels(...Array.from({ length: 12 }, (_, i) => [100 - i, (i * 83) % 256, (i * 151) % 256, (i * 199) % 256]));
  assert.ok(dominantColors(many).length <= 6 && dominantColors(many).length >= 4);
});

test("imprenta: tamaño máximo a 300 DPI, formato y peso", () => {
  assert.equal(printSize(1080, 1350), "3.6 × 4.5 in · 9.1 × 11.4 cm @ 300 DPI");
  assert.equal(printSize(150, 3000), "0.50 × 10.0 in · 1.3 × 25.4 cm @ 300 DPI");
  assert.deepEqual([formatName("image/svg+xml"), formatName("image/jpeg"), formatName("image/png")], ["SVG", "JPG", "PNG"]);
  assert.deepEqual([formatBytes(10), formatBytes(2048), formatBytes(3.5 * 1024 * 1024)], ["1 KB", "2 KB", "3.5 MB"]);
  assert.equal(dataUrlBytes(`data:image/png;base64,${Buffer.from("hola!").toString("base64")}`), 5);
  assert.equal(dataUrlBytes(`data:image/svg+xml;utf8,${encodeURIComponent("ñ<svg/>")}`), 8);
});

test("SVG real frente a PNG: por data URL o por dirección; una nota se entrega en PNG", () => {
  assert.ok(isSvg({ src: "data:image/svg+xml;base64,AAAA" }));
  assert.ok(isSvg({ src: "https://cdn.koai360.com/logo.SVG?v=2" }));
  assert.ok(!isSvg({ src: "https://cdn.koai360.com/logo.svg.png" }));
  assert.ok(!isSvg({ src: PNG }));
  assert.ok(!isSvg({ src: "", note: { kind: "text", text: "x", color: "#ffffff" } }));
});

test("procedencia: pedido, motor, fecha y referencias; hereda de la original y cae al consumo", () => {
  let p = sample(piece("ref", { name: "Gorra" }), piece("out"), piece("v2", { root: "out", version: 2, operation: "Recorte" }), piece("g", { sourceId: "g-1", prompt: "una vela" }));
  const [t] = p.threads;
  const plan = { ...buildPlan(p, { ...t, selection: ["ref"] }, "pon la gorra en la playa"), requestId: "r1" };
  const messages = [
    { id: "1", from: "user", text: "x", at: 5, plan },
    { id: "2", from: "noa", text: "listo", at: 77, replyTo: "r1", result: { assetId: "out", detail: "gpt-image-2.6-sunburst · 1K" } },
  ];
  p = { ...p, threads: [{ ...t, messages }] };
  const got = pieceOrigin(p, byId(p, "out"), []);
  assert.deepEqual(got, { engine: "GPT Image 2.6 Sunburst", at: 77, prompt: "pon la gorra en la playa", refs: [{ tag: "@Imagen 1", name: "Gorra" }], inherited: false });
  assert.deepEqual(pieceOrigin(p, byId(p, "v2"), []), { ...got, inherited: true });
  assert.deepEqual(pieceOrigin(p, byId(p, "g"), []), { prompt: "una vela", refs: [], inherited: false });
  assert.deepEqual(pieceOrigin(p, byId(p, "ref"), []), { prompt: undefined, refs: [], inherited: false });
  // Copia importada: sin llaves, el pedido es el anterior a la respuesta.
  const text = projectToJson(p);
  const copy = parseProject(text, text.length, 9);
  assert.equal(pieceOrigin(copy, copy.assets[1], []).prompt, "pon la gorra en la playa");
  assert.equal(copy.assets[3].prompt, "una vela");
  // Se borró la conversación: queda lo que diga el consumo.
  const charge = { project_id: p.id, asset_id: "out", model: "gemini-nano-banana-3", occurred_at: "2026-12-20T15:00:00Z" };
  const bare = pieceOrigin({ ...p, threads: [t] }, byId(p, "out"), [charge]);
  assert.deepEqual([bare.engine, bare.at, bare.prompt], ["Nano Banana 3", Date.parse(charge.occurred_at), undefined]);
});

test("una nota de antes no cambia de letra aunque la tipografía ya esté cargada", () => {
  registerFace("sans", 700, "data:font/woff2;base64,AAAA");
  assert.doesNotMatch(svg({ kind: "note", text: "Vieja", color: "#effab5" }), /@font-face|NotaNOA/);
  assert.match(svg({ kind: "note", text: "Nueva", color: "#effab5", ...newLook("note"), font: "sans", weight: 700 }), /@font-face/);
});

test("el boceto para NOA no es portada, y deshacerlo devuelve el modo del chat", () => {
  const before = sample(piece("a"));
  const [t] = before.threads;
  const after = {
    ...before,
    assets: [...before.assets, piece("s", { operation: SKETCH_SHEET })],
    threads: [{ ...t, mode: "agent", selection: ["a", "s"], draft: "@Imagen 2 es mi boceto" }],
  };
  assert.equal(coverOf(after).id, "a");
  const step = boardStep(before, after);
  const back = applyStep(after, step, "before");
  assert.deepEqual([back.threads[0].mode, back.threads[0].draft, back.assets.length], [t.mode, t.draft, 1]);
  assert.equal(applyStep(back, boardStep(after, back), "before").threads[0].mode, "agent");
  // Si la persona cambió de modo después, no se lo pisa.
  const moved = { ...after, threads: [{ ...after.threads[0], mode: "image" }] };
  assert.equal(applyStep(moved, step, "before").threads[0].mode, "image");
});

test("repetir el boceto solo cambia texto y modo: también es un paso que se deshace", () => {
  const base = sample(piece("a"));
  const next = { ...base, threads: [{ ...base.threads[0], mode: "agent", draft: "@Imagen 1 es mi boceto" }] };
  const back = applyStep(next, boardStep(base, next), "before");
  assert.deepEqual([back.threads[0].mode, back.threads[0].draft], [base.threads[0].mode, base.threads[0].draft]);
});

test("una nota de antes conserva su dibujo al cambiar texto o color; al tocar la letra pasa al nuevo", () => {
  const old = { kind: "text", text: "Dos\nrenglones", color: "#ffffff" };
  const recolored = restyle(old, { color: "#d1ff03" });
  assert.deepEqual(recolored, { ...old, color: "#d1ff03" });
  assert.equal(drawNote(recolored).height, drawNote(old).height);
  const styled = restyle(old, { weight: 800 });
  assert.deepEqual([styled.weight, styled.size, styled.lineHeight], [800, 19, 1.25]);
});

test("un texto en los límites del editor sobrevive a exportar e importar", () => {
  const note = { ...newLook("text"), kind: "text", text: Array(95).fill("M").join("\n"), color: "#ffffff", size: 144, lineHeight: 1.8 };
  const { project } = addNote(sample(), note, { x: 0, y: 0 });
  assert.ok(project.assets[0].height > 60_000);
  const json = projectToJson(project);
  const copy = parseProject(json, json.length, 1).assets[0];
  assert.deepEqual([copy.note, copy.width, copy.height], [note, project.assets[0].width, project.assets[0].height]);
});

test("la copia importada sabe qué pedido hizo cada imagen, aunque llegara tarde, y una copia de la copia también", () => {
  const base = sample(piece("a"), piece("b"));
  const [t] = base.threads;
  const plan = (source, requestId) => ({ ...buildPlan({ ...base, assets: [] }, { ...t, selection: [], points: [], draft: source }, "gpt-image-2.6-flare"), source, requestId });
  const messages = [
    { id: "1", from: "user", text: "uno", at: 1, plan: plan("primer pedido", "r1") },
    { id: "2", from: "user", text: "dos", at: 2, plan: plan("segundo pedido", "r2") },
    { id: "3", from: "noa", text: "ok", at: 3, replyTo: "r1", result: { assetId: "a", detail: "x" } },
  ];
  let p = { ...base, threads: [{ ...t, messages }] };
  for (let i = 0; i < 2; i++) {
    const json = projectToJson(p);
    p = parseProject(json, json.length, 1);
    assert.equal(pieceOrigin(p, p.assets[0], []).prompt, "primer pedido");
    assert.ok(p.threads[0].messages.every((m) => !m.replyTo && !m.plan?.requestId));
  }
});
