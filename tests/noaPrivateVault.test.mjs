// Bóveda privada local. Requiere Node ≥ 22.18 (carga TypeScript sin compilar):
//   node --test tests/noaPrivateVault.test.mjs
// Web Crypto es el real de Node; IndexedDB es un doble mínimo con transacciones atómicas.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, mock, test } from "node:test";

const PIN = "482915";
const OTHER_PIN = "111111";
const SECRET_NAME = "boceto-cliente-secreto.png";
const BYTES = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) % 256);

// ---------------------------------------------------------------- Dobles

function fakeIndexedDB() {
  const stores = new Map();
  const state = { failPut: null, writes: 0, tail: Promise.resolve(), beforeWrite: null };
  let version = 0;

  function openTransaction(names, mode) {
    const tx = { error: null, done: false };
    const pending = [];
    let backup;
    const request = (run) => {
      if (tx.done) throw new DOMException("inactiva", "TransactionInactiveError");
      const req = { result: undefined };
      pending.push([req, run]);
      return req;
    };
    const finish = (aborted) => {
      if (tx.done) return;
      tx.done = true;
      if (aborted) for (const [name, rows] of backup ?? []) stores.set(name, rows);
      queueMicrotask(() => {
        if (!aborted && mode === "readwrite") state.committed?.();
        if (aborted) tx.onabort?.();
        else tx.oncomplete?.();
      });
    };
    tx.abort = () => {
      if (tx.done) throw new DOMException("terminada", "InvalidStateError");
      finish(true);
    };
    tx.objectStore = (name) => {
      assert.ok(names.includes(name), `almacén fuera de la transacción: ${name}`);
      const rows = () => stores.get(name);
      const write = (run) =>
        request(() => {
          assert.equal(mode, "readwrite");
          state.writes += 1;
          return run();
        });
      const put = (value, key, unique) => {
        const copy = structuredClone(value);
        return write(() => {
          if (state.failPut?.(name, key)) throw new DOMException("lleno", "QuotaExceededError");
          if (tx.done) return;
          if (unique && rows().has(key)) throw new DOMException("repetida", "ConstraintError");
          rows().set(key, copy);
        });
      };
      return {
        get: (key) => request(() => structuredClone(rows().get(key))),
        getAll: () => request(() => [...rows().values()].map((row) => structuredClone(row))),
        getAllKeys: () => request(() => [...rows().keys()]),
        put: (value, key) => put(value, key, false),
        add: (value, key) => put(value, key, true),
        delete: (key) => write(() => void rows().delete(key)),
      };
    };
    const previous = state.tail;
    state.tail = (async () => {
      await previous;
      if (mode === "readwrite") await state.beforeWrite?.();
      if (tx.done) return;
      backup = names.map((name) => [name, new Map(stores.get(name))]);
      while (pending.length && !tx.done) {
        await new Promise(setImmediate);
        if (tx.done) return;
        const [req, run] = pending.shift();
        try {
          req.result = run();
          req.onsuccess?.();
        } catch (error) {
          tx.error = error;
          finish(true);
        }
      }
      finish(false);
    })();
    return tx;
  }

  const connections = [];
  return {
    state,
    stores,
    connections,
    open(name, wanted) {
      assert.equal(name, "noa-private-44");
      assert.equal(wanted, 2);
      const db = {
        objectStoreNames: { contains: (store) => stores.has(store) },
        createObjectStore: (store) => stores.set(store, new Map()),
        transaction: openTransaction,
        close() {},
      };
      connections.push(db);
      const req = { result: db };
      queueMicrotask(() => {
        if (version < wanted) req.onupgradeneeded?.();
        version = wanted;
        req.onsuccess?.();
      });
      return req;
    },
  };
}

function fakeStorage() {
  const rows = new Map();
  return {
    rows,
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => void rows.set(key, String(value)),
    removeItem: (key) => void rows.delete(key),
  };
}

