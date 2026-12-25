import { useCallback, useEffect, useRef, useState } from "react";
import {
  importCharges,
  isRetired as pieceRetired,
  newId,
  retireGalleryPieces,
  type ChargeEvent,
  type RetiredPieces,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";
import { sharedNow } from "@/lib/sharedClock";

/**
 * Persistencia local DEFENSIVA del estudio (IndexedDB, con memoria de sesión de respaldo).
 *
 * Regla de privacidad: los proyectos `zone: "private"` NUNCA se escriben a disco ni a la
 * memoria compartida del módulo. Viven solo en el estado de la página y se descartan al
 * salir o al bloquear el modo privado.
 *
 * Las imágenes locales (data URL) se guardan aparte y UNA vez: si fueran dentro del
 * proyecto, cada tecla del borrador reescribiría decenas de MB.
 *
 * Cada guardado lleva una marca `rev`. Si en disco hay una marca que esta página no vio
 * (otra pestaña escribió), no se pisa: lo nuestro queda como copia.
 *
 * Una pieza que pasa a privada o se elimina en la Galería deja una marca permanente (`retired`)
 * en la misma base. TODA lectura y escritura de proyectos la aplica dentro de su transacción: un
 * guardado atrasado o la copia de otra pestaña no puede devolver la pieza.
 */

const PROJECTS = "projects";
const IMAGES = "images";
const META = "meta";
const LEDGER_KEY = "ledger";
const RETIRED_KEY = "retired";
const SAVE_DELAY = 400;
const SLOW_AFTER = 4000;
const REF = "idb:";

/** Marcas que esta página leyó o escribió, por proyecto. */
type Seen = Map<string, Set<string>>;

const remember = (seen: Seen, p: StudioProject) => {
  if (!p.rev) return;
  const marks = seen.get(p.id) ?? new Set<string>();
  marks.add(p.rev);
  seen.set(p.id, marks);
};

interface SaveResult {
  /** La versión de la otra pestaña, si hubo choque. */
  disk: StudioProject;
  copy: StudioProject;
  /** La instantánea nuestra que ya quedó escrita en la copia. */
  source: StudioProject;
}

/** Proyecto del lienzo con piezas de la galería, para avisar antes de moverlas o borrarlas. */
export interface AffectedProject {
  id: string;
  name: string;
  /** Ids de galería de las piezas que salen de él. */
  pieces: string[];
}

const affected = (before: StudioProject, clean: StudioProject): AffectedProject => {
  const kept = new Set(clean.assets.map((a) => a.id));
  return { id: before.id, name: before.name, pieces: before.assets.flatMap((a) => (kept.has(a.id) ? [] : (a.sourceId ?? []))) };
};

/** Proyectos generales con alguna de las piezas, tomadas del listado que sea. */
const withPieces = (projects: StudioProject[], sourceIds: string[]) => {
  const all: RetiredPieces = new Map(sourceIds.map((id) => [id, Infinity]));
  return projects.map((p) => affected(p, retireGalleryPieces(p, all))).filter((p) => p.pieces.length > 0);
};

interface Backend {
  persistent: boolean;
  /** `uncleaned`: proyectos que en el disco todavía tienen piezas retiradas. */
  loadProjects(): Promise<{ projects: StudioProject[]; retired: RetiredPieces; uncleaned: string[] }>;
  findProjects(sourceIds: string[]): Promise<AffectedProject[]>;
  /** Anota las retiradas y limpia los proyectos, todo o nada. Devuelve los que cambiaron. */
  retire(pieces: RetiredPieces): Promise<AffectedProject[]>;
  /** Si hay choque, la copia se arma con `latest()`: lo más reciente de esta pestaña. */
  saveProject(p: StudioProject, seen: Seen, latest: () => StudioProject): Promise<SaveResult | null>;
  loadLedger(): Promise<ChargeEvent[]>;
  importLedger(text: string, bytes: number): Promise<ChargeEvent[]>;
}

const copyOf = (p: StudioProject): StudioProject => ({
  ...p,
  id: newId("p"),
  name: `${p.name.slice(0, 70)} (copia)`,
  rev: newId("r"),
});

const mergeRetired = (...lists: RetiredPieces[]): Map<string, number> => {
  const merged = new Map<string, number>();
  for (const list of lists) for (const [id, at] of list) merged.set(id, Math.max(at, merged.get(id) ?? 0));
  return merged;
};

/* ------------------------------------------------ retiradas por aplicar
 * Fuera de IndexedDB a propósito: si la base está bloqueada o sin espacio, la marca sobrevive y
 * se reintenta al abrir el lienzo. Una clave por pieza, para que dos pestañas no se pisen. De
 * paso, el evento `storage` avisa a las otras pestañas.
 *
 * Antes de pedirle el cambio al servidor se RESERVA la marca. Así la confirmación siempre tiene
 * dónde anotarse, y si la pestaña muere en el medio queda la duda por resolver (`retiredSync`). */

const retiredPrefix = (ownerKey: string) => `noa44-retired:${encodeURIComponent(ownerKey)}:`;
const reservedPrefix = (ownerKey: string) => `noa44-retiring:${encodeURIComponent(ownerKey)}:`;
const retireListeners = new Set<(ownerKey: string, pieces: RetiredPieces) => void>();

function readMarks(prefix: string): Map<string, number> {
  const marks = new Map<string, number>();
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix))
        marks.set(decodeURIComponent(key.slice(prefix.length)), Number(localStorage.getItem(key)) || 0);
    }
  } catch {
    // Sin localStorage no se pudo reservar, así que tampoco hay marcas.
  }
  return marks;
}

