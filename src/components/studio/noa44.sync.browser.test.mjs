// Galería ↔ lienzo con la app COMPILADA y la API simulada (nada sale de esta máquina). En `vite`
// de desarrollo StrictMode monta dos veces y el visor de la galería se cierra solo.
// PLAYWRIGHT=/ruta/a/node_modules/playwright node --test src/components/studio/noa44.sync.browser.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../..", import.meta.url));
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpkIQAAAABJRU5ErkJggg==",
  "base64",
);
const USER = { id: "u1", name: "Prueba Uno", email: "uno@prueba.invalid" };
const OTHER = { id: "u2", name: "Prueba Dos", email: "dos@prueba.invalid" };
const PIN = "1234";
let server, browser, base, outDir;
const errors = [];

before(async () => {
  outDir = await mkdtemp(join(tmpdir(), "noa44-sync-"));
  await build({ root, logLevel: "error", build: { outDir, emptyOutDir: true } });
  server = await preview({ root, logLevel: "silent", build: { outDir }, preview: { host: "127.0.0.1", port: 5201 } });
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: ["--no-sandbox"] });
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

/** Sesión con su propia API: `api.images` es la verdad del servidor. */
async function start(names) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 850 }, serviceWorkers: "block" });
  ctx.setDefaultTimeout(8000);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const api = {
    images: names.map((name, i) => ({
      id: `g-${name}`, url: `https://cdn.prueba.invalid/${name}.png`, prompt: name, width: 400, height: 300,
      created_at: new Date(1.76e12 - i * 1000).toISOString(), hidden: false,
    })),
    fail: new Set(),
    /** La respuesta no llega: "abort" se corta y "hang" no contesta, ya aplicado; "late", sin aplicar. */
    lost: new Map(),
    pageSize: 100,
    listFails: false,
    /** El listado ya está armado pero llega cuando se cumpla. */
    listWait: null,
    /** El listado se pide con una sesión ya vencida. */
    expired: false,
    /** Cambios pedidos con el token de otra cuenta. */
    foreign: 0,
    /** Páginas siguientes pedidas. */
    nextPages: 0,
    /** El pedido espera esta promesa antes de aplicarse. */
    wait: new Map(),
  };
  await ctx.route((url) => url.hostname !== "127.0.0.1", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === "cdn.prueba.invalid" || url.pathname.startsWith("/cdn-cgi/"))
      return route.fulfill({ contentType: "image/png", body: PIXEL });
    if (url.hostname === "accounts.google.com") return route.fulfill({ contentType: "text/javascript", body: "" });
    const json = (body, status = 200) =>
      route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (req.method() === "OPTIONS") return json({});
    const one = /^\/api\/chat\/images\/(g-[^/]+)(\/hide)?$/.exec(url.pathname);
    if (one && ["PATCH", "DELETE"].includes(req.method())) {
      if ((await req.allHeaders()).authorization?.includes("u2")) api.foreign++;
      await api.wait.get(one[1]);
      if (api.fail.has(one[1])) return json({ detail: "falla simulada" }, 500);
      if (api.lost.get(one[1]) === "late") return route.abort();
      if (req.method() === "DELETE") api.images = api.images.filter((i) => i.id !== one[1]);
      else api.images.find((i) => i.id === one[1]).hidden = req.postDataJSON().hidden;
      if (api.lost.get(one[1]) === "abort") return route.abort();
      if (api.lost.get(one[1]) === "hang") return;
      return json({ ok: true });
    }
    if (url.pathname === "/api/chat/stream") {
      await api.listWait;
      return json({ detail: "sesión vencida" }, 401);
    }
    if (url.pathname === "/api/chat/images") {
      const hidden = url.searchParams.get("hidden") === "true";
      const token = (await req.allHeaders()).authorization ?? "";
      const items = token.includes("u2") ? [] : api.images.filter((i) => i.hidden === hidden);
      if (api.listFails) return json({ detail: "falla simulada" }, 502);
      const before = url.searchParams.get("before");
      if (before) api.nextPages++;
      const rest = before ? items.filter((i) => i.created_at < before) : items;
      const page = rest.slice(0, api.pageSize);
      const { expired } = api;
      await api.listWait;
      if (expired) return json({ detail: "sesión vencida" }, 401);
      return json({ items: page, next_cursor: rest.length > page.length ? page.at(-1).created_at : null });
    }
    if (url.pathname === "/api/chat/images/download")
      return route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PIXEL });
    // El estudio apagado: ningún envío se ejecuta.
    if (url.pathname.startsWith("/api/noa44/") && req.method() === "POST") return json({ detail: "Service Unavailable" }, 503);
    if (url.pathname === "/api/chat/private/status") return json({ has_pin: true, hasPin: true, configured: true });
    if (url.pathname === "/api/chat/private/verify-pin") return json({ ok: req.postDataJSON().pin === PIN });
    return json({ items: [], conversations: [] });
  });
  await ctx.addInitScript((user) => {
    if (location.origin === "null") return; // about:blank
    if (!localStorage.getItem("prueba.sembrada")) {
      localStorage.setItem("prueba.sembrada", "1");
      localStorage.setItem("noa.user", JSON.stringify(user));
      localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: user.id }))}.${user.id}`);
    }
    // Falla simulada del almacenamiento, se enciende por prueba.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      // Como una cuota agotada: la transacción se cae entera, después de aceptar el pedido.
      if (key === "retired" && localStorage.getItem("prueba.falla") === "cuota")
        queueMicrotask(() => this.transaction.abort());
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    };
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      if (String(args[0]).startsWith("noa44-studio") && localStorage.getItem("prueba.falla") === "bloqueada")
        throw new DOMException("simulado", "InvalidStateError");
      return open.apply(this, args);
    };
  }, USER);
  const page = await ctx.newPage();
  await page.goto(`${base}#/galeria`);
  return { ctx, page, api };
}

const go = (page, hash) => page.evaluate((h) => (location.hash = h), hash);
const gallery = async (page) => {
  await go(page, "#/galeria");
  await page.getByRole("heading", { name: "Galería", exact: true }).waitFor();
};
const studio = async (page) => {
  await go(page, "#/creacion-imagenes");
  await page.getByRole("button", { name: "Nuevo proyecto", disabled: false }).waitFor();
};
const tile = (page, name) => page.getByRole("button", { name, exact: true });
const canvas = (page, name) => page.getByRole("dialog", { name: `Lienzo de ${name}`, exact: true });
const confirm = (page) => page.getByRole("alertdialog");
const draft = (page) => page.getByLabel("Instrucciones para la imagen");
/** En escritorio el panel del visor empieza abierto. */
const info = (page) => page.getByRole("button", { name: "Eliminar imagen" }).waitFor();
async function openInStudio(page, name) {
  await tile(page, name).click();
  await info(page);
  await page.getByRole("button", { name: "Abrir en lienzo" }).click();
  await canvas(page, name).waitFor();
}
const typed = async (page, name, text) => {
  await draft(page).fill(text);
  await saved(page, name, (p) => p.threads[0].draft === text);
};
const givePin = async (page) => {
  await confirm(page).getByLabel("Ingresá tu PIN").fill(PIN);
  await confirm(page).getByRole("button", { name: "Verificar PIN" }).click();
};
const accept = (page, label) => confirm(page).getByRole("button", { name: label, exact: true, disabled: false }).click();

