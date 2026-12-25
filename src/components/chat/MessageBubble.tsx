import { memo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { AlertTriangle } from "lucide-react";
import { NoaAnimatedLogo, NoaInkMark } from "@/components/brand/NoaAnimatedLogo";
import { CardRenderer } from "./CardRenderer";
import { FileAttachments } from "./FileAttachments";
import { SendCards } from "./SendCards";
import { LazyNoaMarkdown as NoaMarkdown } from "./LazyNoaMarkdown";
import { ImageLightbox } from "@/components/shared/ImageLightbox";
import { parseCards } from "@/lib/cards";
import { cfImageVariant } from "@/lib/imageTransform";
import type { ChatMessage } from "@/types/api";

interface MessageBubbleProps {
  message: ChatMessage;
  showAvatar: boolean;
  /** La persona detuvo esta respuesta: queda en gris, no como terminada. */
  stopped?: boolean;
}

export const MessageBubble = memo(function MessageBubble({
  message,
  showAvatar,
  stopped = false,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  // S163: tap en imagen → lightbox con botón Descargar (share sheet iOS)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  if (isUser) {
    return (
      <div className="flex justify-end px-4 md:px-6 py-1.5">
        <div className="max-w-[86%] md:max-w-[80%]">
          <div className="bg-[var(--color-rail)] text-[var(--color-text)] rounded-[17px] rounded-br-[4px] px-4 py-2.5 text-[16px] leading-[1.6] border border-[var(--color-border)]">
            <NoaMarkdown content={message.content} plain />
          </div>
          {message.image && (
            <div className="mt-2 flex justify-end">
              <img
                src={cfImageVariant(message.image, 560)}
                alt=""
                loading="lazy"
                decoding="async"
                onClick={() => setLightboxUrl(message.image!)}
                onError={(e) => {
                  // S263: /cdn-cgi/image/ falla a veces con el original intacto
                  // en R2 → fallback al original (lo mismo que pide el lightbox)
                  if (message.image && e.currentTarget.src !== message.image) {
                    e.currentTarget.src = message.image;
                  }
                }}
                className="block w-full max-w-[280px] h-auto rounded-xl border border-white/[0.06] cursor-zoom-in"
              />
            </div>
          )}
        </div>
        <AnimatePresence>
          {lightboxUrl && (
            <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />
          )}
        </AnimatePresence>
      </div>
    );
  }

  // S242: aviso de estado (error / sin respuesta) — componente propio, NUNCA
  // markdown dentro de `message.content`. Así el aviso no puede quedar pegado
  // arriba de una respuesta que sí llegó: es su propia burbuja o no está.
  if (message.notice === "error" || message.notice === "silent") {
    return (
      <div className="flex flex-col gap-1.5 px-4 md:px-6 py-2">
        {showAvatar && <NoaInkMark state="error" />}
        <div className="min-w-0 pl-3">
          <div
            role="status"
            className="inline-flex items-start gap-2 rounded-xl border border-amber-300/20 bg-amber-400/[0.07] px-3 py-2 text-[14px] leading-[1.5] text-amber-100/85"
          >
            <AlertTriangle size={15} className="shrink-0 mt-[3px] text-amber-300/80" />
            <span>{message.content}</span>
          </div>
        </div>
      </div>
    );
  }

  // S164: el modelo a veces incrusta la imagen generada TAMBIÉN como markdown
  // ![...](url) en su texto → se veía DOBLE en la burbuja (markdown + bloque
  // message.image). Si la URL coincide con message.image, sacarla del texto.
  const dedupedContent = message.image
    ? message.content.replace(
        /!\[[^\]]*\]\(\s*<?([^)\s]+)>?\s*\)/g,
        (full, url: string) => (url === message.image ? "" : full),
      )
    : message.content;

  // Assistant: parsear card markers
  const segments = parseCards(dedupedContent);

  // S332 (identidad iOS, decisión de Jesús 2026-08-22): el wordmark va ARRIBA del texto, no al
  // costado —el avatar se comía ~34px de columna en CADA línea— y sólo en la primera respuesta
  // de una tanda (repetirlo cada dos párrafos lo vuelve ruido). La respuesta usa todo el ancho
  // del contenedor; la única concesión es una sangría de 12px bajo el logo.
  return (
    <div className="flex flex-col gap-1.5 px-4 md:px-6 py-2">
      {showAvatar && <NoaInkMark state={message.notice === "interrupted" ? "error" : stopped ? "stopped" : "done"} />}
      <div className="min-w-0 space-y-3 pl-3">
        {segments.map((seg, i) =>
          seg.kind === "text" ? (
            <div
              key={i}
              className="prose-noa"
            >
              <NoaMarkdown content={seg.content} />
            </div>
          ) : (
            <CardRenderer key={i} card={seg.card} />
          ),
        )}
        {message.image && (
          /* S158-b: variante 960px (no el PNG original multi-MB), lazy, y
             aspect-ratio reservado → sin salto de layout al cargar (las
             generadas son ~95% cuadradas, mismo supuesto que GalleryPage) */
          <img
            src={cfImageVariant(message.image, 960)}
            alt=""
            loading="lazy"
            decoding="async"
            onClick={() => setLightboxUrl(message.image!)}
            onError={(e) => {
              // S263: /cdn-cgi/image/ falla a veces con el original intacto
              // en R2 → fallback al original (lo mismo que pide el lightbox)
              if (message.image && e.currentTarget.src !== message.image) {
                e.currentTarget.src = message.image;
              }
            }}
            style={
              message.image_width && message.image_height
                ? { aspectRatio: `${message.image_width} / ${message.image_height}` }
                : { aspectRatio: "1 / 1" }
            }
            className="block w-full max-w-[480px] h-auto rounded-xl border border-white/[0.06] object-cover cursor-zoom-in"
          />
        )}
        {/* S338 (ADR 0063): archivos que Noa entregó — PDFs, fotos de clientes. */}
        {message.attachments && message.attachments.length > 0 && (
          <FileAttachments files={message.attachments} />
        )}
        {/* S347 (ADR 0077): envío en espera de confirmación — tarjeta del servidor, fuera del Markdown. */}
        {message.send_cards && message.send_cards.length > 0 && (
          <SendCards cards={message.send_cards} />
        )}
        {/* S242: el turno escribió pero la conexión murió antes del `done`.
            La advertencia va AL PIE de su propia respuesta — el sondeo de
            reconciliación la reemplaza sola si el backend sí la persistió. */}
        {message.notice === "interrupted" && (
          <div className="flex items-center gap-1.5 text-[13px] leading-[1.4] text-amber-200/70">
            <AlertTriangle size={13} className="shrink-0" />
            <span>La conexión se cortó — puede faltar el final.</span>
          </div>
        )}
      </div>
      <AnimatePresence>
        {lightboxUrl && (
          <ImageLightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />
        )}
      </AnimatePresence>
    </div>
  );
});