let idb;
let instance = 0;
/** Base vacía. Avisa a las conexiones viejas, como el navegador al borrar la base. */
function resetDatabase() {
  for (const db of idb?.connections ?? []) db.onversionchange?.();
  globalThis.indexedDB = idb = fakeIndexedDB();
}
/** Módulo nuevo sobre la misma base: equivale a recargar o a otra pestaña. */
const loadVault = async () =>
  (await import(`../src/lib/noaPrivateVault.ts?i=${(instance += 1)}`)).privateVault;

beforeEach(() => {
  resetDatabase();
  globalThis.localStorage = fakeStorage();
  globalThis.sessionStorage = fakeStorage();
});
afterEach(() => mock.timers.reset());

const external = (extra = {}) => ({
  sourceId: "srv-1",
  file: new Blob([BYTES], { type: "image/png" }),
  name: SECRET_NAME,
  width: 1200,
  height: 800,
  favorite: true,
  rating: 4,
  createdAt: 1_700_000_000_000,
  context: { client: "Cliente Reservado", chat: "hilo privado", instructions: "no mostrar" },
  ...extra,
});
const fails = (promise, code) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `esperaba ${code}, llegó ${error.code}: ${error.stack}`);
    return true;
  });
const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());
/** Todo lo persistido, como texto, para buscar fugas en claro. */
function persistedText() {
  const parts = [];
  const walk = (value) => {
    if (value instanceof ArrayBuffer) parts.push(Buffer.from(value).toString("latin1"));
    else if (ArrayBuffer.isView(value)) parts.push(Buffer.from(value).toString("latin1"));
    else if (value && typeof value === "object")
      for (const [key, inner] of Object.entries(value)) parts.push(key), walk(inner);
    else parts.push(String(value));
  };
  for (const rows of idb.stores.values()) for (const [key, row] of rows) parts.push(key), walk(row);
  for (const storage of [localStorage, sessionStorage])
    for (const [key, value] of storage.rows) parts.push(key, value);
  return parts.join("\n");
}

// ---------------------------------------------------------------- PIN y clave

test("crear: guarda sal, iteraciones y verificador, nunca el PIN", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const header = idb.stores.get("entries").get("header");
  assert.equal(header.salt.length, 16);
  assert.equal(header.iterations, 600_000);
  assert.ok(!persistedText().includes(PIN));
  assert.equal(vault.getSnapshot().ready, true);

  const reloaded = await loadVault();
  assert.equal(await reloaded.refresh(), true);
  assert.equal(reloaded.getSnapshot().ready, false);
  await fails(reloaded.create(OTHER_PIN), "exists");
  await reloaded.unlock(PIN);
  assert.equal(reloaded.getSnapshot().ready, true);
});

test("crear: rechaza PIN corto, largo o con letras", async () => {
  const vault = await loadVault();
  for (const pin of ["1234", "12345", "1234567890123", "12345a", ""]) {
    await fails(vault.create(pin), "format");
  }
  assert.equal(await vault.refresh(), false);
});

test("crear: dos pestañas a la vez no se pisan la cabecera", async () => {
  const [a, b] = [await loadVault(), await loadVault()];
  const results = await Promise.allSettled([a.create(PIN), b.create(OTHER_PIN)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "exists");
});

test("crear: con registros huérfanos no escribe una cabecera nueva", async () => {
  const vault = await loadVault();
  await vault.refresh();
  idb.stores.get("entries").set("image/x", { id: "image/x" });
  await fails(vault.create(PIN), "corrupt");
  assert.deepEqual([...idb.stores.get("entries").keys()], ["image/x"]);
});

test("PIN incorrecto: no toca la base y la pausa crece y sobrevive a recargar", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  let vault = await loadVault();
  await vault.create(PIN);
  await vault.moveToPrivate([external()]);
  vault.lock();
  const before = structuredClone([...idb.stores.get("entries")]);
  const writes = idb.state.writes;

  for (const wait of [30_000, 300_000, 3_600_000, 86_400_000, 86_400_000]) {
    await fails(vault.unlock(OTHER_PIN), "pin");
    assert.equal(vault.getSnapshot().lockoutUntil, Date.now() + wait);
    vault = await loadVault();
    await fails(vault.unlock(PIN), "lockout");
    mock.timers.tick(wait - 1);
    await fails(vault.unlock(PIN), "lockout");
    mock.timers.tick(1);
  }
  assert.equal(idb.state.writes, writes);
  assert.deepEqual([...idb.stores.get("entries")], before);
  assert.ok(!persistedText().includes(OTHER_PIN));

  await vault.unlock(PIN);
  assert.equal((await vault.listPrivate()).images.length, 1);
  assert.equal(localStorage.getItem("noa.private-vault-lockout"), null);
});

