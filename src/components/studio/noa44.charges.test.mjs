// node --test src/components/studio/noa44.charges.test.mjs   (Node ≥ 24, sin dependencias)
import assert from "node:assert/strict";
import { test } from "node:test";
import { chargesToJsonFiles, importCharges, mergeCharges } from "../../lib/noa44StudioTypes.ts";

const base = {
  provider: "openai",
  model: "gpt-image-2.6-flare",
  project_id: "p1",
  asset_id: "a1",
  request_id: "r1",
  event_id: "e1",
  occurred_at: "2026-12-10T12:00:00-05:00",
  currency: "USD",
};
const pending = { ...base, status: "pending", cost_usd: null, client: "Provisional", operation: "crear" };
const estimated = { ...base, status: "estimated", cost_usd: 0.04, client: "Corregido", operation: "editar" };
const confirmed = { ...base, status: "confirmed", cost_usd: 0.05 };
const SCHEMA = [...Object.keys(base), "status", "cost_usd", "client", "operation"].sort();

const permutations = (list) =>
  list.length < 2 ? [list] : list.flatMap((x, i) => permutations(list.toSpliced(i, 1)).map((rest) => [x, ...rest]));

const importOneByOne = (events) =>
  events.reduce((ledger, e) => {
    const text = JSON.stringify([e]);
    // Ida y vuelta por JSON: así queda lo que se guarda en IndexedDB.
    return JSON.parse(JSON.stringify(importCharges(ledger, text, text.length)));
  }, []);

const exported = (ledger) => chargesToJsonFiles(ledger).flatMap((text) => JSON.parse(text).events);

for (const order of permutations([pending, estimated, confirmed])) {
  const name = order.map((e) => e.status).join(" → ");
  for (const [how, merge] of [
    ["tres importaciones", importOneByOne],
    ["un lote", (events) => mergeCharges([], events)],
  ]) {
    test(`cliente y operación: ${name} (${how})`, () => {
      const [row, ...others] = exported(merge(order));
      assert.equal(others.length, 0);
      assert.deepEqual(row, { ...confirmed, client: "Corregido", operation: "editar" });
      assert.deepEqual(Object.keys(row).sort(), SCHEMA);
    });
  }
}

test("el origen interno no se acepta desde un archivo", () => {
  const forged = { ...pending, client_from: "confirmed", operation_from: "confirmed" };
  const [row] = exported(mergeCharges([], mergeCharges([], [forged]).concat(estimated)));
  assert.equal(row.client, "Corregido");
  const [again] = exported(importOneByOne([forged, estimated]));
  assert.equal(again.client, "Corregido");
});

test("un valor de la confirmación no lo pisa una estimación posterior", () => {
  const full = { ...confirmed, client: "Final", operation: "ampliar" };
  const [row] = exported(importOneByOne([full, estimated, pending]));
  assert.equal(row.client, "Final");
  assert.equal(row.operation, "ampliar");
});

test("entre dos del mismo estado gana el recién importado, también tras la confirmación", () => {
  const later = { ...pending, client: "Reimportado" };
  for (const order of [
    [pending, later, confirmed],
    [pending, confirmed, later],
  ]) {
    const [row] = exported(importOneByOne(order));
    assert.equal(row.client, "Reimportado");
    assert.equal(row.status, "confirmed");
  }
});
