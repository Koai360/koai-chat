/**
 * Avisos del chat: `> [!WARN]` tiene que llegar a la pantalla con su clase de severidad.
 * Se prueba la cadena real de NoaMarkdown (preproceso → HTML crudo → saneador) y que cada
 * severidad tenga su color en la hoja de estilos.
 *
 *   node --test tests/markdownCallouts.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";

registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith("@/") ? new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context);
  },
});
const { preprocessMarkdown } = await import("../src/lib/markdownPreprocess.ts");
const { noaSanitizeSchema } = await import("../src/lib/markdownSanitizeSchema.ts");

const html = (source) =>
  renderToStaticMarkup(
    createElement(ReactMarkdown, { rehypePlugins: [rehypeRaw, [rehypeSanitize, noaSanitizeSchema]] }, source),
  );
const css = readFileSync(new URL("../src/styles/globals.css", import.meta.url), "utf8");
const KINDS = ["info", "tip", "warn", "success", "danger"];

for (const kind of KINDS) {
  test(`[!${kind.toUpperCase()}] conserva su severidad`, () => {
    const out = html(preprocessMarkdown(`> [!${kind.toUpperCase()}]\n> Texto del aviso`));
    assert.match(out, new RegExp(`<div class="callout callout-${kind}">`));
    assert.match(out, /Texto del aviso/);
  });
}

test("cada severidad tiene un color de borde distinto", () => {
  const borders = KINDS.map((kind) => css.match(new RegExp(`\\.callout-${kind} \\{\\s*border-color: ([^;]+);`))?.[1]);
  assert.ok(borders.every(Boolean), `sin color: ${KINDS.filter((_, i) => !borders[i])}`);
  assert.equal(new Set(borders).size, KINDS.length);
});

test("una clase ajena no pasa, ni pegada a una permitida", () => {
  const out = html('<div class="callout callout-hack fixed inset-0 callout-warn-x">hola</div>');
  assert.match(out, /<div class="callout">hola<\/div>/);
  assert.doesNotMatch(html('<div class="fixed inset-0">hola</div>'), /fixed|inset/);
});
