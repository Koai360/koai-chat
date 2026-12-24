/**
 * Bóveda privada local de NOA 4.4.
 *
 * IndexedDB `noa-private-44`, revisión 2:
 *   - `entries`: registros privados cifrados + `header` (sal, iteraciones y verificador).
 *   - `general`: imágenes devueltas a la galería general, visibles SIN PIN en este navegador.
 *
 * Cifrado: AES-GCM 256 con IV aleatorio por escritura y el id del registro como dato
 * autenticado. La clave se deriva del PIN con PBKDF2-SHA-256 y sal aleatoria, no es
 * extraíble y vive solo en memoria mientras la bóveda está abierta. El PIN no se guarda.
 *
 * Límites conocidos: es local a este navegador y origen (no sincroniza, no recupera un PIN
 * perdido) y es una sola bóveda por navegador, no por cuenta. La pausa por PIN incorrecto
 * frena intentos desde la interfaz; quien copie la base puede probar PIN fuera de ella.
 *
 * Este módulo no importa nada del proyecto: las pruebas lo cargan directo en Node.
 */

const DB_NAME = "noa-private-44";
const DB_VERSION = 2;
const ENTRIES = "entries";
const GENERAL = "general";
const HEADER = "header";
/** Id autenticado del verificador; es el mismo del prototipo 4.4. */
const PROOF = "check";
const IMAGE_PREFIX = "image/";
const AAD_PREFIX = "NOA.44.";
const PBKDF2_ITERATIONS = 600_000;
/** Tope para una cabecera manipulada: sin él, un número enorme colgaría la pestaña. */
const MAX_ITERATIONS = 10_000_000;
const LOCKOUT_KEY = "noa.private-vault-lockout";
/** Pausa tras cada PIN incorrecto consecutivo (misma escala que el prototipo 4.4). */
const LOCKOUT_STEPS_MS = [30_000, 300_000, 3_600_000, 86_400_000];

export const VAULT_PIN_PATTERN = /^\d{6,12}$/;

export type VaultErrorCode =
  | "unsupported"
  | "format"
  | "exists"
  | "missing"
  | "pin"
  | "lockout"
  | "locked"
  | "cancelled"
  | "confirm"
  | "conflict"
  | "corrupt"
  | "quota"
  | "storage";

const MESSAGES: Record<VaultErrorCode, string> = {
  unsupported:
    "Este navegador no permite guardar imágenes cifradas. No se guardó nada sin protección.",
  format: "El PIN debe tener entre 6 y 12 dígitos.",
  exists: "Ya hay un PIN creado en este navegador. Úsalo para entrar.",
  missing: "Todavía no hay un PIN creado en este navegador.",
  pin: "PIN incorrecto.",
  lockout: "Demasiados intentos. Espera antes de volver a probar.",
  locked: "La vista privada está bloqueada. Introduce tu PIN.",
  cancelled: "La vista privada se bloqueó antes de terminar. Vuelve a entrar con tu PIN.",
  confirm: "Falta confirmar que las imágenes quedarán visibles sin PIN.",
  conflict: "Las imágenes cambiaron en otra ventana. Actualiza la galería y vuelve a intentarlo.",
  corrupt: "Los datos privados de este navegador están dañados. No se modificó nada.",
  quota: "No hay espacio disponible en este navegador. No se movió ninguna imagen.",
  storage: "El navegador no pudo leer o guardar los datos privados.",
};

export class VaultError extends Error {
  readonly code: VaultErrorCode;
  /** Momento (epoch ms) en que se puede volver a probar el PIN. */
  readonly lockoutUntil: number | null;

  constructor(code: VaultErrorCode, lockoutUntil: number | null = null) {
    super(MESSAGES[code]);
    this.name = "VaultError";
    this.code = code;
    this.lockoutUntil = lockoutUntil;
  }
}

/** Lo único que acompaña a una imagen cuando vuelve a General. */
export interface VaultImageInfo {
  name: string;
  type: string;
  width: number | null;
  height: number | null;
  favorite: boolean;
  rating: number | null;
  createdAt: number;
  /** Último traslado: en «Recientes», lo recién movido va primero. */
  movedAt: number | null;
}

