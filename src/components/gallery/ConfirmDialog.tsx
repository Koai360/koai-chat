import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cfImageVariant } from "@/lib/imageTransform";
import { cn } from "@/lib/cn";
import { useBackToClose } from "./useBackToClose";
import type { GalleryImage } from "./types";

export interface ConfirmDialogProps {
  title: string;
  images: GalleryImage[];
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  danger?: boolean;
  confirmDisabled?: boolean;
  /** El visor ya ocupa la entrada del historial: una segunda cerraría ambos */
  overViewer: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  return props.overViewer ? (
    <DialogShell {...props} close={props.onCancel} />
  ) : (
    <DialogWithBack {...props} />
  );
}

function DialogWithBack(props: ConfirmDialogProps) {
  const close = useBackToClose(props.onCancel);
  return <DialogShell {...props} close={close} />;
}

function DialogShell({
  title,
  images,
  confirmLabel,
  busyLabel,
  busy,
  danger,
  confirmDisabled,
  onConfirm,
  close,
  children,
}: ConfirmDialogProps & { close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  // Al cerrar, el foco vuelve a donde estaba
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.({ preventScroll: true }), [opener]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) close();
      // ⌘K / Ctrl+K abre la paleta encima: la confirmación se cancela
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !busy) close();
      if (e.key !== "Tab" || !panel.current) return;
      // Tab no sale del diálogo hacia el visor o la galería de atrás
      const focusable = [
        ...panel.current.querySelectorAll<HTMLElement>("button:enabled, input:enabled"),
      ];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.current.contains(active);
      // Con el foco en otra capa de encima, el Tab es de ella: nunca se trae a «Eliminar»
      if (!inside && active && active !== document.body) return;
      if (!first) e.preventDefault();
      else if (!inside || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [busy, close]);

  return createPortal(
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 pb-[calc(var(--sab)+0.75rem)]"
      onClick={() => !busy && close()}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl border border-[var(--color-border-hi)] bg-[var(--color-bg-overlay)] p-5 text-white"
      >
        <h2 className="text-[17px] font-semibold mb-3">{title}</h2>
        <ul className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto mb-3">
          {images.map((image) => (
            <li key={image.id} className="size-16 rounded-lg overflow-hidden bg-[var(--color-rail)]">
              <img
                src={cfImageVariant(image.url || "", 160)}
                alt={image.prompt?.slice(0, 80) || "Imagen elegida"}
                loading="lazy"
                className="size-full object-contain"
              />
            </li>
          ))}
        </ul>
        <div className="text-[13px] text-white/65 space-y-2">{children}</div>
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={close}
            disabled={busy}
            autoFocus
            className="h-11 px-4 rounded-full text-[14px] font-medium text-white/80 hover:bg-[var(--color-hi)] disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
            className={cn(
              "h-11 px-5 rounded-full text-[14px] font-semibold disabled:opacity-50",
              danger ? "bg-[var(--color-danger)] text-black" : "bg-[var(--color-noa)] text-black",
            )}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
