// node --test src/components/studio/noa44.submit.test.mjs   (Node ≥ 24, sin dependencias)
// El conector `/api/noa44/*` contra un servidor simulado: orden de las llamadas, idempotencia y cobros.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import { addPoint, buildPlan, hasRecentOrder, mergeCharges, newProject, newThread, ORDER_LIMIT } from "../../lib/noa44StudioTypes.ts";

// `import.meta.env` lo pone Vite; aquí no existe.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/src/lib/api.ts")) return loaded;
    return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
  },
});
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => "token", setItem() {}, removeItem() {} }, configurable: true });
const { listStudioCharges, localCharges, recoverStudioOrder, studioAssetKey, studioRenderOptions, submitStudioPlan } = await import("../../lib/api.ts");

const PROJECT = "11111111-1111-4111-8111-111111111111";
const UPLOADED = "22222222-2222-4222-8222-222222222222";
const GALLERY = "33333333-3333-4333-8333-333333333333";
const RESULT = "44444444-4444-4444-8444-444444444444";
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const URL_OUT = "https://cdn.koai360.com/noa/chat-0123456789ab.png";
const EVENT = {
  provider: "OpenAI", model: "gpt-image-2.6-sunburst", project_id: PROJECT, client: "Cliente", asset_id: RESULT,
  request_id: "r-1", event_id: "e-1", occurred_at: "2026-12-25T15:00:00.123456+00:00", status: "confirmed",
  operation: "editar", currency: "USD", cost_usd: "0.0700000000",
};
const RENDERED = { image_generated: true, image_url: URL_OUT, asset_id: RESULT, model: EVENT.model, width: 1088, height: 1344, event: EVENT };

let calls;
let answers;
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const path = (url) => new URL(url).pathname;

beforeEach(() => {
  calls = [];
  answers = {
    "/api/noa44/projects": () => reply({ id: PROJECT }, 201),
    "/api/noa44/assets/upload": () => reply({ asset_id: UPLOADED }),
    "/api/noa44/plans": () => reply({ plan_id: "plan-1" }, 201),
    "/api/noa44/orders": () => reply({ order_id: "o-1", status: "reserved", result: null }, 201),
    "/api/noa44/orders/o-1/render": () => reply(RENDERED),
  };
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ path: path(url), url: String(url), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    const answer = answers[path(url)];
    if (!answer) throw new Error(`sin respuesta simulada para ${url}`);
    return answer(calls.at(-1));
  };
});

const piece = (id, extra = {}) => ({ id, name: `pieza ${id}`, src: PNG, width: 10, height: 10, x: 0, y: 0, ...extra });

/** Un pedido como lo arma el lienzo. */
function order(assets = [piece("a")], { draft = "cambia el fondo de @Imagen 1", engine = "auto", zone = "general", points = false } = {}) {
  const project = newProject("Proyecto", "Cliente", zone, 1);
  project.assets = assets;
  let thread = { ...newThread("Hilo", engine), draft, selection: assets.map((a) => a.id) };
  if (points) thread = addPoint(thread, assets[0].id, 0.5, 0.5).thread;
  project.threads = [thread];
  const plan = { ...buildPlan(project, thread), requestId: "req-0001-abcd" };
  return { plan, inputs: assets };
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
    onOrder: async (order) => (seen.orders.push([order, paths()]), true),
    measure: async () => ({ width: 5, height: 6 }),
    ...extra,
  };
}
const send = ({ plan, inputs }, ctx = context()) => submitStudioPlan(plan, inputs, ctx);
const paths = () => calls.map((c) => c.path.replace("/api/noa44/", ""));

