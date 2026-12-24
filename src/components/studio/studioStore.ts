import { useCallback, useEffect, useRef, useState } from "react";
import {
  importCharges,
  newId,
  type ChargeEvent,
  type StudioProject,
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
const OPEN_TIMEOUT = 4000;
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
  /** Recibe lo guardado en el respaldo de memoria, sin pisar lo de otra pestaña. */
  adopt?(p: StudioProject): Promise<void>;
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
    adopt: async (p) => {
      const tx = db.transaction([PROJECTS, IMAGES], "readwrite");
      const finished = done(tx);
      const read = tx.objectStore(PROJECTS).get(p.id) as IDBRequest<StudioProject | undefined>;
      // Conserva la marca que la página ya conoce para que el siguiente guardado no choque.
      read.onsuccess = () => put(tx, !read.result || read.result.rev === p.rev ? p : copyOf(p));
      await finished;
    },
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
/** UN respaldo por cuenta: lo guardado ahí no desaparece al cambiar de página. */
const fallbacks = new Map<string, Backend>();

function fallbackFor(ownerKey: string): Backend {
  let fallback = fallbacks.get(ownerKey);
  if (!fallback) fallbacks.set(ownerKey, (fallback = memoryBackend()));
  return fallback;
}

/** IndexedDB volvió: se le pasa lo que quedó en memoria. Si falla, el respaldo se conserva. */
async function drain(ownerKey: string, target: Backend): Promise<void> {
  const fallback = fallbacks.get(ownerKey);
  if (!fallback) return;
  for (const p of await fallback.loadProjects()) await target.adopt?.(p);
  const events = await fallback.loadLedger();
  if (events.length) {
    const text = JSON.stringify(events);
    await target.importLedger(text, text.length);
  }
  fallbacks.delete(ownerKey);
}

function openBackend(ownerKey: string): Promise<Backend> {
  let backend = backends.get(ownerKey);
  if (!backend) {
    backend = new Promise<Backend>((resolve) => {
      let settled = false;
      const finish = (b: Backend) => {
        if (settled) return;
        settled = true;
        resolve(b);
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
          if (settled) return db.close();
          // iOS cierra la conexión al volver de segundo plano: la siguiente vez se reabre.
          db.onclose = () => backends.delete(ownerKey);
          db.onversionchange = () => {
            db.close();
            backends.delete(ownerKey);
          };
          const backend = idbBackend(db);
          drain(ownerKey, backend).then(
            () => finish(backend),
            () => finish(backend),
          );
        };
        open.onerror = () => finish(fallbackFor(ownerKey));
        // Base trabada: no dejar la página cargando, y NO recordar este respaldo (se reintenta).
        setTimeout(() => {
          if (settled) return;
          backends.delete(ownerKey);
          finish(fallbackFor(ownerKey));
        }, OPEN_TIMEOUT);
      } catch {
        finish(fallbackFor(ownerKey));
      }
    });
    backends.set(ownerKey, backend);
  }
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
  const [persistent, setPersistent] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const projectsRef = useRef<StudioProject[]>([]);
  const readyRef = useRef(false);
  const dirtyRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  const seenRef = useRef<Seen>(new Map());
  const onConflictRef = useRef(onConflict);
  useEffect(() => {
    onConflictRef.current = onConflict;
  }, [onConflict]);

  const save = useCallback(
    async (p: StudioProject): Promise<SaveOutcome> => {
      const id = p.id;
      try {
        const clash = await withBackend(ownerKey, (b) => b.saveProject(p, seenRef.current));
        failedRef.current.delete(id);
        setStorageError(failedRef.current.size > 0);
        if (!clash) return "saved";
        remember(seenRef.current, clash.disk);
        // Lo que se haya tecleado desde el guardado también va a la copia.
        const current = projectsRef.current.find((x) => x.id === id) ?? p;
        const copy = { ...current, id: clash.copy.id, name: clash.copy.name, rev: clash.copy.rev };
        dirtyRef.current.delete(id);
        dirtyRef.current.add(copy.id);
        setProjects((prev) => [...prev.map((x) => (x.id === id ? clash.disk : x)), copy]);
        onConflictRef.current(id, copy);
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
      (l) => !dirtyRef.current.has(l.id) && !(l.rev && seenRef.current.get(l.id)?.has(l.rev)),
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
    persistent,
    storageError,
    addProject,
    updateProject,
    saveNow,
    purgePrivate,
    importEvents,
  };
}
