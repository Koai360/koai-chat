import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AppBackground } from "./AppBackground";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { Sheet } from "@/components/ui/Sheet";
import { ChatSurface } from "@/components/chat/ChatSurface";
import { ChatInput } from "@/components/chat/ChatInput";
import { HomeActions } from "@/components/chat/ChatEmpty";
import { NoaMark } from "@/components/brand/NoaWordmark";
import type { NoaLogoState } from "@/components/brand/NoaAnimatedLogo";
import { useRoute } from "@/hooks/useRoute";
import { useNoaFlags } from "@/hooks/useNoaFlags";
import { useChat } from "@/hooks/useChat";
import { useKeyboardViewport } from "@/hooks/useKeyboardViewport";
import { useHotkeys } from "@/hooks/useHotkeys";
import { useMediaQuery, XL_QUERY } from "@/hooks/useMediaQuery";
import { onPrivateLock } from "@/hooks/usePrivateMode";
import { getPanel, listInbox, listStudioCharges, submitStudioPlan, type PanelData } from "@/lib/api";
import { useChatOrganization } from "@/lib/chatProjects";
import { CommandPalette } from "./CommandPalette";
import { ContextPanel } from "./ContextPanel";
import { goBackTo, navigate } from "@/lib/routing";
import { cn } from "@/lib/cn";
import type { AuthUser } from "@/types/api";
import type { GalleryImage } from "@/components/gallery/types";
import type { InitialAsset } from "@/lib/noa44StudioTypes";

const GalleryPage = lazy(() =>
  import("@/components/pages/GalleryPage").then((m) => ({ default: m.GalleryPage })),
);
const ImageStudioPage = lazy(() =>
  import("@/components/pages/ImageStudioPage").then((m) => ({ default: m.ImageStudioPage })),
);
const HistoryPage = lazy(() =>
  import("@/components/pages/HistoryPage").then((m) => ({ default: m.HistoryPage })),
);
const InboxPage = lazy(() =>
  import("@/components/pages/InboxPage").then((m) => ({ default: m.InboxPage })),
);
const SettingsPage = lazy(() =>
  import("@/components/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

function PageFallback() {
  return (
    <div className="h-full flex items-center justify-center">
      <NoaMark size={28} pulse />
    </div>
  );
}

/** Pendientes de la Bandeja para la barra lateral, la campana y el inicio (sondeo de 60 s +
 *  refresco al navegar, p. ej. al salir de la Bandeja tras resolver). null = todavía no se sabe. */
function useInboxCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    // Sólo cuenta la última lectura pedida: una lenta no repone el número anterior.
    let turn = 0;
    const refresh = () => {
      const mine = ++turn;
      listInbox()
        .then((items) => { if (mine === turn) setCount(items.length); })
        .catch(() => { /* silencioso: la insignia no es crítica */ });
    };
    refresh();
    const t = setInterval(refresh, 60_000);
    window.addEventListener("noa:navigate", refresh);
    window.addEventListener("noa:inbox-changed", refresh);
    return () => {
      turn = -1;
      clearInterval(t);
      window.removeEventListener("noa:navigate", refresh);
      window.removeEventListener("noa:inbox-changed", refresh);
    };
  }, []);
  return count;
}

const DAY_REFRESH_MS = 5 * 60_000;