const pendingRetired = (ownerKey: string): RetiredPieces => readMarks(retiredPrefix(ownerKey));

function settleRetired(ownerKey: string, applied: RetiredPieces) {
  for (const [id, at] of applied) {
    const key = retiredPrefix(ownerKey) + encodeURIComponent(id);
    if (localStorage.getItem(key) === String(at)) localStorage.removeItem(key);
  }
}

/** Traslados o borrados pedidos cuyo resultado no se conoce, con la hora del pedido. */
export const reservedPieces = (ownerKey: string): RetiredPieces => readMarks(reservedPrefix(ownerKey));

/** Suelta reservas: el servidor dijo que las piezas siguen en la galería general. */
export function releasePieces(ownerKey: string, sourceIds: string[]) {
  for (const id of sourceIds) localStorage.removeItem(reservedPrefix(ownerKey) + encodeURIComponent(id));
}

/** Antes de pedir el traslado o borrado. Si devuelve `false` no se debe pedir: no habría dónde anotarlo. */
export function reservePieces(ownerKey: string, sourceIds: string[]): boolean {
  const at = String(Date.now());
  const added: string[] = [];
  try {
    for (const id of sourceIds) {
      localStorage.setItem(reservedPrefix(ownerKey) + encodeURIComponent(id), at);
      added.push(id);
    }
    return true;
  } catch {
    try {
      releasePieces(ownerKey, added);
    } catch {
      // Sin localStorage no quedó nada escrito.
    }
    return false;
  }
}

/**
 * El servidor confirmó que estas piezas pasaron a privadas o se eliminaron. Sincrónico: desde aquí
 * ningún lienzo de esta cuenta las muestra ni las vuelve a guardar. Falta `cleanRetiredPieces`.
 */
export function markRetiredPieces(ownerKey: string, sourceIds: string[]) {
  const at = sharedNow();
  for (const id of sourceIds) {
    const reserved = reservedPrefix(ownerKey) + encodeURIComponent(id);
    try {
      // Primero se libera la reserva, que ocupa más: la marca entra aunque no quede espacio.
      localStorage.removeItem(reserved);
      localStorage.setItem(retiredPrefix(ownerKey) + encodeURIComponent(id), String(at));
    } catch (err) {
      console.warn("[Studio] retired mark failed", err);
      reservePieces(ownerKey, [id]);
    }
  }
  const pieces: RetiredPieces = new Map(sourceIds.map((id) => [id, at]));
  retireListeners.forEach((listener) => listener(ownerKey, pieces));
}

