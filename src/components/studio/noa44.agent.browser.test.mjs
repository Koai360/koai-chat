// Modo Agente con la app real y la API simulada (nada sale de esta máquina ni se cobra).
// PLAYWRIGHT=/ruta/a/node_modules/playwright [CAPTURAS=/carpeta] node --test src/components/studio/noa44.agent.browser.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../..", import.meta.url));
const SHOTS = process.env.CAPTURAS;
const PROJECT = "11111111-1111-4111-8111-111111111111";
const RESULT = "44444444-4444-4444-8444-444444444444";
const uploaded = (n) => `22222222-2222-4222-8222-22222222222${n}`;
const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const COMPARE =
  "**@Imagen 1** es un retrato cálido: la luz entra de costado y el producto queda en segundo plano.\n\n**@Imagen 2** es más gráfica. El fondo oscuro separa la figura y se lee mejor en un teléfono.\n\nPara un anuncio elegiría @Imagen 2. Si quieres, te preparo una versión que combine las dos.";
const answer = (extra = {}) => ({ action: "reply", reply: COMPARE, canvas_command: null, proposal: null, ...extra });
const propose = (extra = {}) =>
  answer({
    action: "propose_render",
    reply: "Te preparo @Imagen 2 de noche. Revísala antes de crearla.",
    proposal: {
      summary: "Escena nocturna con luz de neón, mismo encuadre",
      prompt: "Convierte @Imagen 2 en una escena nocturna con luz de neón lateral. Conserva igual la figura y el encuadre de @Imagen 2.",
      engine: "gpt-image-2.6", format: "4:5", ref_tags: ["@Imagen 2"], needs_mask: false, ...extra,
    },
  });
let server, browser, base;
const errors = [];

before(async () => {
  server = await createServer({ root, logLevel: "silent", server: { host: "127.0.0.1", port: 5231 } });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: ["--no-sandbox"] });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** Escena de 480×600 dibujada en el navegador: dos piezas que se distinguen a simple vista. */
const scene = (page, night) =>
  page.evaluate((night) => {
    const c = Object.assign(document.createElement("canvas"), { width: 480, height: 600 });
    const g = c.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 480, 600);
    for (const [at, color] of night ? [[0, "#10162e"], [1, "#3b2a78"]] : [[0, "#f6c58a"], [1, "#c65f3c"]]) sky.addColorStop(at, color);
    g.fillStyle = sky;
    g.fillRect(0, 0, 480, 600);
    g.fillStyle = night ? "#d1ff03" : "#fff3dc";
    g.beginPath();
    g.arc(night ? 330 : 150, 170, 62, 0, 7);
    g.fill();
    g.fillStyle = night ? "#05070f" : "#7a2f22";
    g.beginPath();
    g.moveTo(90, 600);
    g.lineTo(240, 260);
    g.lineTo(390, 600);
    g.fill();
    return c.toDataURL("image/png").split(",")[1];
  }, night);