test("pausa: dos intentos simultáneos cuentan como dos y el segundo espera", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  vault.lock();
  const results = await Promise.allSettled([vault.unlock(OTHER_PIN), vault.unlock(PIN)]);
  assert.deepEqual(results.map((r) => r.reason?.code), ["pin", "lockout"]);
});

test("pausa: dos pestañas a la vez tampoco suman intentos", async () => {
  const [a, b] = [await loadVault(), await loadVault()];
  await a.create(PIN);
  a.lock();
  const results = await Promise.allSettled([a.unlock(OTHER_PIN), b.unlock(OTHER_PIN)]);
  assert.deepEqual(results.map((r) => r.reason?.code).sort(), ["lockout", "pin"]);
});

test("pausa: si el reloj se atrasa no queda bloqueada para siempre", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const vault = await loadVault();
  await vault.create(PIN);
  vault.lock();
  await fails(vault.unlock(OTHER_PIN), "pin");
  mock.timers.setTime(1_800_000_000_000 - 3 * 3_600_000);
  await fails(vault.unlock(PIN), "lockout");
  mock.timers.tick(30_000);
  await vault.unlock(PIN);
});

test("pausa: rige aunque localStorage no deje escribir", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  vault.lock();
  localStorage.setItem = () => {
    throw new DOMException("no", "QuotaExceededError");
  };
  await fails(vault.unlock(OTHER_PIN), "pin");
  await fails(vault.unlock(PIN), "lockout");
});

test("abre una cabecera del prototipo 4.4, que no anota las iteraciones", async () => {
  const vault = await loadVault();
  await vault.refresh();
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey("raw", enc.encode(PIN), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const body = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode("NOA.44.check") },
    key,
    enc.encode('{"app":"noa","v":1}'),
  );
  const header = { id: "header", salt, proof: { id: "check", iv, body }, rev: "r1" };
  idb.stores.get("entries").set("header", header);
  const old = { w: 640, h: 480, fav: true, rate: 5, created: 7, name: "a.png", type: "image/png" };
  const imageIv = crypto.getRandomValues(new Uint8Array(12));
  const image = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: imageIv, additionalData: enc.encode("NOA.44.image/x") },
    key,
    enc.encode(JSON.stringify(old) + "\nbytes"),
  );
  idb.stores.get("entries").set("image/x", { id: "image/x", iv: imageIv, body: image });
  await vault.unlock(PIN);
  await vault.moveToGeneral(["x"], { acknowledged: true });
  const [{ file, ...info }] = await vault.listGeneral();
  assert.equal(await file.text(), "bytes");
  assert.deepEqual(
    [info.width, info.height, info.favorite, info.rating, info.createdAt],
    [640, 480, true, 5, 7],
  );
});

// ---------------------------------------------------------------- Cifrado

test("a privado: nada en claro, IV distinto por registro e ids ajenos al origen", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  await vault.moveToPrivate([external(), external({ sourceId: "srv-2" })]);
  const text = persistedText();
  for (const leak of [SECRET_NAME, "Cliente Reservado", "hilo privado", "no mostrar", "srv-1", "image/png"]) {
    assert.ok(!text.includes(leak), `quedó en claro: ${leak}`);
  }
  assert.ok(!text.includes(Buffer.from(BYTES.subarray(0, 64)).toString("latin1")));
  const rows = [...idb.stores.get("entries")].filter(([key]) => key.startsWith("image/"));
  assert.notDeepEqual(rows[0][1].iv, rows[1][1].iv);
  assert.equal(idb.stores.get("general").size, 0);
});