/** Sin IndexedDB: vive lo que viva la pestaña (se conserva al cambiar de página). */
function memoryBackend(ownerKey: string): Backend {
  const projects = new Map<string, StudioProject>();
  let retired: RetiredPieces = new Map();
  let ledger: ChargeEvent[] = [];
  return {
    persistent: false,
    loadProjects: async () => ({ projects: [...projects.values()], retired, uncleaned: [] }),
    findProjects: async (sourceIds) => withPieces([...projects.values()], sourceIds),
    retire: async (pieces) => {
      retired = mergeRetired(retired, pieces);
      const changed: AffectedProject[] = [];
      for (const p of projects.values()) {
        const clean = retireGalleryPieces(p, retired);
        if (clean === p) continue;
        projects.set(p.id, clean);
        changed.push(affected(p, clean));
      }
      return changed;
    },
    saveProject: async (p) => {
      projects.set(p.id, retireGalleryPieces(p, mergeRetired(retired, pendingRetired(ownerKey))));
      return null;
    },
    loadLedger: async () => ledger,
    importLedger: async (text, bytes) => (ledger = importCharges(ledger, text, bytes)),
  };
}

function idbBackend(db: IDBDatabase, ownerKey: string): Backend {
  const request = <T,>(req: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const done = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new DOMException("No se pudo guardar.", "AbortError"));
    });

  /** Dentro de la transacción en curso: todo lo retirado, aplicado o no. */
  const readRetired = (tx: IDBTransaction, apply: (retired: Map<string, number>) => void) => {
    const read = tx.objectStore(META).get(RETIRED_KEY) as IDBRequest<RetiredPieces | undefined>;
    read.onsuccess = () => apply(mergeRetired(read.result ?? new Map(), pendingRetired(ownerKey)));
  };

  /** Saca las data URL del registro y las deja en su almacén (solo si no están ya). */
  const put = (tx: IDBTransaction, p: StudioProject) => {
    const images = tx.objectStore(IMAGES);
    const assets = p.assets.map((a) => {
      if (!a.src.startsWith("data:")) return a;
      const has = images.getKey(a.id);
      has.onsuccess = () => {
        if (has.result === undefined) images.put(a.src, a.id);
      };
      return { ...a, src: REF + a.id };
    });
    tx.objectStore(PROJECTS).put({ ...p, assets });
  };

  const hydrate = (images: Map<string, string>, p: StudioProject): StudioProject => ({
    ...p,
    assets: p.assets.map((a) => (a.src.startsWith(REF) ? { ...a, src: images.get(a.src.slice(REF.length)) ?? "" } : a)),
  });

  return {
    persistent: true,
    // Lee proyectos e imágenes y, de paso, borra las imágenes que ya no usa ningún proyecto.
    loadProjects: async () => {
      const tx = db.transaction([PROJECTS, IMAGES, META], "readwrite");
      const finished = done(tx);
      const images = new Map<string, string>();
      let records: StudioProject[] = [];
      let retired: RetiredPieces = new Map();
      readRetired(tx, (all) => (retired = all));
      const all = tx.objectStore(PROJECTS).getAll() as IDBRequest<StudioProject[]>;
      all.onsuccess = () => {
        records = all.result;
        const used = new Set(
          records.flatMap((p) => p.assets.filter((a) => a.src.startsWith(REF)).map((a) => a.src.slice(REF.length))),
        );
        const cursor = tx.objectStore(IMAGES).openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          const key = String(c.key);
          if (used.has(key)) images.set(key, c.value as string);
          else c.delete();
          c.continue();
        };
      };
      await finished;
      const clean = records.map((p) => retireGalleryPieces(p, retired));
      return {
        projects: clean.map((p) => hydrate(images, p)),
        retired,
        uncleaned: records.filter((p, i) => p !== clean[i]).map((p) => p.name),
      };
    },
    findProjects: async (sourceIds) =>
      withPieces((await request(db.transaction(PROJECTS).objectStore(PROJECTS).getAll())) as StudioProject[], sourceIds),
    // No cambia `rev`: otra pestaña con ese proyecto abierto sigue guardando sin choque, y su
    // versión pasa por el mismo filtro.
    retire: async (pieces) => {
      const tx = db.transaction([PROJECTS, IMAGES, META], "readwrite");
      const finished = done(tx);
      const changed: AffectedProject[] = [];
      readRetired(tx, (known) => {
        const retired = mergeRetired(known, pieces);
        tx.objectStore(META).put(retired, RETIRED_KEY);
        const all = tx.objectStore(PROJECTS).getAll() as IDBRequest<StudioProject[]>;
        all.onsuccess = () => {
          for (const p of all.result) {
            const clean = retireGalleryPieces(p, retired);
            if (clean === p) continue;
            changed.push(affected(p, clean));
            tx.objectStore(PROJECTS).put(clean);
            const kept = new Set(clean.assets.map((a) => a.id));
            for (const a of p.assets) if (!kept.has(a.id)) tx.objectStore(IMAGES).delete(a.id);
          }
        };
      });
      await finished;
      return changed;
    },
    saveProject: async (p, seen, latest) => {
      const tx = db.transaction([PROJECTS, IMAGES, META], "readwrite");
      const finished = done(tx);
      let clash: SaveResult | null = null;
      let retired: RetiredPieces = new Map();
      readRetired(tx, (all) => (retired = all));
      const read = tx.objectStore(PROJECTS).get(p.id) as IDBRequest<StudioProject | undefined>;
      read.onsuccess = () => {
        const disk = read.result;
        if (disk?.rev && !seen.get(p.id)?.has(disk.rev)) {
          const source = latest();
          const copy = copyOf(source);
          remember(seen, copy);
          put(tx, retireGalleryPieces(copy, retired));
          clash = { disk: retireGalleryPieces(disk, retired), copy, source };
          return;
        }
        const next = { ...p, rev: newId("r") };
        remember(seen, next);
        put(tx, retireGalleryPieces(next, retired));
      };
      await finished;
      // TypeScript no ve la asignación dentro del callback.
      const found = clash as SaveResult | null;
      if (!found) return null;
      const images = new Map<string, string>();
      const store = db.transaction(IMAGES).objectStore(IMAGES);
      await Promise.all(
        found.disk.assets
          .filter((a) => a.src.startsWith(REF))
          .map(async (a) => {
            const key = a.src.slice(REF.length);
            images.set(key, ((await request(store.get(key))) as string | undefined) ?? "");
          }),
      );
      return { ...found, disk: hydrate(images, found.disk) };
    },
    loadLedger: async () =>
      ((await request(db.transaction(META).objectStore(META).get(LEDGER_KEY))) as ChargeEvent[] | undefined) ?? [],
    // Leer, unir y escribir en UNA transacción: dos pestañas importando no se pisan.
    importLedger: (text, bytes) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(META, "readwrite");
        const store = tx.objectStore(META);
        let merged: ChargeEvent[] = [];
        let failure: unknown = null;
        const read = store.get(LEDGER_KEY);
        read.onsuccess = () => {
          try {
            merged = importCharges((read.result as ChargeEvent[] | undefined) ?? [], text, bytes);
            store.put(merged, LEDGER_KEY);
          } catch (err) {
            failure = err;
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve(merged);
        tx.onabort = () => reject(failure ?? tx.error ?? new Error("No se pudo guardar el registro."));
      }),
  };
}