/** Lienzo nuevo con dos piezas. `api.answer` es lo que contesta NOA. */
async function open(device = DESK, { pieces = 2 } = {}) {
  const api = { calls: [], bodies: {}, answer: answer(), status: 200 };
  const ctx = await browser.newContext({ ...device, serviceWorkers: "block" });
  ctx.setDefaultTimeout(15_000);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  await ctx.addInitScript(() => {
    if (location.origin === "null") return; // about:blank
    localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: "u1", exp: 4102444800 }))}.y`);
    localStorage.setItem("noa.user", JSON.stringify({ id: "u1", name: "Prueba Uno", email: "uno@prueba.invalid" }));
  });
  await ctx.route((url) => url.hostname !== "127.0.0.1", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, headers, json: body });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.hostname === "cdn.koai360.com") return route.fulfill({ contentType: "image/png", headers, body: Buffer.from(api.png, "base64") });
    if (url.pathname === "/api/noa44/charges") return json({ items: [], open_orders: [] });
    if (url.pathname.startsWith("/api/noa44/")) {
      const path = url.pathname.slice("/api/noa44/".length);
      api.calls.push(path);
      if (path === "assets/upload") return json({ asset_id: uploaded(api.calls.filter((c) => c === path).length) });
      api.bodies[path] = req.postDataJSON();
      if (path === "projects") return json({ id: PROJECT }, 201);
      if (path === "agent") {
        await api.wait;
        return json(api.status === 200 ? api.answer : { detail: api.answer }, api.status);
      }
      if (path === "plans") return json({ plan_id: "66666666-6666-4666-8666-666666666666" }, 201);
      if (path === "orders") return json({ order_id: "o-1", status: "reserved", result: null }, 201);
      if (path.endsWith("/render"))
        return json({ image_generated: true, image_url: "https://cdn.koai360.com/noa/res.png", asset_id: RESULT, model: "gpt-image-2.6-sunburst", width: 1088, height: 1360 });
    }
    if (url.pathname === "/api/noa/flags") return json({ flags: {}, ttl: 60 });
    return url.hostname.startsWith("api.") ? json({ items: [], conversations: [] }) : route.abort();
  });
  const page = await ctx.newPage();
  await page.goto(`${base}#/creacion-imagenes`);
  await page.getByRole("button", { name: "Nuevo proyecto", disabled: false }).click({ timeout: 40_000 });
  await page.getByLabel("Nombre").fill("Campaña");
  await page.getByRole("button", { name: "Abrir lienzo" }).click();
  const work = page.getByRole("dialog", { name: "Lienzo de Campaña", exact: true });
  await work.waitFor();
  api.png = await scene(page, true);
  if (pieces) {
    const files = [["retrato.png", await scene(page, false)], ["noche.png", api.png]].slice(0, pieces);
    await work.locator("input[type=file]").setInputFiles(files.map(([name, data]) => ({ name, mimeType: "image/png", buffer: Buffer.from(data, "base64") })));
    await work.locator("[data-asset]").nth(pieces - 1).waitFor();
  }
  return { ctx, page, work, api };
}
const prompt = (work) => work.getByLabel("Instrucciones para la imagen");
const askNoa = (work) => work.getByRole("button", { name: "Preguntar a NOA (gratis)" });
const create = (work) => work.getByRole("button", { name: "Crear en el lienzo (se cobra)" });
const paid = (api) => api.calls.filter((c) => c === "plans" || c.startsWith("orders"));
const question = async (work, text) => {
  await prompt(work).fill(text);
  await askNoa(work).click();
};
const settled = (page) => page.evaluate(() => document.fonts.ready.then(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))));