const disk = (page, owner = USER.id) =>
  page.evaluate(
    (db) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(db);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const all = req.result.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => {
            req.result.close();
            resolve(all.result);
          };
        };
      }),
    `noa44-studio:${owner}`,
  );
async function saved(page, name, check) {
  for (let i = 0; i < 60; i++) {
    const p = (await disk(page)).find((x) => x.name === name && check(x));
    if (p) return p;
    await page.waitForTimeout(100);
  }
  assert.fail(`«${name}» no llegó al disco como se esperaba`);
}
/** Una transacción de escritura que no termina hasta `__holds[key]()`: deja en espera lo posterior. */
const holdWrites = (page, key) =>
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
    [`noa44-studio:${USER.id}`, key],
  );
/** El aviso de otra pestaña, en el momento exacto que la prueba necesita. */
const retireEvent = (page, id) =>
  page.evaluate(
    ([owner, id]) => {
      localStorage.setItem(`noa44-retired:${owner}:${id}:prueba`, "1");
      new BroadcastChannel(`noa44-retired:${owner}`).postMessage(new Map([[id, ["prueba"]]]));
    },
    [USER.id, id],
  );
const marks = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("noa44-retired")).length);
/** Los mismos plazos, diez veces más cortos (en las páginas que se carguen después). */
const shortTimeouts = (ctx) =>
  ctx.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => timeout(ms / 10);
  });
const pieces = (p) => p.assets.map((a) => a.sourceId ?? "local");