test("camino completo: proyecto, subida, plan, orden con la llave del plan y render", async () => {
  const ctx = context();
  const out = await send(order(), ctx);
  assert.deepEqual(paths(), ["projects", "assets/upload", "plans", "orders", "orders/o-1/render"]);
  const [project, upload, plan, ordered] = calls;
  assert.equal(project.body.private, false);
  assert.equal(project.body.brand.tone, "");
  assert.equal(upload.body.get("file").type, "image/png");
  assert.deepEqual(plan.body.refs, [{ id: UPLOADED, name: "pieza a", role: "Base" }]);
  assert.deepEqual(plan.body.output, { count: 1, w: 1080, h: 1350 });
  assert.equal(plan.body.engine, "gpt-image-2.6-sunburst");
  assert.deepEqual(ordered.body, { plan_id: "plan-1", variant: 1, idempotency_key: "req-0001-abcd", size: "1088x1360" });
  assert.equal(out.sent, true);
  assert.deepEqual(out.image, { url: URL_OUT, assetId: RESULT, width: 1088, height: 1344 });
  assert.equal(out.event.cost_usd, 0.07);
  assert.equal(out.text, "Imagen lista en el lienzo.");
  assert.match(out.detail, /gpt-image-2\.6-sunburst.*Costo confirmado: \$0\.07/);
  // La orden queda anotada ANTES de generar: con eso se recupera si se corta la conexión.
  assert.deepEqual(ctx.seen.orders, [[{ orderId: "o-1", body: ordered.body }, ["projects", "assets/upload", "plans", "orders"]]]);
  assert.deepEqual(ctx.seen.projects, [PROJECT]);
  assert.deepEqual(ctx.seen.assets, [["a", UPLOADED, await studioAssetKey(PNG)]]);
});

test("galería por su id y lo ya subido no se vuelven a subir; si cambiaron los píxeles, sí", async () => {
  const known = { serverAssetId: RESULT, serverAssetKey: await studioAssetKey(PNG) };
  const other = "data:image/png;base64,iVBORw0KGg0=";
  await send(order([piece("a", { sourceId: GALLERY, src: other }), piece("b", known)]));
  assert.ok(!paths().includes("assets/upload"));
  assert.deepEqual(calls.find((c) => c.path.endsWith("plans")).body.refs.map((r) => r.id), [GALLERY, RESULT]);
  calls = [];
  await send(order([piece("b", { ...known, serverAssetKey: "de otros píxeles" })]));
  assert.ok(paths().includes("assets/upload"));
});

test("la misma imagen dos veces se frena sin gastar: el servidor la nombra por contenido", async () => {
  const twice = await send(order([piece("a"), piece("b")]));
  assert.match(twice.text, /son la misma imagen/);
  assert.equal(calls.length, 0);
  // Distinto `src`, pero el servidor responde el mismo id.
  const same = await send(order([piece("a"), piece("b", { src: "data:image/png;base64,iVBORw0KGg0=" })]));
  assert.equal(same.sent, false);
  assert.match(same.text, /son la misma imagen/);
  assert.ok(!paths().includes("plans"));
});

function svg() {
  const request = order([], { draft: "un logo nuevo" });
  request.plan.output = { ...request.plan.output, format: "svg" };
  return request;
}

const panorama = () => {
  const request = order([], { draft: "@grok un afiche" });
  request.plan.output = { ...request.plan.output, width: 2520, height: 1080 };
  return request;
};

test("privado, zonas sin máscara confirmada, motor sin conectar o formato imposible: no sale ni una llamada", async () => {
  for (const request of [
    order([], { draft: "un catálogo de gorras" }),
    svg(),
    order([piece("a")], { draft: "vectoriza @Imagen 1" }),
    order([piece("a")], { zone: "private" }),
    order([piece("a")], { points: true }),
    panorama(),
  ]) {
    const out = await send(request);
    assert.equal(out.sent, false);
    assert.match(out.text, /No se generó ninguna imagen ni hubo cargos/);
  }
  assert.equal(calls.length, 0);
});

const MASK = "55555555-5555-4555-8555-555555555555";
const mask = new Blob(["mascara"], { type: "image/png" });

