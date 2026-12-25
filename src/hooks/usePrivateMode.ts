import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  fetchPrivateStatus,
  getAuthToken,
  setPrivatePin as apiSetPin,
  verifyPrivatePin,
} from "@/lib/api";
import {
  privateVault,
  VaultError,
  type MoveToPrivateItem,
  type MoveToPrivateOptions,
  type MoveToPrivateResult,
  type VaultErrorCode,
} from "@/lib/noaPrivateVault";
import { parseHash } from "@/lib/routing";

const SESSION_KEY = "noa.private-unlocked";
const PREFS_KEY = "noa.private-prefs";
const SYNC_EVENT = "noa:private-mode-changed";
const IDLE_LOCK_MS = 15 * 60_000;
const WATCH_MS = 1_000;

/**
 * Sesión privada: dos candados que se cierran juntos.
 *
 *   - Servidor: PIN de 4 dígitos (bcrypt en koai-api) → `isUnlocked`.
 *   - Bóveda local (`noa-private-44`): PIN propio de 6 a 12 dígitos → `vaultReady`.
 *     Son PIN distintos a propósito: de la clave local depende el cifrado y 4 dígitos no
 *     protegerían nada; además el PIN del servidor puede cambiar sin recifrar la bóveda.
 *
 * Se cierran con `lock()`, al cerrar sesión o cambiar de cuenta, a los 15 minutos sin
 * actividad y al ocultar la pestaña o pasar la app al fondo (esto último se apaga con
 * `setLockOnHidden(false)`) y al recargar. useAuth no avisa cuando se cierra sesión, así que
 * la sesión privada queda atada al token con el que se abrió: si ya no es el mismo, se cierra.
 */

// ---------------------------------------------------------------- Preferencias

interface PrivatePrefs {
  /** Muestra u oculta el acceso a la bóveda local. Apagarlo nunca borra datos. */
  vaultEnabled: boolean;
  lockOnHidden: boolean;
}

function loadPrefs(): PrivatePrefs {
  let stored: Partial<PrivatePrefs> | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<PrivatePrefs> | null;
  } catch {
    // Valor ilegible: rigen los valores por defecto.
  }
  return {
    vaultEnabled: stored?.vaultEnabled === true,
    lockOnHidden: stored?.lockOnHidden !== false,
  };
}

let prefs = loadPrefs();
const prefsListeners = new Set<() => void>();

function updatePrefs(change: Partial<PrivatePrefs>): void {
  prefs = { ...prefs, ...change };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Rige hasta recargar.
  }
  for (const listener of [...prefsListeners]) listener();
}

function subscribePrefs(listener: () => void): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

/** Desactivar la vista privada solo bloquea y oculta: los archivos y el PIN se conservan. */
function setVaultEnabled(vaultEnabled: boolean): void {
  if (!vaultEnabled) lockPrivateSession();
  updatePrefs({ vaultEnabled });
}

function setLockOnHidden(lockOnHidden: boolean): void {
  updatePrefs({ lockOnHidden });
}

// ---------------------------------------------------------------- Sesión

/** Token con el que se abrió la sesión privada. Solo en memoria. */
let owner: string | null = null;

function ownerMatches(): boolean {
  return owner !== null && getAuthToken() === owner;
}

function hasFlag(): boolean {
  return sessionStorage.getItem(SESSION_KEY) === "true";
}

function isServerUnlocked(): boolean {
  return hasFlag() && ownerMatches();
}

/** Aperturas de la bóveda en curso: mientras haya una, `owner` no se suelta. */
let opening = 0;
let idleMs = 0;
let lastCheck = { wall: Date.now(), mono: performance.now() };
let lockCount = 0;
let watchTimer: ReturnType<typeof setInterval> | null = null;

function markActivity(): void {
  idleMs = 0;
  lastCheck = { wall: Date.now(), mono: performance.now() };
}

/**
 * Suma el tiempo desde la última revisión con el reloj que más avanzó: el de pared se puede
 * atrasar a mano y el monotónico puede detenerse al suspender el equipo.
 */
function idleTooLong(): boolean {
  const now = { wall: Date.now(), mono: performance.now() };
  idleMs += Math.max(0, now.wall - lastCheck.wall, now.mono - lastCheck.mono);
  lastCheck = now;
  return idleMs >= IDLE_LOCK_MS;
}

function stopWatch(): void {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = null;
}

function inGallery(): boolean {
  return parseHash(window.location.hash).kind === "galeria";
}