const backends = new Map<string, Promise<Backend>>();
/** Cuentas que ya abrieron su base: esas NUNCA pasan a memoria en silencio. */
const withDisk = new Set<string>();

/**
 * Memoria de sesión SOLO si IndexedDB no está disponible desde el principio. Si tarda, se
 * espera: tener dos almacenes a la vez y volcar uno en otro pierde datos.
 */
function openBackend(ownerKey: string): Promise<Backend> {
  const cached = backends.get(ownerKey);
  if (cached) return cached;
  const backend = new Promise<Backend>((resolve, reject) => {
    const unavailable = (err: unknown) => {
      if (withDisk.has(ownerKey)) reject(err);
      else resolve(memoryBackend(ownerKey));
    };
    try {
      // v2: mismas tablas. El cambio de número deja fuera a una pestaña con el código anterior, que
      // guardaría sin aplicar las retiradas.
      const open = indexedDB.open(`noa44-studio:${ownerKey}`, 2);
      open.onupgradeneeded = (e) => {
        if (e.oldVersion) return;
        open.result.createObjectStore(PROJECTS, { keyPath: "id" });
        open.result.createObjectStore(IMAGES);
        open.result.createObjectStore(META);
      };
      open.onsuccess = () => {
        const db = open.result;
        // iOS cierra la conexión al volver de segundo plano: la siguiente vez se reabre.
        db.onclose = () => backends.delete(ownerKey);
        db.onversionchange = () => {
          db.close();
          backends.delete(ownerKey);
        };
        withDisk.add(ownerKey);
        resolve(idbBackend(db, ownerKey));
      };
      open.onerror = () => unavailable(open.error);
    } catch (err) {
      unavailable(err);
    }
  });
  backends.set(ownerKey, backend);
  backend.catch(() => backends.delete(ownerKey));
  return backend;
}