/** Datos de «Hoy en KOAI», mientras se está en el chat. */
function useDay(active: boolean) {
  const [data, setData] = useState<PanelData | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  /** `force` salta la caché del servidor; un objeto nuevo pide otra lectura. */
  const [request, setRequest] = useState({ force: false });
  /** La Bandeja cambió fuera del chat: la próxima lectura no puede salir de la caché. */
  const stale = useRef(false);

  useEffect(() => {
    if (!active) {
      const mark = () => {
        stale.current = true;
      };
      window.addEventListener("noa:inbox-changed", mark);
      return () => window.removeEventListener("noa:inbox-changed", mark);
    }
    // Sólo cuenta la última lectura pedida: una lenta no pisa a la que salió después.
    let turn = 0;
    const load = (force: boolean) => {
      const mine = ++turn;
      void getPanel(force)
        .catch(() => null)
        .then((panel) => {
          if (mine !== turn) return;
          // Una respuesta sin bandeja no es el resumen (servidor viejo o a medias): cuenta como falla.
          const ok = Boolean(panel?.bandeja);
          setError(!ok);
          if (panel && ok) setData({ ...panel, partial_errors: panel.partial_errors ?? [] });
          setRefreshing(false);
        });
    };
    load(request.force || stale.current);
    stale.current = false;
    const timer = setInterval(() => load(false), DAY_REFRESH_MS);
    const onInbox = () => load(true);
    window.addEventListener("noa:inbox-changed", onInbox);
    return () => {
      turn = -1;
      clearInterval(timer);
      window.removeEventListener("noa:inbox-changed", onInbox);
    };
  }, [active, request]);

  // Al salir del chat se suelta el pedido en curso: la vuelta hace su propia lectura.
  if (!active && (request.force || refreshing)) {
    setRequest({ force: false });
    setRefreshing(false);
  }

  const reload = () => {
    setRefreshing(true);
    setRequest({ force: true });
  };
  return { data, error, refreshing, reload };
}

const DAY_OPEN_KEY = "noa.panel.open";

/** El panel se recuerda; sin preferencia arranca abierto sólo donde sobra ancho (≥1536 px). */
function readDayOpen(): boolean {
  try {
    const saved = localStorage.getItem(DAY_OPEN_KEY);
    if (saved !== null) return saved !== "0";
  } catch {
    /* sin preferencia guardada */
  }
  return window.matchMedia("(min-width: 1536px)").matches;
}

const IMAGE_FORMAT_KEY = "noa:imageFormat";
function readImageFormat(): string {
  try {
    return localStorage.getItem(IMAGE_FORMAT_KEY) ?? "auto";
  } catch {
    return "auto";
  }
}

/** ¿El mensaje ya dice el formato? Entonces manda lo escrito, no el de Configuración. */
const NAMES_FORMAT =
  /\b\d{1,4}\s*[:x×]\s*\d{1,4}\b|\b(vertical|horizontal|cuadrad|apaisad|panor[aá]mic|banner|histori|stor(y|ies)|reel|portrait|landscape|square)/i;

/** Escribe en el campo del chat sin enviarlo (lo escucha ChatInput). */
function compose(text: string) {
  window.dispatchEvent(new CustomEvent("noa-compose", { detail: { text } }));
}

interface AppShellProps {
  user: AuthUser;
  onLogout: () => void;
}

/**
 * AppShell — layout root con sidebar + main + bg.
 *
 * Estructura:
 *   ┌─ AppBackground (z=-1) ────────────────┐
 *   │  ┌─ Sidebar (desktop rail+overlay) ─┐ │
 *   │  └─ Main column ───────────────────┘ │
 *   │     ├─ TopBar                        │
 *   │     ├─ ChatSurface (scrollable)      │
 *   │     └─ ChatInput (sticky bottom)     │
 *   │  └─ ContextPanel «Hoy en KOAI» ─────┘ │
 *   └────────────────────────────────────────┘
 */
