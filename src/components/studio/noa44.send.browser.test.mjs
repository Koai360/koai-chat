// Envío desde el estudio con la app real y la API simulada (nada sale de esta máquina): máscara, errores y recuperación.
// PLAYWRIGHT=/ruta/a/node_modules/playwright node --test src/components/studio/noa44.send.browser.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../..", import.meta.url));
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkIQAAAABJRU5ErkJggg==",
  "base64",
);
const PROJECT = "11111111-1111-4111-8111-111111111111";
const BASE = "22222222-2222-4222-8222-222222222222";
const MASK = "55555555-5555-4555-8555-555555555555";
const RESULT = "44444444-4444-4444-8444-444444444444";
const RENDERED = {
  image_generated: true, image_url: "https://cdn.koai360.com/noa/res.png", asset_id: RESULT, model: "gpt-image-2.6-sunburst", width: 1088, height: 1360,
  event: {
    provider: "OpenAI", model: "gpt-image-2.6-sunburst", project_id: PROJECT, client: "", asset_id: RESULT, request_id: "r-1", event_id: "e-1",
    occurred_at: "2026-12-25T15:00:00+00:00", status: "confirmed", operation: "editar", currency: "USD", cost_usd: "0.0700000000",
  },
};
let server, browser, base;
const errors = [];

before(async () => {
  server = await createServer({ root, logLevel: "silent", server: { host: "127.0.0.1", port: 5221 } });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: ["--no-sandbox"] });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** Lienzo nuevo. `api.calls` son las llamadas del estudio que pueden preparar o cobrar algo. */
