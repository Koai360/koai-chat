import type { ThinkingLevel } from "@/types/api";

/**
 * Modos del ModelPicker (sin auto).
 *
 *   standard → modelo por defecto del backend (hoy Gemini Helium, desde el 18-dic-2026), thinking=medium
 *   pro      → el mismo modelo por defecto, thinking=high — análisis profundo
 *   neon     → Gemini 4 Neon (19-nov-2026), thinking=medium
 *   carbon   → Gemini 4 Carbon (S418), thinking=medium
 *
 * El modelo por defecto lo decide el backend (`KOAI_NOA_MODEL`): la app no lo nombra.
 * Argon (S388) salió el 18-dic-2026: Google lo retiró el 15-dic y sus pedidos ya los atendía Carbon.
 */
export type ModelMode = "standard" | "pro" | "neon" | "carbon";

export const MODEL_MODES: readonly ModelMode[] = ["standard", "pro", "neon", "carbon"];

export function resolveThinkingLevel(mode: ModelMode): ThinkingLevel {
  switch (mode) {
    case "standard":
      return "medium";
    case "pro":
      return "high";
    case "neon":
    case "carbon":
      // Los Gemini 4 elegibles van al mismo nivel que Estándar: se compara el modelo,
      // no el razonamiento (S388, S418; Neon desde el 19-nov-2026).
      return "medium";
  }
}

/** Modos que piden un Gemini 4 explícito en el payload. */
type ExplicitNoaModel = "neon" | "carbon";

/**
 * Modelo de Noa para el payload (S388). Sólo los Gemini 4 elegibles viajan explícitos;
 * en Estándar y Pro se manda `undefined` y el backend aplica su default (una sola fuente
 * de verdad, igual que el motor de imagen "auto").
 */
export function resolveNoaModel(mode: ModelMode): ExplicitNoaModel | undefined {
  return mode === "neon" || mode === "carbon" ? mode : undefined;
}