test("zonas con máscara confirmada: se sube después de la base y va en la orden", async () => {
  answers["/api/noa44/assets/upload"] = (call) => reply({ asset_id: call.body.get("file").name === "mascara.png" ? MASK : UPLOADED });
  const out = await send(order([piece("a")], { points: true }), context({ mask }));
  assert.ok(out.image);
  assert.deepEqual(paths(), ["projects", "assets/upload", "assets/upload", "plans", "orders", "orders/o-1/render"]);
  assert.equal(await calls[2].body.get("file").text(), "mascara");
  const [point] = calls[3].body.points;
  assert.deepEqual([point.id, point.n, point.x, point.y], [UPLOADED, 1, 0.5, 0.5]);
  assert.ok(point.tol <= 100);
  assert.equal(calls[4].body.mask_id, MASK);
  assert.equal(calls[4].body.mask_confirmed, true);
});

test("zonas con otro motor o fuera de @Imagen 1: ni con máscara sale una llamada", async () => {
  const other = order([piece("a"), piece("b", { src: "data:image/png;base64,iVBORw0KGg0=" })], { points: true });
  other.plan.points[0].id = "b";
  for (const [request, text] of [
    [order([piece("a")], { points: true, engine: "gemini-nano-banana-3" }), /sólo funciona con GPT Image/],
    [other, /tienen que estar en @Imagen 1/],
  ]) {
    const out = await send(request, context({ mask }));
    assert.equal(out.sent, false);
    assert.match(out.text, text);
  }
  assert.equal(calls.length, 0);
});

test("sin puntos, una máscara suelta no se sube ni se manda", async () => {
  await send(order(), context({ mask }));
  assert.equal(paths().filter((p) => p === "assets/upload").length, 1);
  assert.ok(!("mask_id" in calls.find((c) => c.path.endsWith("orders")).body));
});

test("si la orden no se puede guardar en el dispositivo, no se genera", async () => {
  const out = await send(order(), context({ onOrder: async () => false }));
  assert.equal(out.sent, false);
  assert.match(out.text, /ni hubo cargos/);
  assert.ok(!paths().some((p) => p.endsWith("render")));
});

for (const [name, answer, age, state, text] of [
  ["lograda", { status: "succeeded", result: RENDERED }, 0, "done", /recuperé del servidor sin cobrarla de nuevo/],
  ["lograda sin imagen", { status: "succeeded", result: null }, 0, "open", /no devolvió la imagen/],
  ["en curso", { status: "dispatched" }, 0, "open", /se está generando/],
  ["incierta", { status: "uncertain" }, 0, "open", /todavía no sabe/],
  ["fallida", { status: "failed" }, 0, "closed", /terminó sin imagen/],
  ["reservada hace poco", { status: "reserved" }, 0, "open", /todavía está preparando.*No lo repitas/],
  ["reservada y abandonada", { status: "reserved" }, ORDER_LIMIT + 1000, "closed", /nunca llegó a ejecutarse/],
  ["otra orden", { order_id: "o-2", status: "succeeded", result: RENDERED }, 0, "open", /no encontró esta orden/],
]) {
  test(`recuperar una orden ${name}: repite la misma reserva y nunca genera`, async () => {
    const { plan } = order();
    const body = { plan_id: "plan-1", variant: 1, idempotency_key: plan.requestId, size: "1088x1360" };
    answers["/api/noa44/orders"] = () => reply({ order_id: "o-1", result: null, ...answer });
    const out = await recoverStudioOrder({ orderId: "o-1", body, at: Date.now() - age }, plan, context());
    assert.equal(out.state, state);
    assert.match(out.text, text);
    assert.equal(out.image?.url, state === "done" ? URL_OUT : undefined);
    assert.deepEqual(paths(), ["orders"]);
    assert.deepEqual(calls[0].body, body);
  });
}