function broadcast(unlocked: boolean): void {
  window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { unlocked } }));
}

/**
 * Cierra los dos candados y descarta la clave. `closeViewer` es false cuando la app se está
 * desmontando: el visor ya se cierra solo y un segundo «atrás» sacaría de la página.
 */
function closeSession(closeViewer: boolean): void {
  const wasOpen = hasFlag() || privateVault.getSnapshot().ready;
  lockCount += 1;
  stopWatch();
  sessionStorage.removeItem(SESSION_KEY);
  owner = null;
  privateVault.lock();
  broadcast(false);
  // GalleryPage vuelve a «Todas», pero su visor guarda la imagen abierta: sin esto, la
  // foto privada seguiría en pantalla después de bloquear. Se cierra por su propio Escape.
  // Solo con un visor abierto (`noaModal`, ver useModalBack): si no, Escape borraría la
  // selección.
  const viewerOpen = inGallery() && window.history.state?.noaModal === true;
  if (closeViewer && wasOpen && viewerOpen) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  }
}

/** Bloquea ya. */
export function lockPrivateSession(): void {
  closeSession(true);
}

/** Avisa cada vez que la sesión privada se cierra, para soltar lo que se tenga en memoria. */
export function onPrivateLock(listener: () => void): () => void {
  const handler = (event: Event) => {
    if (!(event as CustomEvent<{ unlocked: boolean }>).detail.unlocked) listener();
  };
  window.addEventListener(SYNC_EVENT, handler);
  return () => window.removeEventListener(SYNC_EVENT, handler);
}

/** Cierra la sesión privada si ya no corresponde: otra cuenta, sin cuenta o sin actividad. */
function enforceSession(closeViewer = true): void {
  // Con `owner` y sin nada abierto hay un PIN en curso: también se cancela.
  if (!hasFlag() && !privateVault.getSnapshot().ready && owner === null) {
    stopWatch();
    return;
  }
  if (!ownerMatches() || idleTooLong()) closeSession(closeViewer);
}

function bindOwner(token: string): void {
  owner = token;
  markActivity();
  watchTimer ??= setInterval(() => enforceSession(), WATCH_MS);
}

if (typeof window !== "undefined") {
  const onActivity = () => {
    // Un equipo que despierta puede recibir el toque antes que el temporizador.
    if (idleTooLong()) enforceSession();
    markActivity();
  };
  for (const type of ["pointerdown", "keydown", "wheel", "touchmove"]) {
    window.addEventListener(type, onActivity, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && prefs.lockOnHidden) lockPrivateSession();
    else enforceSession();
  });
  window.addEventListener("noa:unauthorized", () => closeSession(false));
  window.addEventListener("storage", (event) => {
    if (event.key === PREFS_KEY) {
      const wasEnabled = prefs.vaultEnabled;
      prefs = loadPrefs();
      if (wasEnabled && !prefs.vaultEnabled) lockPrivateSession();
      for (const listener of [...prefsListeners]) listener();
    }
    enforceSession();
  });

  // Una marca que sobrevivió a recargar no abre nada: este módulo carga con la galería o
  // Configuración y nadie vigiló la cuenta ni la inactividad mientras tanto.
  closeSession(false);
  // Recargar con el visor abierto deja su marca en el historial, pero ya no hay visor.
  if (inGallery() && window.history.state?.noaModal) {
    window.history.replaceState({ ...window.history.state, noaModal: false }, "");
  }
}

async function unlock(pin: string): Promise<boolean> {
  const token = getAuthToken();
  const startedAt = lockCount;
  const ok = await verifyPrivatePin(pin);
  if (!ok) return false;
  // La respuesta pudo llegar después de cerrar sesión, cambiar de cuenta o bloquear.
  if (!token || getAuthToken() !== token || lockCount !== startedAt) {
    throw new VaultError("cancelled");
  }
  bindOwner(token);
  sessionStorage.setItem(SESSION_KEY, "true");
  broadcast(true);
  return true;
}

async function openVault(open: (pin: string) => Promise<void>, pin: string): Promise<void> {
  enforceSession();
  const token = getAuthToken();
  if (!token) throw new VaultError("locked");
  const startedAt = lockCount;
  // Antes de abrir: la bóveda nunca está abierta sin dueño, ni por un instante.
  bindOwner(token);
  opening += 1;
  try {
    await open(pin);
  } finally {
    opening -= 1;
    if (!opening && !hasFlag() && !privateVault.getSnapshot().ready) owner = null;
  }
  if (getAuthToken() !== token || lockCount !== startedAt) {
    lockPrivateSession();
    throw new VaultError("cancelled");
  }
  bindOwner(token);
  updatePrefs({ vaultEnabled: true });
}

