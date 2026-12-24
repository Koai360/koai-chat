import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  createConversation,
  deleteConversation as apiDeleteConversation,
  getMessages,
  listConversations,
  streamMessage,
  type StreamEvent,
} from "@/lib/api";
import type { ChatAttachment, ChatMessage, Conversation, SendCard, SendMessagePayload, ThinkingLevel } from "@/types/api";
import { MODEL_MODES, resolveNoaModel, resolveThinkingLevel, type ModelMode } from "@/lib/autoThinking";
import {
  loadImageEngine,
  resolveImageEngine,
  saveImageEngine,
  type ImageEngine,
} from "@/lib/imageEngine";

/**
 * useChat — state machine principal del chat con Noa.
 *
 * Maneja:
 *   - Carga inicial de conversaciones
 *   - Selección de conversación activa + load mensajes
 *   - Envío de mensajes con streaming SSE
 *   - Optimistic update del mensaje user + streaming del assistant
 *   - Stop generation con AbortController
 *   - Hint mientras Noa "piensa" (consultando, escribiendo, etc.)
 */
export interface UseChatReturn {
  conversations: Conversation[];
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  messages: ChatMessage[];
  loading: boolean;
  loadingHint: string | null;
  /** S158-b: getMessages falló — la UI muestra banner con Reintentar */
  loadError: boolean;
  retryLoad: () => void;
  streamingText: string;
  modelMode: ModelMode;
  setModelMode: (mode: ModelMode) => void;
  /** S228 — motor de generación de imágenes elegido desde el ChatInput */
  imageEngine: ImageEngine;
  setImageEngine: (engine: ImageEngine) => void;
  /** Retorna false si el envío NO fue aceptado (ej. falló crear la conversación) */
  sendMessage: (text: string, opts?: Partial<SendMessagePayload>) => Promise<boolean>;
  /** S163: mensajes encolados mientras Noa responde — se auto-envían al terminar */
  queuedCount: number;
  stopGeneration: () => void;
  /** Conversación creada fuera de `sendMessage` (voz) desde el chat vacío: conserva el modo. */
  adoptConversation: (id: string) => void;
  newConversation: () => Promise<Conversation>;
  deleteConversation: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export interface UseChatOptions {
  userId: string | undefined;
  /**
   * Invocado cuando sendMessage crea una conversación nueva (porque no había
   * activa). El consumer típicamente hace `navigate({ kind: "chat", conversationId })`
   * para sincronizar el URL hash. Se llama DESPUÉS de setActive + setMessages
   * optimistas + skipNextLoadRef, así el useEffect del activeId skipea el load.
   */
  onConversationCreated?: (id: string) => void;
}

const MODEL_MODE_KEY = "noa.modelMode";

/**
 * Modos que se recuerdan entre aperturas de la app: los dos que corren sobre el modelo por
 * defecto del backend (Helium desde el 18-dic-2026; antes Hydrogen). Neon/Carbon cuestan 2-3x por turno y quedaron fijos
 * días enteros en el teléfono sin que nadie los eligiera de nuevo (30-nov-2026: $14 de Neon
 * en dos días). Decisión de Jesús: «Hydrogen, y Neon cuando necesite acciones más precisas»
 * → un modo caro vale sólo para la conversación en la que se eligió.
 */
const PERSISTED_MODES: readonly ModelMode[] = ["standard", "pro"];

export function isPersistedMode(mode: ModelMode): boolean {
  return PERSISTED_MODES.includes(mode);
}

function loadInitialMode(): ModelMode {
  try {
    const saved = localStorage.getItem(MODEL_MODE_KEY);
    if (MODEL_MODES.includes(saved as ModelMode) && isPersistedMode(saved as ModelMode)) {
      return saved as ModelMode;
    }
    // Migración: usuarios viejos con "auto" guardado → standard
  } catch {
    /* noop */
  }
  return "standard";
}

export function useChat(options: UseChatOptions): UseChatReturn {
  const { userId, onConversationCreated } = options;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingHint, setLoadingHint] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [modelMode, setModelModeState] = useState<ModelMode>(loadInitialMode);
  const [imageEngine, setImageEngineState] = useState<ImageEngine>(loadImageEngine);

  const setImageEngine = useCallback((engine: ImageEngine) => {
    setImageEngineState(engine);
    saveImageEngine(engine);
  }, []);

  const setModelMode = useCallback((mode: ModelMode) => {
    setModelModeState(mode);
    // Un modo caro no se guarda: al reabrir la app vuelve el último modo por defecto.
    if (!isPersistedMode(mode)) return;
    try {
      localStorage.setItem(MODEL_MODE_KEY, mode);
    } catch {
      /* noop */
    }
  }, []);

