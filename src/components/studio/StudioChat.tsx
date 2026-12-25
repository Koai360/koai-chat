import { useEffect, useRef, type RefObject } from "react";
import { ArrowUp, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  GROK_MAX_REFS,
  engineLabel,
  type EngineId,
  type StudioPlan,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";
import { StudioEnginePicker } from "./StudioEnginePicker";

/** Conversación del hilo y compositor con las referencias `@Imagen N`. */
export function StudioChat({
  project,
  thread,
  plan,
  busy,
  unconfirmed,
  onDismissPending,
  onDraft,
  onSend,
  onRemoveRef,
  onEditPoint,
  onEngine,
  onDirection,
  prompt,
}: {
  project: StudioProject;
  thread: StudioThread;
  /** Plan calculado con el borrador actual. */
  plan: StudioPlan;
  busy: boolean;
  /** Hubo un envío cuya respuesta se perdió (se salió del lienzo). */
  unconfirmed: boolean;
  onDismissPending: () => void;
  onDraft: (text: string) => void;
  onSend: () => void;
  onRemoveRef: (assetId: string) => void;
  onEditPoint: (n: number) => void;
  onEngine: (engine: EngineId) => void;
  onDirection: () => void;
  /** El campo de instrucciones: las acciones del lienzo escriben ahí y le pasan el foco. */
  prompt: RefObject<HTMLTextAreaElement | null>;
}) {
  const end = useRef<HTMLDivElement>(null);
  const hasKeyboard = useMediaQuery("(pointer: fine)");
  const byId = new Map(project.assets.map((a) => [a.id, a]));
  const grokOver = plan.engine === "grok-imagine-image-2.0" && thread.selection.length > GROK_MAX_REFS;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [thread.messages.length, thread.id]);

  return (
    <section aria-label={`Conversación · ${thread.name}`} className="flex size-full flex-col bg-[var(--color-bg-elevated)]">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-3">
        {!thread.messages.length && (
          <p className="text-[13px] text-white/50">
            {thread.name}. Selecciona imágenes en el lienzo, marca zonas si hace falta y describe el cambio.
          </p>
        )}
        {thread.messages.map((m) => (
          <div
            key={m.id}
            className={
              m.from === "user"
                ? "ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-md bg-white/[0.08] px-3 py-2 text-sm"
                : "max-w-[92%] text-sm text-white/75"
            }
          >
            <p className="whitespace-pre-wrap break-words">{m.text}</p>
            {m.plan && (
              <details className="mt-1.5 text-[11px] text-white/55">
                <summary className="cursor-pointer">
                  {m.plan.task} · {engineLabel(m.plan.engine)} · {m.plan.refs.length} ref. · {m.plan.points.length} puntos
                </summary>
                <p className="mt-1 whitespace-pre-wrap break-words">{m.plan.instructions}</p>
              </details>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>

      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto border-t border-[var(--color-border)] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {/* Lo variable se desplaza; el campo y el botón de enviar quedan siempre visibles. */}
        <div className="min-h-0 space-y-2 overflow-y-auto empty:hidden">
        {thread.selection.length > 0 && (
          <ul aria-label="Referencias" className="flex gap-1.5 overflow-x-auto">
            {thread.selection.map((id, i) => {
              const asset = byId.get(id);
              if (!asset) return null;
              const count = thread.points.filter((p) => p.assetId === id).length;
              return (
                <li key={id} className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--color-noa)]/40 py-0.5 pl-0.5 pr-1">
                  <img src={pieceSrc(asset)} alt="" className="size-7 rounded-md object-cover" />
                  <span className="text-[11px] text-white/85">
                    @Imagen {i + 1}
                    {count > 0 && ` · ${count} pt`}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveRef(id)}
                    aria-label={`Quitar referencia ${i + 1}${count ? " y sus puntos" : ""}`}
                    className="flex size-6 items-center justify-center text-white/55 hover:text-white"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {thread.points.length > 0 && (
          <ul aria-label="Puntos marcados" className="flex gap-1.5 overflow-x-auto">
            {[...thread.points]
              .sort((a, b) => a.n - b.n)
              .map((p) => (
                <li key={p.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => onEditPoint(p.n)}
                    className="max-w-[180px] truncate rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] text-white/80"
                  >
                    {p.n} · {p.note || "Añadir indicación"}
                  </button>
                </li>
              ))}
          </ul>
        )}
        {unconfirmed && (
          <p role="alert" className="flex items-center gap-2 text-[12px] text-[var(--color-warning)]">
            <span className="flex-1">Hay un envío sin confirmar. Revisa el consumo antes de reintentar.</span>
            <Button type="button" size="sm" onClick={onDismissPending}>
              Ya lo revisé
            </Button>
          </p>
        )}
        {grokOver && (
          <p role="alert" className="text-[12px] text-[var(--color-warning)]">
            Grok acepta hasta {GROK_MAX_REFS} imágenes. Quita referencias o cambia el motor.
          </p>
        )}

        </div>
        {/* El contorno se anima al escribir; con «reducir movimiento» queda quieto. */}
        <div className="magic-border shrink-0 rounded-[18px] p-2" data-writing={thread.draft.trim() ? "" : undefined}>
          <textarea
            ref={prompt}
            value={thread.draft}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && hasKeyboard && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSend();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder="Describe qué crear o cambiar. Ej. Usa el color de @Imagen 2"
            aria-label="Instrucciones para la imagen"
            className="block w-full resize-none bg-transparent px-1.5 py-1 text-base text-white outline-none placeholder:text-white/40 md:text-sm"
          />
          {/* Con muy poco alto (teclado abierto) enviar queda pegado abajo. */}
          <div className="sticky bottom-0 flex items-center gap-2 pt-1">
            <StudioEnginePicker value={thread.engine} resolved={plan.engine} onChange={onEngine} />
            <Button
              type="button"
              size="sm"
              leadingIcon={<SlidersHorizontal className="size-3.5" />}
              onClick={onDirection}
              aria-label="Dirección de arte"
              className="shrink-0"
            >
              Dirección
            </Button>
            <IconButton
              type="button"
              variant="primary"
              label="Preparar solicitud"
              className="ml-auto shrink-0"
              disabled={busy || (!thread.draft.trim() && !thread.points.some((p) => p.note.trim()))}
              icon={<ArrowUp className="size-5" />}
              onClick={onSend}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