describe("Galería ↔ lienzo", { concurrency: 4 }, () => {
  test("mover a privado: avisa, retira pieza, puntos y referencia, y conserva el hilo", async () => {
    const { ctx, page } = await start(["gorra", "taza"]);
    await openInStudio(page, "gorra");
    const work = canvas(page, "gorra");
    await work.locator("input[type=file]").setInputFiles({ name: "local.png", mimeType: "image/png", buffer: PIXEL });
    await work.getByRole("button", { name: "local" }).waitFor();
    await work.getByRole("button", { name: "Marcar", exact: true }).click();
    await work.getByRole("button", { name: "gorra, @Imagen 1" }).press("Enter");
    await work.getByRole("button", { name: "Listo", exact: true }).click();
    await draft(page).fill("texto del hilo con @Imagen 1");
    await work.getByRole("button", { name: "Modo: Agente" }).click();
    await page.getByRole("menuitem", { name: /^Imagen/ }).click();
    await work.getByRole("button", { name: "Crear imagen (se cobra)" }).click();
    await page.getByRole("button", { name: "Confirmar máscara y crear" }).click();
    await work.getByText("todavía no está activada en el servidor").waitFor();
    await typed(page, "gorra", "borrador sobre @Imagen 1");
    assert.equal((await saved(page, "gorra", (p) => p.threads[0].points.length === 1)).assets.length, 2);

    await gallery(page);
    await tile(page, "gorra").click();
    await info(page);
    await page.getByRole("button", { name: "Mover a privado" }).click();
    await confirm(page).getByText("Proyectos afectados: «gorra»").waitFor();
    // «Atrás» sobre la confirmación no mueve nada.
    await page.goBack();
    await confirm(page).waitFor({ state: "detached" });
    assert.equal((await disk(page))[0].assets.length, 2);

    await tile(page, "gorra").click();
    await info(page);
    await page.getByRole("button", { name: "Mover a privado" }).click();
    await givePin(page);
    await accept(page, "Mover");
    await page.getByText("Lienzos actualizados: «gorra»").waitFor();
    await tile(page, "gorra").waitFor({ state: "detached" });

    await studio(page);
    // La portada pasa a la pieza que queda.
    assert.match(await page.getByTitle("gorra").locator("img").getAttribute("src"), /^data:/);
    await page.getByTitle("gorra").click();
    await work.locator(".nx-user").getByText("texto del hilo con @Imagen 1", { exact: true }).waitFor();
    assert.equal(await work.getByRole("list", { name: "Referencias" }).count(), 0);
    assert.equal(await work.getByRole("list", { name: "Puntos marcados" }).count(), 0);
    assert.equal(await draft(page).inputValue(), "borrador sobre [imagen retirada]");
    assert.equal(await page.locator('img[src*="gorra"]').count(), 0);
    const [p] = await disk(page);
    assert.deepEqual(pieces(p), ["local"]);
    assert.ok(!JSON.stringify(p).includes("cdn.prueba.invalid"));
    // «Atrás» cierra el lienzo y sigue en Creación de imágenes.
    await page.goBack();
    await work.waitFor({ state: "detached" });
    assert.match(page.url(), /creacion-imagenes/);
    await ctx.close();
  });

  test("eliminar desde el visor y en lote; lo que el servidor rechaza sigue en el lienzo", async () => {
    const { ctx, page, api } = await start(["cero", "otra", "uno", "dos", "tres"]);
    for (const name of ["uno", "dos", "tres"]) {
      await openInStudio(page, name);
      await typed(page, name, `texto de ${name}`);
      await gallery(page);
    }
    await tile(page, "uno").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await confirm(page).getByText("Proyectos afectados: «uno»").waitFor();
    await accept(page, "Eliminar");
    await page.getByText("Lienzos actualizados: «uno»").waitFor();
    assert.deepEqual(pieces(await saved(page, "uno", (p) => p.threads[0].draft === "texto de uno")), []);

    api.fail.add("g-tres");
    api.pageSize = 2; // «cero» y «otra» ocupan la primera página: la rechazada aparece en la segunda
    await page.getByRole("button", { name: "Seleccionar" }).click();
    await tile(page, "dos").click();
    await tile(page, "tres").click();
    await page.getByRole("button", { name: "Eliminar (2)" }).click();
    const notice = await confirm(page).getByText("Proyectos afectados").textContent();
    assert.ok(notice.includes("«dos»") && notice.includes("«tres»"));
    await accept(page, "Eliminar");
    await page.getByText("No se pudo eliminar: 1 imagen").waitFor();
    await page.getByText("Lienzos actualizados: «dos»").waitFor();
    const after = Object.fromEntries((await disk(page)).map((p) => [p.name, pieces(p)]));
    assert.deepEqual(after, { uno: [], dos: [], tres: ["g-tres"] });

    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith("noa44-retired")));
    assert.deepEqual(pieces((await disk(page)).find((p) => p.name === "tres")), ["g-tres"]);
    assert.ok(api.nextPages > 0);
    api.pageSize = 100;

    // Mismo rechazo al mover a privado.
    api.fail.add("g-tres");
    await page.getByRole("button", { name: "Mover a privado" }).click();
    await givePin(page);
    await accept(page, "Mover");
    await page.getByText("No se pudo mover: 1 imagen").waitFor();
    await studio(page);
    await page.getByTitle("tres").click();
    await canvas(page, "tres").getByRole("button", { name: "tres, @Imagen 1" }).waitFor();
    await ctx.close();
  });

  test("si falla la limpieza local avisa, no la muestra y termina al reabrir", async () => {
    const { ctx, page } = await start(["vela"]);
    await openInStudio(page, "vela");
    await typed(page, "vela", "texto de vela");
    await gallery(page);
    await page.evaluate(() => localStorage.setItem("prueba.falla", "cuota"));
    await tile(page, "vela").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Falta retirar imágenes de: «vela»").waitFor();
    assert.deepEqual(pieces((await disk(page))[0]), ["g-vela"]);

    // Sigue sin espacio: se abre, avisa y no la muestra.
    await page.reload();
    await studio(page);
    await page.getByText("Falta borrar de este navegador").filter({ hasText: "«vela»" }).waitFor();
    assert.equal(await page.getByTitle("vela").locator("img").count(), 0);

    await page.evaluate(() => localStorage.removeItem("prueba.falla"));
    await page.reload();
    await studio(page);
    await page.getByTitle("vela").waitFor();
    const p = await saved(page, "vela", (x) => x.assets.length === 0);
    assert.equal(p.threads[0].draft, "texto de vela");
    assert.equal(await page.getByText("Falta borrar de este navegador").count(), 0);
    assert.equal(await marks(page), 0);
    await ctx.close();
  });

  test("con la base bloqueada no deja confirmar a ciegas; al recuperarse, «Reintentar» dice qué proyectos", async () => {
    const { ctx, page, api } = await start(["sofa"]);
    await openInStudio(page, "sofa");
    await typed(page, "sofa", "texto");
    await page.evaluate(() => localStorage.setItem("prueba.falla", "bloqueada"));
    await page.goto(`${base}#/galeria`);
    await page.reload();
    await tile(page, "sofa").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await confirm(page).getByText("No se pudo comprobar qué lienzos").waitFor();
    assert.ok(await confirm(page).getByRole("button", { name: "Eliminar", exact: true }).isDisabled());
    await page.evaluate(() => localStorage.removeItem("prueba.falla"));
    await confirm(page).getByRole("button", { name: "Reintentar" }).click();
    await confirm(page).getByText("Proyectos afectados: «sofa»").waitFor();
    await accept(page, "Eliminar");
    await saved(page, "sofa", (p) => p.assets.length === 0);
    assert.equal(api.images.length, 0);
    await ctx.close();
  });

  test("sin dónde anotar la retirada no se le pide nada al servidor", async () => {
    const { ctx, page, api } = await start(["farol"]);
    await openInStudio(page, "farol");
    await typed(page, "farol", "texto");
    await gallery(page);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("noa44-")) throw new DOMException("simulado", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await tile(page, "farol").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("No se hizo ningún cambio").waitFor();
    assert.equal(api.images.length, 1);
    assert.deepEqual(pieces((await disk(page))[0]), ["g-farol"]);
    await ctx.close();
  });

  test("si la confirmación no se puede anotar, la retirada se aplica igual, también en otra pestaña", async () => {
    const { ctx, page } = await start(["faro"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await openInStudio(B, "faro");
    await typed(B, "faro", "texto");
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("noa44-retired") && value === "1") throw new DOMException("simulado", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await tile(page, "faro").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Lienzos actualizados: «faro»").waitFor();
    await canvas(B, "faro").getByRole("button", { name: "faro, @Imagen 1" }).waitFor({ state: "detached" });
    assert.deepEqual(pieces((await disk(page))[0]), []);
    await ctx.close();
  });

  test("mientras se elimina, otra pestaña no puede traerla al lienzo; si el servidor lo rechaza, sí", async () => {
    const { ctx, page, api } = await start(["cesta"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(B, "cesta").waitFor();
    let answer;
    api.wait.set("g-cesta", new Promise((resolve) => (answer = resolve)));
    api.fail.add("g-cesta");
    await tile(page, "cesta").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    await tile(B, "cesta").click();
    await info(B);
    await B.getByRole("button", { name: "Abrir en lienzo" }).click();
    await B.getByText("o se está moviendo").waitFor();
    assert.deepEqual(await disk(B), []);
    answer();
    await page.getByText("No se pudo eliminar: 1 imagen").waitFor();
    // La reserva se suelta apenas el listado confirma que sigue ahí.
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith("noa44-retired")));
    await gallery(B);
    await openInStudio(B, "cesta");
    assert.deepEqual(pieces((await saved(B, "cesta", () => true))), ["g-cesta"]);
    await ctx.close();
  });

  test("mientras se mueve a privado, el Agente no la manda ni crea desde ella; si no se movió, sí", async () => {
    const { ctx, page, api } = await start(["ancla"]);
    await openInStudio(page, "ancla");
    const work = canvas(page, "ancla");
    const posts = [];
    page.on("request", (r) => r.method() === "POST" && r.url().includes("/api/noa44/") && posts.push(new URL(r.url()).pathname));
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    let answer;
    api.wait.set("g-ancla", new Promise((resolve) => (answer = resolve)));
    api.fail.add("g-ancla");
    await tile(B, "ancla").click();
    await info(B);
    await B.getByRole("button", { name: "Mover a privado" }).click();
    await givePin(B);
    const sent = B.waitForRequest((r) => r.method() === "PATCH");
    await accept(B, "Mover");
    await sent;
    const ask = async () => {
      await draft(page).fill("¿Qué dice @Imagen 1?");
      await work.getByRole("button", { name: "Preguntar a NOA (gratis)" }).click();
    };
    await ask();
    await work.getByText("una referencia salió del proyecto antes de enviar").waitFor();
    assert.deepEqual(posts, []);
    answer();
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith("noa44-retired")));
    await ask();
    // El servidor de esta prueba tiene el estudio apagado: basta con que haya salido.
    await page.waitForFunction(() => document.querySelectorAll('[data-tone="error"]').length > 1);
    assert.deepEqual(posts, ["/api/noa44/projects"]);
    await ctx.close();
  });

  test("se cierra la pestaña o se corta la respuesta: el listado del servidor decide", async () => {
    const { ctx, page, api } = await start(["jarra", "copa"]);
    for (const name of ["jarra", "copa"]) {
      await openInStudio(page, name);
      await typed(page, name, name);
      await gallery(page);
    }
    // El servidor aplica el cambio pero la respuesta se corta.
    api.lost.set("g-jarra", "abort");
    const remove = async (tab, name) => {
      await tile(tab, name).click();
      await info(tab);
      await tab.getByRole("button", { name: "Eliminar imagen" }).click();
      await accept(tab, "Eliminar");
    };
    await remove(page, "jarra");
    await page.getByText("El cambio sí se había hecho: 1 imagen").waitFor();
    await tile(page, "jarra").waitFor({ state: "detached" });
    await saved(page, "jarra", (p) => p.assets.length === 0);
    // La pestaña muere con el pedido en curso.
    api.lost.set("g-copa", "hang");
    await remove(page, "copa");
    while (api.images.length) await page.waitForTimeout(50);
    assert.deepEqual(pieces((await disk(page)).find((p) => p.name === "copa")), ["g-copa"]);
    await page.close();
    const again = await ctx.newPage();
    await again.goto(`${base}#/creacion-imagenes`);
    await again.getByTitle("copa").waitFor();
    await saved(again, "copa", (p) => p.assets.length === 0);
    await again.getByTitle("copa").locator("img").waitFor({ state: "detached" });
    await ctx.close();
  });

  test("respuesta perdida: sin listado se conserva; con listado y sin poder limpiar, dice qué proyectos faltan", async () => {
    const { ctx, page, api } = await start(["vaso", "plato"]);
    for (const name of ["vaso", "plato"]) {
      await openInStudio(page, name);
      await typed(page, name, name);
      await gallery(page);
    }
    const remove = async (name) => {
      await tile(page, name).click();
      await info(page);
      await page.getByRole("button", { name: "Eliminar imagen" }).click();
      await accept(page, "Eliminar");
    };
    api.lost.set("g-vaso", "abort").set("g-plato", "abort");
    await page.evaluate(() => localStorage.setItem("prueba.falla", "cuota"));
    await remove("plato");
    await page.getByText("El cambio sí se había hecho: 1 imagen").waitFor();
    await page.getByText("Falta retirar imágenes de: «plato»").waitFor();
    await tile(page, "plato").waitFor({ state: "detached" });
    await page.evaluate(() => localStorage.removeItem("prueba.falla"));

    api.listFails = true;
    await remove("vaso");
    await page.getByText("No se pudo eliminar: 1 imagen").nth(0).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(pieces((await disk(page)).find((p) => p.name === "vaso")), ["g-vaso"]);
    api.listFails = false;
    await studio(page);
    await saved(page, "vaso", (p) => p.assets.length === 0);
    await saved(page, "plato", (p) => p.assets.length === 0);
    await ctx.close();
  });

  test("mientras un borrado no responde la pieza no vuelve a entrar, aunque haya vuelto a General", async () => {
    const { ctx, page, api } = await start(["ficha"]);
    let answer;
    api.wait.set("g-ficha", new Promise((resolve) => (answer = resolve)));
    await tile(page, "ficha").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    // Otra pestaña la mueve y la devuelve: con el borrado en curso no entra al lienzo.
    const [image] = api.images;
    image.hidden = true;
    const B = await ctx.newPage();
    await B.goto(`${base}#/creacion-imagenes`);
    await studio(B);
    assert.equal(await marks(B), 1);
    image.hidden = false;
    await gallery(B);
    await tile(B, "ficha").click();
    await info(B);
    await B.getByRole("button", { name: "Abrir en lienzo" }).click();
    await B.getByText("o se está moviendo").waitFor();
    answer();
    await page.getByText("Eliminado: 1 imagen").waitFor();
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith("noa44-retired")));
    assert.deepEqual(await disk(B), []);
    await ctx.close();
  });

  test("un listado atrasado no retira la pieza que volvió a General y entró después", async () => {
    const { ctx, page, api } = await start(["dado"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(B, "dado").waitFor();
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-dado:duda`);
    let arrive;
    api.listWait = new Promise((resolve) => (arrive = resolve));
    const [image] = api.images;
    image.hidden = true;
    const asked = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/api/chat/images?"));
    await go(page, "#/creacion-imagenes");
    await asked;
    await page.waitForTimeout(200);
    image.hidden = false;
    await tile(B, "dado").click();
    await info(B);
    await B.getByRole("button", { name: "Abrir en lienzo" }).click();
    await B.waitForTimeout(300);
    arrive();
    await canvas(B, "dado").waitFor();
    await typed(B, "dado", "se queda");
    await page.waitForTimeout(300);
    assert.deepEqual(pieces((await disk(B))[0]), ["g-dado"]);
    await canvas(B, "dado").getByRole("button", { name: "dado, @Imagen 1" }).waitFor();
    await ctx.close();
  });

  test("al resolver una duda de antes también sale de la Galería abierta, con sus proyectos", async () => {
    const { ctx, page, api } = await start(["vieja", "nueva"]);
    await openInStudio(page, "vieja");
    await typed(page, "vieja", "texto");
    await gallery(page);
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-vieja:duda`);
    api.images = api.images.filter((i) => i.id !== "g-vieja");
    api.fail.add("g-nueva");
    await page.evaluate(() => localStorage.setItem("prueba.falla", "cuota"));
    await tile(page, "nueva").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Falta retirar imágenes de: «vieja»").waitFor();
    assert.equal(await page.getByText("El cambio sí se había hecho").count(), 0); // «nueva» no se borró
    await page.keyboard.press("Escape");
    await tile(page, "vieja").waitFor({ state: "detached" });
    await ctx.close();
  });

  test("en un lote, el rechazo de una pieza no borra la duda de otra", async () => {
    const { ctx, page, api } = await start(["rechazada", "dudosa"]);
    for (const name of ["rechazada", "dudosa"]) {
      await openInStudio(page, name);
      await typed(page, name, name);
      await gallery(page);
    }
    api.fail.add("g-rechazada");
    api.lost.set("g-dudosa", "late");
    await page.getByRole("button", { name: "Seleccionar" }).click();
    await tile(page, "rechazada").click();
    await tile(page, "dudosa").click();
    await page.getByRole("button", { name: "Eliminar (2)" }).click();
    await accept(page, "Eliminar");
    await page.getByText("No se pudo eliminar: 2 imágenes").waitFor();
    await page.waitForFunction(() => Object.keys(localStorage).filter((k) => k.startsWith("noa44-retired")).length === 1);
    // El servidor la aplica después del primer listado.
    api.images = api.images.filter((i) => i.id !== "g-dudosa");
    await studio(page);
    await saved(page, "dudosa", (p) => p.assets.length === 0);
    assert.deepEqual(pieces((await disk(page)).find((p) => p.name === "rechazada")), ["g-rechazada"]);
    await ctx.close();
  });

  test("un listado que no responde suelta el turno: otra pestaña puede seguir trabajando", async () => {
    const { ctx, page, api } = await start(["boya", "remo"]);
    await shortTimeouts(ctx);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(B, "remo").waitFor();
    await page.reload();
    await tile(page, "boya").waitFor();
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-boya:duda`);
    api.listWait = new Promise(() => {});
    const asked = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/api/chat/images?"));
    await go(page, "#/creacion-imagenes");
    await asked;
    await openInStudio(B, "remo");
    assert.deepEqual(pieces(await saved(B, "remo", () => true)), ["g-remo"]);
    assert.equal(await marks(B), 1);
    await ctx.close();
  });

  test("un pedido que nunca responde vence y lo resuelve el listado, sin cerrar la pestaña", async () => {
    const { ctx, page, api } = await start(["percha"]);
    await shortTimeouts(ctx);
    await page.reload();
    await openInStudio(page, "percha");
    await typed(page, "percha", "texto");
    await gallery(page);
    api.lost.set("g-percha", "hang");
    await tile(page, "percha").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("El cambio sí se había hecho: 1 imagen").waitFor();
    await saved(page, "percha", (p) => p.assets.length === 0);
    await ctx.close();
  });

  test("si entra otra cuenta antes de la respuesta no se muestran nombres de proyectos ajenos", async () => {
    const { ctx, page, api } = await start(["perla"]);
    await openInStudio(page, "perla");
    await typed(page, "perla", "texto");
    await gallery(page);
    let answer;
    api.wait.set("g-perla", new Promise((resolve) => (answer = resolve)));
    await tile(page, "perla").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    await page.evaluate((user) => localStorage.setItem("noa.user", JSON.stringify(user)), OTHER);
    answer();
    await saved(page, "perla", (p) => p.assets.length === 0);
    await page.waitForTimeout(300);
    assert.equal(await page.getByText("«perla»").locator("visible=true").count(), 0);
    await ctx.close();
  });

  test("si entra otra cuenta con el lote a medias, lo que falta no se pide", async () => {
    const names = ["l1", "l2", "l3", "l4", "l5", "l6", "l7"]; // las tandas son de seis
    const { ctx, page, api } = await start(names);
    let answer;
    api.wait.set("g-l1", new Promise((resolve) => (answer = resolve)));
    await page.getByRole("button", { name: "Seleccionar" }).click();
    for (const name of names) await tile(page, name).click();
    await page.getByRole("button", { name: "Eliminar (7)" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    await page.evaluate(({ id }) => localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: id }))}.${id}`), OTHER);
    answer();
    await page.getByText("No se pudo eliminar: 1 imagen").waitFor();
    assert.deepEqual(api.images.map((i) => i.id), ["g-l7"]);
    assert.equal(api.foreign, 0);
    await ctx.close();
  });

  test("al resolver una duda con la base caída avisa igual, aunque no pueda nombrar los proyectos", async () => {
    const { ctx, page, api } = await start(["barco", "nube"]);
    await openInStudio(page, "barco");
    await typed(page, "barco", "texto");
    await page.reload();
    await gallery(page);
    let answer;
    api.wait.set("g-nube", new Promise((resolve) => (answer = resolve)));
    api.fail.add("g-nube");
    await tile(page, "nube").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    api.images = api.images.filter((i) => i.id !== "g-barco");
    await page.evaluate((key) => {
      localStorage.setItem(key, "?");
      IDBDatabase.prototype.transaction = () => {
        throw new DOMException("simulado", "InvalidStateError");
      };
    }, `noa44-retired:${USER.id}:g-barco:duda`);
    answer();
    await page.getByText("Puede faltar retirar imágenes de tus lienzos").waitFor();
    await tile(page, "barco").waitFor({ state: "detached" });
    await ctx.close();
  });

  test("con el token ya cambiado, la Galería no pide imágenes de la otra cuenta mientras llega la recarga", async () => {
    const { ctx, page, api } = await start(["torre", "puente"]);
    await tile(page, "torre").waitFor();
    let asked = 0;
    page.on("request", (r) => (asked += r.method() === "GET" && r.url().includes("/api/chat/images?") ? 1 : 0));
    api.images.unshift({ ...api.images[0], id: "g-ajena", prompt: "ajena" });
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("noa:image-generated")));
    await page.evaluate(({ id }) => {
      window.__token = localStorage.getItem("noa.token");
      localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: id }))}.${id}`);
    }, OTHER);
    await refresh();
    await page.waitForTimeout(3000); // el refresco espera 2,5 s
    assert.equal(asked, 0);
    await page.evaluate(() => localStorage.setItem("noa.token", window.__token));
    await refresh();
    await tile(page, "ajena").waitFor();
    await ctx.close();
  });

  test("con el visor abierto y un borrado en curso, cambiar de cuenta en otra pestaña recarga igual", async () => {
    const { ctx, page, api } = await start(["fuente"]);
    let answer;
    api.wait.set("g-fuente", new Promise((resolve) => (answer = resolve)));
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(page, "fuente").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    const reloaded = page.waitForEvent("load");
    await B.evaluate((user) => {
      localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: user.id }))}.${user.id}`);
      localStorage.setItem("noa.user", JSON.stringify(user));
    }, OTHER);
    answer();
    await reloaded;
    await page.getByText("Sin imágenes aún").waitFor();
    assert.equal(await tile(page, "fuente").count(), 0);
    await ctx.close();
  });

  test("una limpieza que falla nombra también lo pendiente de una retirada anterior", async () => {
    const { ctx, page } = await start(["puerta", "suelta"]);
    await openInStudio(page, "puerta");
    await typed(page, "puerta", "texto");
    await gallery(page);
    // La pestaña anterior murió entre la confirmación y la limpieza.
    await page.evaluate((key) => {
      localStorage.setItem(key, "1");
      localStorage.setItem("prueba.falla", "cuota");
    }, `noa44-retired:${USER.id}:g-puerta:previa`);
    await tile(page, "suelta").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Falta retirar imágenes de: «puerta»").waitFor();
    await ctx.close();
  });

  test("con la base caída, un borrado sin lienzos no calla lo pendiente de una retirada anterior", async () => {
    const { ctx, page, api } = await start(["muelle", "libre"]);
    await openInStudio(page, "muelle");
    await typed(page, "muelle", "texto");
    await gallery(page);
    let answer;
    api.wait.set("g-libre", new Promise((resolve) => (answer = resolve)));
    await tile(page, "libre").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    const sent = page.waitForRequest((r) => r.method() === "DELETE");
    await accept(page, "Eliminar");
    await sent;
    await page.evaluate((key) => {
      localStorage.setItem(key, "1");
      IDBDatabase.prototype.transaction = () => {
        throw new DOMException("simulado", "InvalidStateError");
      };
    }, `noa44-retired:${USER.id}:g-muelle:previa`);
    answer();
    await page.getByText("Puede faltar retirar imágenes de tus lienzos").waitFor();
    await ctx.close();
  });

  test("salir y entrar con otra cuenta en otra pestaña: esta pasa por el ingreso y termina en la nueva", async () => {
    const { ctx, page } = await start(["muro"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(page, "muro").waitFor();
    let reloaded = page.waitForEvent("load");
    await B.evaluate(() => {
      localStorage.removeItem("noa.token");
      localStorage.removeItem("noa.user");
    });
    await reloaded;
    await page.waitForTimeout(300);
    assert.equal(await tile(page, "muro").count(), 0);
    reloaded = page.waitForEvent("load");
    await B.evaluate((user) => {
      localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: user.id }))}.${user.id}`);
      localStorage.setItem("noa.user", JSON.stringify(user));
    }, OTHER);
    await reloaded;
    await page.getByText("Sin imágenes aún").waitFor();
    await ctx.close();
  });

  test("sin almacenamiento, una retirada hecha con el estudio cerrado no reaparece al volver", async () => {
    const { ctx, page } = await start(["cofre"]);
    await page.evaluate(() => localStorage.setItem("prueba.falla", "bloqueada"));
    await page.reload();
    await openInStudio(page, "cofre");
    await gallery(page);
    // Otra pestaña la retiró, limpió su disco y soltó la marca.
    await retireEvent(page, "g-cofre");
    await page.evaluate((key) => localStorage.removeItem(key), `noa44-retired:${USER.id}:g-cofre:prueba`);
    await studio(page);
    await page.getByTitle("cofre").waitFor();
    assert.equal(await page.getByTitle("cofre").locator("img").count(), 0);
    await ctx.close();
  });

  test("sin almacenamiento, una pieza que volvió a general se puede traer de nuevo", async () => {
    const { ctx, page } = await start(["farol"]);
    await page.evaluate(() => localStorage.setItem("prueba.falla", "bloqueada"));
    await page.reload();
    await openInStudio(page, "farol");
    await gallery(page);
    // Otra pestaña la retiró y limpió; después volvió a general (el servidor la sigue listando).
    await retireEvent(page, "g-farol");
    await page.evaluate((key) => localStorage.removeItem(key), `noa44-retired:${USER.id}:g-farol:prueba`);
    await openInStudio(page, "farol");
    await gallery(page);
    await studio(page);
    await page.getByTitle("farol").locator("img").first().waitFor();
    await ctx.close();
  });

  test("un arranque a mitad del ingreso de otra pestaña no borra su token", async () => {
    const { ctx, page } = await start(["muelle"]);
    await tile(page, "muelle").waitFor();
    const other = await ctx.newPage();
    await other.goto(`${base}#/galeria`);
    await tile(other, "muelle").waitFor();
    // La otra ya guardó el token y todavía no el perfil.
    const user = await page.evaluate(() => {
      const user = localStorage.getItem("noa.user");
      localStorage.removeItem("noa.user");
      return user;
    });
    await page.reload();
    await page.getByText("Inicia sesión con tu cuenta del equipo").waitFor();
    assert.ok(await page.evaluate(() => localStorage.getItem("noa.token")));
    await other.evaluate((user) => localStorage.setItem("noa.user", user), user);
    await tile(page, "muelle").waitFor();
    await ctx.close();
  });

  test("una sesión abierta en otra pestaña durante el arranque se adopta, no se borra", async () => {
    const { ctx, page } = await start(["roca"]);
    await tile(page, "roca").waitFor();
    // El primer render ve el almacenamiento vacío; la otra pestaña escribe antes del efecto.
    await ctx.addInitScript(() => {
      if (location.origin === "null") return;
      const get = Storage.prototype.getItem;
      let hidden = 1;
      Storage.prototype.getItem = function (key) {
        return (key === "noa.token" || key === "noa.user") && hidden-- > 0 ? null : get.call(this, key);
      };
    });
    await page.reload();
    await tile(page, "roca").waitFor();
    assert.ok(await page.evaluate(() => localStorage.getItem("noa.token") && localStorage.getItem("noa.user")));
    await ctx.close();
  });

  test("un 401 con la sesión vigente sí la cierra, y con ella los avisos", async () => {
    const { ctx, page, api } = await start(["llavero"]);
    await openInStudio(page, "llavero");
    await typed(page, "llavero", "texto");
    await gallery(page);
    await tile(page, "llavero").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Lienzos actualizados: «llavero»").waitFor();
    api.expired = true;
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-llavero:duda`);
    await go(page, "#/creacion-imagenes");
    await page.waitForFunction(() => !localStorage.getItem("noa.token") && !localStorage.getItem("noa.user"));
    await page.getByText("Lienzos actualizados").waitFor({ state: "detached" });
    await ctx.close();
  });

  test("un 401 atrasado de la sesión anterior no cierra la nueva", async () => {
    const { ctx, page, api } = await start(["llave"]);
    await tile(page, "llave").waitFor();
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-llave:duda`);
    let arrive;
    api.listWait = new Promise((resolve) => (arrive = resolve));
    api.expired = true;
    const asked = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/api/chat/images?"));
    await go(page, "#/creacion-imagenes");
    await asked;
    await page.waitForTimeout(200);
    const token = await page.evaluate(() => {
      const next = `${localStorage.getItem("noa.token")}-nuevo`;
      localStorage.setItem("noa.token", next);
      return next;
    });
    arrive();
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => localStorage.getItem("noa.token")), token);
    await page.getByRole("button", { name: "Nuevo proyecto" }).waitFor();
    await ctx.close();
  });

  test("un 401 atrasado del chat no cierra la sesión renovada", async () => {
    const { ctx, page, api } = await start(["timbre"]);
    let arrive;
    api.listWait = new Promise((resolve) => (arrive = resolve));
    await go(page, "#/");
    const asked = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/api/chat/stream"));
    await page.locator("textarea").first().fill("hola");
    await page.keyboard.press("Enter");
    await asked;
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/chat/stream"));
    const token = await page.evaluate(() => {
      const next = `${localStorage.getItem("noa.token")}-nuevo`;
      localStorage.setItem("noa.token", next);
      return next;
    });
    arrive();
    await answered;
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => localStorage.getItem("noa.token")), token);
    assert.ok(await page.evaluate(() => localStorage.getItem("noa.user")));
    await ctx.close();
  });

  test("dos piezas de la misma fecha en el corte de página: la rechazada sigue en el lienzo", async () => {
    const { ctx, page, api } = await start(["ayer", "par", "impar"]);
    api.images[2].created_at = api.images[1].created_at;
    await openInStudio(page, "impar");
    await typed(page, "impar", "texto");
    await gallery(page);
    api.fail.add("g-impar");
    api.pageSize = 2;
    await tile(page, "impar").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("No se pudo eliminar").first().waitFor();
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith("noa44-retired")));
    assert.deepEqual(pieces((await disk(page))[0]), ["g-impar"]);

    // Si el corte no deja avanzar, no se afirma nada: queda la duda y la pieza sigue.
    api.pageSize = 1;
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-impar:duda`);
    await studio(page);
    await page.waitForTimeout(500);
    assert.equal(await marks(page), 1);
    assert.deepEqual(pieces((await disk(page))[0]), ["g-impar"]);
    await ctx.close();
  });

  test("Dirección de arte abierta no repone el rol de una pieza retirada", async () => {
    const { ctx, page } = await start(["ancora"]);
    await openInStudio(page, "ancora");
    const work = canvas(page, "ancora");
    await work.locator("input[type=file]").setInputFiles({ name: "local.png", mimeType: "image/png", buffer: PIXEL });
    await work.getByRole("button", { name: "local" }).waitFor();
    const direction = () => work.getByRole("button", { name: "Dirección de arte" }).click();
    const apply = page.getByRole("button", { name: "Aplicar al hilo" });
    await direction();
    await page.getByRole("group", { name: "Qué aporta cada referencia" }).locator("select").selectOption({ index: 2 });
    await apply.click();
    await saved(page, "ancora", (p) => Object.keys(p.threads[0].direction.roles).length === 1);
    await work.getByRole("button", { name: "Quitar referencia 1" }).click();
    await direction();
    await apply.waitFor();
    await retireEvent(page, "g-ancora");
    await page.waitForTimeout(200);
    await apply.click();
    const p = await saved(page, "ancora", (x) => x.assets.length === 1);
    await page.waitForTimeout(600);
    assert.deepEqual((await disk(page))[0].threads[0].direction.roles, {});
    assert.deepEqual(pieces(p), ["local"]);
    await ctx.close();
  });

  test("una duda vieja no impide usar la pieza, pero se conserva hasta que el servidor la resuelva", async () => {
    const { ctx, page, api } = await start(["cuadro"]);
    await page.evaluate((key) => localStorage.setItem(key, "?"), `noa44-retired:${USER.id}:g-cuadro:vieja`);
    await openInStudio(page, "cuadro");
    await typed(page, "cuadro", "texto");
    assert.equal(await marks(page), 1);
    api.images = []; // el pedido demorado se aplicó al final
    await page.reload();
    await studio(page);
    await saved(page, "cuadro", (p) => p.assets.length === 0);
    await ctx.close();
  });

  test("«Atrás» mientras espera su turno cancela: nada se pide al servidor y lo dice", async () => {
    const { ctx, page, api } = await start(["ancla"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await B.evaluate(
      (name) => new Promise((held) => void navigator.locks.request(name, () => new Promise((free) => (held(), (window.__free = free))))),
      `noa44-pieces:${USER.id}`,
    );
    await tile(page, "ancla").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.goBack();
    await confirm(page).waitFor({ state: "detached" });
    await B.evaluate(() => window.__free());
    await page.getByText("Cancelado: no se hizo ningún cambio").waitFor();
    assert.equal(api.images.length, 1);
    assert.equal(await marks(page), 0);
    await ctx.close();
  });

  test("con el token de otra cuenta el listado no decide nada", async () => {
    const { ctx, page } = await start(["marco"]);
    await openInStudio(page, "marco");
    await typed(page, "marco", "texto");
    await gallery(page);
    await page.evaluate(
      ([key, sub]) => {
        localStorage.setItem(key, "?");
        localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub }))}.${sub}`);
      },
      [`noa44-retired:${USER.id}:g-marco:duda`, OTHER.id],
    );
    await studio(page);
    await page.waitForTimeout(500);
    assert.deepEqual(pieces((await disk(page))[0]), ["g-marco"]);
    assert.equal(await marks(page), 1);
    // Un par así no arranca como sesión: pide entrar de nuevo.
    await page.reload();
    await page.getByText("Inicia sesión con tu cuenta del equipo").waitFor();
    assert.equal(await page.getByRole("button", { name: "Nuevo proyecto" }).count(), 0);
    await ctx.close();
  });

  test("si otra pestaña usa la pieza con el diálogo abierto, vuelve a pedir confirmación", async () => {
    const { ctx, page, api } = await start(["tetera"]);
    await tile(page, "tetera").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await confirm(page).getByRole("button", { name: "Eliminar", exact: true, disabled: false }).waitFor();
    assert.equal(await confirm(page).getByText("Proyectos afectados").count(), 0);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await openInStudio(B, "tetera");
    await typed(B, "tetera", "en B");
    await accept(page, "Eliminar");
    await confirm(page).getByText("La lista de proyectos cambió").waitFor();
    await confirm(page).getByText("Proyectos afectados: «tetera»").waitFor();
    assert.equal(api.images.length, 1);
    await accept(page, "Eliminar");
    await saved(page, "tetera", (p) => p.assets.length === 0);
    await ctx.close();
  });

  test("un gesto a medias no repone la referencia de una pieza retirada", async () => {
    const { ctx, page } = await start(["globo"]);
    await openInStudio(page, "globo");
    await typed(page, "globo", "texto");
    const box = await canvas(page, "globo").getByRole("button", { name: "globo, @Imagen 1" }).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await retireEvent(page, "g-globo");
    await canvas(page, "globo").getByRole("button", { name: "globo, @Imagen 1" }).waitFor({ state: "detached" });
    await page.mouse.up();
    await typed(page, "globo", "después");
    assert.deepEqual((await disk(page))[0].threads[0].selection, []);
    await ctx.close();
  });

  test("un choque leído antes de la retirada no repone la pieza en pantalla", async () => {
    const { ctx, page: A } = await start(["piano"]);
    await openInStudio(A, "piano");
    // Con una imagen local, resolver el choque necesita una segunda lectura.
    await canvas(A, "piano").locator("input[type=file]").setInputFiles({ name: "local.png", mimeType: "image/png", buffer: PIXEL });
    await typed(A, "piano", "base");
    const B = await ctx.newPage();
    await B.goto(`${base}#/creacion-imagenes`);
    await B.getByTitle("piano").click();
    await typed(B, "piano", "de B");
    await holdWrites(A, "antes");
    await draft(A).fill("de A");
    await A.waitForTimeout(700);
    await holdWrites(A, "despues");
    await A.evaluate(() => window.__holds.antes());
    await A.waitForTimeout(400);
    await retireEvent(A, "g-piano");
    await A.evaluate(() => window.__holds.despues());
    await canvas(A, "piano (copia)").waitFor();
    await canvas(A, "piano (copia)").getByRole("button", { name: "Volver" }).click();
    await A.getByTitle("piano", { exact: true }).click();
    await canvas(A, "piano").getByRole("button", { name: "local" }).waitFor();
    assert.equal(await A.locator('img[src*="piano"]').count(), 0);
    await ctx.close();
  });

  test("la consulta espera al autoguardado en curso y conserva lo último escrito", async () => {
    const { ctx, page } = await start(["lampara"]);
    await openInStudio(page, "lampara");
    await typed(page, "lampara", "primero");
    await holdWrites(page, "a");
    await draft(page).fill("último texto");
    await gallery(page); // sale con el guardado en cola
    await tile(page, "lampara").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__holds.a());
    await accept(page, "Eliminar");
    await page.getByText("Lienzos actualizados: «lampara»").waitFor();
    const p = await saved(page, "lampara", (x) => x.threads[0].draft === "último texto");
    assert.deepEqual(pieces(p), []);
    await ctx.close();
  });

  test("otra pestaña con el proyecto abierto la pierde en el acto, sin copias ni reaparición", async () => {
    const { ctx, page } = await start(["reloj"]);
    await openInStudio(page, "reloj");
    await typed(page, "reloj", "en B");
    const A = await ctx.newPage();
    await A.goto(`${base}#/galeria`);
    await tile(A, "reloj").click();
    await info(A);
    await A.getByRole("button", { name: "Mover a privado" }).click();
    await givePin(A);
    // B escribe a la vez: su versión en memoria todavía tiene la pieza.
    await draft(page).fill("en B, sin guardar");
    await accept(A, "Mover");
    await canvas(page, "reloj").getByRole("button", { name: "reloj, @Imagen 1" }).waitFor({ state: "detached" });
    await typed(page, "reloj", "en B, después");
    const all = await disk(page);
    assert.deepEqual(all.map((p) => [p.name, pieces(p)]), [["reloj", []]]);
    await ctx.close();
  });

  test("una pestaña que no se enteró guarda después: la pieza no vuelve al disco y al volver a ella desaparece", async () => {
    const { ctx, page } = await start(["radio"]);
    const B = await ctx.newPage();
    await B.addInitScript(() => Object.defineProperty(BroadcastChannel.prototype, "onmessage", { set() {} }));
    await B.goto(`${base}#/galeria`);
    await openInStudio(B, "radio");
    await typed(B, "radio", "antes");
    await tile(page, "radio").click();
    await info(page);
    await page.getByRole("button", { name: "Eliminar imagen" }).click();
    await accept(page, "Eliminar");
    await page.getByText("Lienzos actualizados: «radio»").waitFor();
    const inB = canvas(B, "radio").getByRole("button", { name: "radio, @Imagen 1" });
    await inB.waitFor(); // sigue en su memoria
    await typed(B, "radio", "después");
    assert.deepEqual((await disk(B)).map((p) => [p.name, pieces(p)]), [["radio", []]]);
    await B.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await inB.waitFor({ state: "detached" });
    assert.equal(await draft(B).inputValue(), "después");
    await ctx.close();
  });

  test("una galería vieja no la mete de nuevo; si vuelve a general sí se puede abrir", async () => {
    const { ctx, page } = await start(["planta"]);
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    await tile(B, "planta").waitFor();
    await tile(page, "planta").click();
    await info(page);
    await page.getByRole("button", { name: "Mover a privado" }).click();
    await givePin(page);
    await accept(page, "Mover");
    await page.getByText("Movido a privado").waitFor();
    await tile(B, "planta").click();
    await info(B);
    await B.getByRole("button", { name: "Abrir en lienzo" }).click();
    await B.getByText("Esta imagen ya no está en la galería general").waitFor();
    assert.deepEqual(await disk(B), []);

    // Vuelve a general desde otro dispositivo: el listado nuevo manda.
    await B.evaluate(() => fetch("https://api.koai360.com/api/chat/images/g-planta/hide", { method: "PATCH", body: '{"hidden":false}' }));
    await B.reload();
    await gallery(B);
    await openInStudio(B, "planta");
    await typed(B, "planta", "otra vez");
    assert.deepEqual(pieces((await disk(B))[0]), ["g-planta"]);
    await ctx.close();
  });

  test("de privada a general con los botones: visor y lote, y la pieza se puede volver a abrir", async () => {
    const { ctx, page, api } = await start(["silla", "banco"]);
    await openInStudio(page, "silla");
    await typed(page, "silla", "texto de silla");
    await gallery(page);
    await page.getByRole("button", { name: "Seleccionar" }).click();
    await tile(page, "silla").click();
    await tile(page, "banco").click();
    await page.getByRole("button", { name: "Mover a privado" }).click();
    await confirm(page).getByText("Proyectos afectados: «silla»").waitFor();
    await givePin(page);
    await accept(page, "Mover");
    await page.getByText("Lienzos actualizados: «silla»").waitFor();

    await go(page, "#/config/privacidad");
    await page.getByRole("button", { name: "Desbloquear" }).click();
    for (const [i, digit] of [...PIN].entries()) {
      await page.locator("input[maxlength='1']").nth(i).fill(digit);
      // Cada dígito parte de lo ya pintado: sin esperar, el anterior se puede perder.
      if (i < 3) await page.waitForFunction(([n, d]) => document.querySelectorAll("input[maxlength='1']")[n].value === d && !document.querySelectorAll("input[maxlength='1']")[n + 1].value, [i, digit]);
      await page.waitForTimeout(50);
    }
    await page.getByText("Desbloqueada", { exact: true }).first().waitFor();
    await gallery(page);
    await page.getByRole("button", { name: "Privada", exact: true }).click();
    await tile(page, "silla").click();
    await page.getByRole("button", { name: "Mover a general" }).click();
    await accept(page, "Mover");
    await page.getByText("Movido a la galería general: 1 imagen").waitFor();
    await tile(page, "silla").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Seleccionar" }).click();
    await tile(page, "banco").click();
    await page.getByRole("button", { name: "Mover a la galería general" }).click();
    await accept(page, "Mover");
    await tile(page, "banco").waitFor({ state: "detached" });
    assert.ok(api.images.every((i) => !i.hidden));

    await page.getByRole("button", { name: "General", exact: true }).click();
    // No reconstruye el lienzo anterior: abre uno nuevo y ese sí queda guardado.
    await openInStudio(page, "silla");
    await typed(page, "silla", "de vuelta");
    assert.deepEqual((await disk(page)).map((p) => [p.threads[0].draft, pieces(p)]).sort(), [
      ["de vuelta", ["g-silla"]],
      ["texto de silla", []],
    ]);
    await ctx.close();
  });

  test("cambiar de cuenta en otra pestaña recarga esta y no mezcla proyectos ni galería", async () => {
    const { ctx, page } = await start(["mesa"]);
    await openInStudio(page, "mesa");
    await typed(page, "mesa", "de la cuenta uno");
    const B = await ctx.newPage();
    await B.goto(`${base}#/galeria`);
    const reloaded = page.waitForEvent("load");
    await B.evaluate((user) => {
      localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: user.id }))}.${user.id}`);
      localStorage.setItem("noa.user", JSON.stringify(user));
    }, OTHER);
    await reloaded;
    await studio(page);
    await page.getByText("Tu primer proyecto aparecerá aquí").waitFor();
    await gallery(page);
    await page.getByText("Sin imágenes aún").waitFor();
    assert.deepEqual(await disk(page, OTHER.id), []);
    assert.equal((await disk(page)).length, 1);
    await ctx.close();
  });
});

test("sin errores de página", () => assert.deepEqual(errors, []));
