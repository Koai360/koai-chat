/**
 * Trae las tipografías de los textos del tablero y las registra para `drawNote`. Se piden solo las que se usan, a
 * este mismo sitio. Si una no carga, el texto se ve con la de reserva y se reintenta la próxima vez.
 */
import { useEffect, useState } from "react";
import type { NoteFont, NoteWeight, StudioNote } from "@/lib/noa44StudioTypes";
import { hasFace, faceOf, registerFace } from "./noteArt";
import sans400 from "@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff2?url";
import sans600 from "@fontsource/dm-sans/files/dm-sans-latin-600-normal.woff2?url";
import sans700 from "@fontsource/dm-sans/files/dm-sans-latin-700-normal.woff2?url";
import sans800 from "@fontsource/dm-sans/files/dm-sans-latin-800-normal.woff2?url";
import display400 from "@fontsource/sora/files/sora-latin-400-normal.woff2?url";
import display600 from "@fontsource/sora/files/sora-latin-600-normal.woff2?url";
import display700 from "@fontsource/sora/files/sora-latin-700-normal.woff2?url";
import display800 from "@fontsource/sora/files/sora-latin-800-normal.woff2?url";
import serif400 from "@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff2?url";
import serif600 from "@fontsource/playfair-display/files/playfair-display-latin-600-normal.woff2?url";
import serif700 from "@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff2?url";
import serif800 from "@fontsource/playfair-display/files/playfair-display-latin-800-normal.woff2?url";
import condensed400 from "@fontsource/barlow-condensed/files/barlow-condensed-latin-400-normal.woff2?url";
import condensed600 from "@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2?url";
import condensed700 from "@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2?url";
import condensed800 from "@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2?url";
import mono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?url";
import mono600 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2?url";
import mono700 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2?url";
import mono800 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-800-normal.woff2?url";

const FILES: Record<NoteFont, Record<NoteWeight, string>> = {
  sans: { 400: sans400, 600: sans600, 700: sans700, 800: sans800 },
  display: { 400: display400, 600: display600, 700: display700, 800: display800 },
  serif: { 400: serif400, 600: serif600, 700: serif700, 800: serif800 },
  condensed: { 400: condensed400, 600: condensed600, 700: condensed700, 800: condensed800 },
  mono: { 400: mono400, 600: mono600, 700: mono700, 800: mono800 },
};

const loading = new Map<string, Promise<void>>();

async function fetchFace(font: NoteFont, weight: NoteWeight) {
  const res = await fetch(FILES[font][weight]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  registerFace(font, weight, `data:font/woff2;base64,${btoa(binary)}`);
}

/** Termina siempre: sin la tipografía se dibuja con la de reserva. */
export function loadNoteFace(note: StudioNote): Promise<void> {
  const face = faceOf(note);
  if (!face || hasFace(face.font, face.weight)) return Promise.resolve();
  const { font, weight } = face;
  const key = `${font} ${weight}`;
  const known = loading.get(key);
  if (known) return known;
  const job = fetchFace(font, weight)
    .catch((err) => console.warn("[Studio] tipografía", key, err))
    .finally(() => loading.delete(key));
  loading.set(key, job);
  return job;
}

/** Vuelve a pintar cuando llega una tipografía que usan estas notas. */
export function useNoteFonts(notes: readonly StudioNote[]) {
  const [, repaint] = useState(0);
  const missing = new Map(
    notes.flatMap((n) => {
      const face = faceOf(n);
      return !face || hasFace(face.font, face.weight) ? [] : [[`${face.font} ${face.weight}`, n] as const];
    }),
  );
  const wanted = [...missing.keys()].sort().join();
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    for (const note of missing.values()) void loadNoteFace(note).then(() => alive && repaint((n) => n + 1));
    return () => void (alive = false);
    // Alcanza con saber cuáles faltan: `missing` se rehace en cada pintada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
}
