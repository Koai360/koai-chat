import { forwardRef, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import { DropdownMenu as DM } from "radix-ui";
import {
  ArrowUp,
  AtSign,
  BadgeDollarSign,
  BellRing,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  Files,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  ListChecks,
  MessagesSquare,
  Mic,
  Package,
  Paperclip,
  Plus,
  ScanText,
  Shield,
  Sparkles,
  Square,
  X,
  type LucideIcon,
} from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { VoiceBar } from "./VoiceBar";
import { VoiceLiveBar } from "./VoiceLiveBar";
import { ImageEnginePicker } from "./ImageEnginePicker";
import { ComposerModelPicker } from "./ModelPicker";
import type { ImageEngine } from "@/lib/imageEngine";
import { ImageLightbox } from "@/components/shared/ImageLightbox";
import { getChatFileUrl } from "@/lib/api";
import { navigate } from "@/lib/routing";
import type { ChatMessage } from "@/types/api";
import { cn } from "@/lib/cn";

export interface AttachedFile {
  kind: "image" | "doc";
  name: string;
  size: number;
  mime: string;
  base64: string;
  previewUrl?: string;
}

interface ChatInputProps {
  /** Retornar `false` (o Promise<false>) si el envío NO fue aceptado — el
   *  input restaura el texto/adjuntos para no perder lo tipeado (S158-b). */
  onSend: (
    text: string,
    attachments?: AttachedFile[],
    complement?: string | null,
  ) => void | boolean | Promise<void | boolean>;
  onStop?: () => void;
  loading?: boolean;
  /** S163: mensajes en cola (tipeados mientras Noa respondía) */
  queuedCount?: number;
  privateMode?: boolean;
  onTogglePrivate?: () => void;
  placeholder?: string;
  /** Si true, al confirmar el audio se envía directo. Si false, popula el textbox. */
  autoSendVoice?: boolean;
  /** S228 — motor de generación de imágenes. Si no se pasa, el pill no se muestra. */
  imageEngine?: ImageEngine;
  onImageEngineChange?: (engine: ImageEngine) => void;
  /** S322 — voz en tiempo real (flag server-side `voice_live`). Sin esto el botón no existe. */
  voiceLive?: boolean;
  /** S322 — conversación activa para la llamada; sin ella el backend crea una nueva. */
  conversationId?: string | null;
  /** S322 — al colgar: recargar el chat y navegar si la conversación es nueva. */
  onVoiceLiveEnd?: (conversationId: string | null) => void;
  /** 4.4 — mensajes de la conversación: de acá salen los «Archivos del chat». */
  messages?: ChatMessage[];
  /** 4.4 — flag del servidor `complements_pack`: habilita @kira, @koaihub, @ads, @web… */
  complementsPack?: boolean;
  /** 4.4 — qué está pasando en el campo, para el logotipo del inicio. */
  onActivity?: (activity: "idle" | "typing" | "listening") => void;
}

/** Complementos `@` del backend (koai/complements.py). `pack` = sólo con el flag encendido. */
interface Complement {
  id: string;
  handle: string;
  title: string;
  hint: string;
  icon: LucideIcon;
  color: string;
  pack?: boolean;
}
const COMPLEMENTS: Complement[] = [
  { id: "image", handle: "@imagen", title: "Crear imagen", hint: "Genera una imagen en este chat", icon: ImageIcon, color: "#86a6ff" },
  { id: "kira", handle: "@kira", title: "Kira", hint: "Consultar clientes y conversaciones", icon: MessagesSquare, color: "#68d6b4", pack: true },
  { id: "koaihub", handle: "@koaihub", title: "KoaiHub", hint: "Consultar pedidos, facturas y pagos", icon: Package, color: "#50bfff", pack: true },
  { id: "ads", handle: "@ads", title: "ATLAS", hint: "Análisis de anuncios", icon: ChartColumn, color: "#a678ff", pack: true },
  { id: "web", handle: "@web", title: "Buscar en la web", hint: "Responde con fuentes", icon: Globe, color: "#53ddfa", pack: true },
  { id: "pdf", handle: "@pdf", title: "Entregar en PDF", hint: "Documento para descargar", icon: FileText, color: "#ffb454", pack: true },
  { id: "recordame", handle: "@recordame", title: "Recordatorio", hint: "Programa un aviso", icon: BellRing, color: "#b6d94f", pack: true },
];

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB safety cap
const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/heic", "image/heif"];

// S161: en pantallas táctiles Enter NUNCA envía — el teclado iOS con
// autocorrect/dictado dispara Enter fantasma a medio commit y mandaba
// mensajes incompletos pese al guard isComposing (S158-b). En touch el
// envío es SOLO con el botón →; el return hace salto de línea.
const isCoarsePointer =
  typeof window !== "undefined" &&
  window.matchMedia?.("(pointer: coarse)").matches === true;

// S200: el textarea crecía con DOS sistemas a la vez — `field-sizing: content`
// (CSS nativo, Chrome/Edge/Android) + `adjustHeight()` en JS. Con texto largo se
// pisaban: adjustHeight hace height="auto" para medir, pero con field-sizing el
// textarea NO colapsa → scrollHeight se mide mal → altura incorrecta ("se ve mal"
// al pegar una transcripción larga). Fix: si el browser soporta field-sizing, lo
// dejamos manejar solo; el JS queda como fallback SOLO para iOS Safari/Firefox.
const SUPPORTS_FIELD_SIZING =
  typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content") === true;

/**
 * ChatInput — campo de dos niveles con textarea autogrow.
 *
 * Layout: arriba el texto; abajo, de izquierda a derecha,
 *   + (menú de recursos) · 🛡 (private mode toggle) · motor de imagen · complemento · … · modelo · llamada · 🎤 · → (send)
 *
 * Send button SOLO visible si hay texto o loading. Si loading → Square (stop).
 *
 * Reglas:
 * - Min height ≈ 104 (dos niveles)
 * - Max 6 líneas antes de scroll interno
 * - Enter envía, Shift+Enter newline
 * - Mobile: hide-on-keyboard removed (queremos input visible siempre)
 */
export const ChatInput = forwardRef<HTMLTextAreaElement, ChatInputProps>(
  (
    {
      onSend,
      onStop,
      loading = false,
      queuedCount = 0,
      privateMode = false,
      onTogglePrivate,
      placeholder = "Pregúntale a Noa",
      autoSendVoice = false,
      imageEngine,
      onImageEngineChange,
    voiceLive = false,
    conversationId = null,
    onVoiceLiveEnd,
      messages,
      complementsPack = false,
      onActivity,
    },
    ref,
  ) => {
    const [value, setValue] = useState("");
    const [attachments, setAttachments] = useState<AttachedFile[]>([]);
    const [voiceActive, setVoiceActive] = useState(false);
    const [complement, setComplement] = useState<Complement | null>(null);
    const internalRef = useRef<HTMLTextAreaElement>(null);
    const boxRef = useRef<HTMLDivElement>(null);
    /** Texto que espera a que se elija el archivo («Analizar archivo»). */
    const promptAfterPick = useRef<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = (ref as React.RefObject<HTMLTextAreaElement>) ?? internalRef;

    const hasContent = value.trim().length > 0 || attachments.length > 0;

    // S332 F1 — en escritorio, al abrir/cambiar de conversación el cursor ya está en el
    // input: nadie debería hacer click para empezar a escribir. En touch NO: enfocar
    // levanta el teclado y tapa media pantalla sin que la persona lo haya pedido.
    useEffect(() => {
      if (isCoarsePointer) return;
      const id = requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(id);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [conversationId]);

    // S209 — "Editar esta" del visor de imágenes: prellena el input con la
    // referencia EXACTA de la imagen elegida. Sin esto no había manera de
    // señalar cuál de varias imágenes editar y la edición caía sobre la
    // última de la sesión.
    useEffect(() => {
      const onEditImage = (e: Event) => {
        const url = (e as CustomEvent<{ url?: string }>).detail?.url;
        if (!url) return;
        setValue((prev) => {
          // S209 — el prefill dice "sobre esta imagen", NO "editá".
          // Antes decía "Editá esta imagen" y eso forzaba el marco de edición:
          // ante "dámelo plano para impresión" Noa pasaba la pieza por el
          // modelo de edición, que la redibuja y corre los colores de marca
          // (medido: morado #562C77 → #3d0f53). Con una referencia neutra,
          // Noa decide si corresponde editar o regenerar.
          const prefix = `Sobre esta imagen (${url}): `;
          return prev.trim() ? `${prefix}${prev.trim()}` : prefix;
        });
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          adjustHeight();
          const end = el.value.length;
          el.setSelectionRange(end, end);
          el.scrollTop = el.scrollHeight;
        });
      };
      window.addEventListener("noa-edit-image", onEditImage);
      return () => window.removeEventListener("noa-edit-image", onEditImage);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** Deja una instrucción lista para completar. Un borrador empezado no se pierde. */
    const composeText = (text: string) => {
      setValue((prev) => {
        if (!prev.trim()) return text;
        // Repetir el atajo no borra lo que ya se completó.
        return prev.includes(text.trim()) ? prev : `${prev.trimEnd()}\n${text}`;
      });
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        adjustHeight();
        el.setSelectionRange(el.value.length, el.value.length);
        el.scrollTop = el.scrollHeight;
      });
    };
    // Atajos del inicio (Pedidos, Cobranza, Cotizar).
    useEffect(() => {
      const onCompose = (e: Event) => {
        const text = (e as CustomEvent<{ text?: string }>).detail?.text;
        if (text) composeText(text);
      };
      window.addEventListener("noa-compose", onCompose);
      return () => window.removeEventListener("noa-compose", onCompose);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleVoiceStart = () => setVoiceActive(true);
    const handleVoiceCancel = () => setVoiceActive(false);
    // S322 — llamada en tiempo real (reemplaza el pill mientras dura)
    const [liveActive, setLiveActive] = useState(false);
    const handleLiveStart = () => setLiveActive(true);
    const handleLiveEnd = (convId: string | null) => {
      setLiveActive(false);
      onVoiceLiveEnd?.(convId);
    };
    // El logotipo del inicio se acelera 640 ms con cada tecla y sigue a la voz.
    const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const talking = voiceActive || liveActive;
    useEffect(() => {
      onActivity?.(talking ? "listening" : "idle");
      return () => clearTimeout(typingTimer.current);
    }, [talking, onActivity]);
    const noteTyping = () => {
      if (!onActivity) return;
      clearTimeout(typingTimer.current);
      onActivity("typing");
      typingTimer.current = setTimeout(() => onActivity("idle"), 640);
    };
    const handleVoiceTranscript = (text: string) => {
      setVoiceActive(false);
      if (autoSendVoice) {
        // Send directo sin mostrar texto en el input — UX más rápida.
        // Si ya había texto tipeado, se combina (no se descarta).
        const combined = value.trim() ? `${value.trim()} ${text}` : text;
        void onSend(combined, attachments.length > 0 ? attachments : undefined, complement?.id);
        setValue("");
        setAttachments([]);
        setComplement(null);
      } else {
        // Populate el input para que el user edite antes de send
        setValue((prev) => (prev ? `${prev} ${text}` : text));
        // S158-b: en iOS Safari field-sizing no existe → sin adjustHeight el
        // textarea no crece con el dictado y el texto queda oculto.
        // S200: tras insertar una transcripción larga, llevar el scroll al final
        // (cursor incluido) para que el user vea dónde quedó, no el inicio.
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          adjustHeight();
          el.scrollTop = el.scrollHeight;
          const end = el.value.length;
          el.setSelectionRange(end, end);
        });
      }
    };

    /** `prompt`: instrucción que se escribe recién cuando se eligió un archivo. */
    const pickFiles = (prompt: string | null = null) => {
      promptAfterPick.current = prompt;
      fileInputRef.current?.click();
    };

    const handleFilesPicked = async (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = ""; // reset input para permitir re-selección del mismo archivo
      const prompt = promptAfterPick.current;
      promptAfterPick.current = null;
      if (files.length === 0) return;

      const next: AttachedFile[] = [];
      for (const f of files) {
        if (f.size > MAX_FILE_SIZE) {
          toast.error(`"${f.name}" excede 25 MB y fue ignorado.`);
          continue;
        }
        try {
          const base64 = await readFileAsBase64(f);
          const isImage = IMAGE_MIMES.includes(f.type) || f.type.startsWith("image/");
          const att: AttachedFile = {
            kind: isImage ? "image" : "doc",
            name: f.name,
            size: f.size,
            mime: f.type || "application/octet-stream",
            base64,
          };
          if (isImage) {
            att.previewUrl = `data:${att.mime};base64,${base64}`;
          }
          next.push(att);
        } catch (err) {
          console.warn("[ChatInput] file read failed", err);
        }
      }
      setAttachments((prev) => [...prev, ...next]);
      if (prompt && next.length > 0) composeText(prompt);
    };

    const removeAttachment = (idx: number) => {
      setAttachments((prev) => prev.filter((_, i) => i !== idx));
    };

    const adjustHeight = () => {
      const el = textareaRef.current;
      if (!el) return;
      // Chrome/Edge/Android: field-sizing:content ya dimensiona el textarea solo.
      // Meter style.height acá pelea con el sizing nativo (medía scrollHeight sobre
      // un textarea ya expandido → altura mal con texto largo). Salir y dejar al CSS.
      if (SUPPORTS_FIELD_SIZING) return;
      // Fallback iOS Safari / Firefox (sin field-sizing): resize manual.
      el.style.height = "auto";
      const max = 160; // ~6 líneas
      el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    };

    const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setValue(e.target.value);
      noteTyping();
      requestAnimationFrame(adjustHeight);
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // S161: touch = Enter inserta newline, nunca envía (ver isCoarsePointer)
      if (isCoarsePointer) return;
      // S158-b: guard de composición — dictado iOS/autocorrect/IME con marked
      // text activo disparaba send con texto a medio commit (mensajes cortados)
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void send();
      }
    };

    const send = async () => {
      const text = value.trim();
      // S163: ya NO bloqueamos por loading — useChat encola el mensaje y lo
      // envía cuando Noa termine el turno en curso.
      if (!text && attachments.length === 0) return;
      // Limpieza optimista (UX instantánea) + restore si el envío falla —
      // antes un fallo de createConversation perdía el mensaje tipeado (S158-b)
      const prevValue = value;
      const prevAttachments = attachments;
      const prevComplement = complement;
      setValue("");
      setAttachments([]);
      setComplement(null);
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
      });
      const ok = await Promise.resolve(
        onSend(text, prevAttachments.length > 0 ? prevAttachments : undefined, prevComplement?.id),
      ).catch(() => false);
      if (ok === false) {
        setValue(prevValue);
        setAttachments(prevAttachments);
        setComplement(prevComplement);
        requestAnimationFrame(adjustHeight);
      }
    };

    return (
      // S161: barra más abajo estilo X — pb-0.5 + safe-bottom-tight
      // (mobile: ~22px bajo el pill vs 46px antes; desktop igual que antes)
      <div className="px-3 md:px-6 pb-0.5 md:pb-3 safe-bottom-tight">
        <div className="mx-auto max-w-[746px]">
          {/* S163: badge de cola — mensajes tipeados mientras Noa respondía */}
          {queuedCount > 0 && (
            <div className="flex items-center gap-1.5 mb-1.5 px-2">
              <span className="size-1.5 rounded-full bg-[var(--color-noa)] animate-pulse" />
              <span className="text-[11px] text-white/60 mono tracking-tight">
                {queuedCount === 1
                  ? "1 mensaje en cola — se envía cuando Noa termine"
                  : `${queuedCount} mensajes en cola — se envían cuando Noa termine`}
              </span>
            </div>
          )}

          {/* Attachments chips arriba del input — visibles también durante el
              dictado (S161: que se vea que la imagen sigue adjunta) */}
          {attachments.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap mb-2 px-1">
              {attachments.map((att, i) => (
                <AttachmentChip key={`${att.name}-${i}`} att={att} onRemove={() => removeAttachment(i)} />
              ))}
            </div>
          )}

          {/* Voice recording inline reemplaza el pill */}
          <AnimatePresence mode="wait" initial={false}>
            {voiceActive && (
              <VoiceBar
                key="voice-bar"
                onTranscript={handleVoiceTranscript}
                onCancel={handleVoiceCancel}
              />
            )}
            {liveActive && (
              <VoiceLiveBar
                key="voice-live-bar"
                conversationId={conversationId}
                onEnd={handleLiveEnd}
              />
            )}
          </AnimatePresence>

          {!voiceActive && !liveActive && (
          <div
            ref={boxRef}
            data-writing={hasContent || undefined}
            // 4.4: campo de dos niveles (texto arriba, controles abajo). El contorno
            // vive en .magic-border (globals.css): degradado fino y giro al escribir.
            className="magic-border flex flex-col gap-1 px-2.5 pt-2 pb-2 rounded-[20px] md:rounded-[22px]"
          >
            {/* Textarea autogrow */}
            <textarea
              ref={textareaRef}
              value={value}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              placeholder={placeholder}
              rows={1}
              enterKeyHint={isCoarsePointer ? "enter" : "send"}
              className={cn(
                "w-full resize-none bg-transparent text-[var(--color-text)]",
                "placeholder:text-[var(--color-text-subtle)]",
                "text-[16px] leading-6 px-2 py-2",
                "outline-none border-none focus:outline-none focus:ring-0",
                // Con poca altura y teclado abierto el texto cede: «Enviar» (única vía en táctil)
                // tiene que seguir a la vista.
                "min-h-[44px] max-h-[max(44px,min(160px,calc(var(--vvh,100dvh)-140px)))]",
              )}
              style={{ fieldSizing: "content" } as React.CSSProperties}
            />

            <div className="flex items-center gap-1">
            {/* Attach + (multiple files).
                S239: el <input type=file> vive ACÁ ADENTRO, superpuesto al
                botón, y NO puede ser `hidden`. El menú "Fototeca / Tomar foto /
                Seleccionar archivos" es el action sheet NATIVO de iOS y se
                ancla al rect del input: con `display:none` el rect es 0×0 en el
                origen del contenedor → el popover salía flotando arriba, en
                medio del chat, desconectado del +. Con geometría real sobre el
                botón, el sheet apunta al + (o sube desde abajo en iPhone).
                opacity-0 (no `hidden`/`visibility`) para conservar el rect. */}
            <div className="relative shrink-0">
              <ResourcesMenu
                boxRef={boxRef}
                messages={messages}
                complementsPack={complementsPack}
                onPickFiles={pickFiles}
                onCompose={composeText}
                onComplement={(next) => {
                  setComplement(next);
                  requestAnimationFrame(() => textareaRef.current?.focus());
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,application/pdf,text/plain,text/csv,.md,.json,.txt,.pdf,.csv"
                onChange={handleFilesPicked}
                tabIndex={-1}
                aria-hidden
                className="absolute inset-0 size-full opacity-0 pointer-events-none"
              />
            </div>

            {/* Private mode toggle */}
            {onTogglePrivate && (
              <IconButton
                icon={<Shield className={cn("size-[18px]", privateMode && "text-[var(--color-noa)]")} />}
                label={privateMode ? "Modo privado activo" : "Modo privado"}
                variant="ghost"
                size="md"
                onClick={onTogglePrivate}
                active={privateMode}
                className="shrink-0"
              />
            )}

            {/* S228 — motor de generación de imágenes */}
            {imageEngine && onImageEngineChange && (
              <ImageEnginePicker
                engine={imageEngine}
                onChange={onImageEngineChange}
                className="shrink-0"
              />
            )}

            {complement && (
              <span className="min-w-0 inline-flex items-center gap-1.5 h-8 rounded-full border border-[var(--color-border-hi)] bg-[var(--color-hi)] pl-2.5 pr-1 text-[13px] text-[var(--color-text)]">
                <complement.icon className="size-[15px] shrink-0" style={{ color: complement.color }} aria-hidden />
                <span className="truncate">{complement.handle}</span>
                <button
                  type="button"
                  onClick={() => setComplement(null)}
                  aria-label={`Quitar ${complement.handle}`}
                  className="relative shrink-0 size-6 rounded-full flex items-center justify-center text-[var(--color-text-muted)] hover:text-white hover:bg-white/[0.08] after:absolute after:-inset-2 after:content-['']"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            )}

            <div className="flex-1 min-w-0" />

            {/* NOA 4.4 — selector de modelo sólo en escritorio; en móvil está en TopBar */}
            <div className="hidden md:block shrink-0">
              <ComposerModelPicker />
            </div>

            {/* S322 — llamada en tiempo real: sólo con el flag `voice_live` del usuario */}
            {!loading && voiceLive && (
              <IconButton
                icon={<VoiceBars />}
                label="Llamar a Noa"
                variant="ghost"
                size="md"
                onClick={handleLiveStart}
                className="shrink-0"
              />
            )}
            {/* Right actions — mic SIEMPRE disponible (S161: antes desaparecía
                con texto/adjuntos y no se podía seguir dictando) */}
            {!loading && (
              <IconButton
                icon={<Mic className="size-[18px]" />}
                label="Hablar a Noa"
                variant="ghost"
                size="md"
                onClick={handleVoiceStart}
                className="shrink-0"
              />
            )}
            <AnimatePresence mode="wait" initial={false}>
              {loading && !hasContent ? (
                // S163: stop solo cuando NO hay texto tipeado — si el user
                // escribe mid-stream, el botón vuelve a ser send (encola).
                <motion.div
                  key="stop"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.15 }}
                  className="shrink-0"
                >
                  <IconButton
                    icon={<Square className="size-3.5 fill-current" />}
                    label="Detener generación"
                    variant="primary"
                    size="md"
                    onClick={onStop}
                  />
                </motion.div>
              ) : hasContent ? (
                <motion.div
                  key="send"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.15 }}
                  className="shrink-0"
                >
                  <IconButton
                    icon={<ArrowUp className="size-[18px]" strokeWidth={2.5} />}
                    label="Enviar"
                    variant="primary"
                    size="md"
                    onClick={send}
                    className="active:scale-90"
                  />
                </motion.div>
              ) : null}
            </AnimatePresence>
            </div>
          </div>
          )}
        </div>
      </div>
    );
  },
);
ChatInput.displayName = "ChatInput";