export interface VaultImage extends VaultImageInfo {
  id: string;
  file: File;
}

export interface PrivateVaultImage extends VaultImage {
  /** Cliente, chat, instrucciones… Se guarda cifrado y NUNCA pasa a General. */
  context: Record<string, unknown> | null;
}

/** Imagen que no está en el almacén `general` (servidor, adjunto, archivo elegido). */
export interface ExternalImage {
  /** Id en su galería de origen; solo se usa para retirar el original. */
  sourceId: string;
  file: Blob;
  name: string;
  width?: number | null;
  height?: number | null;
  favorite?: boolean;
  rating?: number | null;
  createdAt?: number;
  context?: Record<string, unknown> | null;
}

export type MoveToPrivateItem = { generalId: string } | ExternalImage;

export interface MoveToPrivateOptions {
  /**
   * Retira los originales externos. Se llama solo cuando la copia cifrada ya se guardó,
   * se releyó y coincide byte a byte.
   */
  removeOriginals?: (sourceIds: string[]) => Promise<void>;
}

/** Si se bloquea cuando el traslado ya se confirmó, el resultado sigue siendo este: se movió. */
export interface MoveToPrivateResult {
  /** Ids privados nuevos, en el orden recibido. */
  ids: string[];
  /**
   * Originales externos que pueden seguir visibles: no se pidió retirarlos o falló el
   * retiro. La copia privada se conserva siempre (borrarla podría perder la imagen).
   */
  originalsPending: string[];
}

export interface VaultSnapshot {
  /** null hasta la primera consulta. */
  exists: boolean | null;
  ready: boolean;
  error: VaultError | null;
  lockoutUntil: number | null;
}

interface SealedRow {
  id: string;
  iv: Uint8Array<ArrayBuffer>;
  body: ArrayBuffer;
}

interface HeaderRow {
  id: typeof HEADER;
  salt: Uint8Array<ArrayBuffer>;
  iterations: number;
  proof: SealedRow;
  rev: string;
}

interface GeneralRow extends VaultImageInfo {
  id: string;
  /** Cambia en cada escritura: detecta que otra ventana tocó la fila. */
  rev: string;
  bytes: ArrayBuffer;
}

function isGeneralRow(row: Partial<GeneralRow>): row is GeneralRow {
  return row.bytes instanceof ArrayBuffer && typeof row.rev === "string";
}

interface Session {
  key: CryptoKey;
  rev: string;
}

