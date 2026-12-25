/**
 * AppBackground — capa visual fija detrás de toda la app (CSS en globals.css, .app-bg).
 * NOA 4.4: negro puro con resplandor navy desde abajo, quieto; respira sólo mientras Noa
 * trabaja (html[data-noa="live"]). `subtle`: atenuado en las pantallas que no son el chat.
 */
export function AppBackground({ subtle = false }: { subtle?: boolean }) {
  return <div className="app-bg" data-subtle={subtle || undefined} aria-hidden />;
}