  // Al cambiar de chat (también del vacío a uno existente), un modo caro vuelve al guardado.
  // Del vacío a la conversación que el propio envío acaba de crear NO: es el mismo pedido.
  const prevActiveRef = useRef<string | null>(null);
  const createdConvRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevActiveRef.current;
    prevActiveRef.current = activeId;
    if (prev === activeId) return;
    const created = createdConvRef.current;
    createdConvRef.current = null;
    if (prev === null && activeId === created) return;
    setModelModeState((m) => (isPersistedMode(m) ? m : loadInitialMode()));
  }, [activeId]);

  const adoptConversation = useCallback((id: string) => {
    createdConvRef.current = id;
  }, []);

  const abortRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef<string | null>(null);
  // S158 (review Codex): secuencia de envíos — invalida refetchs diferidos de
  // turnos viejos cuando arranca un send nuevo (race del setTimeout 2.5s).
  const sendSeqRef = useRef(0);
  // S158-b (review Codex): guard SINCRÓNICO anti doble-envío — `loading` es
  // estado React y dos taps en el mismo frame entran ambos con loading=false.
  const sendInFlightRef = useRef(false);
  // Cuando sendMessage crea una conv nueva, NO queremos que el useEffect del
  // activeId resetee los messages — el optimistic user msg ya está seteado y
  // getMessages() devolvería [] (conv nueva sin nada en backend). Marcamos
  // el id aquí para que el effect lo skipee una sola vez.
  const skipNextLoadRef = useRef<string | null>(null);
  // S163: cola de mensajes tipeados MIENTRAS Noa responde. Antes el guard de
  // loading los rechazaba (input bloqueado hasta fin del stream). Ahora se
  // encolan y el finally del turno en curso los despacha en orden. El stream
  // del backend es 1 turno por request — encolar client-side evita dos
  // streams paralelos pisándose la persistencia de la misma conversación.
  const queueRef = useRef<Array<{ text: string; opts: Partial<SendMessagePayload> }>>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const sendMessageRef = useRef<
    ((text: string, opts?: Partial<SendMessagePayload>) => Promise<boolean>) | null
  >(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // Setter sync que actualiza el ref ANTES del setState. Eliminar la race
  // condition donde sendMessage leía `activeIdRef.current` stale (aún null)
  // entre un `setActiveIdState(newConv)` y el siguiente render → creaba una
  // segunda conv duplicada (bug 2026-05-23: 2 convs en 300ms, mensaje "Que me
  // propones?" cayó en conv distinta a la del precio stickers).
  const setActive = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveIdState(id);
  }, []);

  // Carga inicial de conversaciones
  useEffect(() => {
    if (!userId) return;
    listConversations()
      .then(setConversations)
      .catch((err) => console.warn("[useChat] listConversations failed", err));
  }, [userId]);

  // Cuando cambia activeId, cargar mensajes.
  // S136: NO hacer setMessages([]) eager — espera la respuesta del backend.
  // Eager-clear borraba el optimistic user msg en algunos race conditions
  // (sendMessage seteaba [userMsg] + setActiveId, y este effect arrasaba antes
  // de que el flag skipNext se aplicara). El usuario veía "Pensando…" sin su msg.
  useEffect(() => {
    // S158 (review Codex): streamingText es estado global del hook — al cambiar
    // de conversación limpiarlo para que el stream de la conv anterior no quede
    // pintado en la nueva. Si se vuelve a la conv en stream, el próximo onDelta
    // (con guard isCurrent) lo repinta.
    setStreamingText("");
    if (!activeId) {
      setMessages([]);
      return;
    }
    if (skipNextLoadRef.current === activeId) {
      skipNextLoadRef.current = null;
      return; // sendMessage ya seteó messages con el optimistic user msg
    }
    setLoadError(false);
    // review Codex S158-b: al cambiar a OTRA conversación, no dejar visibles
    // los mensajes de la anterior mientras carga (y un loadError encima de
    // mensajes ajenos era confuso). Solo limpia si lo visible es de otra conv.
    setMessages((prev) =>
      prev.length > 0 && prev[0]?.conversation_id !== activeId ? [] : prev,
    );
    getMessages(activeId)
      .then((msgs) => {
        if (activeIdRef.current !== activeId) return;
        // Si el backend devuelve [] y hay msgs locales (optimistic), mantenerlos.
        // Sino el optimistic user msg se borra mid-stream.
        setMessages((prev) => (msgs.length === 0 && prev.length > 0 ? prev : msgs));
      })
      .catch((err) => {
        console.warn("[useChat] getMessages failed", err);
        // S158-b: antes fallaba en silencio → conversación "en blanco" sin
        // explicación. Ahora la UI muestra banner con Reintentar.
        if (activeIdRef.current === activeId) setLoadError(true);
      });
  }, [activeId]);

  // S158-b: re-disparo manual del load tras un error (banner "Reintentar")
  const retryLoad = useCallback(() => {
    const id = activeIdRef.current;
    if (!id) return;
    setLoadError(false);
    getMessages(id)
      .then((msgs) => {
        if (activeIdRef.current !== id) return;
        setMessages((prev) => (msgs.length === 0 && prev.length > 0 ? prev : msgs));
      })
      .catch(() => {
        if (activeIdRef.current === id) setLoadError(true);
      });
  }, []);

  const setActiveId = useCallback((id: string | null) => {
    setActive(id);
  }, [setActive]);

  // S158 — iOS suspende la PWA en background y mata el fetch del stream sin
  // aviso (el fallo #1 en iPhone: mandás mensaje, bloqueás pantalla, la
  // respuesta "se pierde"). El backend ahora persiste la respuesta aunque el
  // cliente se desconecte → al volver a foreground reconciliamos con refetch
  // (resume-lite). Solo si NO hay stream vivo, para no pisar un turno activo.
  useEffect(() => {
    // S164-b: el reconcile de una sola pasada no alcanzaba — si el backend
    // SIGUE generando cuando el user vuelve (imagen tarda 30-90s; el runner
    // desacoplado corre hasta 600s), el refetch único no encontraba nada y el
    // turno se veía "muerto" ("se apaga la pantalla y se detiene el proceso").
    // Ahora: si el último mensaje del server es del user (turno incompleto),
    // re-chequear cada 6s hasta ~2 min hasta que llegue la respuesta.
    let retryTimer: number | null = null;
    const cancelRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };
    const attempt = (retriesLeft: number) => {
      if (document.visibilityState !== "visible") return;
      const id = activeIdRef.current;
      if (!id) return;
      if (abortRef.current) return; // stream activo — no tocar
      const seqAtFetch = sendSeqRef.current;
      getMessages(id)
        .then((msgs) => {
          if (activeIdRef.current !== id) return;
          if (abortRef.current || sendSeqRef.current !== seqAtFetch) return; // send nuevo arrancó
          // Merge conservador (review Codex): solo reemplazar si el server
          // tiene al menos tantos mensajes como los locales — no pisar
          // optimistas de un turno que el backend aún no terminó de persistir.
          // S277 — los avisos LOCALES ("Error al generar respuesta") no cuentan para
          // el largo. Con la burbuja de error sumando, `prev` ganaba la comparacion y el
          // turno real del server nunca entraba: al volver a la app el aviso quedaba
          // clavado sobre una respuesta que el backend SI habia terminado y persistido.
          // Mismo criterio que `reconcileAfterDisconnect` (S242) — eran dos
          // reconciliadores con la misma responsabilidad y solo uno estaba arreglado.
          if (msgs.length > 0) {
            setMessages((prev) =>
              msgs.length >= prev.filter((m) => !m.notice).length ? msgs : prev,
            );
          }
          const last = msgs[msgs.length - 1];
          const turnIncomplete = !!last && last.role === "user";
          if (turnIncomplete && retriesLeft > 0) {
            retryTimer = window.setTimeout(() => attempt(retriesLeft - 1), 6000);
          }
        })
        .catch(() => {});
    };
    const reconcile = () => {
      cancelRetry();
      attempt(20); // 20 × 6s ≈ 2 min de cobertura (imagen + tools largos)
    };
    document.addEventListener("visibilitychange", reconcile);
    window.addEventListener("pageshow", reconcile);
    return () => {
      cancelRetry();
      document.removeEventListener("visibilitychange", reconcile);
      window.removeEventListener("pageshow", reconcile);
    };
  }, []);

  const newConversation = useCallback(async (): Promise<Conversation> => {
    const conv = await createConversation("noa");
    setConversations((prev) => [conv, ...prev]);
    setActive(conv.id);
    return conv;
  }, [setActive]);

  const deleteConversation = useCallback(
    async (id: string) => {
      // S158-b: rollback — antes el catch tragaba el error y borraba local
      // igual, y la conversación "resucitaba" en el próximo refresh.
      try {
        await apiDeleteConversation(id);
      } catch (err) {
        console.warn("[useChat] delete failed", err);
        toast.error("No se pudo borrar la conversación. Intentá de nuevo.");
        throw err;
      }
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeIdRef.current === id) {
        setActive(null);
        setMessages([]);
      }
    },
    [setActive],
  );

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setLoadingHint(null);
  }, []);

  const sendMessage = useCallback(
    async (text: string, opts: Partial<SendMessagePayload> = {}) => {
      // S139 fix: permitir send con texto vacío SI hay attachment (image o file).
      // Antes `if (!text.trim()) return` abortaba silencioso la 2ª+ imagen/archivo
      // que el AppShell mandaba como mensajes separados sin texto.
      const hasAttachment = Boolean(
        opts.image_base64 || opts.file_base64 || opts.image_url,
      );
      if (!text.trim() && !hasAttachment) return false;
      // S163: Noa todavía está respondiendo → encolar en vez de rechazar.
      // El finally del turno en curso lo despacha apenas termine el stream.
      if (loading || sendInFlightRef.current) {
        queueRef.current.push({ text, opts });
        setQueuedCount(queueRef.current.length);
        return true; // aceptado — el input se limpia, el mensaje NO se pierde
      }
      sendInFlightRef.current = true;

      // S158 — cerrar la ventana de doble-envío: setLoading(true) ANTES del
      // await de createConversation. Antes, durante ese await (~300ms) loading
      // seguía false → un segundo tap re-entraba y creaba conv/mensaje duplicado.
      setLoading(true);
      sendSeqRef.current += 1; // invalida refetchs diferidos de turnos previos

      // Garantizar conversación activa. Si no hay activa, creamos una pero
      // NO disparamos el load del useEffect — vamos a setear messages a mano
      // con el optimistic user msg + flag para skipear la próxima carga.
      const existingId = activeIdRef.current;
      const isNewConv = !existingId;
      let convId: string;
      if (existingId) {
        convId = existingId;
      } else {
        try {
          const conv = await createConversation("noa");
          setConversations((prev) => [conv, ...prev]);
          convId = conv.id;
        } catch (err) {
          // S158-b: antes el mensaje tipeado se perdía en silencio total.
          // Toast visible + return false → ChatInput restaura el texto.
          console.error("[useChat] createConversation failed", err);
          toast.error("No se pudo enviar — sin conexión con Noa. Intentá de nuevo.");
          setLoading(false);
          sendInFlightRef.current = false;
          return false;
        }
      }

      // Optimistic user message — S139 fix: incluir image_base64 como data URL
      // para que la imagen aparezca visualmente apenas el user envía, antes
      // de que llegue la respuesta del backend. Multi-attachment: la 1ª imagen
      // se muestra en este msg + setMessages append N-1 rows extra (1 por
      // imagen adicional) + 1 row por file con placeholder 📎. Eso matchea
      // el patrón de persistencia del backend (1 row text + N rows imagen).
      const asDataUrl = (b64: string) =>
        b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
      const optimisticImage: string | undefined = opts.image_base64
        ? asDataUrl(opts.image_base64)
        : opts.image_url || undefined;
      const optimisticContent: string = text || (
        opts.file_name
          ? `📎 ${opts.file_name}`
          : (opts.image_base64 || opts.image_url ? "" : "")
      );
      const userMsg: ChatMessage = {
        id: `tmp-${Date.now()}`,
        conversation_id: convId,
        role: "user",
        content: optimisticContent,
        image: optimisticImage,
        created_at: new Date().toISOString(),
      };
      // Rows extra optimistic: 1 por imagen adicional + 1 por file adicional
      const extraOptimisticMsgs: ChatMessage[] = [];
      const baseTs = Date.now();
      (opts.images || []).forEach((b64: string, i: number) => {
        if (!b64) return;
        extraOptimisticMsgs.push({
          id: `tmp-${baseTs}-img-${i}`,
          conversation_id: convId,
          role: "user",
          content: "",
          image: asDataUrl(b64),
          created_at: new Date(baseTs + i + 1).toISOString(),
        });
      });
      (opts.files || []).forEach((f, i: number) => {
        if (!f?.base64) return;
        extraOptimisticMsgs.push({
          id: `tmp-${baseTs}-file-${i}`,
          conversation_id: convId,
          role: "user",
          content: `📎 ${f.name || "archivo"}`,
          created_at: new Date(baseTs + 1000 + i).toISOString(),
        });
      });

      if (isNewConv) {
        // Conv recién creada: marcar para skipear el load, setear messages, activar conv,
        // y notificar al consumer (AppShell) para que sincronice el URL.
        // El orden importa: skipNextLoadRef ANTES de setActive evita que el
        // useEffect del [activeId] dispare getMessages([]) y pise el userMsg
        // optimista (bug P1-1 audit S139).
        skipNextLoadRef.current = convId;
        setMessages([userMsg, ...extraOptimisticMsgs]);
        createdConvRef.current = convId;
        setActive(convId);
        onConversationCreated?.(convId);
      } else {
        setMessages((prev) => [...prev, userMsg, ...extraOptimisticMsgs]);
      }
      setStreamingText("");
      setLoadingHint("Pensando…");

      const abort = new AbortController();
      abortRef.current = abort;

      // Resolver thinking_level según el mode (sin auto):
      //   - standard → medium (Gemini 3.5 Pro thinking=medium)
      //   - pro      → high   (Gemini 3.5 Pro thinking=high)
      const resolvedLevel: ThinkingLevel = resolveThinkingLevel(modelMode);

      // S228: Auto → undefined (el backend decide la cadena). Va antes del
      // spread de `opts` para que un caller que pase su propio image_engine
      // (ej. un flujo de galería) siga mandando.
      const payload: SendMessagePayload = {
        message: text,
        conversation_id: convId,
        agent: "noa",
        thinking_level: resolvedLevel,
        // S388: Neon/Carbon sólo si el usuario los eligió; sin valor = default del backend (Helium).
        model: resolveNoaModel(modelMode),
        image_engine: resolveImageEngine(imageEngine),
        // S322 — identidad del turno (el backend genera una si falta)
        turn_id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : undefined,
        // S338 — este cliente sabe mostrar archivos: el backend entrega PDFs y archivos de
        // clientes como adjuntos (evento `file`) en vez de un link en el texto.
        client_capabilities: ["files", "send_card"],
        ...opts,
      };

      let accumulated = "";
      let imageUrl: string | null = null;
      // S338 — archivos del turno (evento `file`); ya descargables al llegar
      let files: ChatAttachment[] = [];
      // S347 (ADR 0077): tarjetas del servidor (envío en espera / resultado), fuera del Markdown
      let sendCards: SendCard[] = [];
      let sawDone = false;
      let sawError = false;
      let streamClosed = false;
      let flushPending = false;
      // S242 — id de la burbuja de aviso ("Error al generar respuesta") que este
      // turno haya renderizado. Si el stream se recupera después (llegan tokens,
      // imagen o done), la burbuja se retira: antes quedaba clavada ARRIBA y la
      // respuesta completa se promovía DEBAJO, en el mismo bloque visual.
      let noticeMsgId: string | null = null;
      let reconcileStopped = false;
      // S242 — el turno murió DESPUÉS de haber producido texto (SSE cortado,
      // red iOS). El texto parcial se promueve con nota al pie, no con una
      // burbuja de error aparte.
      let streamInterrupted = false;
      // S158 — guard de conversación: si el usuario cambia de conversación
      // mid-stream, los setState de este turno NO deben sangrar a la conv
      // nueva (bug: respuesta aparecía en la conversación equivocada). El
      // texto igual se persiste backend-side; al volver, getMessages lo trae.
      const isCurrent = () => activeIdRef.current === convId;
      // S158-b: throttle de render del stream a ~12fps — antes CADA delta SSE
      // re-parseaba TODO el markdown acumulado (O(n²) en respuestas largas).
      // Mismo look visual, fracción del costo.
      const flushStream = () => {
        flushPending = false;
        if (streamClosed || !isCurrent()) return;
        setStreamingText(accumulated);
      };
      // S242 — el stream se recuperó: retirar el aviso y frenar el sondeo de
      // reconciliación (el turno terminó vivo, ya no hay nada que reconciliar).
      const clearNotice = () => {
        reconcileStopped = true;
        if (!noticeMsgId) return;
        const staleId = noticeMsgId;
        noticeMsgId = null;
        if (isCurrent()) setMessages((prev) => prev.filter((m) => m.id !== staleId));
      };
      // S209 — reconciliación tras corte de conexión.
      // El backend NO aborta cuando el cliente se desconecta ("runner continúa
      // hasta persistir"): el turno termina y se guarda igual. Antes se
      // reintentaba UNA vez a los 2.5s, plazo que un turno con generación de
      // imagen (60-120s) nunca alcanza → la burbuja "Error al generar
      // respuesta" quedaba para siempre sobre un turno que en realidad salió
      // bien. Ahora se sondea hasta ~3 min y la burbuja se reemplaza sola.
      const reconcileAfterDisconnect = (refetchId: string) => {
        // S242 — re-arma el sondeo: `clearNotice()` lo frena cuando el stream
        // revive, pero un corte POSTERIOR (texto parcial + SSE muerto) tiene
        // que poder volver a sondear. Sin esto la reconciliación S209 quedaba
        // desactivada justo en el caso que más la necesita.
        reconcileStopped = false;
        const seqAtError = sendSeqRef.current;
        // S277 — hasta ~4 min: un arranque en frio de Modal midio 173s (29-ago), y la
        // serie vieja se agotaba a los 182s, al borde. Ahora sobra margen.
        const delays = [2500, 5000, 10000, 15000, 20000, 30000, 30000, 30000, 40000,
                        40000, 40000];
        let attempt = 0;
        const poll = () => {
          if (attempt >= delays.length || reconcileStopped) return;
          const wait = delays[attempt++];
          setTimeout(() => {
            if (reconcileStopped) return; // S242: el stream se recuperó solo
            if (activeIdRef.current !== refetchId || abortRef.current) return;
            if (sendSeqRef.current !== seqAtError) return; // send nuevo arrancó
            getMessages(refetchId)
              .then((msgs) => {
                if (activeIdRef.current !== refetchId || reconcileStopped) return;
                if (abortRef.current || sendSeqRef.current !== seqAtError) return;
                const done =
                  msgs.length > 0 && msgs[msgs.length - 1]?.role === "assistant";
                if (done) {
                  // Reemplaza la burbuja de error por el turno real del server.
                  // S242: los avisos locales NO cuentan para el largo — con la
                  // burbuja de error sumando, `prev` siempre ganaba y el turno
                  // real del server nunca entraba.
                  setMessages((prev) =>
                    msgs.length >= prev.filter((m) => !m.notice).length ? msgs : prev,
                  );
                  return;
                }
                poll(); // el backend sigue trabajando — volver a mirar
              })
              .catch(() => poll());
          }, wait);
        };
        poll();
      };
      try {
        for await (const ev of streamMessage(payload, abort.signal)) {
          handleStreamEvent(ev, {
            onDelta: (delta) => {
              accumulated += delta;
              clearNotice(); // S242: llegó texto → el turno está vivo
              if (!isCurrent()) return;
              if (!flushPending) {
                flushPending = true;
                setTimeout(flushStream, 80);
              }
              setLoadingHint(null);
            },
            onHint: (hint) => {
              if (isCurrent()) setLoadingHint(hint);
            },
            onSendCard: (card) => {
              sendCards = [...sendCards, card];
              clearNotice(); // llegó una tarjeta → el turno está vivo
              if (isCurrent()) setLoadingHint(null);
            },
            onFile: (file) => {
              if (files.some((f) => f.file_id === file.file_id)) return;
              files = [...files, file];
              clearNotice(); // llegó un archivo → el turno está vivo
              if (isCurrent()) setLoadingHint(null);
            },
            onImage: (url) => {
              imageUrl = url;
              clearNotice(); // S242: llegó la imagen → el turno está vivo
              if (isCurrent()) setLoadingHint(null);
              // Notificar a la galería que hay imagen nueva → recarga primera página
              // (S136: sin esto, la imagen recién generada no aparece hasta que el user
              // navega manualmente a Galería y la página se re-monta).
              if (url) {
                window.dispatchEvent(
                  new CustomEvent("noa:image-generated", { detail: { url } }),
                );
              }
            },
            onDone: () => {
              sawDone = true;
              // S164-b: cerrar el stream ANTES de promover — el timer del
              // throttle (+80ms) podía disparar flushStream DESPUÉS de done
              // y re-pintar streamingText completo debajo del mensaje ya
              // promovido → "efecto de carga doble" que reportó Jesús.
              streamClosed = true;
              // S242: el turno cerró bien — cualquier aviso previo era transitorio
              clearNotice();
              // Promovemos streamingText → message
              if ((accumulated || imageUrl || files.length || sendCards.length) && convId && isCurrent()) {
                const assistantMsg: ChatMessage = {
                  id: `assistant-${Date.now()}`,
                  conversation_id: convId,
                  role: "assistant",
                  content: accumulated,
                  image: imageUrl,
                  ...(files.length ? { attachments: files } : {}),
                  ...(sendCards.length ? { send_cards: sendCards } : {}),
                  created_at: new Date().toISOString(),
                };
                setMessages((prev) => [...prev, assistantMsg]);
              }
              if (isCurrent()) setStreamingText("");
            },
            // S158 — antes `event: error` se descartaba en silencio (solo
            // console.warn) → burbuja vacía/colgada. Ahora renderiza un
            // mensaje visible si el turno no produjo texto.
            onError: () => {
              sawError = true;
              if (!accumulated && !imageUrl && !files.length && isCurrent()) {
                const errMsg: ChatMessage = {
                  id: `err-${Date.now()}`,
                  conversation_id: convId,
                  role: "assistant",
                  content: `Error al generar respuesta. Intentá de nuevo.`,
                  notice: "error",
                  created_at: new Date().toISOString(),
                };
                noticeMsgId = errMsg.id; // S242: retirable si el stream revive
                setMessages((prev) => [...prev, errMsg]);
                // El turno puede seguir vivo backend-side (típico: el SSE
                // muere durante una generación de imagen larga).
                if (convId) reconcileAfterDisconnect(convId);
              } else {
                // Ya había contenido: el aviso viaja pegado al propio turno.
                streamInterrupted = true;
              }
              if (isCurrent()) setLoadingHint(null);
            },
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          sawError = true; // stop deliberado del usuario — sin burbuja extra
        } else {
          console.error("[useChat] stream error", err);
          sawError = true;
          // 🔴 S242 — ACÁ nacía el bug del brief: la burbuja de error se
          // pusheaba SIEMPRE, aunque el turno ya hubiera escrito toda su
          // respuesta. El `finally` promovía después el texto acumulado → el
          // aviso en itálica quedaba arriba y la respuesta completa debajo,
          // leyéndose como un solo bloque roto. Ahora la burbuja sólo aparece
          // cuando no hubo NADA que mostrar (mismo criterio que `onError`).
          if (!accumulated && !imageUrl && !files.length) {
            if (isCurrent()) {
              const errMsg: ChatMessage = {
                id: `err-${Date.now()}`,
                conversation_id: convId,
                role: "assistant",
                content: `Error al generar respuesta. Intentá de nuevo.`,
                notice: "error",
                created_at: new Date().toISOString(),
              };
              noticeMsgId = errMsg.id;
              setMessages((prev) => [...prev, errMsg]);
            }
          } else {
            streamInterrupted = true;
          }
          // S158/S209 — el backend puede haber completado y persistido el turno
          // aunque la conexión murió (iOS/red). Sondeo hasta ~3 min: si el
          // server ya tiene la respuesta real, reemplaza la burbuja de error.
          if (convId) reconcileAfterDisconnect(convId);
        }
      } finally {
        streamClosed = true; // S158-b: invalida flushes diferidos del throttle
        // Si el stream terminó sin enviar `done` (timeout, abort, error), flush manual
        if ((accumulated || imageUrl || files.length || sendCards.length) && !sawDone && isCurrent()) {
          setMessages((prev) => {
            // Dedup: si onDone ya promovió, no agregar de nuevo
            if (prev.some((m) => m.role === "assistant" && m.content === accumulated && m.image === imageUrl
                && (m.attachments?.length ?? 0) === files.length)) {
              return prev;
            }
            return [
              ...prev,
              {
                id: `assistant-${Date.now()}`,
                conversation_id: convId!,
                role: "assistant",
                content: accumulated,
                image: imageUrl,
                ...(files.length ? { attachments: files } : {}),
                ...(sendCards.length ? { send_cards: sendCards } : {}),
                // S242: la respuesta puede estar cortada — se avisa AL PIE del
                // propio turno, no con una burbuja de error encima.
                ...(streamInterrupted ? { notice: "interrupted" as const } : {}),
                created_at: new Date().toISOString(),
              },
            ];
          });
        }
        // S158 — stream cerró sin texto, sin done y sin error renderizado →
        // antes quedaba la nada absoluta ("Pensando…" desaparecía y ya).
        if (!accumulated && !imageUrl && !files.length && !sendCards.length && !sawDone && !sawError && isCurrent()) {
          const silent: ChatMessage = {
            id: `err-${Date.now()}`,
            conversation_id: convId,
            role: "assistant",
            content: `No llegó respuesta. Reintentá en un momento.`,
            notice: "silent",
            created_at: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, silent]);
        }
        if (isCurrent()) setStreamingText("");
        setLoading(false);
        setLoadingHint(null);
        abortRef.current = null;
        sendInFlightRef.current = false;

        // S163: despachar el siguiente mensaje encolado (tipeado mid-stream).
        // setTimeout deja que el setLoading(false) re-renderice antes — el
        // sendMessage fresco (via ref) ya ve loading=false y entra directo.
        const next = queueRef.current.shift();
        setQueuedCount(queueRef.current.length);
        if (next) {
          setTimeout(() => {
            void sendMessageRef.current?.(next.text, next.opts);
          }, 120);
        }

        // Auto-title: el backend genera título en ~5-8s tras el primer turno.
        // Refrescamos la lista a los 7s para que el sidebar tome el nuevo título.
        // Solo si la conversación actual todavía tiene el title default.
        const currentConv = conversations.find((c) => c.id === convId);
        const stillDefault =
          !currentConv?.title ||
          ["nueva conversación", "nueva conversacion", "new conversation"].includes(
            currentConv.title.trim().toLowerCase(),
          );
        if (stillDefault) {
          setTimeout(() => {
            listConversations()
              .then(setConversations)
              .catch(() => {});
          }, 7000);
        }
      }
      return true; // envío aceptado — ChatInput puede descartar el texto
    },
    // P3-7 audit: messages y newConversation no se usan en el body — sacarlos
    // evita re-create de sendMessage en cada streaming delta.
    // S228: imageEngine va en las deps — sin él el closure queda con el motor
    // que estaba elegido al montar y el selector "no hace nada" hasta recargar.
    [loading, modelMode, imageEngine, conversations, onConversationCreated, setActive],
  );

  // S163: ref siempre apuntando al sendMessage fresco — el dispatcher de la
  // cola (finally del turno previo) lo invoca fuera del closure viejo.
  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const refresh = useCallback(async () => {
    try {
      const list = await listConversations();
      setConversations(list);
    } catch (err) {
      console.warn("[useChat] refresh failed", err);
    }
  }, []);

  return {
    conversations,
    activeId,
    setActiveId,
    messages,
    loading,
    loadingHint,
    loadError,
    retryLoad,
    streamingText,
    modelMode,
    setModelMode,
    imageEngine,
    setImageEngine,
    sendMessage,
    queuedCount,
    stopGeneration,
    adoptConversation,
    newConversation,
    deleteConversation,
    refresh,
  };
}