interface PlainImage {
  info: VaultImageInfo;
  context: Record<string, unknown> | null;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Nombres que usaba el prototipo 4.4 en los registros de imagen de `entries`. */
interface LegacyInfo {
  w?: number;
  h?: number;
  fav?: boolean;
  rate?: number;
  created?: number;
  moved44?: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

function assertSupported(): void {
  try {
    if (globalThis.crypto?.subtle && globalThis.indexedDB) return;
  } catch {
    // Algunos navegadores lanzan SecurityError con solo leer `indexedDB`.
  }
  throw new VaultError("unsupported");
}

function asVaultError(error: unknown): VaultError {
  if (error instanceof VaultError) return error;
  const name = (error as { name?: string } | null)?.name;
  return new VaultError(name === "QuotaExceededError" ? "quota" : "storage");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

// ---------------------------------------------------------------- Cifrado

async function deriveKey(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function gcm(id: string, iv: Uint8Array<ArrayBuffer>): AesGcmParams {
  return { name: "AES-GCM", iv, additionalData: encoder.encode(AAD_PREFIX + id) };
}

async function seal(
  key: CryptoKey,
  id: string,
  plain: Uint8Array<ArrayBuffer>,
): Promise<SealedRow> {
  const iv = randomBytes(12);
  return { id, iv, body: await crypto.subtle.encrypt(gcm(id, iv), key, plain) };
}

/** `id` es la clave con la que se pidió el registro, no la que el registro dice tener. */
async function reveal(key: CryptoKey, id: string, row: SealedRow): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt(gcm(id, row.iv), key, row.body));
}

/** Registro en claro: JSON en una línea, salto de línea y los bytes del archivo tal cual. */
function packImage({ info, context, bytes }: PlainImage): Uint8Array<ArrayBuffer> {
  const head = encoder.encode(JSON.stringify({ ...info, context }) + "\n");
  const packed = new Uint8Array(head.length + bytes.length);
  packed.set(head);
  packed.set(bytes, head.length);
  return packed;
}

function unpackImage(packed: Uint8Array<ArrayBuffer>): PlainImage {
  const split = packed.indexOf(10);
  if (split < 1) throw new VaultError("corrupt");
  const head = JSON.parse(decoder.decode(packed.subarray(0, split))) as Partial<VaultImageInfo> &
    LegacyInfo & { context?: Record<string, unknown> | null };
  const info = publicInfo({
    ...head,
    width: head.width ?? head.w,
    height: head.height ?? head.h,
    favorite: head.favorite ?? head.fav,
    rating: head.rating ?? head.rate,
    createdAt: head.createdAt ?? head.created,
    movedAt: head.movedAt ?? head.moved44,
  });
  return { info, context: head.context ?? null, bytes: packed.slice(split + 1) };
}

/** Lista blanca: un campo nuevo no llega a General si no se agrega aquí a propósito. */
function publicInfo(source: Partial<VaultImageInfo>): VaultImageInfo {
  return {
    name: source.name ?? "imagen",
    type: source.type ?? "",
    width: source.width ?? null,
    height: source.height ?? null,
    favorite: source.favorite === true,
    rating: source.rating ?? null,
    createdAt: source.createdAt ?? 0,
    movedAt: source.movedAt ?? null,
  };
}

function byRecent(a: VaultImageInfo, b: VaultImageInfo): number {
  return (b.movedAt ?? b.createdAt) - (a.movedAt ?? a.createdAt);
}

function toImage(id: string, info: VaultImageInfo, bytes: BlobPart): VaultImage {
  const file = new File([bytes], info.name, { type: info.type, lastModified: info.createdAt });
  return { ...info, id, file };
}

// ---------------------------------------------------------------- IndexedDB

let connection: Promise<IDBDatabase> | null = null;

function connect(): Promise<IDBDatabase> {
  if (connection) return connection;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    assertSupported();
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let abandoned = false;
    request.onupgradeneeded = () => {
      for (const name of [ENTRIES, GENERAL]) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      }
    };
    request.onblocked = () => {
      abandoned = true;
      reject(new VaultError("storage"));
    };
    request.onerror = () => reject(asVaultError(request.error));
    request.onsuccess = () => {
      const db = request.result;
      if (abandoned) {
        db.close();
        return;
      }
      const forget = () => {
        if (connection === opening) connection = null;
      };
      db.onversionchange = () => {
        db.close();
        forget();
      };
      db.onclose = forget;
      resolve(db);
    };
  });
  connection = opening;
  // Un fallo al abrir no se recuerda: el siguiente intento vuelve a probar.
  opening.catch(() => {
    if (connection === opening) connection = null;
  });
  return opening;
}

/** Aborta la escritura abierta, si hay una (la cola garantiza que nunca hay dos). */
let cancelWrite: (() => void) | null = null;

type StoreName = typeof ENTRIES | typeof GENERAL;

/**
 * Una transacción completa. `run` encola los pedidos y puede llamar a `fail` para abortar
 * con un motivo; se resuelve recién con `oncomplete` (nunca con el éxito de un pedido).
 */
async function transact<T>(
  stores: StoreName[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction, fail: (code: VaultErrorCode) => void) => () => T,
): Promise<T> {
  const db = await connect();
  return new Promise<T>((resolve, reject) => {
    let reason: VaultError | null = null;
    const tx = db.transaction(stores, mode, mode === "readwrite" ? { durability: "strict" } : {});
    let result: () => T;
    tx.oncomplete = () => {
      if (mode === "readwrite") cancelWrite = null;
      resolve(result());
    };
    tx.onabort = () => {
      if (mode === "readwrite") cancelWrite = null;
      reject(reason ?? asVaultError(tx.error));
    };
    const fail = (code: VaultErrorCode) => {
      if (reason) return;
      reason = new VaultError(code);
      try {
        tx.abort();
      } catch {
        // Ya se estaba confirmando: decide `oncomplete`, no se puede deshacer.
      }
    };
    if (mode === "readwrite") cancelWrite = () => fail("cancelled");
    try {
      result = run(tx, fail);
    } catch (error) {
      reason = asVaultError(error);
      tx.abort();
    }
  });
}

