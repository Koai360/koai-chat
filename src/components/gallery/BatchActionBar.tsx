import { Eye, EyeOff, Trash2 } from "lucide-react";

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

/** Barra de selección: ocupa el lugar de la cabecera de la Galería. */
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
  const everything = count > 0 && count === total;
  return (
    <div role="toolbar" aria-label="Selección de imágenes" className="art-batch">
      <button type="button" className="cancel" onClick={onCancel}>
        Cancelar
      </button>
      <button type="button" className="all" onClick={everything ? onNone : onAll}>
        {everything ? "Ninguna" : "Todas"}
      </button>
      {/* En el teléfono no cabe: la cuenta va en «Eliminar (n)» y se sigue leyendo en voz alta. */}
      <span className="art-count max-md:sr-only" aria-live="polite">
        {count} de {total} elegidas
      </span>
      <button type="button" className="move" onClick={onMove} disabled={count === 0} aria-label={moveLong}>
        {privateView ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        <span className="md:hidden">{privateView ? "A general" : "A privado"}</span>
        <span className="hidden md:inline">{moveLong}</span>
      </button>
      <button type="button" className="erase" onClick={onDelete} disabled={count === 0}>
        <Trash2 aria-hidden />
        {count ? `Eliminar (${count})` : "Eliminar"}
      </button>
    </div>
  );
}