/** Ejecuta sobre la conexión; si la conexión falló (no la cuota), la reabre y reintenta una vez. */
async function withBackend<T>(ownerKey: string, run: (b: Backend) => Promise<T>): Promise<T> {
  try {
    return await run(await openBackend(ownerKey));
  } catch (err) {
    if (!(err instanceof DOMException) || err.name === "QuotaExceededError") throw err;
    backends.delete(ownerKey);
    return run(await openBackend(ownerKey));
  }
}

export type SaveOutcome = "saved" | "conflict" | "failed";

/**
 * Guardados en curso por cuenta. Sobreviven a la página: si se sale del estudio a mitad de uno,
 * termina solo, y quien vuelve a entrar lo espera antes de leer.
 */
const writing = new Map<string, Set<Promise<unknown>>>();

async function settled(ownerKey: string) {
  const pending = writing.get(ownerKey);
  while (pending?.size) await Promise.all(pending);
}

/** Con la base bloqueada `open` puede no responder nunca. */
const STORAGE_TIMEOUT = 5000;
const inTime = <T,>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("El almacenamiento no responde.")), STORAGE_TIMEOUT)),
  ]);

/** Si la base existe pero no abrió, la memoria de respaldo no dice nada de lo guardado en disco. */
const speaksForDisk = (b: Backend) => b.persistent || typeof indexedDB === "undefined";

/** Proyectos que usan estas piezas de la galería. Falla si no se pudo comprobar. */
export function findAffectedProjects(ownerKey: string, sourceIds: string[]): Promise<AffectedProject[]> {
  return inTime(
    settled(ownerKey).then(() =>
      withBackend(ownerKey, async (b) => {
        if (!speaksForDisk(b)) {
          // Vacía no guarda nada de nadie: el próximo intento vuelve a probar el disco.
          if (!(await b.loadProjects()).projects.length) backends.delete(ownerKey);
          throw new Error("No se pudo abrir el almacenamiento.");
        }
        return b.findProjects(sourceIds);
      }),
    ),
  );
}

async function applyRetired(ownerKey: string): Promise<AffectedProject[]> {
  const pending = pendingRetired(ownerKey);
  if (!pending.size) return [];
  return withBackend(ownerKey, async (b) => {
    const changed = await b.retire(pending);
    if (!speaksForDisk(b)) throw new Error("No se pudo abrir el almacenamiento.");
    settleRetired(ownerKey, pending);
    return changed;
  });
}

/**
 * Limpia de los proyectos guardados lo anotado con `markRetiredPieces` y devuelve los que
 * cambiaron. Si falla, las marcas quedan y se reintenta al abrir el lienzo.
 */
export const cleanRetiredPieces = (ownerKey: string) => inTime(applyRetired(ownerKey));

