// node --test src/components/studio/noa44.agent.test.mjs   (Node ≥ 24, sin dependencias)
// Modo Agente: qué se le manda a NOA, cómo se lee su respuesta y cómo una propuesta se vuelve un plan que cobra.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import { addPoint, buildPlan, newProject, removeAsset, retireGalleryPieces, threadMode, toolOffer } from "../../lib/noa44StudioTypes.ts";
import {
  PLAN_ENGINES,
  agentFormat,
  agentLooks,
  agentRequest,
  parseAgentAnswer,
  proposalPlan,
  studioProposal,
  studioToolProposal,
} from "../../lib/noa44Agent.ts";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!/\/src\/lib\/api\.ts(\?|$)/.test(url)) return loaded;
    return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
  },
});
/** Lo comparten las «pestañas» de la prueba. */
const store = new Map();
Object.defineProperty(globalThis, "localStorage", {
  value: { getItem: (k) => (k.startsWith("noa44-") ? (store.get(k) ?? null) : "token"), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  configurable: true,
});
// Un 401 avisa a la app para que vuelva al ingreso.
globalThis.window = new EventTarget();
const { askStudioAgent, claimOffer, heldBack, offerIsFree, settleOffer, submitStudioPlan } = await import("../../lib/api.ts");
/** Otra pestaña: el mismo código con su propia memoria. */
const otherTab = await import("../../lib/api.ts?otra");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const png = (n) => `data:image/png;base64,iVBORw0KGg${n}=`;
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ANSWER = { action: "reply", reply: "La segunda tiene más contraste.", canvas_command: null, proposal: null };
const offer = (extra = {}) => ({
  action: "propose_render",
  reply: "Te preparo la versión nocturna.",
  canvas_command: null,
  proposal: {
    summary: "Versión nocturna", prompt: "Pasa @Imagen 2 a una escena nocturna y conserva el logo de @Imagen 2.",
    engine: "gpt-image-2.6", format: "4:5", ref_tags: ["@Imagen 2"], needs_mask: false, ...extra,
  },
});

let calls, answers;
const paths = () => calls.map((c) => c.path);
beforeEach(() => {
  calls = [];
  store.clear();
  let uploads = 0;
  answers = {
    projects: () => reply({ id: PROJECT }, 201),
    "assets/upload": () => reply({ asset_id: `22222222-2222-4222-8222-22222222222${++uploads}` }),
    agent: () => reply(ANSWER),
    plans: () => reply({ plan_id: "plan-1" }, 201),
    orders: () => reply({ order_id: "o-1", status: "reserved", result: null }, 201),
    "orders/o-1/render": () => reply({ image_generated: true, image_url: "https://cdn.koai360.com/r.png", asset_id: OTHER, width: 10, height: 10 }),
    charges: () => reply({ items: [], open_orders: [] }),
  };
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace("/api/noa44/", "");
    calls.push({ path, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    if (!answers[path]) throw new Error(`sin respuesta simulada para ${url}`);
    return answers[path](calls.at(-1));
  };
});

const piece = (id, extra = {}) => ({ id, name: `pieza ${id}`, src: png(id), width: 1080, height: 1350, x: 0, y: 0, ...extra });
/** Proyecto con sus piezas; `selection` son las referencias del hilo. */
function studio(assets = [piece("a"), piece("b")], { selection = [], draft = "¿Qué diferencia ves?", zone = "general", ...extra } = {}) {
  const project = newProject("Proyecto", "Cliente", zone, 1);
  project.assets = assets;
  project.threads = [{ ...project.threads[0], selection, draft, ...extra }];
  return { project, thread: project.threads[0], visible: assets };
}
function asked({ project, thread, visible }) {
  const { refs, problem } = agentLooks(project, thread, visible, thread.draft);
  assert.equal(problem, undefined);
  return agentRequest(project, thread, "Página 1", visible, refs, buildPlan(project, thread).output);
}
let projects = 0;
function context(extra = {}) {
  const seen = { projects: [], assets: [], orders: [] };
  return {
    seen,
    project: { localId: `p-${++projects}`, name: "Proyecto", client: "Cliente", brand: { name: "", ink: "#000c2d", accent: "#d1ff03", paper: "#ffffff" } },
    isOwner: () => true,
    owner: "u1",
    heldBack: async () => new Set(),
    inTurn: (run) => run(),
    onProject: (id) => seen.projects.push(id),
    onAsset: (...args) => seen.assets.push(args),
    onOrder: async () => true,
    measure: async () => ({ width: 5, height: 6 }),
    ...extra,
  };
}
const ask = (s, ctx = context()) => {
  const request = asked(s);
  return askStudioAgent(request, request.refs.map((r) => s.project.assets.find((a) => a.id === r.id)), ctx);
};

test("Agente es el modo de fábrica en general; en privado, no", () => {
  assert.equal(threadMode({ zone: "general" }, {}), "agent");
  assert.equal(threadMode({ zone: "private" }, {}), "image");
  assert.equal(threadMode({ zone: "general" }, { mode: "image" }), "image");
});

test("pregunta con dos imágenes: proyecto, subidas y agente; ni plan ni orden", async () => {
  const ctx = context();
  const out = await ask(studio(), ctx);
  assert.deepEqual(paths(), ["projects", "assets/upload", "assets/upload", "agent"]);
  const { body } = calls.at(-1);
  assert.equal(body.project_id, PROJECT);
  assert.equal(body.private, false);
  assert.equal(body.message, "¿Qué diferencia ves?");
  assert.equal(body.engine, "auto");
  assert.equal(body.format, "4:5");
  assert.deepEqual(body.refs.map((r) => [r.tag, r.name]), [["@Imagen 1", "pieza a"], ["@Imagen 2", "pieza b"]]);
  assert.equal(new Set(body.refs.map((r) => r.id)).size, 2);
  assert.match(body.canvas_summary, /2 piezas visibles/);
  assert.deepEqual(out.answer, { action: "reply", reply: ANSWER.reply });
  assert.deepEqual(ctx.seen.projects, [PROJECT]);
  assert.equal(ctx.seen.assets.length, 2);
});

test("qué mira: lo nombrado; si no, las referencias; si no, lo visible, hasta cuatro y sin notas ni trazos", () => {
  const many = ["a", "b", "c", "d", "e"].map((id) => piece(id));
  const looks = (s) => agentLooks(s.project, s.thread, s.visible, s.thread.draft);
  const tags = (s) => looks(s).refs.map((r) => `${r.id}${r.tag.slice(8)}`);
  assert.deepEqual(tags(studio(many)), ["a1", "b2", "c3", "d4"]);
  assert.deepEqual(tags(studio(many, { selection: ["e", "b"] })), ["e1", "b2"]);
  assert.deepEqual(tags(studio(many, { selection: ["e", "b"], draft: "mira @Imagen 2" })), ["b2"]);
  assert.deepEqual(tags(studio(many, { draft: "mira @Imagen 5" })), ["e5"]);
  assert.deepEqual(tags(studio([piece("n", { note: { kind: "note", text: "x", color: "#fff" } }), piece("s", { sketch: true }), piece("a")])), ["a1"]);
  assert.match(looks(studio(many, { selection: ["a"], draft: "mira @Imagen 2" })).problem, /Falta la referencia @Imagen 2/);
  assert.match(looks(studio(many, { draft: "@Imagen 1 @Imagen 2 @Imagen 3 @Imagen 4 @Imagen 5" })).problem, /hasta 4/);
});

test("proyecto privado: ni una llamada", async () => {
  const s = studio(undefined, { zone: "private" });
  const out = await ask(s);
  assert.equal(out.ok, false);
  assert.match(out.text, /Los proyectos privados no salen a proveedores externos/);
  assert.equal(calls.length, 0);
});

test("si la sesión cambia o la pieza se retira, no sale nada más", async () => {
  assert.equal((await ask(studio(), context({ isOwner: () => false }))).ok, false);
  assert.equal((await ask(studio(), context({ heldBack: async (ids) => new Set(ids) }))).ok, false);
  assert.equal(calls.length, 0);
  let present = true;
  answers["assets/upload"] = () => ((present = false), reply({ asset_id: OTHER }));
  assert.equal((await ask(studio([piece("a")]), context({ heldBack: async (ids) => new Set(present ? [] : ids) }))).ok, false);
  assert.ok(!paths().includes("agent"));
});

test("la conversación previa traduce cada @Imagen a la de ahora y omite lo dicho de una imagen que ya no está", () => {
  const s = studio([piece("a"), piece("b")], {
    selection: ["b"],
    draft: "¿y ahora?",
    messages: [
      { id: "1", at: 1, from: "user", agent: true, text: "compara @Imagen 1 y @Imagen 2", refs: [{ id: "a", tag: "@Imagen 1" }, { id: "b", tag: "@Imagen 2" }] },
      { id: "2", at: 2, from: "noa", agent: true, text: "@Imagen 2 gana", refs: [{ id: "a", tag: "@Imagen 1" }, { id: "b", tag: "@Imagen 2" }] },
      { id: "3", at: 3, from: "noa", agent: true, text: "La cara de @Imagen 1", refs: [{ id: "retirada", tag: "@Imagen 1" }] },
      { id: "4", at: 4, from: "user", agent: true, text: "falló", refs: [] },
      { id: "5", at: 5, from: "noa", agent: true, tone: "error", text: "NOA tardó" },
    ],
  });
  assert.deepEqual(asked(s).history, [
    { role: "user", text: "compara «pieza a» y @Imagen 1", about: ["a", "b"] },
    { role: "assistant", text: "@Imagen 1 gana", about: ["a", "b"] },
  ]);
});

test("si una imagen de la que se habló se retira mientras se suben las otras, la pregunta no sale", async () => {
  const talk = (id, about) => ({ id: `m-${id}`, at: 1, from: "user", agent: true, text: `mira ${id}`, refs: [{ id: about, tag: "@Imagen 1" }] });
  const s = studio([piece("a"), piece("b")], { selection: ["b"], draft: "¿y ahora?", messages: [talk("uno", "a"), talk("dos", "b")] });
  assert.equal(asked(s).history.length, 2);
  let retired = false;
  answers["assets/upload"] = () => ((retired = true), reply({ asset_id: OTHER }));
  assert.equal((await ask(s, context({ heldBack: async (ids) => new Set(ids.filter((id) => retired && id === "a")) }))).ok, false);
  assert.deepEqual(paths(), ["projects", "assets/upload"]);
});

/** Lo que revisa la página: de cada pieza sale una imagen de galería; `moving` son los traslados en curso. */
const look = (extra = {}) => ({
  isPresent: () => true,
  originsOf: (id) => [{ origin: `g-${id}` }],
  retired: async () => [],
  moving: async () => [],
  ...extra,
});
const talk = (id) => ({ id: `m-${id}`, at: 1, from: "user", agent: true, text: `mira ${id}`, refs: [{ id, tag: "@Imagen 1" }] });
const later = (ms) => new Promise((done) => setTimeout(done, ms));

test("si A empieza a pasar a privada mientras se revisa B, no sale nada", async () => {
  const s = { ...studio([piece("a"), piece("b")], { draft: "¿y ahora?", messages: [talk("a"), talk("b")] }), visible: [] };
  const seen = [];
  let moving = [];
  const retired = async (origin) => {
    if (origin === "g-b") {
      await later(5);
      assert.deepEqual(seen, ["g-a"], "A ya se había revisado");
      moving = ["g-a"];
    }
    seen.push(origin);
    return [];
  };
  assert.equal((await ask(s, context({ heldBack: (ids) => heldBack(ids, look({ retired, moving: async () => moving })) }))).ok, false);
  assert.deepEqual(paths(), []);
});

test("si el traslado de A se confirma mientras se revisa B, tampoco sale nada", async () => {
  const s = { ...studio([piece("a"), piece("b")], { draft: "¿y ahora?", messages: [talk("a"), talk("b")] }), visible: [] };
  // A está reservada: su retirada no figura en el disco cuando se lee, y al confirmarse deja de estar en curso.
  let moving = ["g-a"];
  const retired = async (origin) => {
    if (origin === "g-b") {
      await later(5);
      moving = [];
    }
    return [];
  };
  assert.equal((await ask(s, context({ heldBack: (ids) => heldBack(ids, look({ retired, moving: async () => moving })) }))).ok, false);
  assert.deepEqual(paths(), []);
});

test("la pregunta que repite lo leído en A no sale con A en traslado, aunque no la nombre ni la lleve", async () => {
  const s = { ...studio([piece("a")], { draft: "¿Puedes usar LIRIO como sugeriste?", messages: [talk("a")] }), visible: [] };
  assert.deepEqual(asked(s).refs, []);
  let moving = ["g-a"];
  const guard = { heldBack: (ids) => heldBack(ids, look({ moving: async () => moving })) };
  const out = await ask(s, context(guard));
  assert.equal(out.ok, false);
  assert.match(out.text, /de su conversación se retiró o se está moviendo/);
  assert.deepEqual(paths(), []);
  moving = [];
  assert.equal((await ask(s, context(guard))).ok, true);
  assert.equal(calls.at(-1).body.message, "¿Puedes usar LIRIO como sugeriste?");
});

test("la revisión y el envío van en el turno de los traslados: uno que se pide a mitad espera a que salga", async () => {
  const s = { ...studio([piece("a")], { draft: "¿y ahora?", messages: [talk("a")] }), visible: [] };
  const order = [];
  let move, release;
  answers.agent = () => (order.push("agent"), new Promise((done) => (release = () => done(reply(ANSWER)))));
  const retired = async () => {
    move ??= navigator.locks.request("traslados", async () => void order.push("traslado"));
    await later(5);
    return [];
  };
  const known = { ...context().project, serverProjectId: PROJECT };
  const asking = ask(s, context({ project: known, heldBack: (ids) => heldBack(ids, look({ retired })), inTurn: (run) => navigator.locks.request("traslados", run) }));
  // El turno se suelta con el pedido en camino: el traslado no espera la respuesta de NOA.
  while (!move) await later(1);
  await move;
  assert.deepEqual(order, ["agent", "traslado"]);
  release();
  assert.equal((await asking).ok, true);
});

test("si la sesión cambia mientras se revisa, no sale", async () => {
  let owner = true;
  const known = { ...context().project, serverProjectId: PROJECT };
  const out = await ask(studio([]), context({ project: known, isOwner: () => owner, heldBack: async () => ((owner = false), new Set()) }));
  assert.equal(out.ok, false);
  assert.deepEqual(paths(), []);
});

test("propuesta sin imágenes que salió de lo hablado de A: con A en traslado no se envía nada", async () => {
  const s = studio([piece("a")], { draft: "" });
  const offered = { summary: "Cartel", prompt: "Un cartel que diga LIRIO", engine: "auto", width: 1080, height: 1350, refs: [], needsMask: false };
  const { plan } = proposalPlan(s.project, s.thread, offered, ["a"]);
  assert.deepEqual([plan.errors, plan.refs], [[], []]);
  let moving = ["g-a"];
  const submit = () =>
    submitStudioPlan({ ...plan, requestId: "req-1" }, [], context({ heard: ["a"], heldBack: (ids) => heldBack(ids, look({ moving: async () => moving })) }));
  const stopped = await submit();
  assert.deepEqual([stopped.sent, paths()], [false, []]);
  // Empieza con la orden ya reservada: no se genera.
  moving = [];
  answers.orders = () => ((moving = ["g-a"]), reply({ order_id: "o-1", status: "reserved", result: null }, 201));
  const late = await submit();
  assert.deepEqual([late.sent, paths()], [false, ["projects", "plans", "orders"]]);
});

test("lo que NOA dijo conociendo una imagen se calla con ella, aunque ese mensaje no la muestre", () => {
  const s = studio([piece("a", { sourceId: "g-a" }), piece("b")], {
    draft: "¿y ahora?",
    messages: [
      { id: "1", at: 1, from: "noa", agent: true, text: "En resumen: dice LIRIO", heard: ["a"] },
      { id: "2", at: 2, from: "noa", agent: true, text: "Te la preparo", refs: [{ id: "b", tag: "@Imagen 1" }], heard: ["b", "a"],
        proposal: { summary: "x", prompt: "Escribe LIRIO en @Imagen 1", engine: "auto", width: 1080, height: 1350, refs: [{ id: "b", tag: "@Imagen 1" }], needsMask: false } },
    ],
  });
  assert.deepEqual(asked(s).history.map((t) => t.about), [["a"], ["b", "a"]]);
  const after = (project) => ({ project, thread: project.threads[0], visible: project.assets });
  // Quitada del lienzo: no se cuenta ni se crea nada que salga de ella. Si se deshace, la propuesta vuelve a servir.
  const removed = after(removeAsset(s.project, "a"));
  assert.deepEqual(asked(removed).history, []);
  const { proposal, heard } = removed.thread.messages[1];
  assert.equal(proposal.state, undefined);
  assert.match(proposalPlan(removed.project, removed.thread, proposal, heard).plan.errors.join(" "), /conociendo una imagen que ya no está/);
  // Pasó a privada: la propuesta que pueda describirla se descarta.
  const retired = after(retireGalleryPieces(s.project, new Map([["g-a", ["t"]]])));
  assert.deepEqual(asked(retired).history, []);
  assert.equal(retired.thread.messages[1].proposal.state, "discarded");
});

test("lo escrito sobre una imagen retirada no sale hasta que se revisa", () => {
  const s = studio([piece("a", { sourceId: "g-a" }), piece("b")], { selection: ["a", "b"], draft: "En @Imagen 1 dice LIRIO" });
  s.thread.direction = { ...s.thread.direction, keep: "el LIRIO de @Imagen 1" };
  const project = retireGalleryPieces(s.project, new Map([["g-a", ["t"]]]));
  const [thread] = project.threads;
  assert.match(agentLooks(project, thread, project.assets, thread.draft).problem, /ya no está.*No se envió nada/);
  const next = { project, thread: { ...thread, draft: "¿qué ves?" }, visible: project.assets };
  assert.doesNotMatch(asked(next).canvasSummary, /LIRIO/);
  // Tampoco al aprobar una propuesta: «Conservar» entra en el plan.
  const offered = { summary: "x", prompt: "Un afiche", engine: "auto", width: 1080, height: 1350, refs: [], needsMask: false };
  const errors = (t, offer = offered) => proposalPlan(project, t, offer).plan.errors.join(" ");
  assert.match(errors(thread), /«Conservar».*ya no está.*borra «\[imagen retirada\]»/);
  assert.match(errors({ ...thread, direction: { ...thread.direction, keep: "" } }, { ...offered, prompt: "LIRIO de [imagen retirada]" }), /El texto de la propuesta/);
  assert.equal(errors({ ...thread, direction: { ...thread.direction, keep: "" } }), "");
  // Una que sigue en el proyecto pero no va en este pedido se explica distinto.
  assert.match(errors({ ...thread, direction: { ...thread.direction, keep: "el logo de @Imagen 1" } }), /no es parte de esta propuesta/);
});

test("la pregunta de la persona también recuerda de qué se venía hablando", () => {
  const s = studio([piece("a")], {
    draft: "¿y ahora?",
    messages: [
      { id: "1", at: 1, from: "noa", agent: true, text: "Dice LIRIO", heard: ["a"] },
      { id: "2", at: 2, from: "user", agent: true, text: "¿Puedes usar LIRIO como sugeriste?", heard: ["a"] },
    ],
  });
  assert.equal(asked(s).history.length, 2);
  const project = removeAsset(s.project, "a");
  assert.deepEqual(asked({ project, thread: project.threads[0], visible: [] }).history, []);
});

test("el pedido al que se le quitó una imagen retirada no vuelve a salir como conversación", () => {
  const s = studio([piece("a"), piece("b")], { selection: ["a", "b"], draft: "la cara de @Imagen 1 en @Imagen 2" });
  const plan = { ...buildPlan(s.project, s.thread), requestId: "req-1" };
  s.thread.messages = [{ id: "1", at: 1, from: "user", text: plan.source, plan }];
  s.thread.draft = "¿y ahora?";
  assert.equal(asked(s).history.length, 1);
  const project = removeAsset(s.project, "a");
  assert.deepEqual(asked({ project, thread: project.threads[0], visible: project.assets }).history, []);
});

test("el resumen del lienzo no nombra las piezas que no se mandan ni sus puntos", () => {
  let s = studio([piece("a"), piece("secreta", { width: 321 })], { draft: "mira @Imagen 1" });
  const thread = addPoint(s.thread, "secreta", 0.5, 0.5).thread;
  s = { ...s, thread: { ...thread, selection: [], draft: "mira @Imagen 1", points: thread.points.map((p) => ({ ...p, note: "nota aparte" })) } };
  const { canvasSummary: summary, refs } = asked(s);
  assert.deepEqual(refs.map((r) => r.id), ["a"]);
  assert.match(summary, /pieza a/);
  assert.match(summary, /Imagen sin enviar · 321 × 1350/);
  assert.doesNotMatch(summary, /pieza secreta|nota aparte/);
});

test("propuesta sobre @Imagen 2: se renumera en las referencias y en el texto, y /plans recibe «gpt»", async () => {
  const s = studio([piece("a"), piece("b")], { selection: ["a", "b"], draft: "hazla nocturna" });
  const request = asked(s);
  const answer = parseAgentAnswer(offer(), ["@Imagen 1", "@Imagen 2"]);
  const proposal = studioProposal(answer.proposal, request, s.thread.direction.output);
  assert.deepEqual(proposal.refs, [{ id: "b", tag: "@Imagen 2" }]);
  const { plan } = proposalPlan(s.project, s.thread, proposal);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.refs.map((r) => [r.id, r.tag]), [["b", "@Imagen 1"]]);
  assert.equal(plan.source, "Pasa @Imagen 1 a una escena nocturna y conserva el logo de @Imagen 1.");
  assert.equal(proposalPlan(s.project, s.thread, { ...proposal, summary: "@Imagen 2 de noche" }).summary, "@Imagen 1 de noche");
  assert.equal(plan.engine, "gpt-image-2.6-sunburst");
  assert.deepEqual([plan.output.width, plan.output.height, plan.output.count], [1080, 1350, 1]);

  const out = await submitStudioPlan({ ...plan, requestId: "req-1" }, s.project.assets, context());
  assert.ok(out.image);
  const sent = calls.find((c) => c.path === "plans").body;
  assert.equal(sent.engine, "gpt");
  assert.equal(sent.refs.length, 1);
  assert.equal(sent.text, plan.source);
  assert.ok(!JSON.stringify(calls).includes('"gpt-image-2.6"'));
});

test("motores: clave de /plans; FLUX y Recraft con su nombre, y «auto» como lo resuelve el servidor", () => {
  assert.deepEqual(PLAN_ENGINES, {
    auto: "auto", "gpt-image-2.6": "gpt", "gpt-image-2.6-flare": "gpt", "gpt-image-2.6-sunburst": "gpt", "gemini-nano-banana-3": "nbp", "grok-imagine-image-2.0": "grok",
  });
  const s = studio([piece("a"), piece("b")]);
  const plan = (engine, refs, prompt = "Una textura de catálogo") =>
    proposalPlan(s.project, s.thread, { summary: "x", prompt, engine, width: 1080, height: 1350, refs, needsMask: false }).plan;
  const [a, b] = [{ id: "a", tag: "@Imagen 1" }, { id: "b", tag: "@Imagen 2" }];
  assert.deepEqual([plan("auto", []).engine, plan("auto", []).engineKey], ["gpt-image-2.6-flare", "gpt"]);
  assert.deepEqual([plan("auto", [a, b]).engine, plan("auto", [a, b]).engineKey], ["gemini-nano-banana-3", "nbp"]);
  assert.equal(plan("gemini-nano-banana-3", [a]).engineKey, "nbp");
  assert.deepEqual([plan("flux-3-image", [a]).engine, plan("flux-3-image", [a]).engineKey, plan("flux-3-image", [a]).operation], ["flux-3-image", undefined, "edit"]);
  assert.deepEqual([plan("gpt-image-2.6-flare", [a]).engine, plan("gpt-image-2.6-sunburst", []).engine], ["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"]);
  // Un vector se crea desde cero: la imagen que NOA miró no va, salvo que el texto la nombre, y entonces no se puede crear.
  const vector = plan("recraftv4_vector", [a], "Un ícono de café");
  assert.deepEqual([vector.engine, vector.engineKey, vector.operation, vector.refs, vector.output.format, vector.errors], ["recraftv4_vector", undefined, "generate_vector", [], "svg", []]);
  assert.match(plan("recraftv4_vector", [a], "Un ícono como @Imagen 1").errors.join(" "), /desde cero/);
  // Al editar el texto se nombró otro motor: la clave de NOA ya no vale.
  const edited = plan("gpt-image-2.6", [a], "con @grok, en lima");
  assert.deepEqual([edited.engine, edited.engineKey], ["grok-imagine-image-2.0", undefined]);
});

test("una propuesta que apunta a algo que no tiene no se puede crear", () => {
  const s = studio([piece("a"), piece("b")]);
  const errors = (extra) =>
    proposalPlan(s.project, s.thread, { summary: "x", prompt: "Edita @Imagen 2", engine: "auto", width: 1080, height: 1350, refs: [{ id: "b", tag: "@Imagen 2" }], needsMask: false, ...extra }).plan.errors.join(" ");
  assert.equal(errors({}), "");
  assert.match(errors({ prompt: "Edita @Imagen 2 como @Imagen 1" }), /@Imagen 1 no es parte de esta propuesta/);
  assert.match(errors({ refs: [{ id: "borrada", tag: "@Imagen 2" }] }), /ya no está en el proyecto/);
  // Con la operación explícita el servidor no interpreta el texto: «amplia» ya no frena un pedido.
  assert.equal(errors({ refs: [], prompt: "Una toma amplia de la playa" }), "");
});

test("zonas: la imagen marcada pasa a ser la primera y su nota se renumera", () => {
  const s = studio([piece("a"), piece("b")], { selection: ["a", "b"] });
  let thread = addPoint(s.thread, "b", 0.5, 0.5).thread;
  thread = { ...thread, points: thread.points.map((p) => ({ ...p, note: "como @Imagen 1" })) };
  const { plan } = proposalPlan(s.project, thread, {
    summary: "x", prompt: "Cambia el fondo de @Imagen 2 por el de @Imagen 1", engine: "auto", width: 1080, height: 1350,
    refs: [{ id: "a", tag: "@Imagen 1" }, { id: "b", tag: "@Imagen 2" }], needsMask: true,
  });
  assert.deepEqual(plan.refs.map((r) => r.id), ["b", "a"]);
  assert.equal(plan.source, "Cambia el fondo de @Imagen 1 por el de @Imagen 2");
  assert.equal(plan.points[0].note, "como @Imagen 2");
  assert.equal(plan.engineKey, "gpt");
});

test("respuestas fuera de contrato no llegan al hilo", async () => {
  const tags = ["@Imagen 1", "@Imagen 2"];
  for (const bad of [
    null, "hola", {}, { action: "reply", reply: " " }, { action: "render", reply: "x" }, { action: "canvas_action", reply: "x", canvas_command: "delete" },
    { action: "propose_render", reply: "x", proposal: null }, offer({ engine: "dall-e" }), offer({ format: "21:9" }), offer({ prompt: "" }),
    offer({ ref_tags: ["@Imagen 3"] }), offer({ prompt: "usa @Imagen 7" }), offer({ ref_tags: null }),
  ])
    assert.equal(parseAgentAnswer(bad, tags), null, JSON.stringify(bad));
  // Nombrada en el texto pero no en la lista: entra igual, para que no apunte a otra.
  assert.deepEqual(parseAgentAnswer(offer({ ref_tags: [] }), tags).proposal.tags, ["@Imagen 2"]);
  // Un vector no usa la imagen, pero queda en la propuesta: si después se nombra otro motor, la lleva.
  assert.deepEqual(parseAgentAnswer(offer({ engine: "recraftv4_vector", prompt: "Un ícono de café", ref_tags: ["@Imagen 1"] }), tags).proposal.tags, ["@Imagen 1"]);
  answers.agent = () => reply({ action: "render" });
  assert.match((await ask(studio())).text, /No entendí la respuesta/);
});

test("errores del servidor: motivo claro, sin reintentar y sin cargos", async () => {
  for (const [status, detail, expected] of [
    [401, "x", /sesión venció/],
    [403, "Sólo el piloto", /no tiene acceso.*Sólo el piloto/],
    [403, "Una referencia es privada: no se usa en un proyecto general.", /^Una referencia es privada: no se usa en un proyecto general\. No/],
    [404, "Not Found", /no está activado/],
    [404, "Imagen no encontrada.", /^Imagen no encontrada\. No hubo cargos/],
    [422, "Las imágenes pesan demasiado.", /pesan demasiado\. No/],
    [422, [{ loc: ["body"], msg: "x" }], /no pudo leer este mensaje/],
    [502, "El director creativo tardó demasiado. Intenta de nuevo.", /tardó demasiado/],
    [500, undefined, /no está disponible/],
  ]) {
    calls = [];
    answers.agent = () => reply({ detail }, status);
    const out = await ask(studio([]));
    assert.equal(out.ok, false);
    assert.match(out.text, expected);
    assert.match(out.text, /No hubo cargos\.$/);
    assert.equal(calls.filter((c) => c.path === "agent").length, 1);
  }
  globalThis.fetch = async () => { throw new DOMException("t", "TimeoutError"); };
  assert.match((await ask(studio([]))).text, /tardó demasiado/);
});

test("proyecto del servidor: se usa el que hay; si ya no existe se crea otro y se pregunta ahí", async () => {
  const known = (id) => context({ project: { ...context().project, serverProjectId: id } });
  await ask(studio([]), known(PROJECT));
  assert.deepEqual(paths(), ["agent"]);
  calls = [];
  answers.agent = ({ body }) => (body.project_id === OTHER ? reply({ detail: "Proyecto no encontrado." }, 404) : reply(ANSWER));
  const ctx = known(OTHER);
  assert.equal((await ask(studio([]), ctx)).ok, true);
  assert.deepEqual(paths(), ["agent", "projects", "agent"]);
  assert.deepEqual(ctx.seen.projects, [PROJECT]);
});

test("preguntar y crear a la vez con un proyecto que ya no existe crean uno solo", async () => {
  const stale = "88888888-8888-4888-8888-888888888888";
  const missing = () => reply({ detail: "Proyecto no encontrado." }, 404);
  answers.projects = async ({ body }) => (body.id === stale ? missing() : (await new Promise((done) => setTimeout(done, 5)), reply({ id: body.id ?? PROJECT }, 201)));
  answers.agent = ({ body }) => (body.project_id === stale ? missing() : reply(ANSWER));
  const known = () => context({ project: { ...context().project, serverProjectId: stale } });
  const s = studio([], { draft: "un afiche" });
  const create = (requestId) => submitStudioPlan({ ...buildPlan(s.project, s.thread), requestId }, [], known());
  const [asking, creating] = await Promise.all([ask(s, known()), create("req-1")]);
  assert.ok(asking.ok && creating.image);
  // Una que empezó antes y llega después tampoco crea otro.
  assert.ok((await create("req-2")).image);
  assert.equal(calls.filter((c) => c.path === "projects" && !c.body.id).length, 1);
  assert.deepEqual([...new Set(calls.filter((c) => c.path === "plans").map((c) => c.body.project_id))], [PROJECT]);
});

test("dos pestañas con el mismo proyecto que ya no existe, o todavía sin crear, dan de alta uno solo", async () => {
  const stale = "77777777-7777-4777-8777-777777777777";
  let made = 0;
  const missing = () => reply({ detail: "Proyecto no encontrado." }, 404);
  answers.projects = async ({ body }) => {
    if (body.id === stale) return missing();
    await later(5);
    return reply({ id: body.id ?? [PROJECT, OTHER][made++] }, 201);
  };
  answers.agent = ({ body }) => (body.project_id === stale ? missing() : reply(ANSWER));
  const s = studio([], { draft: "un afiche" });
  for (const serverProjectId of [stale, undefined]) {
    calls = [];
    made = 0;
    const project = { ...context().project, serverProjectId };
    const [here, there] = [context({ project }), context({ project })];
    const [asking, creating] = await Promise.all([
      ask(s, here),
      otherTab.submitStudioPlan({ ...buildPlan(s.project, s.thread), requestId: "req-1" }, [], there),
    ]);
    assert.ok(asking.ok && creating.image);
    assert.equal(calls.filter((c) => c.path === "projects" && !c.body.id).length, 1);
    assert.deepEqual([here.seen.projects.at(-1), there.seen.projects.at(-1)], [PROJECT, PROJECT]);
    assert.equal(calls.findLast((c) => c.path === "agent").body.project_id, PROJECT);
    assert.equal(calls.find((c) => c.path === "plans").body.project_id, PROJECT);
    // Otra cuenta en el mismo navegador no hereda el proyecto.
    await ask(s, context({ project, owner: "u2" }));
    assert.equal(calls.filter((c) => c.path === "projects" && !c.body.id).length, 2);
  }
});

test("una propuesta se toma una sola vez entre pestañas; si no se envió, se puede volver a tomar", async () => {
  const both = await Promise.all([claimOffer("u1", "msg-1"), otherTab.claimOffer("u1", "msg-1")]);
  assert.deepEqual(both, [{ requestId: "req-msg-1-1" }, { problem: "busy" }]);
  assert.equal(offerIsFree("u1", "msg-1"), false);
  // No llegó a reservar: la misma llave. Reservó y no se ejecutó: una nueva.
  await settleOffer("u1", "msg-1", "req-msg-1-1", "free", false);
  assert.equal(offerIsFree("u1", "msg-1"), true);
  assert.deepEqual(await otherTab.claimOffer("u1", "msg-1"), { requestId: "req-msg-1-1" });
  await otherTab.settleOffer("u1", "msg-1", "req-msg-1-1", "free", true);
  assert.deepEqual(await claimOffer("u1", "msg-1"), { requestId: "req-msg-1-2" });
  await settleOffer("u1", "msg-1", "req-msg-1-2", "used", true);
  assert.deepEqual(await otherTab.claimOffer("u1", "msg-1"), { problem: "used" });
  assert.deepEqual(await claimOffer("u2", "msg-1"), { requestId: "req-msg-1-1" });
  // El proyecto había cambiado en otra pestaña: sin nota previa sigue sin saberse; con ella, queda como estaba.
  await settleOffer("u2", "msg-1", "req-msg-1-1", "undo", false);
  assert.equal(offerIsFree("u2", "msg-1"), false);
  assert.deepEqual(await claimOffer("u2", "msg-1"), { requestId: "req-msg-1-1" });
  await settleOffer("u2", "msg-1", "req-msg-1-1", "free", false);
  await claimOffer("u2", "msg-1");
  await settleOffer("u2", "msg-1", "req-msg-1-1", "undo", false);
  assert.equal(offerIsFree("u2", "msg-1"), true);
});

test("si se perdió la nota pero el servidor recuerda la llave, no se repite ni se vuelve a ofrecer", async () => {
  answers.orders = () => reply({ detail: "Esa clave ya se usó con otro pedido." }, 409);
  const s = studio([], { draft: "un afiche" });
  const out = await submitStudioPlan({ ...buildPlan(s.project, s.thread), requestId: "req-msg-1-1" }, [], context());
  assert.deepEqual([out.sent, out.ran], [false, true]);
  assert.match(out.text, /ya se había enviado antes/);
  assert.ok(!paths().some((p) => p.endsWith("render")));
});

test("una imagen del lienzo que no se puede leer no frena la pregunta; si se la nombró, sí", async () => {
  const gif = piece("v", { src: "data:image/gif;base64,R0lGODlh" });
  const out = await ask(studio([gif, piece("b")]));
  assert.deepEqual(calls.at(-1).body.refs.map((r) => r.tag), ["@Imagen 2"]);
  assert.deepEqual(out.refs.map((r) => r.id), ["b"]);
  calls = [];
  const named = await ask(studio([gif, piece("b")], { draft: "describe @Imagen 1" }));
  assert.match(named.text, /@Imagen 1: usa una imagen PNG, JPG o WebP/);
  assert.ok(!paths().includes("agent"));
});

test("Grok con 4:5: el plan sale en 3:4 con aviso y el servidor recibe una medida que coincide", async () => {
  const s = studio([], { draft: "un afiche", engine: "grok-imagine-image-2.0" });
  const plan = buildPlan(s.project, s.thread);
  assert.deepEqual([plan.output.width, plan.output.height], [1080, 1440]);
  assert.match(plan.warnings.join(" "), /3:4 \(1080 × 1440\)/);
  assert.equal(s.thread.direction.output.height, 1350);
  assert.equal(asked(s).format, "3:4");
  const out = await submitStudioPlan({ ...plan, requestId: "req-1" }, [], context());
  assert.ok(out.image);
  assert.deepEqual(calls.find((c) => c.path === "plans").body.output, { count: 1, w: 1080, h: 1440 });
  assert.equal(calls.find((c) => c.path === "orders").body.aspect_ratio, "3:4");
});

test("formato: el más parecido; si NOA lo respeta queda la medida exacta, y si no, la del menú", () => {
  assert.equal(agentFormat({ width: 2520, height: 1080 }), "16:9");
  assert.equal(agentFormat({ width: 1200, height: 628 }), "16:9");
  assert.equal(agentFormat({ width: 1000, height: 1000 }), "1:1");
  const s = studio([], { draft: "un afiche" });
  const size = (format) => {
    const { proposal } = parseAgentAnswer(offer({ prompt: "Un afiche", ref_tags: [], format }), []);
    const { width, height } = studioProposal(proposal, asked(s), s.thread.direction.output);
    return [width, height];
  };
  assert.deepEqual(size("4:5"), [1080, 1350]);
  assert.deepEqual(size("16:9"), [1920, 1080]);
  // Panorámico: NOA lo recibe como 16:9 y lo respeta; si la persona pidió 16:9, es 16:9.
  s.thread.direction = { ...s.thread.direction, output: { ...s.thread.direction.output, width: 2520, height: 1080 } };
  assert.deepEqual(size("16:9"), [2520, 1080]);
  s.thread.draft = "un afiche en 16:9";
  assert.deepEqual(size("16:9"), [1920, 1080]);
});

/* --------------------------------------------------- medidas, boceto y herramientas */

test("a NOA le llegan la marca, la medida de cada imagen y cuál es un boceto", async () => {
  const s = studio([piece("a", { width: 2000, height: 1500.4 }), piece("b", { operation: "Boceto anotado" }), piece("c", { sketch: true, width: 0 })], { selection: ["a", "b", "c"] });
  s.project.brand = { name: "Café", ink: "#111111", accent: "#222222", paper: "#333333" };
  await ask(s);
  const { body } = calls.at(-1);
  assert.deepEqual(body.brand, { name: "Café", ink: "#111111", accent: "#222222", paper: "#333333", tone: "" });
  assert.deepEqual(body.refs.map((r) => [r.tag, r.width, r.height, r.is_sketch]), [
    ["@Imagen 1", 2000, 1500, false], ["@Imagen 2", 1080, 1350, true], ["@Imagen 3", null, 1350, true],
  ]);
  assert.deepEqual(Object.keys(body.refs[0]).sort(), ["height", "id", "is_sketch", "name", "role", "tag", "width"]);
  assert.ok(calls.some((c) => c.path === "projects" && c.body.client_key));
  // El motor del hilo, con el nombre que usa el agente.
  for (const [engine, name] of [["flux-3-image", "flux-3-image"], ["recraftv4_vector", "recraftv4_vector"], ["gpt-image-2.6-flare", "gpt-image-2.6"], ["topaz", "auto"], ["recraft", "auto"]])
    assert.equal(asked(studio([], { engine })).engine, name);
});

const act = (extra = {}) => ({
  action: "tool_action", reply: "La preparo.", canvas_command: null, proposal: null,
  tool_proposal: { tool: "upscale_topaz", ref_tag: "@Imagen 1", summary: "Ampliar para imprimir", scale: 2, model: "topaz-wonder-3.5", ...extra },
});

test("herramienta propuesta: las tres se leen y fuera de contrato no llega nada", () => {
  const tags = ["@Imagen 1", "@Imagen 2"];
  const read = (extra) => parseAgentAnswer(act(extra), tags);
  assert.deepEqual(read(), {
    action: "tool_action", reply: "La preparo.",
    tool: { tool: "upscale_topaz", tag: "@Imagen 1", summary: "Ampliar para imprimir", scale: 2, model: "topaz-wonder-3.5" },
  });
  assert.deepEqual(read({ scale: 4, model: "topaz-recover-3" }).tool, { tool: "upscale_topaz", tag: "@Imagen 1", summary: "Ampliar para imprimir", scale: 4, model: "topaz-recover-3" });
  assert.deepEqual([read({ scale: null, model: null }).tool.scale, read({ scale: null, model: null }).tool.model], [2, "topaz-wonder-3.5"]);
  for (const tool of ["remove_bg", "vectorize_svg"])
    assert.deepEqual(read({ tool, ref_tag: "@imagen 2", summary: "", scale: null, model: null }).tool, { tool, tag: "@Imagen 2", summary: "La preparo." });
  for (const bad of [{ tool: "delete" }, { ref_tag: "@Imagen 3" }, { ref_tag: null }, { scale: 3 }, { scale: "2" }, { model: "topaz-9" }]) assert.equal(read(bad), null, JSON.stringify(bad));
  assert.equal(parseAgentAnswer({ ...act(), tool_proposal: null }, tags), null);
  assert.equal(parseAgentAnswer(act(), []), null);
});

test("de la herramienta aprobada sale el plan exacto; si la imagen cambió, no cabe o se fue, se avisa", async () => {
  const s = studio([piece("a"), piece("b")]);
  const request = asked(s);
  const offer = (extra) => studioToolProposal(parseAgentAnswer(act({ ref_tag: "@Imagen 2", ...extra }), ["@Imagen 1", "@Imagen 2"]).tool, request.refs);
  const see = (o, project = s.project) => toolOffer(project, s.thread.id, o);
  const up = see(offer());
  assert.deepEqual([up.problems, up.changed, up.plan.refs[0].id, up.plan.output.width, up.plan.output.height], [[], false, "b", 2160, 2700]);
  assert.match(see(offer({ scale: 4 })).problems.join(" "), /4096 px por lado.*Ampliar/);
  const resized = { ...s.project, assets: s.project.assets.map((a) => (a.id === "b" ? { ...a, width: 540, height: 675 } : a)) };
  assert.deepEqual([see(offer(), resized).changed, see(offer(), resized).plan.output.width], [true, 1080]);
  assert.match(see(offer(), removeAsset(s.project, "b")).problems.join(" "), /ya no está/);
  assert.match(see(offer(), { ...s.project, zone: "private" }).problems.join(" "), /privados/);
  const vector = see(offer({ tool: "vectorize_svg" })).plan;
  await submitStudioPlan({ ...vector, requestId: "req-1" }, [s.project.assets[1]], context());
  const { operation, engine, refs } = calls.find((c) => c.path === "plans").body;
  assert.deepEqual([operation, engine, refs.length], ["vectorize", "Recraft · vectorización", 1]);
});

test("herramienta sin decidir: se descarta si su imagen se retiró, y NOA recuerda qué se decidió", () => {
  const s = studio([piece("a", { sourceId: "g-1" }), piece("b")]);
  const toolProposal = { tool: "remove_bg", summary: "Quitar el fondo", ref: { id: "a", tag: "@Imagen 1" }, width: 10, height: 10 };
  const say = (extra) => ({ id: "m", at: 1, from: "noa", agent: true, text: "La preparo.", refs: [{ id: "a", tag: "@Imagen 1" }], toolProposal: { ...toolProposal, ...extra } });
  s.thread.messages = [say()];
  const after = retireGalleryPieces(s.project, new Map([["g-1", ["x"]]]));
  assert.equal(after.threads[0].messages[0].toolProposal.state, "discarded");
  s.thread.messages = [say({ state: "approved" })];
  assert.match(asked(s).history[0].text, /\[Herramienta aprobada: Quitar el fondo\]/);
});

test("un SVG en el lienzo no deja sin servicio al Agente: se salta sin mover los números, y si se nombra se explica", async () => {
  const logo = piece("logo", { src: "https://cdn.koai360.com/noa/logo.svg", serverAssetId: "99999999-9999-4999-8999-999999999999", serverAssetKey: "x" });
  const s = studio([logo, piece("b")], { draft: "¿Cómo va?" });
  s.thread.selection = [];
  const look = (text) => agentLooks(s.project, s.thread, s.project.assets, text);
  assert.deepEqual(look("¿Cómo va?").refs.map((r) => [r.id, r.tag]), [["b", "@Imagen 2"]]);
  assert.deepEqual(look("Mira @Imagen 2").refs.map((r) => r.id), ["b"]);
  assert.match(look("Mira @Imagen 1").problem, /es un SVG/);
});

test("SVG pedido en Dirección: una propuesta en Auto desde cero sale como vector; otro motor avisa que entrega PNG", () => {
  const s = studio([]);
  s.thread.direction = { ...s.thread.direction, output: { ...s.thread.direction.output, format: "svg" } };
  const offer = { summary: "Logo", prompt: "Un logo de panadería", engine: "auto", width: 1080, height: 1080, refs: [], needsMask: false };
  const vector = proposalPlan(s.project, s.thread, offer).plan;
  assert.deepEqual([vector.engine, vector.output.format, vector.operation, vector.errors, vector.engineKey], ["recraftv4_vector", "svg", "generate_vector", [], undefined]);
  for (const extra of [{ prompt: "@auto Un logo de panadería" }, { prompt: "@auto Un logo de panadería", engine: "gpt-image-2.6" }]) {
    const open = proposalPlan(s.project, s.thread, { ...offer, ...extra }).plan;
    assert.deepEqual([open.engine, open.output.format, open.errors], ["recraftv4_vector", "svg", []]);
  }
  const grok = proposalPlan(s.project, s.thread, { ...offer, prompt: "@grok Un logo de panadería" }).plan;
  assert.deepEqual([grok.engine, grok.output.format, grok.errors], ["grok-imagine-image-2.0", "png", []]);
  assert.match(grok.warnings.join(" "), /pediste SVG/);
  // Cambiar de motor en el texto no deja afuera la imagen que muestra la tarjeta.
  const seen = studio([piece("a")]);
  seen.thread.direction = s.thread.direction;
  const kept = proposalPlan(seen.project, seen.thread, { ...offer, engine: "recraftv4_vector", prompt: "@gpt Deja el fondo azul", refs: [{ id: "a", tag: "@Imagen 1" }] }).plan;
  assert.deepEqual([kept.engine, kept.operation, kept.refs.map((r) => r.id), kept.output.format], ["gpt-image-2.6-sunburst", "edit", ["a"], "png"]);
  const auto = proposalPlan(seen.project, seen.thread, { ...offer, engine: "recraftv4_vector", prompt: "@auto Deja el fondo azul", refs: [{ id: "a", tag: "@Imagen 1" }] }).plan;
  assert.deepEqual([auto.engine, auto.operation, auto.refs.map((r) => r.id), auto.output.format], ["gpt-image-2.6-sunburst", "edit", ["a"], "png"]);
  const raster = proposalPlan(s.project, s.thread, { ...offer, engine: "gpt-image-2.6" }).plan;
  assert.equal(raster.output.format, "png");
  assert.match(raster.warnings.join(" "), /pediste SVG y .* entrega PNG/);
});
