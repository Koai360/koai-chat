/**
 * Tipos del backend API koai-api.
 * Mapean a los modelos Pydantic de /opt/koai-api/api/routes/chat*.py.
 */

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  picture?: string;
}

export interface Conversation {
  id: string;
  user_id: string;
  title: string | null;
  agent: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
  last_message_at?: string | null;
}

export type MessageRole = "user" | "assistant" | "system";

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  image?: string | null;
  engine?: string | null;
  /** Dims persistidas por el backend (S136) — reservan aspect-ratio sin CLS */
  image_width?: number | null;
  image_height?: number | null;
  created_at: string;
  /**
   * S242 — marca LOCAL de aviso (nunca viene del backend). Separa el estado de
   * error del contenido del turno: antes el aviso se inyectaba como markdown
   * dentro de `content` y convivía con la respuesta real en el mismo bloque.
   *   - "error"       → la burbuja ES el aviso, no hay contenido del turno
   *   - "silent"      → el stream cerró sin texto, sin done y sin error
   *   - "interrupted" → HAY contenido, pero la conexión murió antes del done
   */
  notice?: "error" | "silent" | "interrupted";
  /** S338 (ADR 0063) — archivos que Noa entregó en este mensaje. Sin URL: se pide con la
   *  sesión a POST /api/chat/files/{file_id}/url (firmada, 10 min) al verlos o bajarlos. */
  attachments?: ChatAttachment[];
  /** S347 (ADR 0077) — tarjetas de "envío en espera"/resultado que mandó el SERVIDOR (evento
   *  `send_card`). Se muestran en un componente aparte del Markdown: nunca dentro de `content`. */
  send_cards?: SendCard[];
}

export interface SendCard {
  kind: "proposal" | "result";
  propuesta_id?: string;
  contact?: { name: string; phone: string; contact_id: number | string; channel_label: string; channel_id: number | string };
  text?: string;
  code?: string;
  confirm_phrase?: string;
  ttl_s?: number;
  estado?: string;
  mensaje?: string;
}

export interface ChatAttachment {
  file_id: string;
  name: string;
  mime: string;
  size?: number | null;
  kind: "image" | "file";
}

export interface ChatImage {
  id: string;
  url: string;
  prompt?: string;
  engine?: string;
  /** Pixel width — backend lo guarda al subir imagen (S136). Null para imágenes legacy. */
  width?: number | null;
  /** Pixel height — backend lo guarda al subir imagen (S136). Null para imágenes legacy. */
  height?: number | null;
  created_at: string;
  rating?: 0 | 1 | 2 | 3 | 4 | 5;
  hidden?: boolean;
}

export interface UserMemory {
  id: string;
  user_id: string;
  type: string;
  content: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface SendMessagePayload {
  message: string;
  conversation_id?: string;
  workspace_id?: string;
  agent?: string;
  thinking_level?: ThinkingLevel;
  /** Gemini 4 elegido para este turno: "neon" (19-nov-2026) o "carbon" (S418); ausente = default del backend (hoy Gemini Helium). Argon salió el 18-dic-2026 (retirado por Google). */
  model?: "flash" | "neon" | "carbon";
  image_base64?: string;
  image_mode?: boolean;
  image_engine?: string;
  edit_mode?: boolean;
  image_url?: string;
  file_base64?: string;
  file_name?: string;
  file_type?: string;
  // Multi-attachment S139: N imágenes + N archivos en 1 sola request.
  // Backend procesa todo como Content user con parts=[text, m1, m2, ...].
  images?: string[]; // base64 strings
  files?: Array<{ base64: string; name: string; mime: string }>;
  /** S322 — identidad del turno: las filas de este turno en el backend derivan de este uuid
   *  (reintentar no duplica; dos turnos con la misma respuesta no se confunden). */
  turn_id?: string;
  /** S338 — el cliente sabe mostrar archivos (evento `file` + attachments). Sin esto el
   *  backend manda el PDF como link, igual que antes. */
  client_capabilities?: string[];
}