function handleStreamEvent(
  ev: StreamEvent,
  handlers: {
    onDelta: (text: string) => void;
    onHint: (hint: string) => void;
    onDone: () => void;
    onImage: (url: string) => void;
    onFile?: (file: ChatAttachment) => void;
    onSendCard?: (card: SendCard) => void;
    onError?: (message: string) => void;
  },
) {
  const data = ev.data;
  const type = ev.type as string;

  // koai-api emite `event: token` para texto del LLM, `event: image` para imágenes,
  // `event: image_metadata` para metadata, `event: ping` para heartbeat, `event: done`.
  // También aceptamos `delta` (alias generic), `hint` (status), `card` (estructurada).
  switch (type) {
    case "token":
    case "delta": {
      const text =
        typeof data === "string"
          ? data
          : (data as { text?: string; content?: string; delta?: string })?.text ??
            (data as { text?: string; content?: string; delta?: string })?.content ??
            (data as { text?: string; content?: string; delta?: string })?.delta ??
            "";
      if (text) handlers.onDelta(text);
      break;
    }
    case "image": {
      const url =
        typeof data === "string"
          ? data
          : (data as { image?: string; url?: string })?.image ??
            (data as { image?: string; url?: string })?.url ??
            "";
      if (url) handlers.onImage(url);
      break;
    }
    case "file": {
      // S338 — archivo entregado por Noa (ya registrado y descargable). Sin URL: se pide al verlo.
      const f = data as Partial<ChatAttachment> | null;
      if (f && typeof f === "object" && f.file_id && f.name) {
        handlers.onFile?.({
          file_id: String(f.file_id),
          name: String(f.name),
          mime: String(f.mime || "application/octet-stream"),
          size: typeof f.size === "number" ? f.size : null,
          kind: f.kind === "image" ? "image" : "file",
        });
      }
      break;
    }
    case "send_card": {
      // S347 (ADR 0077) — tarjeta del SERVIDOR: envío en espera de confirmación o su resultado.
      // Se renderiza aparte del Markdown (SendCards.tsx); nunca se concatena al texto del modelo.
      const c = data as Partial<SendCard> | null;
      if (c && typeof c === "object" && (c.kind === "proposal" || c.kind === "result")) {
        handlers.onSendCard?.(c as SendCard);
      }
      break;
    }
    case "image_metadata":
      // Solo log/track — no se renderiza en chat por ahora
      break;
    case "ping":
      // Heartbeat keepalive — ignorar
      break;
    case "hint": {
      const hint =
        typeof data === "string"
          ? data
          : (data as { text?: string; hint?: string })?.text ??
            (data as { text?: string; hint?: string })?.hint ??
            "";
      if (hint) handlers.onHint(hint);
      break;
    }
    case "done":
      handlers.onDone();
      break;
    case "tool_call":
    case "tool_result":
      if (data && typeof data === "object" && "name" in data) {
        const name = String((data as { name: unknown }).name);
        handlers.onHint(`Consultando ${name}…`);
      }
      break;
    case "card":
      if (data && typeof data === "object") {
        const typed = data as { type?: string };
        if (typed.type) {
          const block = `\n\`\`\`card:${typed.type}\n${JSON.stringify(data)}\n\`\`\`\n`;
          handlers.onDelta(block);
        }
      }
      break;
    case "error": {
      // S158 — antes solo console.warn → el usuario veía una burbuja vacía.
      console.warn("[useChat] backend error event", data);
      const msg =
        typeof data === "string"
          ? data
          : (data as { error?: string; message?: string })?.error ??
            (data as { error?: string; message?: string })?.message ??
            "";
      handlers.onError?.(msg);
      break;
    }
    default:
      // Log no-mapeado para diagnosis sin romper el stream
      if (type !== "message") {
        console.debug("[useChat] unmapped event type:", type, data);
      }
      break;
  }
}
