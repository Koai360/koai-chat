/** Clases compartidas de los campos del estudio. `text-base` en móvil evita el zoom de iOS. */
/** Sin ancho: para campos que comparten fila. */
export const FIELD_BASE =
  "min-w-0 h-10 px-3 rounded-[10px] bg-[var(--color-bg-input)] border border-[var(--color-border-hi)] " +
  "text-base md:text-sm text-white placeholder:text-white/40 outline-none focus:border-[var(--color-noa)]/60";

export const FIELD = `w-full ${FIELD_BASE}`;

export const TEXTAREA = `${FIELD} h-auto py-2 resize-none`;

export const LABEL = "flex flex-col gap-1.5 text-[12px] font-medium text-white/65";