/** Crea la bóveda local (primera vez). PIN de 6 a 12 dígitos; no se puede recuperar. */
const createVault = (pin: string): Promise<void> => openVault(privateVault.create, pin);
const unlockVault = (pin: string): Promise<void> => openVault(privateVault.unlock, pin);

async function moveToPrivate(
  items: MoveToPrivateItem[],
  options?: MoveToPrivateOptions,
): Promise<MoveToPrivateResult> {
  enforceSession();
  return privateVault.moveToPrivate(items, options);
}

/** `acknowledged` = la persona confirmó que archivo y nombre quedan visibles sin PIN. */
async function moveToGeneral(
  ids: string[],
  confirmation: { acknowledged: boolean },
): Promise<{ ids: string[] }> {
  enforceSession();
  return privateVault.moveToGeneral(ids, confirmation);
}

// ---------------------------------------------------------------- Hooks

function subscribeSession(listener: () => void): () => void {
  window.addEventListener(SYNC_EVENT, listener);
  return () => window.removeEventListener(SYNC_EVENT, listener);
}

const getPrefs = () => prefs;

export interface UsePrivateVaultReturn {
  /** null mientras se consulta; false = falta crear el PIN local. */
  vaultExists: boolean | null;
  vaultReady: boolean;
  /** Mensaje para mostrar. `vaultErrorCode` sirve para decidir. */
  vaultError: string | null;
  vaultErrorCode: VaultErrorCode | null;
  /** Epoch ms hasta el que no se admite otro PIN. Puede ser un momento ya pasado. */
  lockoutUntil: number | null;
  vaultEnabled: boolean;
  setVaultEnabled: (enabled: boolean) => void;
  lockOnHidden: boolean;
  setLockOnHidden: (enabled: boolean) => void;
  createVault: (pin: string) => Promise<void>;
  unlockVault: (pin: string) => Promise<void>;
  moveToPrivate: typeof moveToPrivate;
  moveToGeneral: typeof moveToGeneral;
}

/** Bóveda local sola, sin consultar el servidor. */
export function usePrivateVault(): UsePrivateVaultReturn {
  const vault = useSyncExternalStore(
    privateVault.subscribe,
    privateVault.getSnapshot,
    privateVault.getSnapshot,
  );
  const { vaultEnabled, lockOnHidden } = useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);

  useEffect(() => {
    // El error queda en `vaultError`.
    privateVault.refresh().catch(() => {});
    // Cerrar sesión desmonta la app: al salir se comprueba sin esperar al temporizador.
    return () => enforceSession(false);
  }, []);

  return {
    vaultExists: vault.exists,
    // Al leer y no solo por el temporizador: con otra cuenta ya no está abierta.
    vaultReady: vault.ready && ownerMatches(),
    vaultError: vault.error?.message ?? null,
    vaultErrorCode: vault.error?.code ?? null,
    lockoutUntil: vault.lockoutUntil,
    vaultEnabled,
    setVaultEnabled,
    lockOnHidden,
    setLockOnHidden,
    createVault,
    unlockVault,
    moveToPrivate,
    moveToGeneral,
  };
}

/**
 * Galería privada del servidor + bóveda local.
 *
 * - hasPin: PIN configurado en el servidor
 * - isUnlocked: sesión del servidor desbloqueada en esta pestaña
 * - unlock(pin): verifica el PIN del servidor y desbloquea
 * - lock(): bloquea las dos cosas
 * - setPin(pin, oldPin?): configura o cambia el PIN del servidor
 */
export function usePrivateMode() {
  const vault = usePrivateVault();
  const isUnlocked = useSyncExternalStore(subscribeSession, isServerUnlocked, isServerUnlocked);
  const [hasPin, setHasPin] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await fetchPrivateStatus();
      setHasPin(status.has_pin);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    fetchPrivateStatus()
      .then((status) => setHasPin(status.has_pin))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const setPin = useCallback(async (pin: string, oldPin?: string) => {
    await apiSetPin(pin, oldPin);
    setHasPin(true);
  }, []);

  return {
    ...vault,
    hasPin,
    isUnlocked,
    loading,
    unlock,
    lock: lockPrivateSession,
    setPin,
    refreshStatus,
  };
}