function readOne<T>(store: StoreName, id: string): Promise<T | undefined> {
  return transact([store], "readonly", (tx) => {
    const request = tx.objectStore(store).get(id);
    return () => request.result as T | undefined;
  });
}

function readKeys(store: StoreName): Promise<string[]> {
  return transact([store], "readonly", (tx) => {
    const request = tx.objectStore(store).getAllKeys();
    return () => request.result.map(String);
  });
}

async function readHeader(): Promise<HeaderRow | null> {
  const stored = await readOne<HeaderRow>(ENTRIES, HEADER);
  if (!stored) return null;
  // Las cabeceras del prototipo 4.4 no anotaban las iteraciones: eran siempre estas.
  const iterations = stored.iterations ?? PBKDF2_ITERATIONS;
  if (
    !stored.salt ||
    !stored.proof ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > MAX_ITERATIONS
  ) {
    throw new VaultError("corrupt");
  }
  return { ...stored, iterations };
}

// ---------------------------------------------------------------- Pausa por PIN incorrecto

interface Lockout {
  fails: number;
  until: number;
}

/** Solo se usa si el navegador no deja escribir localStorage. */
let memoryLockout: Lockout | null = null;

function lockoutStep(fails: number): number {
  return LOCKOUT_STEPS_MS[Math.min(fails, LOCKOUT_STEPS_MS.length) - 1];
}

function readLockout(): Lockout {
  let current = memoryLockout;
  try {
    current ??= JSON.parse(localStorage.getItem(LOCKOUT_KEY) ?? "null") as Lockout | null;
  } catch {
    // Valor ilegible: se trata como si no hubiera intentos previos.
  }
  if (!current || !(current.fails > 0) || !Number.isFinite(current.until)) {
    return { fails: 0, until: 0 };
  }
  const longest = Date.now() + lockoutStep(current.fails);
  if (current.until > longest) {
    // El reloj del equipo se atrasó: la espera vuelve a contar desde ahora.
    current = { fails: current.fails, until: longest };
    writeLockout(current);
  }
  return current;
}

function writeLockout(next: Lockout): void {
  try {
    if (next.fails) localStorage.setItem(LOCKOUT_KEY, JSON.stringify(next));
    else localStorage.removeItem(LOCKOUT_KEY);
    memoryLockout = null;
  } catch {
    memoryLockout = next;
  }
}

function registerWrongPin(): number {
  const fails = readLockout().fails + 1;
  const until = Date.now() + lockoutStep(fails);
  writeLockout({ fails, until });
  return until;
}

function activeLockout(): number | null {
  const { until } = readLockout();
  return until > Date.now() ? until : null;
}

// ---------------------------------------------------------------- Estado

let session: Session | null = null;
/** Cambia en cada bloqueo: lo que estaba en curso compara y se descarta. */
let epoch = 0;
const objectUrls = new Set<string>();
const listeners = new Set<() => void>();
let snapshot: VaultSnapshot = { exists: null, ready: false, error: null, lockoutUntil: null };

function publish(change: Partial<VaultSnapshot>): void {
  snapshot = { ...snapshot, ...change };
  for (const listener of [...listeners]) listener();
}

/** Las operaciones van de a una: dos aperturas a la vez saltarían la pausa entre intentos. */
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    try {
      const result = await task();
      if (snapshot.error) publish({ error: null });
      return result;
    } catch (error) {
      const failure = asVaultError(error);
      publish({ error: failure, lockoutUntil: activeLockout() });
      throw failure;
    }
  });
  queue = run.catch(() => {});
  return run;
}

function requireSession(): { current: Session; assertOpen: () => void } {
  const current = session;
  const startedAt = epoch;
  if (!current) throw new VaultError("locked");
  return {
    current,
    assertOpen: () => {
      if (epoch !== startedAt || session !== current) throw new VaultError("cancelled");
    },
  };
}

/**
 * Traslado en una sola transacción sobre los dos almacenes: antes de escribir comprueba que
 * la cabecera sea la misma y que nadie haya bloqueado; un bloqueo posterior la aborta.
 */
