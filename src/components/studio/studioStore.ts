import { useCallback, useEffect, useRef, useState } from "react";
import {
  importCharges,
  type ChargeEvent,
  type StudioProject,
} from "@/lib/noa44StudioTypes";

/**
 * Persistencia local DEFENSIVA del estudio (IndexedDB, con memoria de sesión de respaldo).
 *
 * Regla de privacidad: los proyectos `zone: "private"` NUNCA se escriben a disco ni a la
 * memoria compartida del módulo. Viven solo en el estado de la página y se descartan al
 * salir o al bloquear el modo privado.
 */

const PROJECTS = "projects";
const META = "meta";
const LEDGER_KEY = "ledger";
const SAVE_DELAY = 400;

interface Backend {
  persistent: boolean;
  loadProjects(): Promise<StudioProject[]>;
  saveProject(p: StudioProject): Promise<void>;
  loadLedger(): Promise<ChargeEvent[]>;
  importLedger(text: string, bytes: number): Promise<ChargeEvent[]>;
}

function memoryBackend(): Backend {
  const projects = new Map<string, StudioProject>();
  let ledger: ChargeEvent[] = [];
  return {
    persistent: false,
    loadProjects: async () => [...projects.values()],
    saveProject: async (p) => {
      projects.set(p.id, p);
    },
    loadLedger: async () => ledger,
    importLedger: async (text, bytes) => (ledger = importCharges(ledger, text, bytes)),
  };
}

function idbBackend(db: IDBDatabase): Backend {
  const done = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("No se pudo guardar."));
      tx.onerror = () => reject(tx.error ?? new Error("No se pudo guardar."));
    });
  const request = <T,>(req: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  return {
    persistent: true,
    loadProjects: () =>
      request(db.transaction(PROJECTS).objectStore(PROJECTS).getAll() as IDBRequest<StudioProject[]>),
    saveProject: async (p) => {
      const tx = db.transaction(PROJECTS, "readwrite");
      const finished = done(tx);
      tx.objectStore(PROJECTS).put(p);
      await finished;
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
          open.result.createObjectStore(META);
        };
        open.onsuccess = () => {
          if (settled) open.result.close();
          else finish(idbBackend(open.result));
        };
        open.onerror = () => finish(memoryBackend());
        // Safari privado / base trabada: no dejar la página cargando para siempre.
        setTimeout(() => finish(memoryBackend()), 4000);
      } catch {
        finish(memoryBackend());
      }
    });
    backends.set(ownerKey, backend);
  }
  return backend;
}

export function useStudioData(ownerKey: string) {
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [ledger, setLedger] = useState<ChargeEvent[]>([]);
  const [ready, setReady] = useState(false);
  const [persistent, setPersistent] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const backendRef = useRef<Backend | null>(null);
  const projectsRef = useRef<StudioProject[]>([]);
  const dirtyRef = useRef(new Set<string>());

  const flush = useCallback(() => {
    const backend = backendRef.current;
    if (!backend) return;
    const ids = [...dirtyRef.current];
    dirtyRef.current.clear();
    for (const id of ids) {
      const p = projectsRef.current.find((x) => x.id === id);
      if (!p || p.zone === "private") continue;
      backend.saveProject(p).then(
        () => setStorageError(false),
        () => {
          dirtyRef.current.add(id);
          setStorageError(true);
        },
      );
    }
  }, []);

  useEffect(() => {
    let alive = true;
    openBackend(ownerKey).then(async (backend) => {
      let loaded: StudioProject[] = [];
      let events: ChargeEvent[] = [];
      try {
        [loaded, events] = await Promise.all([backend.loadProjects(), backend.loadLedger()]);
      } catch {
        if (alive) setStorageError(true);
      }
      if (!alive) return;
      backendRef.current = backend;
      setPersistent(backend.persistent);
      setProjects((prev) => [...loaded.filter((l) => !prev.some((p) => p.id === l.id)), ...prev]);
      setLedger(events);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [ownerKey]);

  useEffect(() => {
    projectsRef.current = projects;
    if (!dirtyRef.current.size) return;
    const timer = setTimeout(flush, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [projects, flush]);

  useEffect(() => {
    const onHide = () => flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [flush]);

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

  const importEvents = useCallback(async (text: string, bytes: number) => {
    const backend = backendRef.current;
    if (!backend) throw new Error("El almacenamiento todavía no está listo.");
    const merged = await backend.importLedger(text, bytes);
    setLedger(merged);
    return merged;
  }, []);

  return { projects, ledger, ready, persistent, storageError, addProject, updateProject, purgePrivate, importEvents };
}
