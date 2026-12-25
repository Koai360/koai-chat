import { Eye, EyeOff, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";

const button =
  "flex items-center justify-center gap-1.5 h-11 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors disabled:opacity-40";
const quiet = "text-white/75 hover:text-white hover:bg-[var(--color-hi)]";

interface BatchActionBarProps {
  count: number;
  total: number;
  privateView: boolean;
  onAll: () => void;
  onNone: () => void;
  onCancel: () => void;
  onMove: () => void;
  onDelete: () => void;
}

export function BatchActionBar({
  count,
  total,
  privateView,
  onAll,
  onNone,
  onCancel,
  onMove,
  onDelete,
}: BatchActionBarProps) {
  const moveLong = privateView ? "Mover a la galería general" : "Mover a privado";
  return (
    <div
      role="toolbar"
      aria-label="Selección de imágenes"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
    >
      <div className="flex items-center gap-1">
        <button type="button" onClick={onCancel} className={cn(button, quiet)}>
          Cancelar
        </button>
        <button type="button" onClick={onAll} disabled={count === total} className={cn(button, quiet)}>
          Todas
        </button>
        <button type="button" onClick={onNone} disabled={count === 0} className={cn(button, quiet)}>
          Ninguna
        </button>
      </div>
      <div className="flex items-center gap-2 ml-auto">
        <button
          type="button"
          onClick={onMove}
          disabled={count === 0}
          aria-label={moveLong}
          className={cn(button, "bg-[var(--color-hi)] hover:bg-[var(--color-border-strong)] text-white")}
        >
          {privateView ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          <span className="md:hidden">{privateView ? "A general" : "A privado"}</span>
          <span className="hidden md:inline">{moveLong}</span>
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={count === 0}
          className={cn(button, "text-[var(--color-danger)] bg-[var(--color-danger-soft)] hover:bg-[var(--color-danger)]/25")}
        >
          <Trash2 className="size-4" />
          <span aria-live="polite">{count ? `Eliminar (${count})` : "Eliminar"}</span>
        </button>
      </div>
    </div>
  );
}