test("AAD: un registro cambiado de lugar o alterado no se abre y no tapa a los demás", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external(), external(), external()]);
  const entries = idb.stores.get("entries");
  const [a, b, c] = ids.map((id) => `image/${id}`);
  entries.set(a, structuredClone(entries.get(b)));
  new Uint8Array(entries.get(c).body)[0] ^= 1;
  const { images, damaged } = await vault.listPrivate();
  assert.deepEqual(images.map((image) => image.id), [ids[1]]);
  assert.deepEqual(damaged.sort(), [ids[0], ids[2]].sort());
  await fails(vault.moveToGeneral([ids[0]], { acknowledged: true }), "corrupt");
  assert.equal(idb.stores.get("general").size, 0);
});

// ---------------------------------------------------------------- Traslados

test("ida y vuelta: conserva bytes, formato, medidas, favorita y puntuación, no el contexto", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const moved = await vault.moveToPrivate([external()]);
  const [secret] = (await vault.listPrivate()).images;
  assert.equal(secret.context.client, "Cliente Reservado");
  assert.deepEqual(await bytesOf(secret.file), BYTES);

  const back = await vault.moveToGeneral(moved.ids, { acknowledged: true });
  assert.equal((await vault.listPrivate()).images.length, 0);
  vault.lock();
  const [shown] = await vault.listGeneral();
  assert.deepEqual(await bytesOf(shown.file), BYTES);
  const { file, ...info } = shown;
  assert.equal(file.name, SECRET_NAME);
  assert.equal(file.type, "image/png");
  assert.ok(Date.now() - info.movedAt < 60_000);
  delete info.movedAt;
  assert.deepEqual(info, {
    id: back.ids[0],
    name: SECRET_NAME,
    type: "image/png",
    width: 1200,
    height: 800,
    favorite: true,
    rating: 4,
    createdAt: 1_700_000_000_000,
  });
  for (const leak of ["Cliente Reservado", "hilo privado", "no mostrar"]) {
    assert.ok(!persistedText().includes(leak));
  }

  await vault.unlock(PIN);
  await vault.moveToPrivate([{ generalId: shown.id }]);
  assert.equal(idb.stores.get("general").size, 0);
  assert.ok(!persistedText().includes(SECRET_NAME));
  assert.deepEqual(await bytesOf((await vault.listPrivate()).images[0].file), BYTES);
});

test("recientes: lo recién movido va primero aunque sea más viejo, en los dos sentidos", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const vault = await loadVault();
  await vault.create(PIN);
  const ids = [];
  for (const createdAt of [1_790_000_000_000, 1_600_000_000_000]) {
    mock.timers.tick(1_000);
    ids.push(...(await vault.moveToPrivate([external({ createdAt })])).ids);
  }
  assert.deepEqual((await vault.listPrivate()).images.map((i) => i.id), [ids[1], ids[0]]);
  for (const id of ids) {
    mock.timers.tick(1_000);
    await vault.moveToGeneral([id], { acknowledged: true });
  }
  assert.deepEqual(
    (await vault.listGeneral()).map((i) => i.createdAt),
    [1_600_000_000_000, 1_790_000_000_000],
  );
});

test("a General: sin confirmación explícita no mueve nada", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external()]);
  await fails(vault.moveToGeneral(ids, { acknowledged: false }), "confirm");
  assert.equal(idb.stores.get("general").size, 0);
});

test("fallo al escribir en General: el lote entero sigue privado y sin fugas", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external(), external(), external()]);
  let puts = 0;
  idb.state.failPut = (store) => store === "general" && (puts += 1) === 2;
  await fails(vault.moveToGeneral(ids, { acknowledged: true }), "quota");
  assert.equal(puts, 2);
  assert.equal(idb.stores.get("general").size, 0);
  assert.ok(!persistedText().includes(SECRET_NAME));
  assert.equal((await vault.listPrivate()).images.length, 3);
});