async function commitMove(
  current: Session,
  assertOpen: () => void,
  write: (entries: IDBObjectStore, general: IDBObjectStore, fail: (code: VaultErrorCode) => void) => void,
): Promise<void> {
  await transact([ENTRIES, GENERAL], "readwrite", (tx, fail) => {
    const entries = tx.objectStore(ENTRIES);
    const check = entries.get(HEADER);
    check.onsuccess = () => {
      if ((check.result as HeaderRow | undefined)?.rev !== current.rev) return fail("conflict");
      try {
        assertOpen();
        write(entries, tx.objectStore(GENERAL), fail);
      } catch (error) {
        fail(asVaultError(error).code);
      }
    };
    return () => undefined;
  });
}

/** Borra una fila solo si sigue siendo la que se leyó. */
function deleteIfSame<T>(
  store: IDBObjectStore,
  key: string,
  same: (row: T) => boolean,
  fail: (code: VaultErrorCode) => void,
): void {
  const request = store.get(key);
  request.onsuccess = () => {
    const row = request.result as T | undefined;
    if (row && same(row)) store.delete(key);
    else fail("conflict");
  };
}

async function openImage(
  current: Session,
  id: string,
): Promise<(PlainImage & { iv: Uint8Array<ArrayBuffer> }) | null> {
  const key = IMAGE_PREFIX + id;
  const row = await readOne<SealedRow>(ENTRIES, key);
  if (!row) return null;
  try {
    return { ...unpackImage(await reveal(current.key, key, row)), iv: row.iv };
  } catch {
    throw new VaultError("corrupt");
  }
}

function startSession(key: CryptoKey, rev: string, startedAt: number): void {
  if (epoch !== startedAt) throw new VaultError("cancelled");
  session = { key, rev };
  writeLockout({ fails: 0, until: 0 });
  publish({ exists: true, ready: true, lockoutUntil: null });
}

// ---------------------------------------------------------------- API

/** Consulta si ya hay bóveda. No necesita PIN. */
async function refresh(): Promise<boolean> {
  return enqueue(async () => {
    const exists = (await readHeader()) !== null;
    publish({ exists, lockoutUntil: activeLockout() });
    return exists;
  });
}

/** Crea la bóveda con un PIN nuevo y la deja abierta. Nunca reemplaza una existente. */
async function create(pin: string): Promise<void> {
  const startedAt = epoch;
  return enqueue(async () => {
    if (!VAULT_PIN_PATTERN.test(pin)) throw new VaultError("format");
    assertSupported();
    if (await readHeader()) {
      publish({ exists: true });
      throw new VaultError("exists");
    }
    const salt = randomBytes(16);
    const key = await deriveKey(pin, salt, PBKDF2_ITERATIONS);
    const header: HeaderRow = {
      id: HEADER,
      salt,
      iterations: PBKDF2_ITERATIONS,
      proof: await seal(key, PROOF, encoder.encode(JSON.stringify({ app: "noa", v: 1 }))),
      rev: crypto.randomUUID(),
    };
    await transact([ENTRIES], "readwrite", (tx, fail) => {
      const store = tx.objectStore(ENTRIES);
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        if (epoch !== startedAt) return fail("cancelled");
        // Con otra cabecera (otra ventana ganó) o con registros huérfanos, escribir una
        // nueva los dejaría ilegibles para siempre.
        if (keys.result.includes(HEADER)) fail("exists");
        else if (keys.result.length) fail("corrupt");
        else store.add(header, HEADER);
      };
      return () => undefined;
    });
    publish({ exists: true });
    // Las imágenes privadas pueden no tener otra copia: pedir que no se desalojen.
    void navigator.storage?.persist?.().catch(() => false);
    // Se bloqueó cuando la escritura ya no se podía abortar: el PIN sí quedó creado.
    if (epoch !== startedAt) throw new VaultError("locked");
    startSession(key, header.rev, startedAt);
  });
}

/** Varias pestañas probando a la vez tendrían un intento cada una por cada pausa. */
async function oneTabAtATime(task: () => Promise<void>): Promise<void> {
  if (!globalThis.navigator?.locks) return task();
  await navigator.locks.request(`${DB_NAME}-pin`, task);
}