/** El modelo no avisa cuánto falta: la tinta avanza rápido al principio y nunca llega a llenarse. */
const writingProgress = (length: number) => 1 - Math.exp(-length / 700);

/**
 * LiveMessage — la respuesta que NOA está escribiendo, antes de volverse un `ChatMessage`.
 *
 * Mismo esqueleto que la burbuja final (no salta al terminar), con el logotipo vivo arriba:
 * azul mientras piensa, dorado con una herramienta, de dorado a verde mientras escribe.
 */
export function LiveMessage({ text, hint }: { text: string; hint?: string | null }) {
  const segments = text ? parseCards(text) : [];
  const lastTextIdx = segments.reduce((acc, seg, i) => (seg.kind === "text" ? i : acc), -1);
  const working = Boolean(hint) && hint !== "Pensando…";
  const state = working ? "tool" : text ? "writing" : "thinking";
  return (
    <div className="flex flex-col gap-1.5 px-4 md:px-6 py-2" data-testid="live-message">
      <NoaAnimatedLogo variant="inline" state={state} progress={writingProgress(text.length)} />
      <div className="min-w-0 space-y-3 pl-3">
        {!text && <p className="text-[15px] text-[var(--color-text-muted)]">{hint ?? "Pensando…"}</p>}
        {segments.map((seg, i) =>
          seg.kind === "text" ? (
            <div key={i} className={i === lastTextIdx ? "prose-noa stream-caret" : "prose-noa"}>
              <NoaMarkdown content={seg.content} />
            </div>
          ) : (
            <CardRenderer key={i} card={seg.card} />
          ),
        )}
      </div>
    </div>
  );
}