test("un pedido sin desenlace frena otro en cualquier hilo del proyecto, hasta que vence o se resuelve", () => {
  const project = newProject("Proyecto", "", "general", 1);
  const message = { id: "m", from: "user", text: "x", at: 0, order: { orderId: "o-1", body: {}, at: 1000 } };
  project.threads = [newThread("Hilo 1", "auto"), { ...newThread("Hilo 2", "auto"), messages: [message] }];
  assert.equal(hasRecentOrder(project, 1000 + ORDER_LIMIT - 1), true);
  assert.equal(hasRecentOrder(project, 1000 + ORDER_LIMIT), false);
  project.threads[1].messages = [{ ...message, order: undefined }];
  assert.equal(hasRecentOrder(project, 1001), false);
  // Sin orden todavía: el envío puede estar saliendo desde un lienzo cerrado.
  project.threads[1] = { ...project.threads[1], pending: "req-1", messages: [{ ...message, order: undefined, at: 1000, plan: { requestId: "req-1" } }] };
  assert.equal(hasRecentOrder(project, 1001), true);
  assert.equal(hasRecentOrder(project, 1000 + ORDER_LIMIT), false);
});

test("recuperar con otra cuenta no llama; sin conexión sigue abierta", async () => {
  const { plan } = order();
  const saved = { orderId: "o-1", body: { idempotency_key: plan.requestId }, at: Date.now() };
  assert.equal((await recoverStudioOrder(saved, plan, context({ isOwner: () => false }))).state, "open");
  assert.equal(calls.length, 0);
  answers["/api/noa44/orders"] = () => { throw new TypeError("fetch failed"); };
  assert.equal((await recoverStudioOrder(saved, plan, context())).state, "open");
});

for (const [name, at, status, detail] of [
  ["interruptor apagado", "/api/noa44/projects", 404, "Función 'noa44_studio' no habilitada"],
  ["servidor no disponible", "/api/noa44/projects", 503, "Service Unavailable"],
  ["ruta de subida ausente", "/api/noa44/assets/upload", 404, "Not Found"],
  ["ruta de render ausente", "/api/noa44/orders/o-1/render", 404, "Not Found"],
]) {
  test(`${name}: mensaje limpio y sin envío`, async () => {
    answers[at] = () => reply({ detail }, status);
    const out = await send(order());
    assert.equal(out.sent, false);
    assert.match(out.text, /todavía no está activada en el servidor/);
    assert.equal(calls.at(-1).path, at);
  });
}

test("un rechazo antes del render muestra el motivo del servidor", async () => {
  answers["/api/noa44/plans"] = () => reply({ detail: { message: "Revisa el pedido.", errors: ["Motor no reconocido."] } }, 422);
  const out = await send(order());
  assert.equal(out.sent, false);
  assert.match(out.text, /Motor no reconocido/);
});

for (const [name, answer] of [
  ["corte de red", () => { throw new TypeError("fetch failed"); }],
  ["tiempo agotado", () => { throw new DOMException("timeout", "TimeoutError"); }],
  ["502", () => reply({ detail: "Bad Gateway" }, 502)],
  ["503", () => reply({ detail: "Service Unavailable" }, 503)],
  ["409", () => reply({ detail: "La orden ya se despachó." }, 409)],
  ["respuesta sin imagen", () => reply({ image_generated: false })],
]) {
  test(`render con ${name}: pendiente de verificar y un solo intento`, async () => {
    answers["/api/noa44/orders/o-1/render"] = answer;
    const out = await send(order());
    assert.equal(out.sent, true);
    assert.equal(out.image, undefined);
    assert.match(out.text, /pendiente de verificar/);
    assert.equal(paths().filter((p) => p.endsWith("render")).length, 1);
  });
}

for (const [name, status, detail, sent, text] of [
  ["sesión vieja en la ruta sensible", 403, "Volvé a iniciar sesión", false, /iniciar sesión.*ni hubo cargos/],
  ["orden que sigue reservada", 503, { message: "No se pudo verificar.", status: "reserved" }, false, /ni hubo cargos/],
  ["orden cerrada como fallida", 422, { message: "Proveedor no conectado", status: "failed" }, false, /revisa Consumo por si hubo cargo/],
  ["orden que prepara otra ejecución", 409, { message: "Ya se está preparando", status: "reserved" }, true, /pendiente de verificar/],
  ["orden en curso", 409, { message: "Ya se despachó", status: "dispatched" }, true, /pendiente de verificar/],
  ["orden incierta", 502, { message: "Corte", status: "uncertain" }, true, /pendiente de verificar.*o-1/],
]) {
  test(`render rechazado: ${name}`, async () => {
    answers["/api/noa44/orders/o-1/render"] = () => reply({ detail }, status);
    const out = await send(order());
    assert.equal(out.sent, sent);
    assert.match(out.text, text);
    assert.equal(paths().filter((p) => p.endsWith("render")).length, 1);
  });
}