test("fallo al cifrar o guardar: los originales quedan intactos y no se piden retirar", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external()]);
  const { ids: [generalId] } = await vault.moveToGeneral(ids, { acknowledged: true });
  const removeOriginals = mock.fn(async () => {});
  const lot = [{ generalId }, external()];

  idb.state.failPut = (store) => store === "entries";
  await fails(vault.moveToPrivate(lot, { removeOriginals }), "quota");
  idb.state.failPut = null;
  const encrypt = mock.method(crypto.subtle, "encrypt", async () => {
    throw new Error("sin cifrado");
  });
  await fails(vault.moveToPrivate(lot, { removeOriginals }), "storage");
  encrypt.mock.restore();

  assert.equal(removeOriginals.mock.callCount(), 0);
  assert.deepEqual(await bytesOf((await vault.listGeneral())[0].file), BYTES);
  assert.equal((await vault.listPrivate()).images.length, 0);
});

test("original externo: se retira después de guardar; si falla, la copia privada queda", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const ok = await vault.moveToPrivate([external()], {
    // Usa la bóveda dentro del retiro: no debe trabarse esperando su propia cola.
    removeOriginals: async (ids) => {
      assert.deepEqual(ids, ["srv-1"]);
      assert.equal((await vault.listPrivate()).images.length, 1);
    },
  });
  assert.deepEqual(ok.originalsPending, []);
  const failed = await vault.moveToPrivate([external({ sourceId: "srv-2" })], {
    removeOriginals: async () => {
      throw new Error("red caída");
    },
  });
  assert.deepEqual(failed.originalsPending, ["srv-2"]);
  assert.equal((await vault.listPrivate()).images.length, 2);
});

test("la selección puede cambiar después de pedir el traslado sin alterarlo", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const item = external({ sourceId: "a" });
  const removed = [];
  const moving = vault.moveToPrivate([item], {
    removeOriginals: async (ids) => {
      removed.push(...ids.splice(0));
      throw new Error("red caída a mitad del lote");
    },
  });
  item.context.client = "Otro Cliente";
  Object.assign(item, { sourceId: "b", name: "otra.png", file: new Blob(["otra"]) });
  const { ids, originalsPending } = await moving;
  assert.deepEqual([removed, originalsPending], [["a"], ["a"]]);
  assert.equal((await vault.listPrivate()).images[0].context.client, "Cliente Reservado");
  const second = await vault.moveToPrivate([external({ name: "no-confirmada.png" })]);

  const selection = [...ids];
  const publishing = vault.moveToGeneral(selection, { acknowledged: true });
  selection[0] = second.ids[0];
  await publishing;
  assert.deepEqual((await vault.listGeneral()).map((i) => i.name), [SECRET_NAME]);
});

test("original externo: si lo releído no coincide, no se retira", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const removeOriginals = mock.fn(async () => {});
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  const spy = mock.method(crypto.subtle, "decrypt", async (...args) => {
    const plain = new Uint8Array(await decrypt(...args));
    plain[plain.length - 1] ^= 1;
    return plain.buffer;
  });
  const result = await vault.moveToPrivate([external()], { removeOriginals });
  spy.mock.restore();
  assert.deepEqual(result.originalsPending, ["srv-1"]);
  assert.equal(removeOriginals.mock.callCount(), 0);
});

test("dos pestañas: la misma imagen no se devuelve dos veces ni se pierde una versión nueva", async () => {
  const a = await loadVault();
  await a.create(PIN);
  const { ids } = await a.moveToPrivate([external()]);
  const b = await loadVault();
  await b.unlock(PIN);
  const results = await Promise.allSettled([
    a.moveToGeneral(ids, { acknowledged: true }),
    b.moveToGeneral(ids, { acknowledged: true }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "conflict");
  assert.equal(idb.stores.get("general").size, 1);

  const [generalId] = idb.stores.get("general").keys();
  idb.state.beforeWrite = () => {
    idb.stores.get("general").get(generalId).rev = "otra-ventana";
  };
  await fails(a.moveToPrivate([{ generalId }]), "conflict");
  assert.equal(idb.stores.get("general").size, 1);
  assert.equal((await b.listPrivate()).images.length, 0);
});

test("General: una fila de otro formato no se mueve ni se borra", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  idb.stores.get("general").set("viejo", { id: "viejo", blob: new Uint8Array(9), name: "a.png" });
  await fails(vault.moveToPrivate([{ generalId: "viejo" }]), "corrupt");
  assert.equal(idb.stores.get("general").size, 1);
  assert.deepEqual(await vault.listGeneral(), []);
});

// ---------------------------------------------------------------- Bloqueo

test("bloquear: descarta la clave, revoca las URL y no borra datos", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external()]);
  const [image] = (await vault.listPrivate()).images;
  const url = vault.privateObjectUrl(image.file);
  assert.equal((await fetch(url)).status, 200);
  vault.lock();
  await assert.rejects(fetch(url));
  assert.throws(() => vault.privateObjectUrl(image.file), { code: "locked" });
  await fails(vault.listPrivate(), "locked");
  await fails(vault.moveToGeneral(ids, { acknowledged: true }), "locked");
  await fails(vault.moveToPrivate([external()]), "locked");
  await vault.unlock(PIN);
  assert.equal((await vault.listPrivate()).images.length, 1);
});

