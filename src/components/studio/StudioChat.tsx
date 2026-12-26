import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ArrowUp,
  ChevronDown,
  CircleAlert,
  Clock,
  Folder,
  MessageCircle,
  PanelLeft,
  Plus,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import {
  GROK_MAX_REFS,
  engineLabel,
  type EngineId,
  type StudioMessage,
  type StudioPlan,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";
import { StudioBusy } from "./StudioBusy";
import { StudioEnginePicker } from "./StudioEnginePicker";
import { StudioMenu } from "./StudioMenu";
import "./studio44.css";

const FORMATS: [name: string, ratio: string, width: number, height: number][] = [
  ["Catálogo", "4:3", 1600, 1200],
  ["Retrato", "3:4", 1200, 1600],
  ["Pantalla", "16:9", 1920, 1080],
  ["Póster", "2:3", 1200, 1800],
  ["Panorama", "21:9", 2520, 1080],
  ["Vertical largo", "9:21", 1080, 2520],
  ["Instagram", "4:5", 1440, 1800],
  ["Cuadrado", "1:1", 1440, 1440],
  ["Historias", "9:16", 1440, 2560],
  ["Google Ads", "1.91:1", 1200, 628],
  ["Mural", "30:23", 2400, 1840],
  ["Horizontal", "3:2", 1800, 1200],
];

/** Los tres trazos del prototipo que no existen igual en la librería de íconos. */
const GLYPHS = {
  frame: "M3 5h18v14H3z",
  spark: "M10 4c.9 6.5 2.5 8.1 8 9-5.5.9-7.1 2.5-8 9-.9-6.5-2.5-8.1-8-9 5.5-.9 7.1-2.5 8-9zM19 2v6m-3-3h6",
  pin: "M8 3h8l-1 7 3 3v2H6v-2l3-3zm4 12v6",
};

function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={GLYPHS[name]} />
    </svg>
  );
}

export interface StudioChatProps {
  project: StudioProject;
  thread: StudioThread;
  /** Plan calculado con el borrador actual. */
  plan: StudioPlan;
  busy: boolean;
  /** Hubo un envío cuya respuesta se perdió (se salió del lienzo). */
  unconfirmed: boolean;
  /** Solicitud por la que se está preguntando al servidor. */
  recovering: string | null;
  /** Dónde queda guardado el trabajo. */
  saved: string;
  onDismissPending: () => void;
  /** Pregunta al servidor por una orden ya enviada: no genera ni cobra. */
  onRecover: (requestId: string) => void;
  onDraft: (text: string) => void;
  onSend: () => void;
  onAddImages: () => void;
  onMark: () => void;
  /** Usa una pieza como referencia y la nombra donde se escribió la arroba. */
  onMention: (assetId: string, at: number) => void;
  onRemoveRef: (assetId: string) => void;
  onEditPoint: (n: number) => void;
  onEngine: (engine: EngineId) => void;
  onOutput: (change: { width: number; height: number } | { count: number }) => void;
  onDirection: () => void;
  onReuse: (plan: StudioPlan) => void;
  onOpenPiece: (assetId: string) => void;
  onThreads: () => void;
  onNewThread: () => void;
  onResources: () => void;
  onCollapse: () => void;
  /** El campo de instrucciones: las acciones del lienzo escriben ahí y le pasan el foco. */
  prompt: RefObject<HTMLTextAreaElement | null>;
}

