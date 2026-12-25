/** Atajo de una sola tecla o con Ctrl/⌘: no se toma mientras se escribe ni con un menú o diálogo abierto. */
export const shortcutBlocked = (e: KeyboardEvent): boolean => {
  if (e.defaultPrevented || e.altKey) return true;
  const el = e.target instanceof Element ? e.target : null;
  return Boolean(
    el?.closest("input, textarea, select, [contenteditable], [role=menu], [role=separator], [data-layers], [role=dialog]:not([data-studio-workspace])") ||
      document.querySelector("[data-studio-dialog], [role=menu], [data-layers]"),
  );
};