async function open(device = { viewport: { width: 1440, height: 900 } }) {
  const api = { calls: [], bodies: {}, uploads: [], render: "ok", order: "reserved" };
  const ctx = await browser.newContext({ ...device, serviceWorkers: "block" });
  ctx.setDefaultTimeout(15_000);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  await ctx.addInitScript(() => {
    if (location.origin === "null") return; // about:blank
    localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: "u1", exp: 4102444800 }))}.y`);
    localStorage.setItem("noa.user", JSON.stringify({ id: "u1", name: "Prueba Uno", email: "uno@prueba.invalid" }));
    // El cuerpo de una subida no siempre es legible desde fuera del navegador.
    const append = FormData.prototype.append;
    FormData.prototype.append = function (key, value, name) {
      if (value instanceof Blob) (window.__files ??= []).push({ name, value });
      return append.call(this, key, value, name);
    };
  });
  await ctx.route((url) => url.hostname !== "127.0.0.1", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (body, status = 200) => route.fulfill({ status, headers, json: body });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.hostname === "cdn.koai360.com" || url.pathname === "/api/chat/images/download")
      return route.fulfill({ contentType: "image/png", headers, body: PIXEL });
    if (url.pathname === "/api/noa44/charges") return json({ items: [], open_orders: [] });
    if (url.pathname.startsWith("/api/noa44/")) {
      const path = url.pathname.slice("/api/noa44/".length);
      api.calls.push(path);
      if (path === "assets/upload") return json({ asset_id: api.calls.filter((c) => c === path).length > 1 ? MASK : BASE });
      api.bodies[path] = req.postDataJSON();
      if (path === "projects") return json({ id: PROJECT }, 201);
      if (path === "orders") await api.orderWait;
      if (path === "plans") return json({ plan_id: "66666666-6666-4666-8666-666666666666" }, 201);
      if (path === "orders") return json({ order_id: "o-1", status: api.order, result: api.order === "succeeded" ? RENDERED : null }, 201);
      if (path.endsWith("/render")) {
        if (api.render === "hold") await api.gate;
        return api.render === "lost" ? route.abort() : json(RENDERED);
      }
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
  // El modo de fábrica es Agente; aquí se prueba el envío directo.
  await work.getByRole("button", { name: "Modo: Agente" }).click();
  await page.getByRole("menuitem", { name: /^Imagen/ }).click();
  return { ctx, page, work, api };
}
const prompt = (work) => work.getByLabel("Instrucciones para la imagen");
/** Sube la foto y marca un punto en el centro. */
async function marked(page, work) {
  await work.locator("input[type=file]").setInputFiles({ name: "gorra.png", mimeType: "image/png", buffer: Buffer.from(await photo(page), "base64") });
  const piece = work.locator("[data-asset] > button").first();
  await piece.waitFor();
  await work.locator(".welcome44").getByRole("button", { name: "Marcar una zona" }).click();
  const box = await piece.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await work.getByRole("list", { name: "Puntos marcados" }).getByRole("button").first().waitFor();
}
const create = (work) => work.getByRole("button", { name: "Crear imagen (se cobra)" });
const renders = (api) => api.calls.filter((c) => c.endsWith("/render")).length;

/** Foto de 80×100: figura roja centrada sobre azul. */
const photo = (page) =>
  page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 80, height: 100 });
    const g = c.getContext("2d");
    g.fillStyle = "#1a2a80";
    g.fillRect(0, 0, 80, 100);
    g.fillStyle = "#d02030";
    g.fillRect(20, 30, 40, 40);
    return c.toDataURL("image/png").split(",")[1];
  });

/** Con SHOTS=/ruta se guardan las capturas. */
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const hits = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const poll = async (done) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((next) => setTimeout(next, 50));
  assert.ok(done());
};

/** Envía y deja la generación en vuelo: la tarjeta está en el lienzo y no en la conversación. */
async function generating(device, setup) {
  const session = await open(device);
  const { page, work, api } = session;
  await setup?.(page, work);
  api.render = "hold";
  api.gate = new Promise((done) => (session.finish = done));
  const canvas = work.locator("div", { has: page.getByRole("group", { name: "Tablero del proyecto" }) }).last();
  await prompt(work).fill("Un afiche");
  await create(work).click();
  const card = canvas.locator("#nxBusy");
  await card.getByRole("button", { name: "Recuperar resultado" }).waitFor();
  await poll(() => renders(api) === 1);
  assert.equal(await work.locator("#nxBusy").count(), 1);
  assert.equal(await work.locator(".nx-panel #nxBusy").count(), 0);
  await work.locator(".nx-panel .nx-thinking").getByText("Creando en el lienzo…").waitFor();
  assert.equal(await work.getByText("Un lienzo en blanco").count(), 0);
  await card.getByText("Creando tu imagen…").waitFor();
  await card.getByText("Si sales del lienzo, sigue en el servidor.").waitFor();

  const [box, area] = [await card.boundingBox(), await canvas.boundingBox()];
  assert.ok(Math.abs(box.x + box.width / 2 - (area.x + area.width / 2)) < 2, "centrada a lo ancho");
  assert.ok(box.y >= area.y && box.y + box.height <= area.y + area.height, "entera dentro del lienzo");
  for (const control of await canvas.locator("button:visible:not(#nxBusy button):not([data-asset] button)").all()) {
    const other = await control.boundingBox();
    assert.ok(!hits(box, other), `no tapa «${await control.getAttribute("aria-label")}»`);
  }
  // La tarjeta se desplaza si no cabe: aquí tiene que caber sin eso.
  assert.ok(await card.evaluate((el) => el.scrollHeight <= el.clientHeight), "no se corta");
  return { ...session, canvas, card, box, area };
}

describe("Envío del estudio", { concurrency: 3 }, () => {
  test("generando: la tarjeta flota en el lienzo y «Recuperar resultado» no mueve el tablero", async () => {
    const { ctx, page, work, api, card, box, area, finish } = await generating();
    assert.ok(Math.abs(box.y + box.height / 2 - (area.y + area.height / 2)) < 2, "centrada a lo alto");
    await shot(page, "desk-busy-canvas");

    const world = work.getByRole("group", { name: "Tablero del proyecto" }).locator("> div").first();
    const camera = await world.getAttribute("style");
    const recover = card.getByRole("button", { name: "Recuperar resultado" });
    const button = await recover.boundingBox();
    await page.mouse.move(button.x + 10, button.y + 10);
    await page.mouse.down();
    await page.mouse.move(button.x + 130, button.y - 90, { steps: 4 });
    assert.equal(await work.locator("[data-marquee]").count(), 0);
    await page.mouse.up();
    assert.equal(await world.getAttribute("style"), camera);
    // Control: el mismo arrastre fuera de la tarjeta sí es un gesto del tablero.
    await page.mouse.move(area.x + 30, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + 130, area.y + area.height / 2 + 60, { steps: 4 });
    assert.equal(await work.locator("[data-marquee]").count(), 1);
    await page.mouse.up();
    // Y desde la tarjeta, fuera del botón, también: el toque la atraviesa.
    await page.mouse.move(box.x + 20, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 140, box.y + 90, { steps: 4 });
    assert.equal(await work.locator("[data-marquee]").count(), 1);
    await page.mouse.up();

    api.order = "dispatched";
    await recover.click();
    await page.getByText("todavía se está generando").waitFor();
    finish();
    await work.locator(".nx-answer .nx-row img").waitFor();
    await card.waitFor({ state: "detached" });
    assert.equal(await work.locator(".nx-thinking").count(), 0);
    assert.equal(renders(api), 1);
    await ctx.close();
  });

  for (const [where, device] of [
    ["escritorio", undefined],
    ["el teléfono", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ])
    test(`generando con una foto elegida en ${where}: sin barra de acciones encima y se puede marcar bajo la tarjeta`, async () => {
      const { ctx, page, work, card, finish } = await generating(device, async (page, work) => {
        await work.locator("input[type=file]").setInputFiles({ name: "gorra.png", mimeType: "image/png", buffer: Buffer.from(await photo(page), "base64") });
        const piece = work.locator("[data-asset] > button").first();
        await piece.click();
        await work.locator("[data-actions]").waitFor();
      });
      assert.equal(await work.locator("[data-actions]").count(), 0);
      await work.getByRole("button", { name: "Marcar", exact: true }).click();
      // En el teléfono marcar aparta la conversación y el lienzo crece.
      await page.waitForTimeout(400);
      const [piece, now] = [await work.locator("[data-asset] > button").first().boundingBox(), await card.boundingBox()];
      const at = { x: piece.x + piece.width / 2, y: piece.y + piece.height / 2 };
      assert.ok(hits(now, { ...at, width: 1, height: 1 }), "el toque cae bajo la tarjeta");
      if (device) await page.touchscreen.tap(at.x, at.y);
      else await page.mouse.click(at.x, at.y);
      await work.getByRole("button", { name: /^Punto 1/ }).first().waitFor();
      await card.getByRole("button", { name: "Recuperar resultado" }).click({ trial: true });
      finish();
      await card.waitFor({ state: "detached" });
      await ctx.close();
    });

  for (const [where, shrink] of [
    ["el teléfono apaisado", (page) => page.setViewportSize({ width: 667, height: 375 })],
    // Lo que deja un teclado abierto.
    ["200 px de alto visible", (page) => page.setViewportSize({ width: 390, height: 200 })],
  ])
    test(`generando con ${where}: el dock queda libre y se recupera desde el chat`, async () => {
      const { ctx, page, work, api, card, finish } = await generating({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await shrink(page);
      // La tarjeta no cabe: se quita del lienzo y el botón pasa a la conversación.
      await card.waitFor({ state: "detached" });
      const recover = work.locator(".nx-panel").getByRole("button", { name: "Recuperar resultado" });
      await shot(page, `mob-busy-bajo-${page.viewportSize().height}`);
      api.order = "dispatched";
      await recover.click();
      await page.getByText("todavía se está generando").waitFor();
      assert.equal(renders(api), 1);
      finish();
      await work.locator(".nx-thinking").waitFor({ state: "detached" });
      await ctx.close();
    });

  test("generando con la conversación al 75 %: queda el botón solo y «Marcar» sigue a mano", async () => {
    const { ctx, page, work, card, canvas, finish } = await generating({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const handle = work.getByRole("separator", { name: "Tamaño de la conversación" });
    for (let i = 0; i < 10; i++) await handle.press("ArrowUp");
    await card.getByText("Creando tu imagen…").waitFor({ state: "hidden" });
    const recover = card.getByRole("button", { name: "Recuperar resultado" });
    const button = await recover.boundingBox();
    for (const control of await canvas.locator("button:visible:not(#nxBusy button)").all())
      assert.ok(!hits(button, await control.boundingBox()), `el botón no tapa «${await control.getAttribute("aria-label")}»`);
    await recover.click({ trial: true });
    await shot(page, "mob-busy-bajo-chat75");
    await work.getByRole("button", { name: "Marcar", exact: true }).click();
    assert.equal(await work.getByRole("group", { name: "Tablero del proyecto" }).getAttribute("data-tool"), "mark");
    finish();
    await work.locator("#nxBusy").waitFor({ state: "detached" });
    await ctx.close();
  });

  test("generando con el chat oculto y el teléfono apaisado: la tarjeta conserva su botón", async () => {
    const { ctx, page, work, api, card, finish } = await generating({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await work.getByRole("button", { name: "Ocultar chat" }).click();
    await page.setViewportSize({ width: 667, height: 375 });
    await page.waitForTimeout(400);
    api.order = "dispatched";
    await card.getByRole("button", { name: "Recuperar resultado" }).click();
    await page.getByText("todavía se está generando").waitFor();
    assert.equal(renders(api), 1);
    await shot(page, "mob-busy-apaisado-sin-chat");
    finish();
    await card.waitFor({ state: "detached" });
    await ctx.close();
  });

  // Marcar y Dibujar apartan la conversación: el botón tiene que quedar en el lienzo.
  for (const [tool, name] of [
    ["mark", "Marcar"],
    ["draw", /^Lápiz/],
  ])
    test(`generando con la herramienta ${tool} y el teléfono apaisado: el botón sigue en el lienzo`, async () => {
      const { ctx, page, work, api, card, canvas, finish } = await generating({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await work.getByRole("button", { name, exact: typeof name === "string" }).click();
      await page.setViewportSize({ width: 667, height: 350 });
      await page.waitForTimeout(400);
      api.order = "dispatched";
      const recover = card.getByRole("button", { name: "Recuperar resultado" });
      await recover.click();
      await page.getByText("todavía se está generando").waitFor();
      assert.equal(await work.getByRole("group", { name: "Tablero del proyecto" }).getAttribute("data-tool"), tool);
      assert.equal(renders(api), 1);
      const [button, area] = [await recover.boundingBox(), await canvas.boundingBox()];
      for (const control of await canvas.locator("button:visible:not(#nxBusy button)").all())
        assert.ok(!hits(button, await control.boundingBox()), `el botón no tapa «${await control.getAttribute("aria-label")}»`);
      assert.ok(button.y >= area.y && button.y + button.height <= area.y + area.height);
      await shot(page, `mob-busy-apaisado-${tool}`);
      finish();
      await work.locator("#nxBusy").waitFor({ state: "detached" });
      await ctx.close();
    });

  test("generando en el teléfono con el lienzo vacío: el lienzo se abre y la tarjeta no tapa las barras", async () => {
    const { ctx, page, card, finish } = await generating({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await card.getByRole("button", { name: "Recuperar resultado" }).click({ trial: true });
    await shot(page, "mob-busy-canvas");
    finish();
    await card.waitFor({ state: "detached" });
    await ctx.close();
  });

  test("Marcar: cancelar no sube ni cobra; confirmar manda la máscara del tamaño de la base", async () => {
    const { ctx, page, work, api } = await open();
    const picker = page.waitForEvent("filechooser");
    await work.locator(".welcome44").getByRole("button", { name: "Añadir imágenes" }).click();
    await (await picker).setFiles({ name: "gorra.png", mimeType: "image/png", buffer: Buffer.from(await photo(page), "base64") });
    const piece = work.locator("[data-asset] > button").first();
    await piece.waitFor();
    await work.locator(".welcome44").getByRole("button", { name: "Marcar una zona" }).click();
    const box = await piece.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await work.getByRole("list", { name: "Puntos marcados" }).getByRole("button").first().waitFor();
    await prompt(work).fill("La figura de @Imagen 1 en lima");

    await create(work).click();
    const confirm = page.getByRole("button", { name: "Confirmar máscara y crear" });
    await confirm.and(page.locator(":enabled")).waitFor();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await confirm.waitFor({ state: "detached" });
    assert.deepEqual(api.calls, []);
    assert.equal(await prompt(work).inputValue(), "La figura de @Imagen 1 en lima");

    await create(work).click();
    await confirm.click();
    await work.locator(".nx-answer").getByText("Costo confirmado: $0.07 USD.").waitFor();
    assert.deepEqual(api.calls, ["projects", "assets/upload", "assets/upload", "plans", "orders", "orders/o-1/render"]);
    assert.equal(api.bodies.orders.mask_id, MASK);
    assert.equal(api.bodies.orders.mask_confirmed, true);
    assert.equal(api.bodies.plans.points[0].id, BASE);
    const mask = await page.evaluate(async () => {
      const { value } = window.__files.find((f) => f.name === "mascara.png");
      const bitmap = await createImageBitmap(value);
      const c = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
      const g = c.getContext("2d");
      g.drawImage(bitmap, 0, 0);
      const alpha = (x, y) => g.getImageData(x, y, 1, 1).data[3];
      return { type: value.type, size: [bitmap.width, bitmap.height], figure: alpha(22, 32), outside: alpha(5, 5), edge: alpha(18, 50) };
    });
    assert.deepEqual(mask, { type: "image/png", size: [80, 100], figure: 0, outside: 255, edge: 255 });
    await ctx.close();
  });

  test("cancelar gana aunque ya se haya tocado «Confirmar»", async () => {
    const { ctx, page, work, api } = await open();
    await marked(page, work);
    await prompt(work).fill("La figura en lima");
    await create(work).click();
    const confirm = page.getByRole("button", { name: "Confirmar máscara y crear" });
    await confirm.and(page.locator(":enabled")).waitFor();
    // Una foto grande tarda en escribirse.
    await page.evaluate(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
        toBlob.call(this, (blob) => setTimeout(() => done(blob), 600), ...rest);
      };
    });
    await confirm.click();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.waitForTimeout(1200);
    assert.deepEqual(api.calls, []);
    assert.equal(await prompt(work).inputValue(), "La figura en lima");
    await ctx.close();
  });

  test("si otra pestaña cambia el pedido con la máscara abierta, confirmar no envía nada", async () => {
    const { ctx, page, work, api } = await open();
    await marked(page, work);
    await prompt(work).fill("La figura en lima");
    await create(work).click();
    const confirm = page.getByRole("button", { name: "Confirmar máscara y crear" });
    await confirm.and(page.locator(":enabled")).waitFor();
    await page.waitForTimeout(800);
    const other = await ctx.newPage();
    await other.goto(`${base}#/creacion-imagenes`);
    await other.getByTitle("Campaña").click({ timeout: 40_000 });
    const there = other.getByRole("dialog", { name: "Lienzo de Campaña", exact: true });
    await there.getByRole("button", { name: /^Quitar referencia 1/ }).click();
    await prompt(there).fill("Otra cosa, sin zonas");
    await other.waitForTimeout(1000);
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForFunction(() => document.querySelector("#nxPrompt")?.value === "Otra cosa, sin zonas");
    if (await confirm.count()) await confirm.click();
    await page.waitForTimeout(600);
    assert.deepEqual(api.calls, []);
    await ctx.close();
  });

  test("«Reutilizar» devuelve también las zonas; la arroba se reemplaza donde se escribió", async () => {
    const { ctx, page, work } = await open();
    await marked(page, work);
    await prompt(work).fill("La figura de @Imagen 1 en lima");
    await create(work).click();
    await page.getByRole("button", { name: "Confirmar máscara y crear" }).click();
    await work.locator(".nx-answer .nx-row img").waitFor();
    assert.equal(await work.getByRole("list", { name: "Puntos marcados" }).count(), 0);
    await work.getByRole("button", { name: "Reutilizar" }).click();
    await work.getByRole("list", { name: "Puntos marcados" }).waitFor();
    assert.equal(await prompt(work).inputValue(), "La figura de @Imagen 1 en lima");

    // «Reutilizar» lleva el cursor al final un instante después.
    await page.waitForTimeout(250);
    await prompt(work).press("Home");
    await prompt(work).pressSequentially("Usa ");
    await prompt(work).pressSequentially("@");
    await work.getByRole("group", { name: "Elegir una referencia" }).getByRole("button", { name: /Añadir como referencia/ }).click();
    assert.match(await prompt(work).inputValue(), /^Usa @Imagen 2 +La figura de @Imagen 1 en lima$/);
    await ctx.close();
  });

  test("con un pedido sin resolver, otra conversación no crea otro y lo explica", async () => {
    const { ctx, page, work, api } = await open();
    api.render = "lost";
    await prompt(work).fill("Un afiche");
    await create(work).click();
    await work.locator('[data-tone="warning"]').waitFor();
    await work.getByRole("button", { name: "Nuevo hilo" }).click();
    await prompt(work).fill("Otro afiche");
    const before = api.calls.length;
    await create(work).click();
    await work.locator('[data-tone="error"]').getByText("sin resolver").waitFor();
    assert.equal(await prompt(work).inputValue(), "Otro afiche");
    assert.equal(api.calls.length, before);
    assert.equal(renders(api), 1);
    await page.waitForTimeout(50);
    await ctx.close();
  });

  test("cerrar y reabrir el lienzo antes de que llegue la orden no deja crear otra", async () => {
    const { ctx, page, work, api } = await open();
    let release;
    api.orderWait = new Promise((resolve) => (release = resolve));
    await prompt(work).fill("Un afiche");
    await create(work).click();
    while (!api.calls.includes("orders")) await page.waitForTimeout(50);
    await work.getByRole("button", { name: "Volver" }).click();
    await page.getByTitle("Campaña").click();
    await work.getByRole("button", { name: "Nuevo hilo" }).click();
    await prompt(work).fill("Otro afiche");
    await create(work).click();
    await work.locator('[data-tone="error"]').getByText("sin resolver").waitFor();
    release();
    await page.waitForTimeout(500);
    assert.equal(api.calls.filter((c) => c === "orders").length, 1);
    assert.ok(renders(api) <= 1);
    await ctx.close();
  });

  test("la máscara sólo se confirma con los ajustes que se ven; si el pedido cambia al escribirla, no sale", async () => {
    const { ctx, page, work, api } = await open();
    await marked(page, work);
    await prompt(work).fill("La figura en lima");
    await create(work).click();
    const confirm = page.getByRole("button", { name: "Confirmar máscara y crear" });
    await confirm.and(page.locator(":enabled")).waitFor();
    // En el mismo instante en que cambia el control, el botón ya no acepta la zona anterior.
    const disabled = await page.evaluate(async () => {
      document.querySelector('[role="dialog"] input[type=checkbox]').click();
      await new Promise((resolve) => queueMicrotask(resolve));
      return [...document.querySelectorAll("button")].find((b) => b.textContent === "Confirmar máscara y crear").disabled;
    });
    assert.equal(disabled, true);
    await confirm.and(page.locator(":enabled")).waitFor();

    const other = await ctx.newPage();
    await other.goto(`${base}#/creacion-imagenes`);
    await other.getByTitle("Campaña").click({ timeout: 40_000 });
    const there = other.getByRole("dialog", { name: "Lienzo de Campaña", exact: true });
    await prompt(there).waitFor();
    await page.evaluate(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
        toBlob.call(this, (blob) => (window.__finish = () => done(blob)), ...rest);
      };
    });
    await confirm.click();
    await prompt(there).fill("Texto nuevo de la otra pestaña");
    await other.waitForTimeout(1000);
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForFunction(() => document.querySelector("#nxPrompt")?.value === "Texto nuevo de la otra pestaña");
    await page.evaluate(() => window.__finish());
    await work.locator('[data-tone="error"]').getByText("El pedido cambió").waitFor();
    assert.deepEqual(api.calls, []);
    assert.equal(await prompt(work).inputValue(), "Texto nuevo de la otra pestaña");
    await ctx.close();
  });

  test("teléfono: con texto largo y zonas «Crear» sigue a la vista; una página vacía conserva el lienzo", async () => {
    const { ctx, page, work } = await open({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
    await work.locator("input[type=file]").setInputFiles({ name: "gorra.png", mimeType: "image/png", buffer: Buffer.from(await photo(page), "base64") });
    const piece = work.locator("[data-asset] > button").first();
    await piece.waitFor();
    await work.getByRole("button", { name: "Marcar", exact: true }).tap();
    await piece.tap();
    await work.getByRole("button", { name: "Listo", exact: true }).tap();
    await work.getByRole("list", { name: "Puntos marcados" }).waitFor();
    await work.getByRole("list", { name: "Referencias" }).waitFor();
    await prompt(work).fill("Una línea de texto bastante larga para el teléfono. ".repeat(12));
    const inside = async () => {
      // Tras cambiar el alto, la página se reacomoda en el cuadro siguiente.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const box = await create(work).boundingBox();
      assert.ok(box.y + box.height <= page.viewportSize().height, `«Crear» termina en ${box.y + box.height}`);
    };
    await inside();
    const format = await work.locator("#nxFormat").boundingBox();
    assert.ok(format.y + format.height <= 667, `el formato termina en ${format.y + format.height}`);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/mob-long.png` });
    // Teclado abierto.
    await page.evaluate(() => (document.documentElement.dataset.keyboard = "open"));
    for (const height of [380, 320, 280]) {
      await page.setViewportSize({ width: 375, height });
      await inside();
    }
    await page.evaluate(() => delete document.documentElement.dataset.keyboard);
    await page.setViewportSize({ width: 375, height: 667 });
    await work.getByRole("button", { name: /Página 1/ }).first().click();
    await page.getByRole("menuitem", { name: /Nueva página|Añadir página/ }).click();
    await work.getByRole("button", { name: /Página 2/ }).first().waitFor();
    assert.ok((await work.getByRole("button", { name: /Página 2/ }).first().boundingBox()).y < 300);
    assert.ok((await work.locator(".nx-panel").boundingBox()).height < 400);
    await ctx.close();
  });

  test("un rechazo se explica en el hilo y dice que el texto volvió al campo", async () => {
    const { ctx, page, work, api } = await open();
    await work.getByRole("button", { name: /^Motor de imagen/ }).click();
    await page.getByRole("menuitem", { name: /Nano Banana/ }).click();
    await work.locator("#nxFormat").click();
    await page.getByRole("menuitem", { name: /Google Ads/ }).click();
    await prompt(work).fill("Un afiche");
    await create(work).click();
    const note = work.locator('[data-tone="error"]');
    await note.getByText("No se creó la imagen").waitFor();
    assert.match(await note.innerText(), /No se generó ninguna imagen ni hubo cargos\. Tu texto volvió al campo de abajo/);
    assert.equal(await prompt(work).inputValue(), "Un afiche");
    assert.deepEqual(api.calls, []);
    await ctx.close();
  });

  test("conexión cortada: «Recuperar resultado» sobrevive a recargar y trae la imagen sin generar de nuevo", async () => {
    const { ctx, page, work, api } = await open();
    api.render = "lost";
    await prompt(work).fill("Un afiche");
    await create(work).click();
    const recover = work.getByRole("button", { name: "Recuperar resultado" });
    // El botón ya está con el envío en curso; el aviso llega cuando la conexión se corta.
    await work.locator('[data-tone="warning"]').waitFor();
    await recover.waitFor();
    assert.equal(renders(api), 1);
    const sent = api.bodies.orders;
    await page.waitForTimeout(800);
    await page.reload();
    await page.getByTitle("Campaña").click({ timeout: 40_000 });

    api.order = "dispatched";
    await recover.click();
    await work.getByText("todavía se está generando").waitFor();
    api.order = "succeeded";
    await recover.click();
    await work.locator(".nx-answer .nx-row img").waitFor();
    await recover.waitFor({ state: "detached" });
    assert.deepEqual(api.bodies.orders, sent);
    assert.equal(renders(api), 1);
    assert.equal(await work.locator("[data-asset]").count(), 1);
    await ctx.close();
  });
});

test("sin errores de página", () => assert.deepEqual(errors, []));