test("bloquear a mitad: no entrega datos, no confirma el traslado y no reabre", async () => {
  const vault = await loadVault();
  await vault.create(PIN);
  const { ids } = await vault.moveToPrivate([external()]);

  const listing = vault.listPrivate();
  setImmediate(() => vault.lock());
  await fails(listing, "cancelled");

  // Antes de escribir y con la escritura ya hecha pero sin confirmar.
  const lockNow = () => void vault.lock();
  for (const hook of ["beforeWrite", "failPut"]) {
    await vault.unlock(PIN);
    idb.state[hook] = lockNow;
    await fails(vault.moveToGeneral(ids, { acknowledged: true }), "cancelled");
    idb.state[hook] = null;
    assert.equal(idb.stores.get("general").size, 0, hook);
  }

  // Un PIN nuevo que se cancela no queda creado a medias.
  const other = await loadVault();
  const saved = new Map(idb.stores.get("entries"));
  idb.stores.set("entries", new Map());
  for (const hook of ["beforeWrite", "failPut"]) {
    idb.state[hook] = () => void other.lock();
    await fails(other.create(PIN), "cancelled");
    idb.state[hook] = null;
    assert.equal(idb.stores.get("entries").size, 0, hook);
  }
  // Si el bloqueo llega cuando ya se confirmó, se dice la verdad: el PIN existe.
  idb.state.committed = () => void other.lock();
  await fails(other.create(PIN), "locked");
  idb.state.committed = null;
  assert.equal(other.getSnapshot().exists, true);
  assert.equal(other.getSnapshot().ready, false);
  idb.stores.set("entries", saved);

  const opening = vault.unlock(PIN);
  vault.lock();
  await fails(opening, "cancelled");
  assert.equal(vault.getSnapshot().ready, false);
  await vault.unlock(PIN);
  assert.equal((await vault.listPrivate()).images.length, 1);
});

test("sin IndexedDB o sin Web Crypto: avisa y no guarda nada en claro", async () => {
  const vault = await loadVault();
  globalThis.indexedDB = undefined;
  await fails(vault.create(PIN), "unsupported");
  await fails(vault.refresh(), "unsupported");
  globalThis.indexedDB = idb;
  const real = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
  await fails(vault.create(PIN), "unsupported");
  Object.defineProperty(globalThis, "crypto", real);
  assert.equal(idb.stores.size, 0);
  assert.equal(localStorage.rows.size, 0);
});

// ---------------------------------------------------------------- Sesión (usePrivateMode)

const session = { token: null, verify: async (pin) => pin === "1234" };
globalThis.__privateSessionTest = session;
const API_STUB = `data:text/javascript,${encodeURIComponent(`
  const s = globalThis.__privateSessionTest;
  export const getAuthToken = () => s.token;
  export const verifyPrivatePin = (pin) => s.verify(pin);
  export const fetchPrivateStatus = async () => ({ has_pin: true });
  export const setPrivatePin = async () => {};