// ============================================================================
// Menú de recursos (+)
// ============================================================================

/** Barras de voz lima (4.4). */
function VoiceBars() {
  return (
    <span className="noa-bars" aria-hidden>
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

interface ChatFile {
  key: string;
  name: string;
  detail: string;
  image: boolean;
  /** Sin acción: documento que subió la persona (el chat sólo guarda su nombre). */
  open?: () => void;
}

const SENT_FILE_MARK = "📎 ";

/** Archivos e imágenes de la conversación, los últimos primero. */
function chatFiles(messages: ChatMessage[], onViewImage: (url: string) => void): ChatFile[] {
  const files: ChatFile[] = [];
  for (const m of messages) {
    if (m.image) {
      const url = m.image;
      files.push({
        key: `${m.id}-img`,
        name: m.role === "user" ? "Imagen que enviaste" : "Imagen de Noa",
        detail: "Imagen",
        image: true,
        // En el visor: la recién enviada es `data:` y el navegador no la abre en una pestaña.
        open: () => onViewImage(url),
      });
    }
    if (m.role === "user" && m.content.startsWith(SENT_FILE_MARK)) {
      files.push({
        key: `${m.id}-doc`,
        name: m.content.slice(SENT_FILE_MARK.length).split("\n")[0],
        detail: "Lo enviaste tú",
        image: false,
      });
    }
    for (const f of m.attachments ?? []) {
      files.push({
        key: f.file_id,
        name: f.name,
        detail: f.size ? formatSize(f.size) : "Archivo",
        image: f.kind === "image",
        open: () => void openChatFile(f.file_id),
      });
    }
  }
  return files.reverse();
}

/** La pestaña se abre en el mismo toque: Safari bloquea la que se abre después de esperar. */
async function openChatFile(fileId: string) {
  const win = window.open("", "_blank");
  try {
    const { url } = await getChatFileUrl(fileId, true);
    if (win) win.location.href = url;
    else window.location.href = url;
  } catch {
    win?.close();
    toast.error("No se pudo abrir el archivo.");
  }
}

type MenuView = "main" | "complements" | "files";

/**
 * ResourcesMenu — el «+» del campo (4.4): ocupa el ancho del campo y sube desde él.
 *
 * «Subir archivo o foto» dispara el mismo `<input type=file>` de siempre dentro del toque, así
 * iOS sigue mostrando su hoja nativa (Fototeca / Tomar foto / Archivos).
 */
function ResourcesMenu({
  boxRef,
  messages = [],
  complementsPack,
  onPickFiles,
  onCompose,
  onComplement,
}: {
  boxRef: React.RefObject<HTMLDivElement | null>;
  messages?: ChatMessage[];
  complementsPack: boolean;
  onPickFiles: (prompt?: string | null) => void;
  onCompose: (text: string) => void;
  onComplement: (complement: Complement) => void;
}) {
  const [view, setView] = useState<MenuView>("main");
  const [viewer, setViewer] = useState<string | null>(null);
  const [anchor, setAnchor] = useState({ width: 320, side: 8, align: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** La acción elegida ya puso el foco donde va: el menú no se lo devuelve al «+». */
  const keepFocus = useRef(false);

  const handleOpenChange = (open: boolean) => {
    if (!open) return;
    keepFocus.current = false;
    setView("main");
    const box = boxRef.current?.getBoundingClientRect();
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (box && trigger) {
      setAnchor({ width: box.width, side: trigger.top - box.top + 7, align: box.left - trigger.left });
    }
  };

  const show = (next: MenuView) => (e: Event) => {
    e.preventDefault(); // no cierra: cambia de lista
    setView(next);
    requestAnimationFrame(() => contentRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
  };
  const write = (text: string) => () => {
    keepFocus.current = true;
    onCompose(text);
  };

  const files = view === "files" ? chatFiles(messages, setViewer) : [];
  const complements = COMPLEMENTS.filter((c) => complementsPack || !c.pack);

  return (
    <>
    <DM.Root onOpenChange={handleOpenChange}>
      <DM.Trigger asChild>
        <IconButton
          ref={triggerRef}
          icon={<Plus className="size-[20px]" strokeWidth={2.2} />}
          label="Adjuntar archivos"
          variant="ghost"
          size="md"
          className="data-[state=open]:bg-[var(--color-hi)] data-[state=open]:text-white"
        />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content
          ref={contentRef}
          side="top"
          align="start"
          sideOffset={anchor.side}
          alignOffset={anchor.align}
          collisionPadding={8}
          aria-label="Añadir recursos"
          onCloseAutoFocus={(e) => {
            if (keepFocus.current) e.preventDefault();
          }}
          style={{ width: anchor.width }}
          className="z-50 p-1.5 rounded-[18px] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto overscroll-contain bg-[var(--color-bg-overlay)] border border-[#27272b] shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
        >
          {view === "main" && (
            <>
              <MenuRow icon={Paperclip} title="Subir archivo o foto" hint="Desde este dispositivo" onSelect={() => onPickFiles()} />
              <MenuRow
                icon={Layers}
                color="#86a6ff"
                title="Creación de imágenes"
                hint="Abrir proyectos y lienzo"
                onSelect={() => navigate({ kind: "creacion-imagenes" })}
              />
              <MenuRow
                icon={BadgeDollarSign}
                color="#50bfff"
                title="Cotizar"
                hint="Preparar una cotización"
                onSelect={write("Quiero preparar una cotización para ")}
              />
              <MenuRow
                icon={ScanText}
                color="#a678ff"
                title="Analizar archivo"
                hint="Revisar datos y documentos"
                onSelect={() => {
                  keepFocus.current = true;
                  onPickFiles("Analiza este archivo y resume lo importante: ");
                }}
              />
              <MenuRow
                icon={Sparkles}
                color="#b6d94f"
                title="Crear contenido"
                hint="Redactar un texto de campaña"
                onSelect={write("Redacta un texto de campaña para ")}
              />
              <MenuRow
                icon={ListChecks}
                color="#68d6b4"
                title="Planificar"
                hint="Organizar el trabajo por pasos"
                onSelect={write("Ayúdame a planificar, paso a paso, ")}
              />
              <DM.Separator className="my-1 mx-2 h-px bg-[var(--color-border)]" />
              <MenuRow icon={AtSign} color="#53ddfa" title="Complementos" hint="Menciones @ de Noa" more onSelect={show("complements")} />
              <MenuRow icon={Files} title="Archivos del chat" hint="Lo que ya está en esta conversación" more onSelect={show("files")} />
            </>
          )}

          {view !== "main" && (
            <MenuRow
              icon={ChevronLeft}
              title={view === "complements" ? "Complementos" : "Archivos del chat"}
              hint="Volver"
              onSelect={show("main")}
            />
          )}

          {view === "complements" &&
            complements.map((c) => (
              <MenuRow
                key={c.id}
                icon={c.icon}
                color={c.color}
                title={c.title}
                hint={`${c.hint} · ${c.handle}`}
                onSelect={() => {
                  keepFocus.current = true;
                  onComplement(c);
                }}
              />
            ))}

          {view === "files" && files.length === 0 && (
            <>
              <p className="px-3 py-2 text-[13.5px] text-[var(--color-text-muted)]">Noa todavía no entregó archivos en este chat.</p>
              <MenuRow icon={Paperclip} title="Subir archivo o foto" hint="Desde este dispositivo" onSelect={() => onPickFiles()} />
            </>
          )}
          {files.map((f) => (
            <MenuRow key={f.key} icon={f.image ? ImageIcon : FileText} title={f.name} hint={f.detail} onSelect={f.open} />
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
    <AnimatePresence>{viewer && <ImageLightbox url={viewer} onClose={() => setViewer(null)} />}</AnimatePresence>
    </>
  );
}

function MenuRow({
  icon: Icon,
  title,
  hint,
  color,
  more = false,
  onSelect,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  color?: string;
  more?: boolean;
  onSelect?: (e: Event) => void;
}) {
  return (
    <DM.Item
      onSelect={onSelect}
      disabled={!onSelect}
      className="flex items-center gap-3 px-2.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] rounded-[10px] text-[14px] text-[var(--color-text)] cursor-pointer data-[disabled]:cursor-default outline-none data-[highlighted]:bg-[var(--color-hi)]"
    >
      <Icon className="size-[17px] shrink-0 text-[var(--color-text-muted)]" style={{ color }} strokeWidth={1.9} aria-hidden />
      <span className="shrink-0 max-w-[62%] truncate">{title}</span>
      <span className="flex-1 min-w-0 truncate text-[13.5px] text-[var(--color-text-subtle)]">{hint}</span>
      {more && <ChevronRight className="size-4 shrink-0 text-[var(--color-text-subtle)]" aria-hidden />}
    </DM.Item>
  );
}

// ============================================================================
// Helpers
// ============================================================================

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("FileReader returned non-string"));
        return;
      }
      // result tiene formato "data:<mime>;base64,<b64>" — extraemos solo el b64
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface AttachmentChipProps {
  att: AttachedFile;
  onRemove: () => void;
}

function AttachmentChip({ att, onRemove }: AttachmentChipProps) {
  return (
    <div
      className={cn(
        "group inline-flex items-center gap-2 pl-1.5 pr-2 py-1.5",
        "bg-white/[0.04] border border-white/[0.10] rounded-xl",
        "text-[12px] text-white/85 max-w-[220px]",
      )}
    >
      {att.kind === "image" && att.previewUrl ? (
        <img
          src={att.previewUrl}
          alt=""
          className="size-9 rounded-lg object-cover shrink-0"
        />
      ) : (
        <div className="size-9 rounded-lg bg-white/[0.08] flex items-center justify-center shrink-0">
          {att.kind === "image" ? (
            <ImageIcon className="size-4 text-white/70" />
          ) : (
            <FileText className="size-4 text-white/70" />
          )}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="truncate font-medium text-white/95 text-[12px]">{att.name}</p>
        <p className="mono text-[10px] text-white/45 tracking-tight">{formatSize(att.size)}</p>
      </div>
      <button
        onClick={onRemove}
        // S158-b: hit area extendida a ~36px via pseudo-element (el visual
        // sigue 20px) — antes el target real era 20px, frustrante en touch
        className="relative shrink-0 size-5 rounded-full bg-white/[0.06] hover:bg-white/[0.15] flex items-center justify-center after:absolute after:-inset-2 after:content-['']"
        aria-label="Quitar archivo"
      >
        <X className="size-3 text-white/70" />
      </button>
    </div>
  );
}
