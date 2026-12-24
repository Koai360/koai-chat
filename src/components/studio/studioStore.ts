import { useCallback, useEffect, useRef, useState } from "react";
import {
  importCharges,
  newId,
  type ChargeEvent,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";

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
 */

const PROJECTS = "projects";
const IMAGES = "images";
const META = "meta";
const LEDGER_KEY = "ledger";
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
}

interface Backend {
  persistent: boolean;
  loadProjects(): Promise<StudioProject[]>;
  saveProject(p: StudioProject, seen: Seen): Promise<SaveResult | null>;
  loadLedger(): Promise<ChargeEvent[]>;
  importLedger(text: string, bytes: number): Promise<ChargeEvent[]>;
}

const copyOf = (p: StudioProject): StudioProject => ({
  ...p,
  id: newId("p"),
  name: `${p.name.slice(0, 70)} (copia)`,
  rev: newId("r"),
});

/** Sin IndexedDB: vive lo que viva la pestaña (se conserva al cambiar de página). */
function memoryBackend(): Backend {
  const projects = new Map<string, StudioProject>();
  let ledger: ChargeEvent[] = [];
  return {
    persistent: false,
    loadProjects: async () => [...projects.values()],
    saveProject: async (p) => {
      projects.set(p.id, p);
      return null;
    },
    loadLedger: async () => ledger,
    importLedger: async (text, bytes) => (ledger = importCharges(ledger, text, bytes)),
  };
}

