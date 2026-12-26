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
async function open() {
  const api = { calls: [], bodies: {}, uploads: [], render: "ok", order: "reserved" };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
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
      if (path === "plans") return json({ plan_id: "66666666-6666-4666-8666-666666666666" }, 201);
      if (path === "orders") return json({ order_id: "o-1", status: api.order, result: api.order === "succeeded" ? RENDERED : null }, 201);
      if (path.endsWith("/render")) return api.render === "lost" ? route.abort() : json(RENDERED);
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
  return { ctx, page, work, api };
}
const prompt = (work) => work.getByLabel("Instrucciones para la imagen");
const create = (work) => work.getByRole("button", { name: "Crear (se cobra)" });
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

describe("Envío del estudio", { concurrency: 3 }, () => {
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