/** Montar con `key={ownerKey}`: el estado no se comparte entre cuentas. */
export function useStudioData(ownerKey: string, onConflict: (originalId: string, copy: StudioProject) => void) {
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [ledger, setLedger] = useState<ChargeEvent[]>([]);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [storageError, setStorageError] = useState(false);
  /** Proyectos con piezas retiradas que siguen en el disco: no se muestran, pero falta limpiarlas. */
  const [uncleaned, setUncleaned] = useState<string[]>([]);
  /** La versión más reciente, al día en el acto y viva aunque la página ya no esté. */
  const projectsRef = useRef<StudioProject[]>([]);
  const readyRef = useRef(false);
  const dirtyRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  /** Cola de guardado por proyecto, y cuántos choques lleva (invalida lo ya encolado). */
  const queueRef = useRef(new Map<string, Promise<SaveOutcome>>());
  const clashesRef = useRef(new Map<string, number>());
  const seenRef = useRef<Seen>(new Map());
  const retiredRef = useRef<RetiredPieces>(new Map());
  const onConflictRef = useRef(onConflict);
  useEffect(() => {
    onConflictRef.current = onConflict;
  }, [onConflict]);

  /** Todo cambio pasa por aquí: la referencia nunca va por detrás del estado. */
  const mutate = useCallback((change: (prev: StudioProject[]) => StudioProject[]) => {
    const next = change(projectsRef.current);
    if (next === projectsRef.current) return;
    projectsRef.current = next;
    setProjects(next);
  }, []);

  /** Saca de la pantalla lo retirado. El disco lo limpia quien retira, o el próximo guardado. */
  const dropRetired = useCallback(
    (pieces: RetiredPieces) => {
      retiredRef.current = mergeRetired(retiredRef.current, pieces);
      mutate((prev) => {
        const next = prev.map((p) => retireGalleryPieces(p, retiredRef.current));
        return next.some((p, i) => p !== prev[i]) ? next : prev;
      });
    },
    [mutate],
  );

  // Antes que la carga: una retirada que llegue mientras se lee no se pierde.
  useEffect(() => {
    const prefix = retiredPrefix(ownerKey);
    const onRetire = (who: string, pieces: RetiredPieces) => {
      if (who === ownerKey) dropRetired(pieces);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key?.startsWith(prefix) && e.newValue)
        dropRetired(new Map([[decodeURIComponent(e.key.slice(prefix.length)), Number(e.newValue) || 0]]));
    };
    retireListeners.add(onRetire);
    window.addEventListener("storage", onStorage);
    return () => {
      retireListeners.delete(onRetire);
      window.removeEventListener("storage", onStorage);
    };
  }, [ownerKey, dropRetired]);

  const save = useCallback(
    function save(p: StudioProject): Promise<SaveOutcome> {
      const id = p.id;
      const clashes = clashesRef.current.get(id) ?? 0;

      const write = async (): Promise<SaveOutcome> => {
        // Instantánea anterior a un choque: lo más reciente ya se guardó como copia.
        if ((clashesRef.current.get(id) ?? 0) !== clashes) return "conflict";
        const latest = () => projectsRef.current.find((x) => x.id === id) ?? p;
        try {
          const clash = await withBackend(ownerKey, (b) => b.saveProject(p, seenRef.current, latest));
          failedRef.current.delete(id);
          setStorageError(failedRef.current.size > 0);
          if (!clash) return "saved";
          remember(seenRef.current, clash.disk);
          clashesRef.current.set(id, clashes + 1);
          dirtyRef.current.delete(id);
          // Lo último de esta pestaña (incluido lo tecleado mientras tanto) es la copia.
          const mine = latest();
          const copy = { ...mine, id: clash.copy.id, name: clash.copy.name, rev: clash.copy.rev };
          // La lectura del disco puede ser anterior a una retirada que ya se aplicó en pantalla.
          const disk = retireGalleryPieces(clash.disk, retiredRef.current);
          mutate((prev) => [...prev.map((x) => (x.id === id ? disk : x)), copy]);
          // Sin depender de la página: si cambió desde la transacción, se escribe ya.
          if (mine !== clash.source) void save(copy);
          onConflictRef.current(id, clash.copy);
          return "conflict";
        } catch {
          dirtyRef.current.add(id);
          failedRef.current.add(id);
          setStorageError(true);
          return "failed";
        }
      };

      const previous = queueRef.current.get(id) ?? Promise.resolve<SaveOutcome>("saved");
      const next = previous.then(write);
      queueRef.current.set(id, next);
      const pending = writing.get(ownerKey) ?? new Set<Promise<unknown>>();
      writing.set(ownerKey, pending.add(next));
      void next.then(() => {
        pending.delete(next);
        if (queueRef.current.get(id) === next) queueRef.current.delete(id);
      });
      return next;
    },
    [ownerKey, mutate],
  );

  const flush = useCallback(() => {
    if (!readyRef.current) return;
    const ids = [...dirtyRef.current];
    dirtyRef.current.clear();
    for (const id of ids) {
      const p = projectsRef.current.find((x) => x.id === id);
      if (p && p.zone !== "private") void save(p);
    }
  }, [save]);

  /** Guarda YA el estado que incluye los cambios recién pedidos (antes de un envío facturable). */
  const saveNow = useCallback(
    async (id: string): Promise<SaveOutcome> => {
      const p = projectsRef.current.find((x) => x.id === id);
      if (!p || p.zone === "private") return "failed";
      dirtyRef.current.delete(id);
      return save(p);
    },
    [save],
  );

  /** Relee el disco: trae lo de otras pestañas sin tocar lo que aquí está sin guardar. */
  const reload = useCallback(async () => {
    await settled(ownerKey);
    // Limpieza que quedó pendiente. Si vuelve a fallar, la lectura filtra igual y dice qué falta.
    await applyRetired(ownerKey).catch((err) => console.warn("[Studio] cleanup failed", err));
    const [persisted, { projects: loaded, retired, uncleaned: left }, events] = await withBackend(ownerKey, async (b) => [
      b.persistent,
      await b.loadProjects(),
      await b.loadLedger(),
    ] as const);
    setPersistent(persisted);
    setUncleaned(left);
    setLedger(events);
    const fresh = loaded.filter(
      (l) =>
        !dirtyRef.current.has(l.id) &&
        !queueRef.current.has(l.id) &&
        !(l.rev && seenRef.current.get(l.id)?.has(l.rev)),
    );
    for (const p of fresh) remember(seenRef.current, p);
    mutate((prev) => {
      const next = new Map(prev.map((p) => [p.id, p]));
      for (const p of fresh) next.set(p.id, p);
      return fresh.length ? [...next.values()] : prev;
    });
    // También sobre lo que ya estaba en pantalla o llegó mientras se leía.
    dropRetired(retired);
  }, [ownerKey, mutate, dropRetired]);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => alive && setSlow(true), SLOW_AFTER);
    Promise.resolve()
      .then(reload)
      .catch(() => alive && setStorageError(true))
      .finally(() => {
        if (!alive) return;
        readyRef.current = true;
        setReady(true);
      });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload]);

  useEffect(() => {
    if (!ready || !dirtyRef.current.size) return;
    const timer = setTimeout(flush, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [projects, ready, flush]);

  useEffect(() => {
    const onHide = () => flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
      else if (readyRef.current) reload().catch(() => setStorageError(true));
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [flush, reload]);

  const addProject = useCallback((p: StudioProject) => {
    dirtyRef.current.add(p.id);
    mutate((prev) => [...prev, p]);
  }, [mutate]);

  /** `touch: false` para cambios que no son "actividad" (borrador, selección, fijar). */
  const updateProject = useCallback(
    (id: string, change: (p: StudioProject) => StudioProject, { touch = true } = {}) => {
      dirtyRef.current.add(id);
      const now = Date.now();
      mutate((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p;
          const next = change(p);
          return next === p || !touch ? next : { ...next, updatedAt: now };
        }),
      );
    },
    [mutate],
  );

  /** Cierra una solicitud en el hilo que tenga su llave, esté donde esté (también en una copia). */
  const settleRequest = useCallback((requestId: string, change: (t: StudioThread) => StudioThread) => {
    const now = Date.now();
    mutate((prev) =>
      prev.map((p) => {
        if (!p.threads.some((t) => t.pending === requestId)) return p;
        dirtyRef.current.add(p.id);
        return { ...p, updatedAt: now, threads: p.threads.map((t) => (t.pending === requestId ? change(t) : t)) };
      }),
    );
  }, [mutate]);

  /** ¿Pasó a privada o se eliminó después del listado de donde salió? */
  const isRetired = useCallback(
    (sourceId: string, listedAt?: number) =>
      pieceRetired(mergeRetired(retiredRef.current, pendingRetired(ownerKey)), sourceId, listedAt),
    [ownerKey],
  );

  const purgePrivate = useCallback(() => {
    mutate((prev) => (prev.some((p) => p.zone === "private") ? prev.filter((p) => p.zone !== "private") : prev));
  }, [mutate]);

  const importEvents = useCallback(
    async (text: string, bytes: number) => {
      const merged = await withBackend(ownerKey, (b) => b.importLedger(text, bytes));
      setLedger(merged);
      return merged;
    },
    [ownerKey],
  );

  return {
    projects,
    ledger,
    ready,
    slow: slow && !ready,
    persistent,
    storageError,
    uncleaned,
    isRetired,
    addProject,
    settleRequest,
    updateProject,
    saveNow,
    purgePrivate,
    importEvents,
  };
}