function idbBackend(db: IDBDatabase): Backend {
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
      const tx = db.transaction([PROJECTS, IMAGES], "readwrite");
      const finished = done(tx);
      const images = new Map<string, string>();
      let records: StudioProject[] = [];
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
      return records.map((p) => hydrate(images, p));
    },
    saveProject: async (p, seen) => {
      const tx = db.transaction([PROJECTS, IMAGES], "readwrite");
      const finished = done(tx);
      let clash: { disk: StudioProject; copy: StudioProject } | null = null;
      const read = tx.objectStore(PROJECTS).get(p.id) as IDBRequest<StudioProject | undefined>;
      read.onsuccess = () => {
        const disk = read.result;
        if (disk?.rev && !seen.get(p.id)?.has(disk.rev)) {
          const copy = copyOf(p);
          remember(seen, copy);
          put(tx, copy);
          clash = { disk, copy };
          return;
        }
        const next = { ...p, rev: newId("r") };
        remember(seen, next);
        put(tx, next);
      };
      await finished;
      // TypeScript no ve la asignación dentro del callback.
      const found = clash as { disk: StudioProject; copy: StudioProject } | null;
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
      return { disk: hydrate(images, found.disk), copy: found.copy };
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
      else resolve(memoryBackend());
    };
    try {
      const open = indexedDB.open(`noa44-studio:${ownerKey}`, 1);
      open.onupgradeneeded = () => {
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
        resolve(idbBackend(db));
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

/** Montar con `key={ownerKey}`: el estado no se comparte entre cuentas. */
export type SaveOutcome = "saved" | "conflict" | "failed";

export function useStudioData(ownerKey: string, onConflict: (originalId: string, copy: StudioProject) => void) {
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [ledger, setLedger] = useState<ChargeEvent[]>([]);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const projectsRef = useRef<StudioProject[]>([]);
  const readyRef = useRef(false);
  const dirtyRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  /** Cola de guardado por proyecto, y cuántos choques lleva (invalida lo ya encolado). */
  const queueRef = useRef(new Map<string, Promise<SaveOutcome>>());
  const clashesRef = useRef(new Map<string, number>());
  const seenRef = useRef<Seen>(new Map());
  const onConflictRef = useRef(onConflict);
  useEffect(() => {
    onConflictRef.current = onConflict;
  }, [onConflict]);

  const write = useCallback(
    async (p: StudioProject, clashes: number): Promise<SaveOutcome> => {
      const id = p.id;
      // Instantánea anterior a un choque: escribirla pisaría la versión de la otra pestaña.
      if ((clashesRef.current.get(id) ?? 0) !== clashes) return "conflict";
      try {
        const clash = await withBackend(ownerKey, (b) => b.saveProject(p, seenRef.current));
        failedRef.current.delete(id);
        setStorageError(failedRef.current.size > 0);
        if (!clash) return "saved";
        remember(seenRef.current, clash.disk);
        clashesRef.current.set(id, clashes + 1);
        dirtyRef.current.delete(id);
        dirtyRef.current.add(clash.copy.id);
        setProjects((prev) => {
          // Lo último de esta pestaña (incluido lo tecleado desde el guardado) va a la copia.
          const mine = prev.find((x) => x.id === id) ?? p;
          const copy = { ...mine, id: clash.copy.id, name: clash.copy.name, rev: clash.copy.rev };
          return [...prev.map((x) => (x.id === id ? clash.disk : x)), copy];
        });
        onConflictRef.current(id, clash.copy);
        return "conflict";
      } catch {
        dirtyRef.current.add(id);
        failedRef.current.add(id);
        setStorageError(true);
        return "failed";
      }
    },
    [ownerKey],
  );

  const save = useCallback(
    (p: StudioProject): Promise<SaveOutcome> => {
      const clashes = clashesRef.current.get(p.id) ?? 0;
      const previous = queueRef.current.get(p.id) ?? Promise.resolve<SaveOutcome>("saved");
      const next = previous.then(() => write(p, clashes));
      queueRef.current.set(p.id, next);
      void next.then(() => {
        if (queueRef.current.get(p.id) === next) queueRef.current.delete(p.id);
      });
      return next;
    },
    [write],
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
      const latest = await new Promise<StudioProject[]>((resolve) =>
        setProjects((prev) => {
          resolve(prev);
          return prev;
        }),
      );
      projectsRef.current = latest;
      const p = latest.find((x) => x.id === id);
      if (!p || p.zone === "private") return "failed";
      dirtyRef.current.delete(id);
      return save(p);
    },
    [save],
  );

  /** Relee el disco: trae lo de otras pestañas sin tocar lo que aquí está sin guardar. */
  const reload = useCallback(async () => {
    const [persisted, loaded, events] = await withBackend(ownerKey, async (b) => [
      b.persistent,
      await b.loadProjects(),
      await b.loadLedger(),
    ] as const);
    setPersistent(persisted);
    setLedger(events);
    const fresh = loaded.filter(
      (l) =>
        !dirtyRef.current.has(l.id) &&
        !queueRef.current.has(l.id) &&
        !(l.rev && seenRef.current.get(l.id)?.has(l.rev)),
    );
    for (const p of fresh) remember(seenRef.current, p);
    setProjects((prev) => {
      const next = new Map(prev.map((p) => [p.id, p]));
      for (const p of fresh) next.set(p.id, p);
      return fresh.length ? [...next.values()] : prev;
    });
  }, [ownerKey]);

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
    projectsRef.current = projects;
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
    setProjects((prev) => [...prev, p]);
  }, []);

  /** `touch: false` para cambios que no son "actividad" (borrador, selección, fijar). */
  const updateProject = useCallback(
    (id: string, change: (p: StudioProject) => StudioProject, { touch = true } = {}) => {
      dirtyRef.current.add(id);
      const now = Date.now();
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p;
          const next = change(p);
          return next === p || !touch ? next : { ...next, updatedAt: now };
        }),
      );
    },
    [],
  );

  /** Cierra una solicitud en el hilo que tenga su llave, esté donde esté (también en una copia). */
  const settleRequest = useCallback((requestId: string, change: (t: StudioThread) => StudioThread) => {
    const now = Date.now();
    setProjects((prev) =>
      prev.map((p) => {
        if (!p.threads.some((t) => t.pending === requestId)) return p;
        dirtyRef.current.add(p.id);
        return { ...p, updatedAt: now, threads: p.threads.map((t) => (t.pending === requestId ? change(t) : t)) };
      }),
    );
  }, []);

  const purgePrivate = useCallback(() => {
    setProjects((prev) => (prev.some((p) => p.zone === "private") ? prev.filter((p) => p.zone !== "private") : prev));
  }, []);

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
    addProject,
    settleRequest,
    updateProject,
    saveNow,
    purgePrivate,
    importEvents,
  };
}