`)}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/api") return { url: API_STUB, shortCircuit: true };
    if (specifier.startsWith("@/")) {
      return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});

/** Carga el hook en un «navegador» nuevo y devuelve lo que ve un componente. */
async function openApp({ hash = "#/galeria", viewer = true, clock = false } = {}) {
  if (clock) mock.timers.enable({ apis: ["Date", "setInterval"], now: 1_800_000_000_000 });
  globalThis.window = Object.assign(new EventTarget(), {
    location: { hash },
    history: { state: null, replaceState: (state) => void (window.history.state = state) },
  });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.KeyboardEvent = class extends Event {
    constructor(type, init) {
      super(type);
      this.key = init.key;
    }
  };
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const mod = await import(`../src/hooks/usePrivateMode.ts?i=${(instance += 1)}`);
  const { privateVault } = await import("../src/lib/noaPrivateVault.ts");
  privateVault.lock();
  if (viewer) window.history.state = { noaModal: true };
  const view = () => {
    let seen;
    renderToStaticMarkup(createElement(() => ((seen = mod.usePrivateMode()), null)));
    return seen;
  };
  const flag = () => sessionStorage.getItem("noa.private-unlocked");
  return { api: view(), flag, vault: privateVault, view, mod };
}

test("sesión: conserva la API que usan Configuración y Galería", async () => {
  session.token = "token-a";
  const { api, flag, view } = await openApp();
  for (const name of ["unlock", "lock", "setPin", "refreshStatus"]) {
    assert.equal(typeof api[name], "function", name);
  }
  for (const name of ["hasPin", "isUnlocked", "loading"]) assert.equal(typeof api[name], "boolean", name);
  assert.equal(await api.unlock("9999"), false);
  assert.equal(flag(), null);
  assert.equal(await api.unlock("1234"), true);
  assert.equal(flag(), "true");
  assert.equal(view().isUnlocked, true);
  api.lock();
  assert.equal(flag(), null);
});

test("sesión: salir o cambiar de cuenta limpia la marca y cierra la bóveda", async () => {
  for (const next of [null, "token-b"]) {
    mock.timers.reset();
    resetDatabase();
    session.token = "token-a";
    const { api, flag, vault } = await openApp({ clock: true });
    await api.unlock("1234");
    await api.createVault(PIN);
    assert.equal(vault.getSnapshot().ready, true);
    session.token = next;
    mock.timers.tick(1_000);
    assert.equal(flag(), null);
    assert.equal(vault.getSnapshot().ready, false);
  }
});

test("sesión: recargar bloquea, aunque la marca siga en sessionStorage", async () => {
  session.token = "token-a";
  sessionStorage.setItem("noa.private-unlocked", "true");
  const { api, flag } = await openApp();
  assert.equal(api.isUnlocked, false);
  assert.equal(flag(), null);
});

test("sesión: si la cuenta cambia mientras el servidor responde, no se desbloquea", async () => {
  session.token = "token-a";
  const { api, flag } = await openApp();
  session.verify = async () => {
    session.token = "token-b";
    return true;
  };
  await fails(api.unlock("1234"), "cancelled");
  session.verify = async (pin) => pin === "1234";
  assert.equal(flag(), null);
});

test("sesión: se bloquea por inactividad, al ocultar la pestaña y ante un 401", async () => {
  session.token = "token-a";
  const { api, flag } = await openApp({ clock: true });
  const escapes = mock.fn();
  window.addEventListener("keydown", (event) => event.key === "Escape" && escapes());

  await api.unlock("1234");
  mock.timers.tick(14 * 60_000);
  window.dispatchEvent(new Event("pointerdown"));
  mock.timers.tick(14 * 60_000);
  assert.equal(flag(), "true");
  mock.timers.tick(60_000);
  assert.equal(flag(), null);
  assert.equal(escapes.mock.callCount(), 1, "cierra el visor de la galería");

  await api.unlock("1234");
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(flag(), null);

  document.hidden = false;
  api.setLockOnHidden(false);
  await api.unlock("1234");
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(flag(), "true", "configurable");
  const before = escapes.mock.callCount();
  window.dispatchEvent(new Event("noa:unauthorized"));
  assert.equal(flag(), null);
  assert.equal(escapes.mock.callCount(), before, "la app se desmonta: sin segundo «atrás»");

  await api.unlock("1234");
  session.token = null;
  window.dispatchEvent(new Event("storage"));
  assert.equal(flag(), null);
  assert.equal(escapes.mock.callCount(), before + 1, "cierre de sesión en otra ventana");
});

test("sesión: bloquear sin visor abierto no manda Escape (cortaría una llamada o la selección)", async () => {
  session.token = "token-a";
  for (const place of [{ hash: "#/c/1" }, { viewer: false }]) {
    const { api } = await openApp(place);
    const escapes = mock.fn();
    window.addEventListener("keydown", escapes);
    await api.unlock("1234");
    api.lock();
    assert.equal(escapes.mock.callCount(), 0);
  }
});

test("sesión: atrasar el reloj no aplaza el bloqueo y «#galeria» también cierra el visor", async () => {
  session.token = "token-a";
  const { api, flag } = await openApp({ hash: "#galeria", clock: true });
  const escapes = mock.fn();
  window.addEventListener("keydown", escapes);
  await api.unlock("1234");
  const start = performance.now();
  const clock = mock.method(performance, "now", () => start + 16 * 60_000);
  mock.timers.setTime(1_800_000_000_000 - 3_600_000);
  window.dispatchEvent(new Event("pointerdown"));
  clock.mock.restore();
  assert.equal(flag(), null);
  assert.equal(escapes.mock.callCount(), 1);
});

test("sesión: atrasar el reloj y después suspender el equipo también suma", async () => {
  session.token = "token-a";
  const { api, flag } = await openApp({ clock: true });
  await api.unlock("1234");
  let mono = performance.now();
  const clock = mock.method(performance, "now", () => mono);
  mono += 10 * 60_000; // diez minutos quieto y el reloj de pared una hora atrás
  mock.timers.setTime(1_800_000_000_000 - 3_600_000);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(flag(), "true");
  mock.timers.setTime(1_800_000_000_000 - 2_400_000); // suspendido veinte: mono no avanza
  window.dispatchEvent(new Event("pointerdown"));
  clock.mock.restore();
  assert.equal(flag(), null);
});

test("sesión: un intento cancelado no deja sin vigilancia al siguiente", async () => {
  session.token = "token-a";
  const { api } = await openApp();
  const first = api.createVault(PIN);
  session.token = "token-b";
  window.dispatchEvent(new Event("storage"));
  const second = api.createVault(OTHER_PIN);
  await fails(first, "cancelled");
  session.token = null;
  window.dispatchEvent(new Event("storage"));
  await fails(second, "cancelled");
  assert.equal(idb.stores.get("entries").size, 0);
});

test("sesión: cerrar sesión mientras se crea el PIN no lo deja creado", async () => {
  session.token = "token-a";
  const { api } = await openApp();
  const creating = api.createVault(PIN);
  session.token = null;
  window.dispatchEvent(new Event("storage"));
  await fails(creating, "cancelled");
  assert.equal(idb.stores.get("entries").size, 0);
});

test("sesión: desactivar la vista privada en otra pestaña la bloquea en esta", async () => {
  session.token = "token-a";
  const { api, vault, view } = await openApp();
  await api.createVault(PIN);
  localStorage.setItem("noa.private-prefs", JSON.stringify({ vaultEnabled: false }));
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "noa.private-prefs" }));
  assert.equal(vault.getSnapshot().ready, false);
  assert.equal(view().vaultEnabled, false);
});

test("sesión: la bóveda se cierra con la cuenta y desactivarla conserva los datos", async () => {
  session.token = "token-a";
  const { api, vault, view } = await openApp();
  vault.lock();
  await api.createVault(PIN);
  await api.moveToPrivate([external()]);
  assert.equal(view().vaultReady, true);
  assert.equal(view().vaultEnabled, true);
  session.token = "token-b";
  assert.equal(view().vaultReady, false, "otra cuenta, antes de que corra el temporizador");
  session.token = null;
  await fails(api.moveToPrivate([external()]), "locked");
  assert.equal(vault.getSnapshot().ready, false);

  session.token = "token-a";
  await api.unlockVault(PIN);
  api.setVaultEnabled(false);
  assert.equal(view().vaultReady, false);
  assert.equal(view().vaultEnabled, false);
  await api.unlockVault(PIN);
  assert.equal((await vault.listPrivate()).images.length, 1);
  assert.ok(!persistedText().includes(PIN) && !persistedText().includes("token-a"));
  api.lock();
});