describe("Modo Agente", { concurrency: 3 }, () => {
  test("pregunta con dos imágenes: responde en texto, con sus dos referencias y sin plan, orden ni render", async () => {
    const { ctx, page, work, api } = await open();
    await work.getByRole("button", { name: "Modo: Agente" }).waitFor();
    assert.match(await work.locator("#nxConnection").innerText(), /Pregunta o analiza gratis\s+Se cobra solo al crear/);
    let release;
    api.wait = new Promise((done) => (release = done));
    await question(work, "¿Qué diferencia ves entre las dos imágenes?");
    await work.getByText("Mirando tu lienzo…").waitFor();
    assert.equal(await prompt(work).inputValue(), "");
    release();
    await work.locator(".nx-answer").getByText("Para un anuncio elegiría @Imagen 2").waitFor();
    assert.deepEqual(api.calls, ["projects", "assets/upload", "assets/upload", "agent"]);
    assert.equal(api.bodies.agent.project_id, PROJECT);
    assert.deepEqual(api.bodies.agent.refs.map((r) => r.tag), ["@Imagen 1", "@Imagen 2"]);
    assert.equal(await work.locator(".nx-answer .nx-row img").count(), 0);
    assert.equal(await create(work).count(), 0);
    assert.equal(await work.locator("#nxMessages").getByText("**").count(), 0);
    if (SHOTS) {
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/desk-agente-reply.png` });
    }

    // La segunda pregunta lleva la conversación y no vuelve a subir nada. Queda guardada al recargar.
    api.wait = undefined;
    await question(work, "¿Y para una valla?");
    await work.locator(".nx-answer").nth(1).waitFor();
    assert.deepEqual(api.calls.slice(4), ["agent"]);
    assert.deepEqual(api.bodies.agent.history.map((t) => t.role), ["user", "assistant"]);
    await page.waitForTimeout(800);
    await page.reload();
    await page.getByTitle("Campaña").click({ timeout: 40_000 });
    await work.locator(".nx-answer").nth(1).waitFor();
    await ctx.close();
  });

  test("propuesta sobre @Imagen 2: sólo cobra al aprobarla, con «gpt» y todo renumerado a @Imagen 1", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = propose();
    await question(work, "Haz @Imagen 2 de noche");
    const card = work.getByRole("group", { name: /^Propuesta:/ });
    await card.waitFor();
    assert.deepEqual(api.bodies.agent.refs.map((r) => r.tag), ["@Imagen 2"]);
    assert.match(await card.innerText(), /GPT Image 2\.6 Sunburst[\s\S]*4:5 · 1080 × 1350/);
    assert.deepEqual(paid(api), []);
    if (SHOTS) {
      await settled(page);
      await page.screenshot({ path: `${SHOTS}/desk-agente-proposal.png` });
    }
    const text = card.getByLabel("Instrucciones de la propuesta");
    await text.fill(`${await text.inputValue()} Sin texto.`);
    // Un doble toque es un solo pedido.
    await create(work).dblclick();
    await work.locator(".nx-answer .nx-row img").waitFor();
    assert.deepEqual(paid(api), ["plans", "orders", "orders/o-1/render"]);
    assert.equal(api.bodies.plans.engine, "gpt");
    assert.deepEqual(api.bodies.plans.refs.map((r) => [r.id, r.name]), [[uploaded(1), "noche"]]);
    assert.equal(
      api.bodies.plans.text,
      "Convierte @Imagen 1 en una escena nocturna con luz de neón lateral. Conserva igual la figura y el encuadre de @Imagen 1. Sin texto.",
    );
    assert.equal(await create(work).count(), 0);
    await work.getByText("Propuesta aprobada").waitFor();
    assert.equal(await work.locator("[data-asset]").count(), 3);
    await ctx.close();
  });

  test("descartar no cobra; si el envío no sale, la propuesta vuelve a estar disponible", async () => {
    const { ctx, work, api } = await open();
    api.answer = propose();
    await question(work, "Haz @Imagen 2 de noche");
    await work.getByRole("button", { name: "Descartar" }).click();
    await work.getByText("Propuesta descartada").waitFor();
    assert.equal(await create(work).count(), 0);
    assert.deepEqual(paid(api), []);

    api.answer = propose({ format: "16:9" });
    await question(work, "Hazla horizontal, @Imagen 2");
    await create(work).waitFor();
    await ctx.route("**/api/noa44/plans", (route) =>
      route.fulfill({ status: 422, headers: { "access-control-allow-origin": "*" }, json: { detail: "Motor no reconocido." } }));
    await prompt(work).fill("lo que estaba escribiendo");
    await create(work).click();
    await work.locator('[data-tone="error"]').getByText("La propuesta sigue disponible").waitFor();
    assert.ok(await create(work).isEnabled());
    assert.equal(await prompt(work).inputValue(), "lo que estaba escribiendo");
    await ctx.close();
  });

  test("una orden que se ejecutó sin dar imagen pudo cobrarse: la propuesta no se vuelve a ofrecer", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = propose();
    await ctx.route("**/api/noa44/orders/*/render", (route) =>
      route.fulfill({ status: 502, headers: { "access-control-allow-origin": "*" }, json: { detail: { message: "El motor no entregó la imagen.", status: "failed" } } }));
    await question(work, "Haz @Imagen 2 de noche");
    await create(work).click();
    await work.locator('[data-tone="error"]').getByText("revisa Consumo por si hubo cargo").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await create(work).count(), 0);
    assert.equal(await work.getByText("La propuesta sigue disponible").count(), 0);
    await ctx.close();
  });

  test("recortar: si se salió del lienzo antes de la respuesta, dice cómo seguir", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = answer({ action: "canvas_action", reply: "Vamos a recortarla.", canvas_command: "crop" });
    let release;
    api.wait = new Promise((done) => (release = done));
    await question(work, "Recorta @Imagen 2");
    await work.getByText("Mirando tu lienzo…").waitFor();
    await work.getByRole("button", { name: "Volver" }).click();
    await page.getByTitle("Campaña").click();
    await work.waitFor();
    release();
    await work.getByText("selecciónala y toca «Recortar»").waitFor();
    await ctx.close();
  });

  test("lo que se pregunta después, sin nombrar la imagen, también se calla cuando ella sale", async () => {
    const { ctx, page, work, api } = await open(DESK, { pieces: 1 });
    api.answer = answer({ reply: "El código de @Imagen 1 es LIRIO." });
    await question(work, "¿Qué código lleva @Imagen 1?");
    await work.locator(".nx-answer").getByText("es LIRIO").waitFor();
    await work.getByRole("button", { name: "Nueva página" }).click();
    api.answer = answer({ reply: "Sí, puedo." });
    await question(work, "¿Puedes usar LIRIO como acabas de sugerir?");
    await work.locator(".nx-answer").getByText("Sí, puedo.").waitFor();
    assert.deepEqual(api.bodies.agent.refs, []);
    assert.equal(api.bodies.agent.history.length, 2);
    await work.getByRole("button", { name: /^Deshacer/ }).click(); // la página
    await work.locator("[data-asset] > button").first().click();
    await page.keyboard.press("Delete");
    await work.locator("[data-asset]").waitFor({ state: "detached" });
    await question(work, "Hola");
    await work.locator(".nx-answer").getByText("Sí, puedo.").nth(1).waitFor();
    assert.deepEqual(api.bodies.agent.history, []);
    await ctx.close();
  });

  test("dos pestañas con la misma propuesta: la segunda no la cobra, ni desde la copia que nace del choque", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = propose();
    await question(work, "Haz @Imagen 2 de noche");
    await create(work).waitFor();
    await page.waitForTimeout(800);
    /** Otra pestaña con la propuesta a la vista, que no se entera de lo que pase en la primera. */
    const stale = async () => {
      const tab = await ctx.newPage();
      await tab.goto(`${base}#/creacion-imagenes`);
      await tab.getByTitle("Campaña").click({ timeout: 40_000 });
      const there = tab.getByRole("dialog", { name: "Lienzo de Campaña", exact: true });
      await create(there).waitFor();
      return { tab, there };
    };
    const [second, third] = [await stale(), await stale()];
    await create(work).click();
    await work.locator(".nx-answer .nx-row img").waitFor();
    await page.waitForTimeout(800);
    const once = ["plans", "orders", "orders/o-1/render"];
    assert.deepEqual(paid(api), once);

    await create(second.there).click();
    const copy = (tab) => tab.getByRole("dialog", { name: /^Lienzo de Campaña/ });
    await copy(second.tab).getByText("ya se aprobó en otra pestaña").waitFor();
    assert.equal(await create(copy(second.tab)).count(), 0);

    // Sin la nota compartida: el choque al guardar frena el envío y la copia tampoco la ofrece.
    await third.tab.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("noa44-offer:")).forEach((k) => localStorage.removeItem(k)));
    await create(third.there).click();
    const last = third.tab.getByRole("dialog", { name: "Lienzo de Campaña (copia)", exact: true });
    await last.getByText("cambió en otra pestaña y esto es una copia").waitFor();
    await last.getByText("Propuesta ya aprobada en otra copia").waitFor();
    await third.tab.waitForTimeout(500); // que la nota termine de asentarse
    assert.equal(await create(last).count(), 0);
    assert.deepEqual(paid(api), once);
    await ctx.close();
  });

  test("dos pestañas a la vez y el plan se rechaza: la propuesta queda disponible en las dos, también al recargar", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = propose();
    await question(work, "Haz @Imagen 2 de noche");
    await create(work).waitFor();
    await page.waitForTimeout(800);
    const canvas = (tab, name = /^Lienzo de Campaña/) => tab.getByRole("dialog", { name });
    const enter = async (tab, title = "Campaña") => {
      await tab.goto(`${base}#/creacion-imagenes`);
      await tab.getByTitle(title, { exact: true }).click({ timeout: 40_000 });
    };
    const second = await ctx.newPage();
    await enter(second);
    await create(canvas(second)).waitFor();
    let reject;
    const waiting = new Promise((done) => (reject = done));
    await ctx.route("**/api/noa44/plans", async (route) => {
      await waiting;
      await route.fulfill({ status: 422, headers: { "access-control-allow-origin": "*" }, json: { detail: "Motor no reconocido." } });
    });
    const asked = page.waitForRequest((r) => r.url().endsWith("/plans"));
    await create(work).click();
    await asked;
    await create(canvas(second)).click();
    await canvas(second).getByText("se está enviando desde otra pestaña").waitFor();
    reject();
    await work.locator('[data-tone="error"]').getByText("La propuesta sigue disponible").waitFor();
    await page.waitForTimeout(800);
    assert.ok(!paid(api).includes("orders"));
    for (const [tab, title] of [[page, "Campaña"], [second, "Campaña (copia)"]]) {
      await tab.reload();
      await enter(tab, title);
      await create(canvas(tab)).waitFor();
      assert.ok(await create(canvas(tab)).isEnabled(), title);
    }
    await ctx.close();
  });

  test("propuesta con máscara: pide marcar la zona, la confirma y recién ahí cobra", async () => {
    const { ctx, page, work, api } = await open(DESK, { pieces: 1 });
    api.answer = propose({ prompt: "Cambia el sol de @Imagen 1 a lima", ref_tags: ["@Imagen 1"], needs_mask: true });
    await question(work, "El sol de @Imagen 1 en lima");
    await create(work).click();
    await page.getByText("Marca en @Imagen 1 la zona que cambia").waitFor();
    const box = await work.locator("[data-asset] > button").first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await work.getByRole("list", { name: "Puntos marcados" }).waitFor();
    assert.deepEqual(paid(api), []);
    await create(work).click();
    const confirm = page.getByRole("button", { name: "Confirmar máscara y crear" });
    await confirm.and(page.locator(":enabled")).waitFor();
    assert.deepEqual(paid(api), []);
    await confirm.click();
    await work.locator(".nx-answer .nx-row img").waitFor();
    assert.equal(api.bodies.orders.mask_confirmed, true);
    assert.equal(api.bodies.plans.points.length, 1);
    assert.equal(await work.getByRole("list", { name: "Puntos marcados" }).count(), 0);
    await ctx.close();
  });

  test("máscara con dos imágenes: no elige por la persona cuál se marca", async () => {
    const { ctx, page, work, api } = await open();
    api.answer = propose({ prompt: "Pon el sol de @Imagen 1 en @Imagen 2", ref_tags: ["@Imagen 1", "@Imagen 2"], needs_mask: true });
    await question(work, "El sol de @Imagen 1 en @Imagen 2");
    await create(work).click();
    await page.getByText("Marca en @Imagen 1 o @Imagen 2 la zona que cambia").waitFor();
    assert.deepEqual(paid(api), []);
    await ctx.close();
  });

  test("proyecto sin crear en el servidor: salir y volver mientras NOA responde no crea otro", async () => {
    const { ctx, page, work, api } = await open();
    let release;
    api.wait = new Promise((done) => (release = done));
    let created;
    const waiting = new Promise((done) => (created = done));
    await ctx.route("**/api/noa44/projects", async (route) => {
      created();
      await api.wait;
      await route.fallback();
    });
    await question(work, "¿Cuál es mejor?");
    await waiting;
    // Al salir y volver, el lienzo no recuerda que había una pregunta en curso.
    await work.getByRole("button", { name: "Volver" }).click();
    await page.getByTitle("Campaña").click();
    await work.getByRole("button", { name: "Modo: Agente" }).click();
    await page.getByRole("menuitem", { name: /^Imagen/ }).click();
    await prompt(work).fill("Un afiche");
    await work.getByRole("button", { name: "Crear imagen (se cobra)" }).click();
    await work.getByText("Este proyecto se está preparando en el servidor").waitFor();
    assert.equal(await prompt(work).inputValue(), "Un afiche");
    release();
    await page.waitForTimeout(500);
    assert.equal(api.calls.filter((c) => c === "projects").length, 1);
    assert.deepEqual(paid(api), []);
    await ctx.close();
  });

  test("«ordena el lienzo»: mueve las piezas, lo cuenta y se puede deshacer", async () => {
    const { ctx, page, work, api } = await open();
    const spots = () => work.locator("[data-asset]").evaluateAll((all) => all.map((el) => el.getAttribute("style")));
    const piece = await work.locator("[data-asset] > button").nth(1).boundingBox();
    await page.mouse.move(piece.x + 40, piece.y + 40);
    await page.mouse.down();
    await page.mouse.move(piece.x + 90, piece.y + 170, { steps: 6 });
    await page.mouse.up();
    const messy = await spots();
    api.answer = answer({ action: "canvas_action", reply: "Listo, ordené las piezas.", canvas_command: "arrange" });
    await question(work, "Ordena el lienzo");
    await work.getByText("2 piezas ordenadas. Puedes deshacerlo.").waitFor();
    assert.notDeepEqual(await spots(), messy);
    await work.getByRole("button", { name: /^Deshacer/ }).click();
    assert.deepEqual(await spots(), messy);
    assert.deepEqual(paid(api), []);
    await ctx.close();
  });

  test("girar sin saber cuál no cambia nada y no dice que lo hizo; con una nombrada, sí", async () => {
    const { ctx, work, api } = await open();
    api.answer = answer({ action: "canvas_action", reply: "Listo, la giré.", canvas_command: "rotate" });
    await question(work, "Gírala");
    await work.getByText("No sé cuál").waitFor();
    assert.equal(await work.getByText("Listo, la giré.").count(), 0);
    assert.equal(await work.locator("[data-asset]").count(), 2);
    await question(work, "Gira @Imagen 2");
    await work.getByText("girada 90° en una versión nueva").waitFor();
    assert.equal(await work.locator("[data-asset]").count(), 3);
    await ctx.close();
  });

  test("proyecto privado en modo Agente: se explica en el hilo y no sale ni una llamada", async () => {
    const ctx = await browser.newContext(DESK);
    ctx.setDefaultTimeout(15_000);
    ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
    const calls = [];
    await ctx.route((url) => url.pathname.startsWith("/api/"), (route) => (calls.push(route.request().url()), route.abort()));
    const page = await ctx.newPage();
    await page.goto(`${base}src/components/studio/noa44.harness.html?privado`);
    const work = page.getByRole("dialog", { name: "Lienzo de Privado", exact: true });
    await work.getByRole("button", { name: "Modo: Agente" }).waitFor({ timeout: 40_000 });
    await question(work, "¿Qué te parece?");
    await work.locator('[data-tone="error"]').getByText("Los proyectos privados no salen a proveedores externos").waitFor();
    assert.equal(await prompt(work).inputValue(), "¿Qué te parece?");
    await page.waitForTimeout(300);
    assert.deepEqual(calls, []);
    await ctx.close();
  });

  test("un error de NOA se explica, devuelve el texto y no habla de imágenes", async () => {
    const { ctx, work, api } = await open();
    api.status = 502;
    api.answer = "El director creativo tardó demasiado. Intenta de nuevo.";
    await question(work, "¿Cuál es mejor?");
    const note = work.locator('[data-tone="error"]');
    await note.getByText("NOA no pudo responder").waitFor();
    assert.match(await note.innerText(), /tardó demasiado[\s\S]*No hubo cargos/);
    assert.equal(await prompt(work).inputValue(), "¿Cuál es mejor?");
    assert.ok(await askNoa(work).isEnabled());
    await ctx.close();
  });

  test("Imagen sigue enviando directo; Grok con 4:5 avisa y crea en 3:4 sin error", async () => {
    const { ctx, page, work, api } = await open(DESK, { pieces: 0 });
    await work.getByRole("button", { name: "Modo: Agente" }).click();
    await page.getByRole("menuitem", { name: /^Imagen/ }).click();
    assert.match(await work.locator("#nxConnection").innerText(), /Se cobra al crear/);
    await work.getByRole("button", { name: /^Motor de imagen/ }).click();
    await page.getByRole("menuitem", { name: /Grok/ }).click();
    await work.getByText("Grok no admite 4:5: se crea en 3:4 (1080 × 1440).").waitFor();
    await prompt(work).fill("Un afiche");
    await work.getByRole("button", { name: "Crear imagen (se cobra)" }).click();
    await work.locator(".nx-answer .nx-row img").waitFor();
    assert.deepEqual(api.calls, ["projects", "plans", "orders", "orders/o-1/render"]);
    assert.equal(api.bodies.orders.aspect_ratio, "3:4");
    assert.deepEqual(api.bodies.plans.output, { count: 1, w: 1080, h: 1440 });
    // El modo elegido sigue en la conversación nueva.
    await work.getByRole("button", { name: "Nuevo hilo" }).click();
    await work.getByRole("button", { name: "Modo: Imagen" }).waitFor();
    await ctx.close();
  });

  test("teléfono: selector, aviso y botón enteros a la vista, también a 320 px", async () => {
    const fits = async ({ page, work }) => {
      await settled(page);
      const { width, height } = page.viewportSize();
      for (const target of [work.locator("#nxMode"), askNoa(work), work.locator("#nxCharge"), work.locator("#nxFormat")]) {
        const box = await target.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify([width, box]));
      }
      assert.ok(await work.locator("#nxCharge").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "el aviso se recorta");
    };
    const small = await open({ ...PHONE, viewport: { width: 320, height: 640 } });
    await prompt(small.work).fill("¿Cuál?");
    await fits(small);
    await small.ctx.close();

    const phone = await open(PHONE);
    const { ctx, page, work, api } = phone;
    await question(work, "¿Qué diferencia ves entre las dos imágenes?");
    await work.locator(".nx-answer").getByText("Para un anuncio").waitFor();
    await fits(phone);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mob-agente.png` });
    api.answer = propose();
    await question(work, "Haz @Imagen 2 de noche");
    await create(work).waitFor();
    const box = await create(work).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mob-agente-proposal.png` });
    await ctx.close();
  });
});

test("sin errores de página", () => assert.deepEqual(errors, []));
