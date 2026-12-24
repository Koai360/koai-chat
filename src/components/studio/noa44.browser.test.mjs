// Desde la raíz del repo: node --test src/components/studio/noa44.browser.test.mjs
// Playwright no es dependencia del repo: PLAYWRIGHT=/ruta/a/node_modules/playwright
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../..", import.meta.url));
let server, browser, base;
const errors = [];

before(async () => {
  server = await createServer({ root, logLevel: "silent", server: { host: "127.0.0.1", port: 5199 } });
  await server.listen();
  base = server.resolvedUrls.local[0] + "src/components/studio/noa44.harness.html";
  browser = await chromium.launch({ args: ["--no-sandbox"] });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const context = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 850 }, acceptDownloads: true });
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  return ctx;
};
const open = async (ctx, owner) => {
  const page = await ctx.newPage();
  await page.goto(`${base}?o=${owner}`);
  await page.getByRole("button", { name: "Nuevo proyecto", disabled: false }).waitFor();
  return page;
};
const canvas = (page, name) => page.getByRole("dialog", { name: `Lienzo de ${name}`, exact: true });
const create = async (page, name) => {
  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre").fill(name);
  await page.getByRole("button", { name: "Abrir lienzo" }).click();
  await canvas(page, name).waitFor();
};
const draft = (page) => page.getByLabel("Instrucciones para la imagen");

const stored = (page, owner) =>
  page.evaluate(
    (db) =>
      new Promise((resolve) => {
        const req = indexedDB.open(db);
        req.onsuccess = () => {
          const all = req.result.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => {
            req.result.close();
            resolve(Object.fromEntries(all.result.map((p) => [p.name, p.threads[0].draft])));
          };
        };
      }),
    `noa44-studio:${owner}`,
  );

/** Una transacción de escritura que no termina hasta `release()`: deja en espera lo posterior. */
const holdWrites = (page, owner, key = "a") =>
  page.evaluate(
    ([db, key]) =>
      new Promise((resolve) => {
        const req = indexedDB.open(db);
        req.onsuccess = () => {
          const tx = req.result.transaction(["projects", "images", "meta"], "readwrite");
          let held = true;
          (window.__holds ??= {})[key] = () => (held = false);
          const spin = () => {
            const r = tx.objectStore("meta").get("x");
            r.onsuccess = () => held && spin();
          };
          tx.oncomplete = () => req.result.close();
          spin();
          resolve();
        };
      }),
    [`noa44-studio:${owner}`, key],
  );
const release = (page, key = "a") => page.evaluate((key) => window.__holds[key](), key);
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkIQAAAABJRU5ErkJggg==",
  "base64",
);

test("salir durante un conflicto conserva la última edición", async () => {
  const ctx = await context();
  const A = await open(ctx, "conflict");
  await create(A, "Uno");
  await A.waitForTimeout(900);
  const B = await open(ctx, "conflict");
  await B.getByTitle("Uno").click();
  await draft(B).fill("texto de B");
  await B.waitForTimeout(900);

  await holdWrites(A, "conflict");
  await draft(A).fill("primer borrador de A");
  await A.waitForTimeout(900); // el autoguardado ya salió y está detenido
  await draft(A).fill("última edición de A");
  await A.evaluate(() => window.__setStudio(false));
  await A.waitForTimeout(100);
  await release(A);
  // Volver enseguida, sin recargar.
  await A.evaluate(() => window.__setStudio(true));
  await A.getByTitle("Uno (copia)").click();
  assert.equal(await draft(A).inputValue(), "última edición de A");
  await A.waitForTimeout(900);
  await A.reload();
  await A.getByTitle("Uno (copia)").waitFor();
  assert.deepEqual(await stored(A, "conflict"), {
    Uno: "texto de B",
    "Uno (copia)": "última edición de A",
  });
  await ctx.close();
});

test("salir cuando la copia del choque ya está escrita también conserva lo último", async () => {
  const ctx = await context();
  const A = await open(ctx, "late");
  await create(A, "Uno");
  await A.waitForTimeout(900);
  const B = await open(ctx, "late");
  await B.getByTitle("Uno").click();
  // Con una imagen en el disco, resolver el choque necesita una segunda lectura.
  await canvas(B, "Uno").locator("input[type=file]").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: PIXEL });
  await draft(B).fill("texto de B");
  await B.waitForTimeout(900);

  await holdWrites(A, "late", "antes");
  await draft(A).fill("primer borrador de A");
  await A.waitForTimeout(900);
  await holdWrites(A, "late", "despues"); // en cola: detrás de la transacción del choque
  await release(A, "antes");
  await A.waitForTimeout(400); // la copia ya se escribió; falta leer las imágenes de B
  await draft(A).fill("última edición de A");
  await A.evaluate(() => window.__setStudio(false));
  await A.waitForTimeout(100);
  await A.evaluate(() => window.__setStudio(true)); // vuelve con el guardado todavía en curso
  await A.waitForTimeout(300);
  await release(A, "despues");
  await A.getByTitle("Uno (copia)").click();
  assert.equal(await draft(A).inputValue(), "última edición de A");
  await A.waitForTimeout(900);
  assert.deepEqual(await stored(A, "late"), {
    Uno: "texto de B",
    "Uno (copia)": "última edición de A",
  });
  await ctx.close();
});

test("volver a la app no oculta las partes pendientes del export", async () => {
  const ctx = await context();
  const page = await open(ctx, "split");
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const rows = Array.from({ length: 15000 }, (_, i) => ({
          provider: "openai",
          model: "m".repeat(170),
          project_id: "p1",
          client: "c".repeat(100),
          asset_id: "a".repeat(110),
          request_id: `r${i}`,
          event_id: `e${i}`,
          occurred_at: "2026-12-10T12:00:00-05:00",
          status: "confirmed",
          operation: "o".repeat(90),
          currency: "USD",
          cost_usd: 0.01,
        }));
        const req = indexedDB.open("noa44-studio:split");
        req.onsuccess = () => {
          const tx = req.result.transaction("meta", "readwrite");
          tx.objectStore("meta").put(rows, "ledger");
          tx.oncomplete = () => resolve(req.result.close());
        };
      }),
  );
  await page.reload();
  await page.getByRole("button", { name: "Nuevo proyecto", disabled: false }).waitFor();
  await page.getByRole("button", { name: "Consumo" }).click();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await page.getByRole("button", { name: "Parte 1" }).waitFor();
  // Volver de «Archivos»: la página relee el registro (mismo contenido, otro array).
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(2500);
  const download = page.waitForEvent("download", { timeout: 5000 });
  await page.getByRole("button", { name: "Parte 2" }).click({ timeout: 2000 });
  assert.equal((await download).suggestedFilename(), "noa-consumo-2.json");
  await ctx.close();
});

test("con una búsqueda que oculta el proyecto nuevo, el foco va a «Nuevo proyecto»", async () => {
  const ctx = await context();
  const page = await open(ctx, "focus");
  await page.getByLabel("Buscar proyectos").fill("zzz");
  await create(page, "Oculto");
  await canvas(page, "Oculto").getByRole("button", { name: "Volver" }).click();
  await canvas(page, "Oculto").waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Nuevo proyecto");
  await ctx.close();
});

test("sin errores de página", () => assert.deepEqual(errors, []));
