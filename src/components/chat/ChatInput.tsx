import { forwardRef, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowUp, Mic, Phone, Plus, Shield, Square, X, FileText, Image as ImageIcon } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { VoiceBar } from "./VoiceBar";
import { VoiceLiveBar } from "./VoiceLiveBar";
import { ImageEnginePicker } from "./ImageEnginePicker";
import { ComposerModelPicker } from "./ModelPicker";
import type { ImageEngine } from "@/lib/imageEngine";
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
  onSend: (text: string, attachments?: AttachedFile[]) => void | boolean | Promise<void | boolean>;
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
}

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
 *   + (attach) · 🛡 (private mode toggle) · motor de imagen · … · modelo · 🎤 · llamada · → (send)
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
    },
    ref,
  ) => {
    const [value, setValue] = useState("");
    const [attachments, setAttachments] = useState<AttachedFile[]>([]);
    const [voiceActive, setVoiceActive] = useState(false);
    const internalRef = useRef<HTMLTextAreaElement>(null);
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

    const handleVoiceStart = () => setVoiceActive(true);
    const handleVoiceCancel = () => setVoiceActive(false);
    // S322 — llamada en tiempo real (reemplaza el pill mientras dura)
    const [liveActive, setLiveActive] = useState(false);
    const handleLiveStart = () => setLiveActive(true);
    const handleLiveEnd = (convId: string | null) => {
      setLiveActive(false);
      onVoiceLiveEnd?.(convId);
    };
    const handleVoiceTranscript = (text: string) => {
      setVoiceActive(false);
      if (autoSendVoice) {
        // Send directo sin mostrar texto en el input — UX más rápida.
        // Si ya había texto tipeado, se combina (no se descarta).
        const combined = value.trim() ? `${value.trim()} ${text}` : text;
        void onSend(combined, attachments.length > 0 ? attachments : undefined);
        setValue("");
        setAttachments([]);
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

    const handleAttachClick = () => {
      fileInputRef.current?.click();
    };

    const handleFilesPicked = async (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = ""; // reset input para permitir re-selección del mismo archivo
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
      setValue("");
      setAttachments([]);
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
      });
      const ok = await Promise.resolve(
        onSend(text, prevAttachments.length > 0 ? prevAttachments : undefined),
      ).catch(() => false);
      if (ok === false) {
        setValue(prevValue);
        setAttachments(prevAttachments);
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
              <IconButton
                icon={<Plus className="size-[20px]" strokeWidth={2.2} />}
                label="Adjuntar archivos"
                variant="ghost"
                size="md"
                onClick={handleAttachClick}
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

            <div className="flex-1 min-w-0" />

            {/* NOA 4.4 — selector de modelo sólo en escritorio; en móvil está en TopBar */}
            <div className="hidden md:block shrink-0">
              <ComposerModelPicker />
            </div>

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
            {/* S322 — llamada en tiempo real: sólo con el flag `voice_live` del usuario */}
            {!loading && voiceLive && (
              <IconButton
                icon={<Phone className="size-[18px]" />}
                label="Llamar a Noa"
                variant="ghost"
                size="md"
                onClick={handleLiveStart}
                className="shrink-0 text-[var(--color-noa)]"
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
