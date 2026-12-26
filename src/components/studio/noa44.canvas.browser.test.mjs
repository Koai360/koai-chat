// Lienzo 4.4 (mover, tamaño, selección, páginas, capas, deshacer, herramientas, borrar e importar) con la
// app COMPILADA y la API simulada: nada sale de esta máquina. CAPTURAS=/carpeta guarda las pantallas.
// PLAYWRIGHT=/ruta/a/node_modules/playwright node --test src/components/studio/noa44.canvas.browser.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { build, preview } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const root = fileURLToPath(new URL("../../..", import.meta.url));
const SHOTS = process.env.CAPTURAS;
const USER = { id: "u1", name: "Prueba Uno", email: "uno@prueba.invalid" };
let server, browser, base, outDir;
const errors = [];

/** PNG con un degradado y un círculo, distinto por nombre. */
function png(name, w = 400, h = 300) {
  const hue = [...name].reduce((n, c) => n + c.charCodeAt(0) * 37, 0) % 360;
  const color = (deg, light) => [0, 120, 240].map((o) => Math.round(255 * light * (0.5 + 0.5 * Math.cos(((deg + o) * Math.PI) / 180))));
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const inside = Math.hypot(x - w * 0.5, y - h * 0.5) < h * 0.3;
      row.set(inside ? color(hue + 150, 0.95) : color(hue + (x / w) * 40, 0.35 + (y / h) * 0.4), 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const file = (name) => ({ name: `${name}.png`, mimeType: "image/png", buffer: png(name) });

before(async () => {
  outDir = await mkdtemp(join(tmpdir(), "noa44-canvas-"));
  await build({ root, logLevel: "error", build: { outDir, emptyOutDir: true } });
  server = await preview({ root, logLevel: "silent", build: { outDir }, preview: { host: "127.0.0.1", port: 5211 } });
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ args: ["--no-sandbox"] });
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

const PANEL = {
  user: "u", view: { operations: true, finance: true }, updated_at: "", business_date: "2026-12-25", partial_errors: [],
  operations: { ventana_dias: 3, vencidos: [], proximos: [], bloqueados: [], en_hold: [], activos: 12 },
  finance: { mora_dias: 30, mora_count: 0, mora_total: 0, merchants_sin_categorizar: 0 },
  bandeja: {
    count: 6, quote: 0, pedido: 0, nuevo: 0,
    top: ["uno", "dos", "tres", "cuatro"].map((n) => ({ id: n, contact_name: n, question: `Consulta ${n}`, waiting: "hace 1 h" })),
  },
};

async function start(names, device = { viewport: { width: 1280, height: 800 } }) {
  const ctx = await browser.newContext({ ...device, serviceWorkers: "block", acceptDownloads: true });
  ctx.setDefaultTimeout(8000);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const api = {
    /** Pedidos que no son de lectura: el lienzo no genera ni cobra nada. */
    writes: [],
    images: names.map((name, i) => ({
      id: `g-${name}`, url: `https://cdn.koai360.com/${name}.png`, prompt: name, width: 400, height: 300,
      created_at: new Date(1.76e12 - i * 1000).toISOString(), hidden: false,
    })),
  };
  await ctx.route((url) => url.hostname !== "127.0.0.1", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const image = (src) => route.fulfill({ contentType: "image/png", headers: cors, body: png(/([^/]+)\.png/.exec(src)?.[1] ?? "x") });
    if (url.hostname === "cdn.koai360.com" || url.pathname.startsWith("/cdn-cgi/")) return image(url.pathname);
    if (url.hostname === "accounts.google.com") return route.fulfill({ contentType: "text/javascript", body: "" });
    if (url.pathname === "/api/chat/images/download") return image(url.searchParams.get("url"));
    const json = (body) => route.fulfill({ status: 200, json: body, headers: cors });
    if (!["GET", "OPTIONS"].includes(req.method())) api.writes.push(`${req.method()} ${url.pathname}`);
    const one = /^\/api\/chat\/images\/(g-[^/]+)$/.exec(url.pathname);
    if (one && req.method() === "DELETE") api.images = api.images.filter((i) => i.id !== one[1]);
    if (url.pathname === "/api/chat/images" && req.method() === "GET")
      return json({ items: url.searchParams.get("hidden") === "true" ? [] : api.images, next_cursor: null });
    if (url.pathname === "/api/noa/panel") return json(PANEL);
    return json({ items: [], conversations: [] });
  });
  await ctx.addInitScript((user) => {
    if (location.origin === "null") return;
    localStorage.setItem("noa.user", JSON.stringify(user));
    localStorage.setItem("noa.token", `x.${btoa(JSON.stringify({ sub: user.id }))}.${user.id}`);
  }, USER);
  const page = await ctx.newPage();
  await page.goto(`${base}#/creacion-imagenes`);
  await list(page);
  return { ctx, page, api };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
const list = (page) => page.getByRole("button", { name: "Nuevo proyecto", disabled: false }).waitFor();
const canvas = (page, name) => page.getByRole("dialog", { name: `Lienzo de ${name}`, exact: true });
async function project(page, name, files = []) {
  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre").fill(name);
  await page.getByRole("button", { name: "Abrir lienzo" }).click();
  const work = canvas(page, name);
  if (files.length) await work.locator("input[type=file]").setInputFiles(files.map(file));
  for (const f of files) await piece(work, f).waitFor();
  await page.waitForTimeout(150);
  return work;
}
const piece = (work, name) => work.locator("[data-asset] > button").and(work.getByRole("button", { name: new RegExp(`^${name}(,|$)`) }));
const middle = async (locator) => {
  const b = await locator.boundingBox();
  return { ...b, x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function drag(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}
async function saved(page, name, check) {
  let last;
  for (let i = 0; i < 50; i++) {
    const all = await page.evaluate(
      (db) => new Promise((resolve, reject) => {
        const req = indexedDB.open(db);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const get = req.result.transaction("projects").objectStore("projects").getAll();
          get.onsuccess = () => (req.result.close(), resolve(get.result));
        };
      }),
      `noa44-studio:${USER.id}`,
    );
    last = all.find((p) => p.name === name);
    if (last && check(last)) return last;
    await page.waitForTimeout(100);
  }
  assert.fail(`«${name}» no quedó como se esperaba: ${JSON.stringify(last)?.slice(0, 600)}`);
}
const at = (p, name) => p.assets.find((a) => a.name === name);
const near = (a, b, slack = 2) => assert.ok(Math.abs(a - b) <= slack, `${a} ≉ ${b}`);
const bar = (work, name) => work.getByRole("toolbar", { name });

describe("Lienzo 4.4", { concurrency: 4 }, () => {
  test("mover y cambiar el tamaño, con deshacer y rehacer", async () => {
    const { ctx, page } = await start([]);
    const work = await project(page, "Mesa", ["uno", "dos"]);
    const first = await middle(piece(work, "uno"));
    await drag(page, first, 40, 60);
    const moved = await middle(piece(work, "uno"));
    near(moved.x, first.x + 40);
    near(moved.y, first.y + 60);
    // Arrastrar una pieza sin elegir la elige.
    await work.getByRole("button", { name: "uno, @Imagen 1" }).waitFor();

    const corner = await middle(work.locator('[data-corner="se"]'));
    await drag(page, corner, 60, 45);
    const big = await middle(piece(work, "uno"));
    assert.ok(big.width > moved.width + 30);
    near(big.width / big.height, moved.width / moved.height, 0.02);
    near(big.x - big.width / 2, moved.x - moved.width / 2);

    await page.keyboard.press("Control+z");
    near((await middle(piece(work, "uno"))).width, moved.width);
    await page.keyboard.press("Control+z");
    near((await middle(piece(work, "uno"))).y, first.y);
    await page.keyboard.press("Control+Shift+z");
    near((await middle(piece(work, "uno"))).y, moved.y);
    await bar(work, "Historial").getByRole("button", { name: "Rehacer" }).click();
    near((await middle(piece(work, "uno"))).width, big.width);
    assert.ok(await bar(work, "Historial").getByRole("button", { name: "Rehacer" }).isDisabled());

    // Escribiendo, los atajos son del texto.
    const prompt = page.getByLabel("Instrucciones para la imagen");
    await prompt.fill("hola");
    await prompt.press("Control+z");
    await prompt.press("Delete");
    near((await middle(piece(work, "uno"))).width, big.width);
    await saved(page, "Mesa", (p) => at(p, "uno")?.w > 330);
    await ctx.close();
  });

  test("marco de selección y acciones de varias piezas", async () => {
    const { ctx, page } = await start([]);
    const work = await project(page, "Varias", ["uno", "dos", "tres"]);
    const [a, b] = [await middle(piece(work, "uno")), await middle(piece(work, "dos"))];
    const from = { x: a.x - a.width / 2 - 14, y: a.y + a.height / 2 + 14 };
    await drag(page, from, b.x - from.x, a.y - from.y);
    const actions = bar(work, "Acciones de 2 piezas");
    await actions.waitFor();
    assert.equal(await work.getByRole("list", { name: "Referencias" }).getByRole("listitem").count(), 2);
    // Mover una mueve todas las elegidas.
    await drag(page, b, 0, 50);
    near((await middle(piece(work, "uno"))).y, a.y + 50);
    await page.keyboard.press("Control+z");
    await actions.getByRole("button", { name: "Duplicar" }).click();
    assert.equal(await work.locator("[data-asset]").count(), 5);
    await page.keyboard.press("Delete");
    assert.equal(await work.locator("[data-asset]").count(), 3);
    await page.keyboard.press("Control+z");
    assert.equal(await work.locator("[data-asset]").count(), 5);
    await page.keyboard.press("Control+z");
    assert.equal(await work.locator("[data-asset]").count(), 3);
    await page.keyboard.press("Control+a");
    const three = bar(work, "Acciones de 3 piezas");
    await three.getByRole("button", { name: "Alinear" }).click();
    await saved(page, "Varias", (p) => new Set(p.assets.map((x) => x.y)).size === 1);
    await three.getByRole("button", { name: "Ordenar" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), three.getByRole("button", { name: "Exportar selección" }).click()]);
    assert.match(download.suggestedFilename(), /\.png$/);
    assert.equal((await readFile(await download.path())).subarray(1, 4).toString(), "PNG");
    // Clic en el fondo suelta todo.
    await page.mouse.click(from.x, from.y + 200);
    await three.waitFor({ state: "detached" });
    await ctx.close();
  });

  test("páginas, capas y notas quedan guardadas por proyecto", async () => {
    const { ctx, page } = await start([]);
    const work = await project(page, "Catálogo", ["uno", "dos"]);
    await bar(work, "Páginas").getByRole("button", { name: "Capas" }).click();
    const layers = page.getByRole("dialog", { name: "Capas" });
    assert.deepEqual(await layers.getByRole("listitem").allInnerTexts(), ["dos", "uno"]);
    await layers.getByRole("button", { name: "Subir uno" }).click();
    assert.deepEqual(await layers.getByRole("listitem").allInnerTexts(), ["uno", "dos"]);
    await layers.getByRole("button", { name: "Ocultar dos" }).click();
    await page.keyboard.press("Escape");
    await piece(work, "dos").waitFor({ state: "detached" });

    await bar(work, "Páginas").getByRole("button", { name: "Nueva página" }).click();
    await work.getByText("Un lienzo en blanco").waitFor();
    await bar(work, "Herramientas").getByRole("button", { name: "Nota rápida" }).click();
    await page.getByLabel("Contenido").fill("Idea para la portada");
    await page.getByRole("button", { name: "Añadir al lienzo" }).click();
    await piece(work, "Idea para la portada").waitFor();
    // Una nota no es referencia.
    assert.equal(await work.getByRole("list", { name: "Referencias" }).count(), 0);
    await saved(page, "Catálogo", (p) => p.pages?.length === 2 && p.assets.length === 3 && p.assets[2].src === "");

    await page.reload();
    await list(page);
    await page.getByTitle("Catálogo").click();
    await piece(canvas(page, "Catálogo"), "Idea para la portada").waitFor();
    await bar(work, "Páginas").getByRole("button", { name: "Páginas: Página 2" }).click();
    await page.getByRole("menuitem", { name: "Página 1" }).click();
    await piece(work, "uno").waitFor();
    assert.equal(await work.locator("[data-asset]").count(), 1);
    await ctx.close();
  });

  test("retirar en la Galería la saca de otra página, de sus copias y de deshacer", async () => {
    const { ctx, page, api } = await start(["gorra"]);
    await page.evaluate(() => (location.hash = "#/galeria"));
    await page.getByRole("button", { name: "gorra", exact: true }).click();
    await page.getByRole("button", { name: "Abrir en lienzo" }).click();
    const work = canvas(page, "gorra");
    await work.locator("input[type=file]").setInputFiles(file("local"));
    await piece(work, "local").waitFor();
    await bar(work, "Acciones de la pieza").getByRole("button", { name: "Recortar" }).click();
    await page.getByRole("dialog", { name: "Recortar imagen" }).getByRole("button", { name: "Guardar copia" }).click();
    await saved(page, "gorra", (p) => p.assets.some((a) => a.derivedFrom === "g-gorra"));
    // Quitar el recorte lo deja solo en el historial (y sus píxeles, huérfanos en el disco).
    await page.keyboard.press("Delete");
    await bar(work, "Páginas").getByRole("button", { name: "Nueva página" }).click();

    const other = await ctx.newPage();
    await other.goto(`${base}#/galeria`);
    await other.getByRole("button", { name: "gorra", exact: true }).click();
    await other.getByRole("button", { name: "Eliminar imagen" }).click();
    await other.getByRole("alertdialog").getByRole("button", { name: "Eliminar", exact: true, disabled: false }).click();
    await saved(other, "gorra", (p) => p.assets.length === 1);
    assert.deepEqual(api.images, []);
    // En el disco queda solo la imagen local: ni la gorra ni su recorte.
    const stored = () => other.evaluate((db) => new Promise((resolve) => {
      const req = indexedDB.open(db);
      req.onsuccess = () => {
        const keys = req.result.transaction("images").objectStore("images").getAllKeys();
        keys.onsuccess = () => (req.result.close(), resolve(keys.result.length));
      };
    }), `noa44-studio:${USER.id}`);
    assert.equal(await stored(), 1);

    const undo = bar(work, "Historial").getByRole("button", { name: "Deshacer" });
    while (await undo.isEnabled()) await undo.click();
    const redo = bar(work, "Historial").getByRole("button", { name: "Rehacer" });
    while (await redo.isEnabled()) await redo.click();
    assert.equal(await page.locator('img[src*="gorra"]').count(), 0);
    await page.waitForTimeout(700);
    await saved(page, "gorra", (p) => p.assets.every((a) => !a.sourceId && !a.derivedFrom));
    await ctx.close();
  });

  test("herramientas locales y ficha: versión nueva, sin llamadas ni cargos", async () => {
    const { ctx, page, api } = await start([]);
    const work = await project(page, "Taller", ["uno"]);
    await piece(work, "uno").click();
    const actions = bar(work, "Acciones de la pieza");
    await actions.getByRole("button", { name: "Quitar fondo" }).click();
    const cut = page.getByRole("dialog", { name: "Quitar fondo" });
    await cut.getByRole("button", { name: "Guardar copia" }).click();
    await saved(page, "Taller", (p) => p.assets.length === 2 && p.assets[1].version === 2);
    await actions.getByRole("button", { name: "Más herramientas" }).click();
    await page.getByRole("menuitem", { name: "Girar 90°" }).click();
    const turned = await saved(page, "Taller", (p) => p.assets.length === 3);
    assert.deepEqual([turned.assets[2].width, turned.assets[2].height, turned.assets[2].version], [300, 400, 3]);

    await actions.getByRole("button", { name: "Ficha y versiones" }).click();
    const sheet = page.getByRole("dialog", { name: "Ficha · uno" });
    assert.equal(await sheet.getByRole("group", { name: "Versiones" }).getByRole("button").count(), 3);
    await sheet.getByLabel("Desliza para comparar").fill("70");
    await shot(page, "escritorio-ficha-y-versiones");
    await sheet.getByRole("button", { name: "Remix" }).click();
    const prompt = page.getByLabel("Instrucciones para la imagen");
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    assert.equal(await prompt.inputValue(), "Crea una variación de @Imagen 1: ");
    // La siguiente instrucción se suma al borrador, no lo pisa.
    await actions.getByRole("button", { name: "Ampliar" }).click();
    await page.getByRole("button", { name: "Preparar ampliación con Topaz" }).click();
    assert.match(await prompt.inputValue(), /^Crea una variación de @Imagen 1:\nAmplía la resolución de @Imagen 1/);
    await actions.getByRole("button", { name: "Descargar PNG" }).click();
    await page.waitForEvent("download");
    assert.deepEqual(api.writes, []);
    await ctx.close();
  });

  test("borrar un proyecto pide confirmación y otra pestaña no lo revive", async () => {
    const { ctx, page } = await start([]);
    const work = await project(page, "Viejo", ["uno"]);
    await saved(page, "Viejo", (p) => p?.assets.length === 1);
    await work.getByRole("button", { name: "Volver" }).click();
    const B = await ctx.newPage();
    await B.goto(`${base}#/creacion-imagenes`);
    await B.getByTitle("Viejo").click();
    await piece(canvas(B, "Viejo"), "uno").waitFor();

    await page.bringToFront();
    const trash = async () => {
      await page.getByRole("button", { name: "Opciones · Viejo" }).click();
      await page.getByRole("menuitem", { name: "Borrar proyecto" }).click();
    };
    await trash();
    const modal = page.getByRole("dialog", { name: "Borrar proyecto" });
    await modal.getByRole("button", { name: "Cancelar" }).click();
    await page.getByTitle("Viejo").waitFor();
    await trash();
    await modal.getByRole("button", { name: "Borrar para siempre" }).click();
    await page.getByTitle("Viejo").waitFor({ state: "detached" });

    await B.getByLabel("Instrucciones para la imagen").fill("cambio tardío");
    await B.getByText("se borró en otra pestaña").waitFor();
    await page.reload();
    await list(page);
    assert.equal(await page.getByTitle("Viejo").count(), 0);
    await ctx.close();
  });

  test("importar una copia: proyecto nuevo, sin las imágenes ya retiradas; un archivo malo no crea nada", async () => {
    const { ctx, page, api } = await start(["taza"]);
    await page.evaluate(() => (location.hash = "#/galeria"));
    await page.getByRole("button", { name: "taza", exact: true }).click();
    await page.getByRole("button", { name: "Abrir en lienzo" }).click();
    const work = canvas(page, "taza");
    await work.locator("input[type=file]").setInputFiles(file("local"));
    await saved(page, "taza", (p) => p?.assets.length === 2);
    await work.getByRole("button", { name: "taza", exact: true }).and(work.locator(".nx-project")).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /Exportar JSON/ }).click()]);
    const copy = await readFile(await download.path());
    await work.getByRole("button", { name: "Volver" }).click();
    await page.evaluate(() => (location.hash = "#/creacion-imagenes"));
    await list(page);

    const input = page.locator("input[type=file]");
    await input.setInputFiles({ name: "copia.json", mimeType: "application/json", buffer: copy });
    await piece(canvas(page, "taza (copia)"), "taza").waitFor();
    await canvas(page, "taza (copia)").getByRole("button", { name: "Volver" }).click();
    await list(page);

    api.images = [];
    await input.setInputFiles({ name: "copia.json", mimeType: "application/json", buffer: copy });
    await piece(canvas(page, "taza (copia)"), "local").waitFor();
    assert.equal(await canvas(page, "taza (copia)").locator("[data-asset]").count(), 1);
    await canvas(page, "taza (copia)").getByRole("button", { name: "Volver" }).click();
    await list(page);
    const before = await page.locator("[data-project-tile]").count();
    await input.setInputFiles({ name: "malo.json", mimeType: "application/json", buffer: Buffer.from('{"format":"otro"}') });
    await page.getByText("no es una copia editable").waitFor();
    assert.equal(await page.locator("[data-project-tile]").count(), before);
    await ctx.close();
  });

  test("móvil: Varias, Marcar y Chat; un dedo mueve lo elegido y desplaza el resto", async () => {
    const { ctx, page } = await start([], { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const work = await project(page, "Bolsillo", ["uno", "dos"]);
    const cdp = await ctx.newCDPSession(page);
    const swipe = async (from, dx, dy) => {
      const send = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await send("touchStart", from.x, from.y);
      for (let i = 1; i <= 5; i++) await send("touchMove", from.x + (dx * i) / 5, from.y + (dy * i) / 5);
      await send("touchEnd");
      await page.waitForTimeout(80);
    };
    const free = await middle(piece(work, "uno"));
    await swipe(free, 0, 20); // sin elegir: se desplaza el tablero
    near((await middle(piece(work, "uno"))).y, free.y + 20, 9);
    near((await middle(piece(work, "dos"))).y, (await middle(piece(work, "uno"))).y);
    await bar(work, "Zoom").getByRole("button", { name: "Ver todo" }).tap();
    await piece(work, "uno").tap();
    await work.getByRole("button", { name: "uno, @Imagen 1" }).waitFor();
    await swipe(await middle(piece(work, "uno")), 0, 20);
    assert.ok((await middle(piece(work, "uno"))).y - (await middle(piece(work, "dos"))).y > 12);
    await shot(page, "movil-lienzo-una-pieza");

    const tap = bar(work, "Selección");
    await tap.getByRole("button", { name: "Varias" }).tap();
    await page.waitForTimeout(350);
    await piece(work, "dos").tap();
    await bar(work, "Acciones de 2 piezas").waitFor();
    await shot(page, "movil-lienzo-varias");
    await tap.getByRole("button", { name: "Marcar", exact: true }).tap();
    await piece(work, "uno").tap();
    await work.getByRole("button", { name: /^Punto 1/ }).waitFor();
    await tap.getByRole("button", { name: "Listo" }).tap();
    await bar(work, "Historial").getByRole("button", { name: "Deshacer" }).tap();
    assert.equal(await work.getByRole("button", { name: /^Punto 1/ }).count(), 0);
    await tap.getByRole("button", { name: "Chat" }).tap();
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    // Las barras no se salen de la pantalla ni se tapan entre sí.
    const boxes = [];
    for (const el of await work.getByRole("toolbar").all()) boxes.push([await el.getAttribute("aria-label"), await el.boundingBox()]);
    for (const [name, b] of boxes) assert.ok(b.x >= 0 && b.x + b.width <= 390.5, `${name} se sale`);
    for (const [i, [n1, a]] of boxes.entries())
      for (const [n2, b] of boxes.slice(i + 1))
        assert.ok(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1, `${n1} tapa ${n2}`);
    await ctx.close();
  });

  test("lápiz: el trazo queda como pieza transparente y se deshace", async () => {
    const { ctx, page, api } = await start([]);
    const work = await project(page, "Bocetos", ["uno"]);
    await piece(work, "uno").click();
    const tools = bar(work, "Herramientas");
    await tools.getByRole("button", { name: /^Lápiz/ }).click();
    const one = await middle(piece(work, "uno"));
    const refs = work.getByRole("list", { name: "Referencias" });
    const before = await refs.innerText();
    // Empieza encima de una pieza: dibuja, no la mueve.
    await drag(page, one, 160, 90);
    const made = piece(work, "Boceto");
    await made.waitFor();
    near((await middle(piece(work, "uno"))).x, one.x);
    await saved(page, "Bocetos", (p) => p.assets.length === 2 && at(p, "Boceto").src);
    // Dibujar no cambia lo que se paga, y el trazo deja ver la foto de abajo.
    assert.equal(await refs.innerText(), before);
    assert.match(before, /@Imagen 1/);
    assert.equal(await made.locator("img").evaluate((e) => getComputedStyle(e).backgroundImage), "none");
    assert.match(await piece(work, "uno").locator("img").evaluate((e) => getComputedStyle(e).backgroundImage), /conic/);
    // Tras el trazo vuelve a Seleccionar.
    assert.equal(await tools.getByRole("button", { name: /^Seleccionar/ }).getAttribute("aria-pressed"), "true");
    await page.keyboard.press("Control+z");
    await made.waitFor({ state: "detached" });
    // Escape a mitad del trazo lo cancela.
    await page.keyboard.press("b");
    await page.mouse.move(one.x, one.y);
    await page.mouse.down();
    await page.mouse.move(one.x + 60, one.y + 40, { steps: 4 });
    await page.keyboard.press("Escape");
    await page.mouse.move(one.x + 90, one.y + 60, { steps: 2 });
    await page.mouse.up();
    assert.equal(await work.locator("[data-asset]").count(), 1);
    // Un clic sin arrastrar no deja nada; Escape sale del lápiz.
    await page.mouse.click(one.x, one.y);
    await page.keyboard.press("b");
    await page.keyboard.press("Escape");
    assert.equal(await tools.getByRole("button", { name: /^Lápiz/ }).getAttribute("aria-pressed"), "false");
    assert.equal(await work.locator("[data-asset]").count(), 1);
    assert.deepEqual(api.writes, []);
    // El encuadre no salta al soltar, aunque sea lo primero del tablero.
    await work.getByRole("button", { name: "Volver" }).click();
    const blank = await project(page, "Vacío");
    const zoom = () => bar(blank, "Zoom").innerText();
    const k = await zoom();
    await page.keyboard.press("b");
    await drag(page, { x: 700, y: 330 }, 60, 40);
    await piece(blank, "Boceto").waitFor();
    await page.waitForTimeout(150);
    assert.equal(await zoom(), k);
    near((await middle(piece(blank, "Boceto"))).x, 730, 4);
    await ctx.close();
  });

  for (const [width, height, touch] of [[390, 844, true], [667, 760, true], [740, 1000, true], [1024, 768, true], [1100, 800, false], [1280, 800, false]])
    test(`las barras del lienzo no se tapan a ${width} px${touch ? " (táctil)" : ""}`, async () => {
      const { ctx, page } = await start([], { viewport: { width, height }, hasTouch: touch, isMobile: touch });
      const work = await project(page, "Barras", ["uno"]);
      for (const mode of ["Lápiz", "Marcar"]) {
        await work.getByRole("button", { name: new RegExp(`^${mode}`) }).first().click();
        await work.getByRole("status").filter({ hasText: /trazo|zonas/ }).waitFor();
        const boxes = [["aviso", await work.getByRole("status").filter({ hasText: /trazo|zonas/ }).boundingBox()]];
        for (const el of await work.getByRole("toolbar").all()) boxes.push([await el.getAttribute("aria-label"), await el.boundingBox()]);
        for (const [i, [n1, a]] of boxes.entries())
          for (const [n2, b] of boxes.slice(i + 1))
            assert.ok(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1, `${mode}: ${n1} tapa ${n2}`);
        await work.getByRole("button", { name: mode === "Lápiz" ? /^Lápiz/ : /^(Listo|Marcar)$/ }).first().click();
      }
      await ctx.close();
    });

  test("galería: filtros, orden, columnas e importar a un lienzo nuevo", async () => {
    const { ctx, page, api } = await start(["vela", "bolso", "taza"], { viewport: { width: 1440, height: 900 } });
    await page.evaluate(() => (location.hash = "#/galeria"));
    const tiles = page.locator(".art-tile");
    await tiles.nth(2).waitFor();
    await page.getByText("3 imágenes", { exact: true }).waitFor();
    const names = () => tiles.evaluateAll((all) => all.map((t) => [t.getBoundingClientRect(), t.querySelector("[aria-label]")?.getAttribute("aria-label") ?? t.getAttribute("aria-label")]).sort((a, b) => a[0].x - b[0].x).map((x) => x[1]));
    const before = await names();
    await page.getByRole("combobox", { name: /Orden/ }).selectOption({ label: "Nombre" });
    const sorted = await names();
    assert.notDeepEqual(sorted, before);
    assert.match(sorted[0], /bolso/);
    // Seis columnas en escritorio ancho.
    const { width } = await tiles.first().boundingBox();
    assert.ok(width > 150 && width < 190, `ancho ${width}`);
    // Sin lienzos con esas imágenes, «Chat» las trae todas y «Diseños» ninguna.
    await page.getByRole("button", { name: "Diseños", exact: true }).click();
    await tiles.first().waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await tiles.nth(2).waitFor();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Importar", exact: true }).click()]);
    await chooser.setFiles([file("llavero")]);
    const work = page.getByRole("dialog", { name: /^Lienzo de / });
    await piece(work, "llavero").waitFor();
    assert.deepEqual(api.writes, []);
    await ctx.close();
  });

  test("galería a 320 px: con todo elegido, «Eliminar» se ve entero", async () => {
    const { ctx, page } = await start(Array.from({ length: 24 }, (_, i) => `n${i}`), { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    await page.evaluate(() => (location.hash = "#/galeria"));
    await page.getByRole("button", { name: "Seleccionar" }).tap();
    await page.getByRole("button", { name: "Todas", exact: true }).tap();
    const erase = await page.getByRole("button", { name: /Eliminar/ }).boundingBox();
    assert.ok(erase.x >= 0 && erase.x + erase.width <= 320.5, `termina en ${erase.x + erase.width}`);
    await ctx.close();
  });

  test("barra lateral: seis entradas, Historial en «Más opciones», y «Hoy en KOAI» escribe en el chat", async () => {
    const { ctx, page } = await start([], { viewport: { width: 1440, height: 900 } });
    await page.evaluate(() => (location.hash = "#/"));
    await page.getByRole("button", { name: "Nuevo chat" }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Historial", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Más opciones" }).click();
    await page.getByRole("menuitem", { name: "Historial" }).click();
    await page.waitForFunction(() => location.hash === "#/historial");
    await page.getByRole("button", { name: "Más opciones" }).click();
    await page.getByRole("menuitem", { name: "Hoy en KOAI" }).click();
    const panel = page.getByRole("complementary", { name: "Hoy en KOAI" });
    await panel.waitFor();
    assert.equal(await panel.getByRole("button", { name: /Actualizar|Refrescar/ }).count(), 0);
    await panel.getByText("Próximas acciones").waitFor();
    assert.equal(await panel.getByRole("button", { name: /^Consulta / }).count(), 3);
    await panel.getByRole("button", { name: /pedidos/i }).first().click();
    await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some((t) => t.value === "¿Qué pedidos tenemos hoy en producción?"));
    await panel.getByRole("button", { name: "Cerrar panel" }).click();
    await panel.waitFor({ state: "detached" });
    await ctx.close();
  });

  test("pantallas de referencia", { skip: !SHOTS }, async () => {
    const names = ["gorra", "taza", "camiseta", "bolso", "vela", "libreta"];
    for (const [label, device] of [
      ["escritorio", { viewport: { width: 1280, height: 800 } }],
      ["movil", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
    ]) {
      const { ctx, page } = await start(names, device);
      await page.evaluate(() => (location.hash = "#/galeria"));
      await page.getByRole("button", { name: "libreta", exact: true }).waitFor();
      await page.waitForTimeout(500);
      await shot(page, `${label}-galeria`);
      await page.evaluate(() => (location.hash = "#/creacion-imagenes"));
      await list(page);
      let work = await project(page, "Colección verano", ["gorra", "taza", "camiseta", "bolso"]);
      await piece(work, "gorra").click();
      await page.waitForTimeout(400);
      await shot(page, `${label}-lienzo-1-pieza`);
      if (label === "escritorio") {
        await page.keyboard.press("Control+a");
        await page.waitForTimeout(200);
        await shot(page, `${label}-lienzo-varias`);
      }
      await bar(work, "Páginas").getByRole("button", { name: "Nueva página" }).click();
      await work.getByRole("button", { name: "Páginas: Página 2" }).click();
      await page.waitForTimeout(250);
      await shot(page, `${label}-paginas`);
      await page.getByRole("menuitem", { name: "Página 1" }).click();
      await bar(work, "Páginas").getByRole("button", { name: "Capas" }).click();
      await page.waitForTimeout(250);
      await shot(page, `${label}-capas`);
      await page.keyboard.press("Escape");
      await work.getByRole("button", { name: "Volver" }).click();
      await list(page);
      work = await project(page, "Promo taza", ["taza"]);
      await work.getByRole("button", { name: "Volver" }).click();
      await list(page);
      await page.waitForTimeout(300);
      await shot(page, `${label}-proyectos`);
      await page.getByRole("button", { name: "Opciones · Promo taza" }).click();
      await page.getByRole("menuitem", { name: "Borrar proyecto" }).click();
      await page.waitForTimeout(250);
      await shot(page, `${label}-borrar-proyecto`);
      await ctx.close();
    }
  });

  test("sin errores de página", () => assert.deepEqual(errors, []));
});
