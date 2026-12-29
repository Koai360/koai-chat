import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { useBackLayer } from "./useBackLayer";

/**
 * Diálogo del estudio: hoja inferior en móvil, centrado en escritorio.
 * Se monta solo cuando está abierto; "atrás", Escape, fondo y X lo cierran.
 */
export function StudioDialog({
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const close = useBackLayer(onClose);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          data-studio-dialog
          className={cn(
            "fixed z-50 flex flex-col outline-none",
            "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-[20px]",
            "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[20px]",
            wide ? "sm:w-[min(880px,94vw)]" : "sm:w-[min(520px,94vw)]",
            "bg-[var(--color-bg-elevated)] border border-[var(--color-border-hi)] shadow-[var(--shadow-deep)]",
          )}
        >
          <header className="flex items-center gap-2 pl-5 pr-3 py-3 border-b border-[var(--color-border)]">
            <Dialog.Title className="flex-1 min-w-0 truncate font-[family-name:var(--font-display)] text-[15px] font-semibold">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton size="sm" className="max-md:size-[40px]" label="Cerrar" icon={<X className="size-4" />} />
            </Dialog.Close>
          </header>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer && (
            <footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-[var(--color-border)] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