test("la orden en curso se busca también en la segunda página", async () => {
  const ctx = context();
  ctx.project.serverProjectId = PROJECT;
  const running = { status: "dispatched", project_id: PROJECT, dispatched_at: new Date().toISOString() };
  answers["/api/noa44/charges"] = (call) =>
    call.url.includes("open_cursor=")
      ? reply({ open_orders: [running] })
      : reply({ open_orders: [{ ...running, status: "uncertain" }], next_open_cursor: "x|y" });
  assert.match((await send(order(), ctx)).text, /generándose/);
});

test("el consumo de dos sesiones no se junta", async () => {
  const token = globalThis.localStorage.getItem;
  answers["/api/noa44/charges"] = () => {
    globalThis.localStorage.getItem = () => "otra-sesion";
    return reply({ items: [EVENT], next_cursor: "x|1" });
  };
  await assert.rejects(listStudioCharges(), /sesión cambió/);
  globalThis.localStorage.getItem = token;
});

test("con una imagen del proyecto en curso no se crea otra orden; vieja o de otro proyecto no frena", async () => {
  const open = (extra) => () =>
    reply({ items: [], open_orders: [{ status: "dispatched", project_id: PROJECT, dispatched_at: new Date().toISOString(), ...extra }] });
  const ctx = context();
  ctx.project.serverProjectId = PROJECT;
  answers["/api/noa44/charges"] = open();
  const out = await send(order(), ctx);
  assert.equal(out.sent, false);
  assert.match(out.text, /generándose/);
  assert.deepEqual(paths(), ["charges"]);
  for (const extra of [{ dispatched_at: "2026-01-01T00:00:00Z" }, { project_id: GALLERY }, { status: "uncertain" }]) {
    calls = [];
    answers["/api/noa44/charges"] = open(extra);
    assert.ok((await send(order(), ctx)).image, JSON.stringify(extra));
  }
});

test("una orden ya despachada no se renderiza otra vez; una ya lograda entrega su imagen", async () => {
  answers["/api/noa44/orders"] = () => reply({ order_id: "o-1", status: "uncertain", result: null });
  assert.match((await send(order())).text, /pendiente de verificar/);
  assert.ok(!paths().some((p) => p.endsWith("render")));
  calls = [];
  answers["/api/noa44/orders"] = () => reply({ order_id: "o-1", status: "succeeded", result: RENDERED });
  assert.equal((await send(order())).image.url, URL_OUT);
  assert.ok(!paths().some((p) => p.endsWith("render")));
});

test("si cambia la cuenta o se retira una referencia, no sale ninguna llamada más", async () => {
  for (const guard of [(ok) => ({ isOwner: ok }), (ok) => ({ heldBack: async (ids) => new Set(ok() ? [] : ids) })]) {
    calls = [];
    let ok = true;
    answers["/api/noa44/plans"] = () => {
      ok = false;
      return reply({ plan_id: "plan-1" }, 201);
    };
    const out = await send(order(), context(guard(() => ok)));
    assert.equal(out.sent, false);
    assert.deepEqual(paths(), ["projects", "assets/upload", "plans"]);
  }
});