/** Conversación del hilo y compositor con las referencias `@Imagen N`. */
export function StudioChat(props: StudioChatProps) {
  const { project, thread, plan, busy, unconfirmed, recovering, saved, prompt } = props;
  const box = useRef<HTMLDivElement>(null);
  const hasKeyboard = useMediaQuery("(pointer: fine)");
  /** Se acaba de escribir una arroba: se ofrecen las imágenes. */
  /** Posición de la arroba recién escrita. */
  const [mentionAt, setMentionAt] = useState<number | null>(null);
  const byId = new Map(project.assets.map((a) => [a.id, a]));
  const images = project.assets.filter((a) => !a.note);
  const grokOver = plan.engine === "grok-imagine-image-2.0" && thread.selection.length > GROK_MAX_REFS;
  const live = busy && !unconfirmed;
  const ready = !busy && Boolean(thread.draft.trim() || thread.points.some((p) => p.note.trim()));
  const { width, height, count } = thread.direction.output;
  const format = FORMATS.find(([, , w, h]) => Math.abs((w * height) / (h * width) - 1) < 0.01);
  const title = /^Hilo \d+$/.test(thread.name)
    ? thread.messages.find((m) => m.from === "user")?.text || "Conversación nueva"
    : thread.name;

  /** Pedidos cuya orden sigue abierta en el servidor. */
  const open = new Set(thread.messages.flatMap((m) => (m.order && m.plan?.requestId ? [m.plan.requestId] : [])));
  /** Sólo la última respuesta de cada pedido ofrece recuperarlo. */
  const lastReply = new Map(thread.messages.flatMap((m) => (m.replyTo ? [[m.replyTo, m.id] as const] : [])));

  const toEnd = () => {
    const el = box.current;
    if (el && thread.messages.length) el.scrollTop = el.scrollHeight;
  };
  useEffect(toEnd, [thread.messages.length, thread.id, busy]);

  const recover = (requestId: string | undefined) =>
    requestId &&
    open.has(requestId) && (
      <button type="button" disabled={recovering !== null} onClick={() => props.onRecover(requestId)}>
        <RotateCcw />
        {recovering === requestId ? "Consultando…" : "Recuperar resultado"}
      </button>
    );

  const answer = (m: StudioMessage) => {
    const piece = m.result && byId.get(m.result.assetId);
    if (m.tone)
      return (
        <div className="nx-note" data-tone={m.tone} role="alert">
          {m.tone === "error" ? <CircleAlert aria-hidden /> : <TriangleAlert aria-hidden />}
          <b>{m.tone === "error" ? "No se creó la imagen" : "Envío sin confirmar"}</b>
          <p>{m.text}</p>
          {m.replyTo && open.has(m.replyTo) && lastReply.get(m.replyTo) === m.id && !live && (
            <div className="nx-actions">{recover(m.replyTo)}</div>
          )}
        </div>
      );
    return (
      <>
        <p>{m.text}</p>
        {piece && (
          <div className="nx-row">
            <button type="button" onClick={() => props.onOpenPiece(piece.id)} aria-label={`Ver en el lienzo: ${piece.name}`}>
              <img src={pieceSrc(piece)} alt="" onLoad={m === thread.messages.at(-1) ? toEnd : undefined} />
            </button>
          </div>
        )}
        {m.result && <small>{m.result.detail}</small>}
      </>
    );
  };

  return (
    <section id="nxSide" aria-label={`Conversación · ${thread.name}`}>
      <div className="nx-tabs">
        <button type="button" className="nx-btn on" aria-current="true">
          <MessageCircle />
          Chat
        </button>
        <button type="button" className="nx-btn" onClick={props.onResources}>
          <Folder />
          Recursos
        </button>
        <button type="button" className="nx-btn ml-auto" aria-label="Ocultar panel" title="Ocultar panel" onClick={props.onCollapse}>
          <PanelLeft />
        </button>
      </div>
      <div id="nxThreads44">
        <button type="button" className="nx-btn" title="Historial de conversaciones" onClick={props.onThreads}>
          <Clock />
          <span id="nxCurrentThread">{title}</span>
          <small id="nxThreadCount">{project.threads.length}</small>
          <ChevronDown />
        </button>
        <button type="button" className="nx-btn" aria-label="Nuevo hilo" title="Nuevo hilo" onClick={props.onNewThread}>
          <Plus />
        </button>
        <button type="button" className="nx-btn nx-phone" aria-label="Ver recursos" onClick={props.onResources}>
          <Folder />
        </button>
      </div>

      <div id="nxMessages" ref={box} aria-live="polite">
        {!thread.messages.length && (
          <div className="welcome44">
            <Glyph name="spark" />
            <strong>¿Qué vamos a diseñar?</strong>
            <p>Describe tu idea aquí. Añade una imagen o escribe @ para elegir una referencia.</p>
            <button type="button" onClick={props.onAddImages}>
              <Plus />
              Añadir imágenes
            </button>
            <button type="button" onClick={props.onMark}>
              <Glyph name="pin" />
              Marcar una zona
            </button>
          </div>
        )}
        {thread.messages.map((m) =>
          m.from === "user" ? (
            <div key={m.id} className="nx-user">
              {m.plan && m.plan.refs.length > 0 && (
                <div className="msgRefs44">
                  {m.plan.refs.map((r) => {
                    const asset = byId.get(r.id);
                    return (
                      asset && (
                        <button key={r.id} type="button" title={r.name} onClick={() => props.onOpenPiece(r.id)}>
                          <img src={pieceSrc(asset)} alt="" />
                          {r.tag}
                        </button>
                      )
                    );
                  })}
                </div>
              )}
              <p>{m.text}</p>
              {m.plan && m.plan.points.length > 0 && (
                <div className="pastPins44">
                  {m.plan.points.map((p) => (
                    <span key={p.n} className="inline-flex items-center gap-[5px]">
                      <b className="nx-pin">{p.n}</b>
                      {p.note || "Seguir la solicitud"}
                    </span>
                  ))}
                </div>
              )}
              {m.plan && (
                <div className="past44">
                  <details>
                    <summary title="Ver lo que se envió">{m.plan.selection === "auto" ? "Auto" : engineLabel(m.plan.engine)}</summary>
                    <p>{m.plan.instructions}</p>
                  </details>
                  <button type="button" onClick={() => props.onReuse(m.plan!)}>
                    <RotateCcw />
                    Reutilizar
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div key={m.id} className="nx-answer">
              <img src="/brand/noa-wordmark.svg" alt="NOA" draggable={false} />
              {answer(m)}
            </div>
          ),
        )}
        {live && (
          <div className="nx-answer">
            <img src="/brand/noa-wordmark.svg" alt="NOA" draggable={false} />
            <StudioBusy detail="Puede tardar unos minutos. Si sales del lienzo, sigue en el servidor.">{recover(thread.pending)}</StudioBusy>
          </div>
        )}
        {unconfirmed && (
          <div className="nx-note" data-tone="warning" role="alert">
            <TriangleAlert aria-hidden />
            <b>Hay un envío sin confirmar</b>
            <p>
              {thread.pending && open.has(thread.pending)
                ? "La imagen puede estar lista en el servidor. Recuperarla no cuesta nada."
                : "Revisa el consumo antes de reintentar."}
            </p>
            <div className="nx-actions">
              {recover(thread.pending)}
              <button type="button" onClick={props.onDismissPending}>
                Ya lo revisé
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="nx-foot">
        {mentionAt !== null && (
          // Sin perder el foco del campo: se puede seguir escribiendo (p. ej. @grok).
          <div className="nx-pool" role="group" aria-label="Elegir una referencia" onMouseDown={(e) => e.preventDefault()}>
            <span className="nx-heading">{images.length ? "Imágenes del proyecto" : "Todavía no hay imágenes"}</span>
            {images.map((a) => {
              const n = thread.selection.indexOf(a.id) + 1;
              return (
                <button
                  key={a.id}
                  type="button"
                  className={cn("nx-option", n && "on")}
                  onClick={() => {
                    setMentionAt(null);
                    props.onMention(a.id, mentionAt);
                  }}
                >
                  <img src={pieceSrc(a)} alt="" />
                  <span className="truncate">
                    {a.name}
                    <small>{n ? `@Imagen ${n}` : "Añadir como referencia"}</small>
                  </span>
                </button>
              );
            })}
            {!images.length && (
              <button
                type="button"
                className="nx-option"
                onClick={() => {
                  setMentionAt(null);
                  props.onAddImages();
                }}
              >
                <Plus />
                <span>Subir desde el dispositivo</span>
              </button>
            )}
          </div>
        )}
        {/* El contorno se anima al escribir; con «reducir movimiento» queda quieto. */}
        <div id="nxComposer" className="magic-border" data-writing={thread.draft.trim() ? "" : undefined}>
          <button type="button" id="nxPlan44" onClick={props.onDirection}>
            <Glyph name="spark" />
            Dirección de arte
          </button>
          {thread.selection.length > 0 && (
            <ul id="nxRefs" aria-label="Referencias">
              {thread.selection.map((id, i) => {
                const asset = byId.get(id);
                if (!asset) return null;
                const points = thread.points.filter((p) => p.assetId === id).length;
                return (
                  <li key={id}>
                    <img src={pieceSrc(asset)} alt="" />
                    @Imagen {i + 1}
                    <button
                      type="button"
                      onClick={() => props.onRemoveRef(id)}
                      aria-label={`Quitar referencia ${i + 1}${points ? " y sus puntos" : ""}`}
                    >
                      <X />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {thread.points.length > 0 && (
            <ul id="nxMarks" aria-label="Puntos marcados">
              {[...thread.points]
                .sort((a, b) => a.n - b.n)
                .map((p) => (
                  <li key={p.id} className="shrink-0">
                    <button type="button" onClick={() => props.onEditPoint(p.n)}>
                      <b className="nx-pin">{p.n}</b>
                      <span>{p.note || "Añadir indicación"}</span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
          {grokOver && (
            <p role="alert" className="px-1 text-[12px] text-[var(--color-warning)]">
              Grok acepta hasta {GROK_MAX_REFS} imágenes. Quita referencias o cambia el motor.
            </p>
          )}
          <textarea
            ref={prompt}
            id="nxPrompt"
            value={thread.draft}
            onChange={(e) => {
              const { value, selectionStart } = e.target;
              const typed = value.length > thread.draft.length && /(^|\s)@$/.test(value.slice(0, selectionStart));
              setMentionAt(typed ? selectionStart - 1 : null);
              props.onDraft(value);
            }}
            onBlur={() => setMentionAt(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && mentionAt !== null) {
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setMentionAt(null);
              }
              if (e.key === "Enter" && !e.shiftKey && hasKeyboard && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (ready) props.onSend();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder={
              thread.selection.length
                ? "¿Qué quieres cambiar en @Imagen 1?"
                : "Describe tu imagen o escribe @ para elegir una referencia…"
            }
            aria-label="Instrucciones para la imagen"
          />
          <div className="nx-line">
            <button type="button" aria-label="Añadir una imagen" title="Añadir una imagen" onClick={props.onAddImages}>
              <Plus />
            </button>
            <button
              type="button"
              className="nx-at"
              aria-label="Mencionar una imagen"
              title="Mencionar una imagen"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                prompt.current?.focus();
                const text = /(^|\s)@$/.test(thread.draft) ? thread.draft : `${thread.draft}${/\S$/.test(thread.draft) ? " " : ""}@`;
                if (text !== thread.draft) props.onDraft(text);
                setMentionAt(text.length - 1);
              }}
            >
              @
            </button>
            <span className="flex-1" />
            <StudioEnginePicker value={thread.engine} resolved={plan.engine} onChange={props.onEngine} />
            <button
              type="button"
              id="nxGo"
              aria-label="Crear imagen (se cobra)"
              title="Crear imagen (se cobra)"
              aria-describedby="nxCharge"
              aria-busy={busy}
              disabled={!ready}
              onClick={props.onSend}
            >
              {busy ? <Clock /> : <ArrowUp />}
            </button>
          </div>
        </div>
        <div className="nx-hint">
          <StudioMenu
            title="Formato de salida"
            trigger={
              <button type="button" id="nxFormat" aria-label={`Formato de salida: ${format?.[1] ?? `${width} × ${height}`}`}>
                <Glyph name="frame" />
                {format?.[1] ?? `${width}×${height}`}
                <ChevronDown />
              </button>
            }
            options={[
              ...FORMATS.map(([name, ratio, w, h]) => ({
                key: ratio,
                label: `${name} · ${ratio}`,
                hint: `${w} × ${h} px`,
                icon: <Glyph name="frame" />,
                on: format?.[1] === ratio,
                onSelect: () => props.onOutput({ width: w, height: h }),
              })),
              {
                key: "custom",
                label: "Personalizado",
                hint: "Ancho y alto en píxeles",
                icon: <Glyph name="frame" />,
                on: !format,
                onSelect: props.onDirection,
              },
            ]}
          />
          <StudioMenu
            title="Cantidad"
            note="Por ahora se crea y se cobra 1 por envío."
            width={220}
            trigger={
              <button type="button" id="nxCount" aria-label={`Cantidad: ${count}`}>
                {count} img
                <ChevronDown />
              </button>
            }
            options={[1, 2, 3, 4].map((n) => ({
              key: String(n),
              label: `${n} ${n === 1 ? "imagen" : "imágenes"}`,
              on: n === count,
              onSelect: () => props.onOutput({ count: n }),
            }))}
          />
          <small id="nxConnection" title={`Se cobra al crear, con ${engineLabel(plan.engine)}`}>
            <b id="nxCharge">Se cobra al crear</b>
            <span>{engineLabel(plan.engine)}</span>
          </small>
          <small id="nxThreadStatus">{saved}</small>
        </div>
      </div>
    </section>
  );
}
