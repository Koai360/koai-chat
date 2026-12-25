import { useMemo, useSyncExternalStore } from "react";

/**
 * chatProjects — carpetas y chats fijados de la barra lateral (NOA 4.4).
 *
 * Es organización PERSONAL de este navegador: se guarda en localStorage por `user.id` y no toca
 * las conversaciones del servidor. Borrar una carpeta suelta sus chats, nunca los borra.
 *
 * Cada cambio relee lo guardado antes de escribir (otra pestaña pudo cambiarlo) y avisa a las
 * demás vistas. Si el navegador no deja guardar, la organización vive en memoria hasta recargar.
 */
export interface ChatProject {
  id: string;
  name: string;
}

export interface ChatOrganization {
  projects: ChatProject[];
  /** conversación → carpeta */
  assigned: Record<string, string>;
  /** Fijados, el más reciente primero. */
  pinned: string[];
}

export const PROJECT_NAME_MAX = 50;

const EMPTY: ChatOrganization = { projects: [], assigned: {}, pinned: [] };
const keyFor = (userId: string) => `noa.chat.organization:${userId}`;

const cache = new Map<string, { raw: string | null; value: ChatOrganization }>();
/** Cuentas cuyo último guardado falló: manda la memoria, no lo que quedó en disco. */
const memoryOnly = new Set<string>();
const listeners = new Set<() => void>();

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Lo guardado puede venir de otra versión o estar a medias: se queda sólo lo que es válido. */
function parse(raw: string | null): ChatOrganization {
  if (!raw) return EMPTY;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return EMPTY;
    const projects = (Array.isArray(data.projects) ? data.projects : []).filter(
      (p): p is ChatProject => isRecord(p) && typeof p.id === "string" && typeof p.name === "string",
    );
    const ids = new Set(projects.map((p) => p.id));
    const assigned: Record<string, string> = {};
    if (isRecord(data.assigned)) {
      for (const [chat, project] of Object.entries(data.assigned)) {
        if (typeof project === "string" && ids.has(project)) assigned[chat] = project;
      }
    }
    const pinned = (Array.isArray(data.pinned) ? data.pinned : []).filter((v): v is string => typeof v === "string");
    return { projects: projects.map(({ id, name }) => ({ id, name })), assigned, pinned: [...new Set(pinned)] };
  } catch {
    return EMPTY;
  }
}

function read(userId: string): ChatOrganization {
  const cached = cache.get(userId);
  if (cached && memoryOnly.has(userId)) return cached.value;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(keyFor(userId));
  } catch {
    return cached?.value ?? EMPTY;
  }
  if (cached && cached.raw === raw) return cached.value;
  const value = parse(raw);
  cache.set(userId, { raw, value });
  return value;
}

function write(userId: string, value: ChatOrganization): void {
  const raw = JSON.stringify(value);
  try {
    localStorage.setItem(keyFor(userId), raw);
    memoryOnly.delete(userId);
  } catch {
    memoryOnly.add(userId);
  }
  cache.set(userId, { raw, value });
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Compara nombres como los lee una persona: sin mayúsculas, acentos ni espacios de más. */
const normalize = (name: string) =>
  name.trim().replace(/\s+/g, " ").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const newId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

type NameCheck = { ok: true; name: string } | { ok: false; error: string };

function checkName(org: ChatOrganization, raw: string, exceptId?: string): NameCheck {
  const name = raw.trim().replace(/\s+/g, " ").slice(0, PROJECT_NAME_MAX).trim();
  if (!name) return { ok: false, error: "Escribe un nombre para el proyecto." };
  if (org.projects.some((p) => p.id !== exceptId && normalize(p.name) === normalize(name))) {
    return { ok: false, error: `Ya existe un proyecto llamado «${name}».` };
  }
  return { ok: true, name };
}

export interface ChatOrganizationActions {
  /** Crea la carpeta y, si se indica, mete ese chat dentro. Devuelve el error a mostrar o null. */
  createProject: (name: string, chatId?: string) => string | null;
  renameProject: (id: string, name: string) => string | null;
  deleteProject: (id: string) => void;
  /** `null` saca el chat de su carpeta. */
  moveChat: (chatId: string, projectId: string | null) => void;
  togglePin: (chatId: string) => void;
  /** El chat ya no existe: se olvida su carpeta y su fijado. */
  forgetChat: (chatId: string) => void;
}

function actionsFor(userId: string): ChatOrganizationActions {
  const without = (map: Record<string, string>, chatId: string) => {
    const next = { ...map };
    delete next[chatId];
    return next;
  };
  return {
    createProject: (raw, chatId) => {
      const org = read(userId);
      const check = checkName(org, raw);
      if (!check.ok) return check.error;
      const project = { id: newId(), name: check.name };
      write(userId, {
        ...org,
        projects: [...org.projects, project],
        assigned: chatId ? { ...org.assigned, [chatId]: project.id } : org.assigned,
      });
      return null;
    },
    renameProject: (id, raw) => {
      const org = read(userId);
      const check = checkName(org, raw, id);
      if (!check.ok) return check.error;
      write(userId, { ...org, projects: org.projects.map((p) => (p.id === id ? { ...p, name: check.name } : p)) });
      return null;
    },
    deleteProject: (id) => {
      const org = read(userId);
      write(userId, {
        ...org,
        projects: org.projects.filter((p) => p.id !== id),
        assigned: Object.fromEntries(Object.entries(org.assigned).filter(([, project]) => project !== id)),
      });
    },
    moveChat: (chatId, projectId) => {
      const org = read(userId);
      const assigned = without(org.assigned, chatId);
      // La carpeta pudo borrarse en otra pestaña mientras el menú estaba abierto.
      if (projectId && org.projects.some((p) => p.id === projectId)) assigned[chatId] = projectId;
      write(userId, { ...org, assigned });
    },
    togglePin: (chatId) => {
      const org = read(userId);
      const pinned = org.pinned.includes(chatId)
        ? org.pinned.filter((id) => id !== chatId)
        : [chatId, ...org.pinned];
      write(userId, { ...org, pinned });
    },
    forgetChat: (chatId) => {
      const org = read(userId);
      if (!org.pinned.includes(chatId) && !(chatId in org.assigned)) return;
      write(userId, {
        ...org,
        assigned: without(org.assigned, chatId),
        pinned: org.pinned.filter((id) => id !== chatId),
      });
    },
  };
}

export function useChatOrganization(userId: string): ChatOrganization & { actions: ChatOrganizationActions } {
  const org = useSyncExternalStore(subscribe, () => read(userId));
  const actions = useMemo(() => actionsFor(userId), [userId]);
  return { ...org, actions };
}