export function AppShell({ user, onLogout }: AppShellProps) {
  const route = useRoute();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { flags } = useNoaFlags();
  const inboxCount = useInboxCount();
  const { actions: chatOrganization } = useChatOrganization(user.id);
  // S161: teclado iOS — encoger la app al área visible (header siempre en pantalla)
  useKeyboardViewport();

  const {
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
    deleteConversation: deleteFromServer,
    refresh,
  } = useChat({
    userId: user.id,
    // P1-1 audit fix: sendMessage es dueño de crear la conv si no hay activa.
    // Esto evita el race entre pre-create en handleSend + useEffect[activeId]
    // que pisaba el userMsg optimista del primer mensaje.
    onConversationCreated: (id) => navigate({ kind: "chat", conversationId: id }),
  });

  // S161 "Noa Alive": aurora reactiva — la app "se enciende" mientras Noa
  // trabaja (capa .app-bg::after en globals.css responde a html[data-noa])
  useEffect(() => {
    const live = loading || Boolean(streamingText);
    document.documentElement.dataset.noa = live ? "live" : "idle";
    return () => {
      delete document.documentElement.dataset.noa;
    };
  }, [loading, streamingText]);

  // Un chat borrado no deja su carpeta ni su fijado colgando.
  const deleteConversation = useCallback(
    async (id: string) => {
      await deleteFromServer(id);
      chatOrganization.forgetChat(id);
    },
    [deleteFromServer, chatOrganization],
  );

  // «Hoy en KOAI»: al lado del chat en escritorio; en pantallas chicas, una hoja.
  const wide = useMediaQuery(XL_QUERY);
  const tablet = useMediaQuery("(min-width: 768px)");
  const day = useDay(route.kind === "chat");
  const [dayDocked, setDayDocked] = useState(readDayOpen);
  const [daySheet, setDaySheet] = useState(false);
  const showDay = (open: boolean) => {
    if (!wide) {
      setDaySheet(open);
      return;
    }
    setDayDocked(open);
    // El panel puede estar ya abierto: el foco dice dónde quedó lo que se pidió.
    if (open) requestAnimationFrame(() => document.getElementById("hoy-en-koai")?.focus({ preventScroll: true }));
    try {
      localStorage.setItem(DAY_OPEN_KEY, open ? "1" : "0");
    } catch {
      /* preferencia no persistida */
    }
  };
  const openDay = () => {
    // Desde otra página, el día se ve en el chat.
    if (route.kind !== "chat") navigate({ kind: "chat", conversationId: activeId ?? undefined });
    showDay(true);
  };
  useEffect(() => {
    const close = () => setDaySheet(false);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);
  // Salir del chat cierra la hoja: al volver no debe reaparecer sola.
  // Al ensanchar pasa a mandar el panel acoplado: tampoco queda pendiente para cuando se achique.
  if (daySheet && (wide || route.kind !== "chat")) setDaySheet(false);
  const dayOpen = wide ? dayDocked : daySheet;

  // Lo que pasa en el campo de escritura mueve el logotipo del inicio.
  const [composing, setComposing] = useState<NoaLogoState>("idle");

  const [imageFormat, setImageFormatState] = useState(readImageFormat);
  const setImageFormat = useCallback((format: string) => {
    setImageFormatState(format);
    try {
      localStorage.setItem(IMAGE_FORMAT_KEY, format);
    } catch {
      /* vale para esta sesión */
    }
  }, []);

  // Sync activeId con la ruta URL
  useEffect(() => {
    if (route.kind === "chat") {
      if (route.conversationId && route.conversationId !== activeId) {
        setActiveId(route.conversationId);
      } else if (!route.conversationId && activeId !== null) {
        setActiveId(null);
      }
    }
  }, [route, activeId, setActiveId]);

  // Cierra drawer mobile al cambiar de ruta (incluido browser back/forward).
  // setState-in-effect es warning intencional acá: sincronizar UI con URL externo.
  useEffect(() => {
    setDrawerOpen(false);
  }, [route]);

  // S322 — voz en tiempo real: el backend persiste los turnos en la conversación (y la
  // crea si no había). Al colgar: si es nueva, navegar a ella (useChat la carga); si es
  // la activa, reusar el reconciliador de useChat (escucha `pageshow`) para traer las
  // transcripciones sin tocar el hook. También refresca la lista (título "Voz · …").
  const handleVoiceLiveEnd = (convId: string | null) => {
    if (convId && convId !== activeId) {
      navigate({ kind: "chat", conversationId: convId });
    } else {
      window.dispatchEvent(new Event("pageshow"));
    }
    void refresh();
  };

  const handleNewChat = useCallback(() => {
    setActiveId(null);
    navigate({ kind: "chat" });
  }, [setActiveId]);

  const handleSelectConversation = useCallback((id: string) => {
    navigate({ kind: "chat", conversationId: id });
  }, []);

  // «Abrir en lienzo»: la pieza espera acá hasta que el lienzo la atiende.
  const [pendingAsset, setPendingAsset] = useState<InitialAsset | null>(null);
  const openInStudio = useCallback((image: GalleryImage) => {
    setPendingAsset({
      id: image.id,
      url: image.url,
      prompt: image.prompt,
      width: image.width,
      height: image.height,
      hidden: image.hidden === true,
    });
    navigate({ kind: "creacion-imagenes" });
  }, []);
  // Bloquear suelta en el acto una pieza privada que aún espera (p. ej. midiéndose).
  useEffect(
    () => onPrivateLock(() => setPendingAsset((asset) => (asset?.hidden ? null : asset))),
    [],
  );
  const handleAssetHandled = useCallback((id: string) => {
    setPendingAsset((asset) => (asset?.id === id ? null : asset));
  }, []);

  // «Importar» de la Galería: los archivos esperan acá hasta que el lienzo los lee.
  const [pendingFiles, setPendingFiles] = useState<readonly File[] | null>(null);
  const importToStudio = useCallback((files: File[]) => {
    setPendingFiles(files);
    navigate({ kind: "creacion-imagenes" });
  }, []);
  const handleFilesHandled = useCallback((files: readonly File[]) => {
    setPendingFiles((now) => (now === files ? null : now));
  }, []);
  if (pendingFiles && route.kind !== "creacion-imagenes") setPendingFiles(null);

  // La pieza solo espera mientras se está en el lienzo: si se sale antes de que la atienda,
  // no queda retenida (una privada sobreviviría al bloqueo).
  if (pendingAsset && route.kind !== "creacion-imagenes") setPendingAsset(null);

  const artPage = route.kind === "galeria" || route.kind === "creacion-imagenes";
  /** «Volver» regresa al chat que estaba abierto, no a uno vacío. */
  const backToChat = () => goBackTo({ kind: "chat", conversationId: activeId ?? undefined });

  // S332 F1 — teclado de escritorio: ⌘K buscador · ⌘⇧O nuevo chat · `/` foco al input.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const focusInput = useCallback(() => {
    if (route.kind !== "chat") navigate({ kind: "chat" });
    requestAnimationFrame(() => chatInputRef.current?.focus());
  }, [route.kind]);
  useHotkeys({ onPalette: openPalette, onNewChat: handleNewChat, onFocusInput: focusInput });

  // La respuesta detenida se guarda como un mensaje cualquiera: se recuerda a qué pregunta
  // contestaba para mostrarla en gris y no como terminada.
  const [stoppedAfter, setStoppedAfter] = useState<string[]>([]);
  const handleStop = () => {
    const asked = messages.filter((m) => m.role === "user").at(-1);
    if (asked) setStoppedAfter((ids) => [...ids, asked.id]);
    stopGeneration();
  };

  const handleSend = async (
    text: string,
    attachments?: import("@/components/chat/ChatInput").AttachedFile[],
    complement?: string | null,
  ) => {
    // S139: multi-attachment REAL — todo en 1 sola request. Backend recibe
    // images[] + files[] como Content user con parts=[text, m1, m2, ...] y
    // Noa los ve como UN turno unificado (mejor comprensión + 1 respuesta).
    // Antes: cada attachment extra se mandaba como mensaje separado sin texto
    // (Noa los procesaba aislados, respondiendo cosas raras o ignorando).
    // S158-b: propagar el boolean — ChatInput restaura el texto si es false.
    // 4.4 — complemento `@`: viaja su id (contrato del backend, ChatRequest.complement). Con
    // @imagen va también el formato por defecto de Configuración.
    const opts: Record<string, unknown> = {};
    if (complement) opts.complement = complement;
    if (complement === "image" && imageFormat !== "auto" && !NAMES_FORMAT.test(text)) opts.image_options = { aspect_ratio: imageFormat };
    if (!attachments || attachments.length === 0) {
      return sendMessage(text, opts as never);
    }
    const images = attachments
      .filter((a) => a.kind === "image")
      .map((a) => a.base64);
    const files = attachments
      .filter((a) => a.kind === "doc")
      .map((a) => ({ base64: a.base64, name: a.name, mime: a.mime }));
    // Mantener compat single-image: primer image va a image_base64 también
    if (images.length > 0) opts.image_base64 = images[0];
    if (images.length > 1) opts.images = images.slice(1);
    // Mantener compat single-file: primer file va a file_base64 también
    if (files.length > 0) {
      opts.file_base64 = files[0].base64;
      opts.file_name = files[0].name;
      opts.file_type = files[0].mime;
    }
    if (files.length > 1) opts.files = files.slice(1);
    return sendMessage(text, opts as never);
  };

  // 4.4: en escritorio el inicio (chat nuevo y vacío) centra saludo y campo juntos.
  // Sólo cambia clases: ChatInput sigue montado en el mismo lugar y no pierde el borrador.
  const isHome =
    route.kind === "chat" &&
    !route.conversationId &&
    !activeId &&
    messages.length === 0 &&
    !loading &&
    !streamingText &&
    !loadError;

  return (
    <>
      <AppBackground subtle={route.kind !== "chat"} />
      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        conversations={conversations}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
      />

      <div className="relative z-10 flex h-full">
        {/* Desktop sidebar */}
        {/* S158-b: onDeleteConversation faltaba en desktop (el mobile sí lo
            tenía) — borrar la conv activa dejaba estado fantasma */}
        <Sidebar
          user={user}
          route={route}
          conversations={conversations}
          activeConversationId={activeId}
          inboxCount={inboxCount}
          onOpenDay={openDay}
          onLogout={onLogout}
          onNewChat={handleNewChat}
          onSelectConversation={handleSelectConversation}
          onConversationsChanged={refresh}
          onDeleteConversation={deleteConversation}
        />

        {/* Mobile drawer */}
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen} side="left">
          <Sidebar
            isMobile
            user={user}
            route={route}
            conversations={conversations}
            activeConversationId={activeId}
            inboxCount={inboxCount}
            onOpenDay={openDay}
            onLogout={onLogout}
            onNewChat={handleNewChat}
            onSelectConversation={handleSelectConversation}
            onConversationsChanged={refresh}
            onDeleteConversation={deleteConversation}
            onCloseMobile={() => setDrawerOpen(false)}
          />
        </Sheet>

        {/* Main column */}
        {/* justify-end: si con teclado y adjuntos no cabe todo, sobra por ARRIBA (encabezado)
            y la fila de «Enviar» sigue a la vista. Con espacio no cambia nada: main crece. */}
        <div className="flex-1 flex flex-col justify-end min-w-0 h-full">
          {/* Las páginas de imágenes traen su propia cabecera con «Volver»: en el teléfono ocupan
              toda la pantalla. La barra sigue montada: el selector de modelo depende de ella. */}
          <div className={cn("contents", artPage && "max-md:hidden")}>
          <TopBar
            onMenu={() => setDrawerOpen(true)}
            onNewChat={handleNewChat}
            modelMode={modelMode}
            onModelModeChange={setModelMode}
            title={conversations.find((c) => c.id === activeId)?.title}
            desktop={route.kind === "chat"}
            inboxCount={inboxCount}
            dayOpen={dayOpen}
            onToggleDay={() => showDay(!dayOpen)}
          />
          </div>

          {/* En móvil esta caja no existe (`contents`): el teclado reparte el alto como siempre. */}
          <div
            className={cn(
              "contents md:flex md:flex-1 md:flex-col md:min-h-0",
              isHome ? "md:justify-center md:pb-12" : "md:justify-end",
            )}
          >
          <main className={cn("flex-1 overflow-hidden min-h-0", isHome && "md:flex-initial md:max-h-[60%] md:overflow-y-auto")}>
            {route.kind === "chat" && (
              <ChatSurface
                messages={messages}
                streamingText={streamingText}
                loading={loading}
                loadingHint={loadingHint}
                userName={user.name?.split(" ")[0]}
                loadError={loadError}
                onRetryLoad={retryLoad}
                logoState={composing}
                day={day.data}
                inboxCount={inboxCount}
                onOpenDay={() => showDay(true)}
                stoppedAfter={stoppedAfter}
              />
            )}
            {route.kind === "galeria" && (
              <Suspense fallback={<PageFallback />}>
                <GalleryPage
                  ownerKey={user.id}
                  onBack={backToChat}
                  onImport={importToStudio}
                  onOpenInStudio={openInStudio}
                />
              </Suspense>
            )}
            {route.kind === "creacion-imagenes" && (
              <Suspense fallback={<PageFallback />}>
                <ImageStudioPage
                  ownerKey={user.id}
                  initialAsset={pendingAsset}
                  onInitialAssetHandled={handleAssetHandled}
                  initialFiles={pendingFiles}
                  onInitialFilesHandled={handleFilesHandled}
                  onSubmitPlan={submitStudioPlan}
                  onLoadCharges={listStudioCharges}
                  onBack={backToChat}
                />
              </Suspense>
            )}
            {route.kind === "historial" && (
              <Suspense fallback={<PageFallback />}>
                <HistoryPage onDeleteConversation={deleteConversation} />
              </Suspense>
            )}
            {route.kind === "bandeja" && (
              <Suspense fallback={<PageFallback />}>
                <InboxPage />
              </Suspense>
            )}
            {route.kind === "config" && (
              <Suspense fallback={<PageFallback />}>
                <SettingsPage
                  user={user}
                  tab={route.tab}
                  onLogout={onLogout}
                  imageEngine={imageEngine}
                  onImageEngineChange={setImageEngine}
                  imageFormat={imageFormat}
                  onImageFormatChange={setImageFormat}
                />
              </Suspense>
            )}
          </main>

          {route.kind === "chat" && (
            <ChatInput
              ref={chatInputRef}
              onSend={handleSend}
              onStop={handleStop}
              loading={loading}
              queuedCount={queuedCount}
              imageEngine={imageEngine}
              onImageEngineChange={setImageEngine}
              voiceLive={flags.voice_live === true}
              conversationId={activeId}
              onVoiceLiveEnd={handleVoiceLiveEnd}
              messages={messages}
              complementsPack={flags.complements_pack === true}
              onActivity={setComposing}
            />
          )}
          {isHome && (
            <HomeActions
              day={day.data}
              onPrompt={compose}
              onImages={() => navigate({ kind: "creacion-imagenes" })}
              onOpenDay={() => showDay(true)}
            />
          )}
          </div>
        </div>

        {/* «Hoy en KOAI»: acoplado desde 1280 px, sólo en el chat */}
        {route.kind === "chat" && wide && dayDocked && (
          <ContextPanel {...day} onRefresh={day.reload} onPrompt={compose} onClose={() => showDay(false)} />
        )}
        <Sheet
          open={!wide && daySheet}
          onOpenChange={setDaySheet}
          side={tablet ? "right" : "bottom"}
          className="bg-[var(--color-bg-overlay)]"
        >
          <ContextPanel sheet {...day} onRefresh={day.reload} onPrompt={compose} onClose={() => setDaySheet(false)} />
        </Sheet>
      </div>
    </>
  );
}