test("proyecto del servidor que ya no existe: se crea otro; si existe, se pone al día sin `private`", async () => {
  answers["/api/noa44/projects"] = (call) => (call.body.id ? reply({ detail: "Proyecto no encontrado." }, 404) : reply({ id: PROJECT }, 201));
  const ctx = context();
  ctx.project.serverProjectId = GALLERY;
  assert.equal((await send(order(), ctx)).sent, true);
  assert.deepEqual(ctx.seen.projects, [PROJECT]);
  calls = [];
  answers["/api/noa44/projects"] = () => reply({ id: PROJECT });
  ctx.project.serverProjectId = PROJECT;
  await send(order(), ctx);
  const saved = calls.find((c) => c.path.endsWith("projects")).body;
  assert.equal(saved.id, PROJECT);
  assert.ok(!("private" in saved));
});

test("consumo: pagina `items`, convierte importes y ata ids a los locales sin duplicar", async () => {
  answers["/api/noa44/charges"] = (call) =>
    call.url.includes("cursor=")
      ? reply({ items: [{ ...EVENT, event_id: "e-2", status: "pending", cost_usd: null, client: null }], next_cursor: null })
      : reply({ items: [EVENT, { basura: true }], next_cursor: "2026|1" });
  const rows = await listStudioCharges();
  assert.equal(rows.length, 3);
  const project = { ...newProject("P", "C", "general", 1), serverProjectId: PROJECT, assets: [piece("a", { serverAssetId: RESULT })] };
  // Envío en curso y pieza aún sin llegar: no se anota todavía.
  const busy = { ...project, assets: [], threads: [{ ...project.threads[0], pending: "req" }] };
  assert.deepEqual(localCharges(rows, [], [busy]), []);
  const events = localCharges(rows, [], [project]);
  assert.deepEqual(events.map((e) => [e.project_id, e.asset_id, e.cost_usd]), [[project.id, "a", 0.07], [project.id, "a", null]]);
  // Ya anotado con otra pieza (llegó con el render): conserva su atadura y unirlo no choca.
  const ledger = [{ ...events[0], asset_id: "otra" }];
  const again = localCharges(rows, ledger, []);
  assert.equal(again[0].asset_id, "otra");
  assert.equal(mergeCharges(ledger, again).length, 2);
  // Pendiente que se confirma con otra solicitud, modelo y hora: actualiza el costo en vez de quedar pendiente.
  const waiting = [{ ...ledger[0], status: "pending", cost_usd: null, request_id: "provisional", model: "otro" }];
  const [settled] = mergeCharges(waiting, localCharges([EVENT], waiting, []));
  assert.deepEqual([settled.status, settled.cost_usd], ["confirmed", 0.07]);
  // Uno que contradice lo anotado se salta sin frenar el resto.
  assert.deepEqual(localCharges(rows, [{ ...ledger[0], cost_usd: 9 }], []).map((e) => e.event_id), ["e-2"]);
});

test("opciones por proveedor", () => {
  assert.deepEqual(studioRenderOptions("gemini-nano-banana-3", 1080, 1350), { aspect_ratio: "4:5", resolution: "1K" });
  assert.deepEqual(studioRenderOptions("flux-3-image", 1920, 1080), { aspect_ratio: "16:9" });
  assert.deepEqual(studioRenderOptions("topaz", 10, 10), {});
  assert.throws(() => studioRenderOptions("grok-imagine-image-2.0", 1080, 1350), /no es un formato/);
  assert.throws(() => studioRenderOptions("gpt-image-2.6-flare", 4000, 1000), /3:1/);
  for (const [w, h] of [[64, 64], [800, 820], [1500, 500], [500, 1500], [8192, 8192], [8192, 2731], [1080, 1350], [3000, 1000]]) {
    const [a, b] = studioRenderOptions("gpt-image-2.6-flare", w, h).size.split("x").map(Number);
    assert.ok(a % 16 === 0 && b % 16 === 0 && Math.max(a, b) <= 3840 && Math.max(a, b) <= 3 * Math.min(a, b), `${w}x${h} → ${a}x${b}`);
    assert.ok(a * b >= 655_360 && a * b <= 8_294_400, `${w}x${h} → ${a}x${b}`);
    assert.ok(Math.abs((a * h) / (b * w) - 1) <= 0.03, `${w}x${h} → ${a}x${b}`);
  }
});