/** Comprueba el PIN y abre la bóveda. Un PIN incorrecto no escribe en IndexedDB. */
async function unlock(pin: string): Promise<void> {
  const startedAt = epoch;
  return enqueue(() => oneTabAtATime(async () => {
    const waiting = activeLockout();
    if (waiting) throw new VaultError("lockout", waiting);
    if (!VAULT_PIN_PATTERN.test(pin)) throw new VaultError("format");
    assertSupported();
    const header = await readHeader();
    if (!header) {
      publish({ exists: false });
      throw new VaultError("missing");
    }
    const key = await deriveKey(pin, header.salt, header.iterations);
    try {
      await reveal(key, PROOF, header.proof);
    } catch {
      throw new VaultError("pin", registerWrongPin());
    }
    startSession(key, header.rev, startedAt);
  }));
}

/** Bloquea ya, sin esperar a lo que esté en curso. No borra ningún dato guardado. */
function lock(): void {
  epoch += 1;
  session = null;
  cancelWrite?.();
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls.clear();
  publish({ ready: false, error: null });
}

/**
 * URL para mostrar una imagen privada. Se revoca sola al bloquear; el componente debe
 * además dejar de mostrarla cuando `ready` pasa a false.
 */
function privateObjectUrl(file: Blob): string {
  if (!session) throw new VaultError("locked");
  const url = URL.createObjectURL(file);
  objectUrls.add(url);
  return url;
}

/** Imágenes privadas, primero las movidas o creadas más recientemente. `damaged` son registros que no se pudieron abrir. */
async function listPrivate(): Promise<{ images: PrivateVaultImage[]; damaged: string[] }> {
  return enqueue(async () => {
    const { current, assertOpen } = requireSession();
    const images: PrivateVaultImage[] = [];
    const damaged: string[] = [];
    for (const key of await readKeys(ENTRIES)) {
      if (!key.startsWith(IMAGE_PREFIX)) continue;
      const id = key.slice(IMAGE_PREFIX.length);
      try {
        const plain = await openImage(current, id);
        if (plain) images.push({ ...toImage(id, plain.info, plain.bytes), context: plain.context });
      } catch (error) {
        if (asVaultError(error).code !== "corrupt") throw error;
        damaged.push(id);
      }
      assertOpen();
    }
    assertOpen();
    return { images: images.sort(byRecent), damaged };
  });
}

/** Imágenes devueltas a General en este navegador. No necesita PIN. */
async function listGeneral(): Promise<VaultImage[]> {
  return enqueue(async () => {
    const rows = await transact([GENERAL], "readonly", (tx) => {
      const request = tx.objectStore(GENERAL).getAll();
      return () => request.result as GeneralRow[];
    });
    return rows
      .filter(isGeneralRow)
      .map((row) => toImage(row.id, publicInfo(row), row.bytes))
      .sort(byRecent);
  });
}

/**
 * Pasa un lote a la bóveda: todo o nada. Los originales de `general` se retiran en la MISMA
 * transacción que guarda lo cifrado; los externos, solo después de releer y comparar.
 */
async function moveToPrivate(
  items: MoveToPrivateItem[],
  { removeOriginals }: MoveToPrivateOptions = {},
): Promise<MoveToPrivateResult> {
  // Copia: el traslado espera su turno y quien llama puede reutilizar su selección.
  const lot = items.map((item) =>
    "generalId" in item ? { ...item } : { ...item, context: structuredClone(item.context) },
  );
  const { moved, assertOpen } = await enqueue(async () => {
    const { current, assertOpen } = requireSession();
    const rows: SealedRow[] = [];
    const movedAt = Date.now();
    const general = new Map<string, string>();
    const external: { sourceId: string; bytes: Uint8Array<ArrayBuffer>; row: SealedRow }[] = [];

    for (const item of lot) {
      let plain: PlainImage;
      if ("generalId" in item) {
        const source = await readOne<GeneralRow>(GENERAL, item.generalId);
        if (!source || general.has(item.generalId)) throw new VaultError("conflict");
        // Fila de otro formato (prototipo 4.4): moverla borraría el original sin copiarlo.
        if (!isGeneralRow(source)) throw new VaultError("corrupt");
        plain = { info: publicInfo(source), context: null, bytes: new Uint8Array(source.bytes) };
        general.set(item.generalId, source.rev);
      } else {
        plain = {
          info: publicInfo({
            name: item.name,
            type: item.file.type,
            width: item.width,
            height: item.height,
            favorite: item.favorite,
            rating: item.rating,
            createdAt: item.createdAt ?? Date.now(),
          }),
          context: item.context ?? null,
          bytes: new Uint8Array(await item.file.arrayBuffer()),
        };
      }
      plain.info.movedAt = movedAt;
      // Id nuevo: el de origen quedaría en claro como clave del registro.
      const row = await seal(current.key, IMAGE_PREFIX + crypto.randomUUID(), packImage(plain));
      rows.push(row);
      if (!("generalId" in item)) external.push({ sourceId: item.sourceId, bytes: plain.bytes, row });
      assertOpen();
    }

    await commitMove(current, assertOpen, (entries, generalStore, fail) => {
      for (const row of rows) entries.add(row, row.id);
      for (const [id, rev] of general) {
        deleteIfSame<GeneralRow>(generalStore, id, (row) => row.rev === rev, fail);
      }
    });

    let verified = true;
    if (removeOriginals) {
      for (const { row, bytes } of external) {
        const saved = await openImage(current, row.id.slice(IMAGE_PREFIX.length)).catch(() => null);
        if (!saved || !sameBytes(saved.bytes, bytes)) verified = false;
      }
    }
    const moved = {
      ids: rows.map((row) => row.id.slice(IMAGE_PREFIX.length)),
      originalsPending: external.map((item) => item.sourceId),
      verified,
    };
    return { moved, assertOpen };
  });

  const { ids, originalsPending, verified } = moved;
  if (!removeOriginals || !originalsPending.length || !verified) return { ids, originalsPending };
  try {
    // Fuera de la cola: el retiro puede tardar (red) o usar la propia bóveda.
    assertOpen();
    await removeOriginals([...originalsPending]);
    return { ids, originalsPending: [] };
  } catch {
    // Lo cifrado ya está guardado; quien llama avisa que el original puede seguir visible.
    return { ids, originalsPending };
  }
}

/**
 * Devuelve un lote a General: todo o nada. El archivo y su nombre quedan visibles sin PIN,
 * por eso exige `acknowledged`. El contexto privado (cliente, chat, instrucciones) se descarta.
 */
async function moveToGeneral(
  ids: string[],
  { acknowledged }: { acknowledged: boolean },
): Promise<{ ids: string[] }> {
  // Copia: se publica exactamente lo que se confirmó, aunque la selección cambie después.
  const confirmed = new Set(ids);
  return enqueue(async () => {
    if (acknowledged !== true) throw new VaultError("confirm");
    const { current, assertOpen } = requireSession();
    const movedAt = Date.now();
    const moves: { key: string; iv: Uint8Array<ArrayBuffer>; row: GeneralRow }[] = [];
    for (const id of confirmed) {
      const plain = await openImage(current, id);
      if (!plain) throw new VaultError("conflict");
      const row: GeneralRow = {
        ...plain.info,
        movedAt,
        id: crypto.randomUUID(),
        rev: crypto.randomUUID(),
        bytes: plain.bytes.buffer,
      };
      moves.push({ key: IMAGE_PREFIX + id, iv: plain.iv, row });
      assertOpen();
    }

    await commitMove(current, assertOpen, (entries, general, fail) => {
      for (const { key, iv, row } of moves) {
        general.add(row, row.id);
        // Si otra ventana ya la movió o la cambió, se aborta el lote entero.
        deleteIfSame<SealedRow>(entries, key, (stored) => sameBytes(stored.iv, iv), fail);
      }
    });
    return { ids: moves.map(({ row }) => row.id) };
  });
}

export const privateVault = {
  getSnapshot: (): VaultSnapshot => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  refresh,
  create,
  unlock,
  lock,
  privateObjectUrl,
  listPrivate,
  listGeneral,
  moveToPrivate,
  moveToGeneral,
};
