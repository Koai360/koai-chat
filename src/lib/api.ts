/**
 * API client — wrapper REST + SSE para koai-api en api.koai360.com.
 *
 * Auth: la sesión vive en localStorage como `noa.session` (JWT + user info).
 * Headers: SOLO `Authorization: Bearer <jwt>`. 🔴 Nunca la API key: todo lo que
 * se importa acá termina en el JS público, y la llave da super_admin (S353).
 * Sin sesión no se manda auth → 401 → login.
 *
 * Errores: throw `ApiError` con status + message normalizados.
 */

import type {
  ChatImage,
  ChatMessage,
  Conversation,
  SendMessagePayload,
  UserMemory,
} from "@/types/api";
// Ruta relativa y con extensión: `noa44.submit.test.mjs` importa este archivo con Node a secas.
import {
  ENGINE_RATIOS,
  FLUX_MAX_PIXELS,
  TOOLS,
  maskProblem,
  ORDER_LIMIT,
  mergeCharges,
  nearestRatio,
  parseCharge,
  planOperation,
  planTool,
  isSvg,
  type BrandIdentity,
  type ChargeEvent,
  type EngineId,
  type RecoverResult,
  type StudioOrder,
  type StudioPlan,
  type StudioProject,
  type SubmitPlanResult,
} from "./noa44StudioTypes.ts";
import { parseAgentAnswer, type AgentAnswer, type AgentLook, type AgentRequest } from "./noa44Agent.ts";

const API_BASE = import.meta.env.VITE_API_BASE || "https://api.koai360.com";

export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
    this.name = "ApiError";
  }
}

interface FetchOpts extends RequestInit {
  json?: unknown;
  skipAuth?: boolean;
  /** S158-b: NO disparar el logout global ante 401 — para endpoints donde el
   *  401 significa otra cosa (ej. verify-pin: "PIN incorrecto", no sesión
   *  inválida). Antes un PIN mal tipeado deslogueaba al usuario de toda la app. */
  skip401Handler?: boolean;
}

async function apiFetch(path: string, opts: FetchOpts = {}): Promise<Response> {
  const { json, skipAuth, skip401Handler, headers, ...rest } = opts;

  const finalHeaders: Record<string, string> = {
    ...(headers as Record<string, string>),
  };

  const token = skipAuth ? null : getAuthToken();
  if (token) {
    finalHeaders["Authorization"] = `Bearer ${token}`;
  }

  if (json !== undefined) {
    finalHeaders["Content-Type"] = "application/json";
  }

  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const res = await fetch(url, {
    ...rest,
    headers: finalHeaders,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });

  if (!res.ok) {
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      data = await res.text().catch(() => undefined);
    }
    let message = `HTTP ${res.status}`;
    if (data && typeof data === "object" && "detail" in data) {
      const detail = (data as { detail: unknown }).detail;
      if (detail) message = String(detail);
    }
    // Token expirado/inválido: forzar re-login en vez de fallar en silencio.
    if (res.status === 401 && !skipAuth && !skip401Handler) handleUnauthorized(token);
    throw new ApiError(res.status, message, data);
  }

  return res;
}

// ============================================================
// AUTH
// ============================================================

const TOKEN_KEY = "noa.token";

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/**
 * Chequea client-side si un JWT está expirado (o es ilegible) decodificando
 * el claim `exp`. Margen de 30s para evitar carreras con el reloj del server.
 * No valida la firma — eso lo hace el backend; aquí solo evitamos arrancar la
 * app con un token muerto que haría fallar TODO con 401 en silencio.
 */
export function isJwtExpired(token: string | null): boolean {
  if (!token) return true;
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    if (!payload?.exp) return false; // sin exp → dejamos que el backend decida
    return Date.now() >= payload.exp * 1000 - 30_000;
  } catch {
    return true; // token corrupto → tratar como expirado
  }
}

/**
 * Sesión inválida (401 del backend o token expirado): limpia credenciales y
 * dispara un evento global para que useAuth muestre la pantalla de login.
 * Sin esto, un token vencido deja la app "logueada" pero muerta (sin historial,
 * sin poder enviar) — exactamente el síntoma reportado.
 *
 * `used`: token con el que salió el pedido. Un 401 atrasado de una sesión anterior no cierra la
 * de ahora.
 */
export function handleUnauthorized(used: string | null = getAuthToken()): void {
  if (getAuthToken() !== used) return;
  setAuthToken(null);
  localStorage.removeItem("noa.user");
  window.dispatchEvent(new CustomEvent("noa:unauthorized"));
}

// ============================================================
// FEATURE FLAGS (server-side, por usuario — S322)
// ============================================================

/** `GET /api/noa/flags` → { key: bool } evaluado para el usuario del JWT. */
export async function getNoaFlags(): Promise<{ flags: Record<string, boolean>; ttl: number }> {
  const res = await apiFetch("/api/noa/flags");
  return res.json();
}

// ============================================================
// CONVERSATIONS
// ============================================================

export async function listConversations(): Promise<Conversation[]> {
  const res = await apiFetch("/api/chat/conversations");
  const data = await res.json();
  return Array.isArray(data) ? data : data.items || data.conversations || [];
}

/** S332 F4 — búsqueda del Historial por CONTENIDO (≥3 caracteres). Hasta 50 conversaciones
 *  distintas con el fragmento más reciente que coincide. */
export interface ConversationSearchHit { conversation_id: string; snippet: string; created_at?: string | null }
export async function searchConversations(q: string): Promise<ConversationSearchHit[]> {
  const res = await apiFetch(`/api/chat/conversations/search?q=${encodeURIComponent(q)}`);
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

export async function createConversation(agent = "noa", title?: string): Promise<Conversation> {
  const res = await apiFetch("/api/chat/conversations", {
    method: "POST",
    json: { agent, title },
  });
  return res.json();
}

export async function deleteConversation(id: string): Promise<void> {
  await apiFetch(`/api/chat/conversations/${id}`, { method: "DELETE" });
}

export async function getMessages(conversationId: string): Promise<ChatMessage[]> {
  const res = await apiFetch(`/api/chat/conversations/${conversationId}/messages`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.items || data.messages || [];
}

/** S338 (ADR 0063) — URL firmada corta (10 min) de un archivo que Noa entregó en el chat.
 *  `inline` sólo aplica a imágenes raster, PDF y texto: el resto el servidor lo fuerza a descarga.
 *  No se cachea: se pide cada vez que se ve o se baja. */
export async function getChatFileUrl(
  fileId: string,
  inline = false,
): Promise<{ url: string; inline: boolean; name: string; mime: string }> {
  const res = await apiFetch(
    `/api/chat/files/${encodeURIComponent(fileId)}/url${inline ? "?inline=true" : ""}`,
    { method: "POST" },
  );
  return res.json();
}

export async function deleteMessages(conversationId: string, messageIds: string[]): Promise<void> {
  await apiFetch(`/api/chat/conversations/${conversationId}/messages`, {
    method: "DELETE",
    json: { message_ids: messageIds },
  });
}

export async function renameConversation(id: string, title: string): Promise<void> {
  await apiFetch(`/api/chat/conversations/${id}`, {
    method: "PATCH",
    json: { title },
  });
}

// ============================================================
// BANDEJA — dudas que Kira escaló al equipo
// ============================================================

export interface InboxQuestion {
  id: string;
  contact_name: string;
  contact_phone?: string | null;
  question: string;
  context?: string | null;
  channel_id?: number | null;
  created_at?: string;
  waiting?: string;
  /** S288: la duda es de estado de pedido y el cliente NO tiene pedido en KoaiHub. */
  missing_order?: boolean | null;
  /** S264: "duda" (kira_escalations) o "precio" (kira_pricing_knowledge). */
  kind?: "duda" | "precio";
  /** S304: etapa comercial del contacto, resuelta en el server contra KoaiHub.
   *  quote = tiene cotización abierta (comprador) · pedido = tiene pedido (activo o entregado)
   *  · nuevo / sin_ficha = sin quote ni pedido · null = KoaiHub no respondió (no se afirma). */
  stage?: "quote" | "pedido" | "nuevo" | "sin_ficha" | null;
  /** Texto corto del chip: "Quote QT1162 · $2,033 · enviada", "Pedido SO-1085 · en produccion". */
  stage_label?: string | null;
  stage_ref?: string | null;
  stage_group?: string | null;
  /** S332: ya hay hilo interno con Kira sobre esta duda (repreguntas / borradores). */
  thread_count?: number;
  in_discussion?: boolean;
  /** Lo último que Kira le dijo al equipo en el hilo (corto), para la lista. */
  last_kira?: string | null;
  last_type?: ThreadMessageType | null;
  /** S336: horas desde que se creó (las calcula el server) — la app pinta la urgencia. */
  age_hours?: number | null;
  /** S336 (precio): "pending" = nadie respondió · "needs_review" = el harvest sacó algo
   *  de una respuesta humana y espera revisión. */
  pricing_status?: "pending" | "needs_review" | null;
  /** S336 (precio): el equipo YA le contestó al cliente por WhatsApp (monto extraído por
   *  el harvest); Kira todavía no lo aprendió. null = nadie respondió. */
  team_answer?: {
    amount: number;
    unit?: string | null;
    notes?: string | null;
    by?: string | null;
    at?: string | null;
    waiting?: string;
    confidence?: number | null;
  } | null;
}

/** S332: un turno del hilo interno equipo ↔ Kira (tabla escalation_messages). */
export type ThreadMessageType = "internal_query" | "internal_reply" | "client_preview" | "system_action";
export interface ThreadMessage {
  id: string;
  sender: "kira" | "user";
  author?: string | null;
  content: string;
  message_type: ThreadMessageType;
  meta?: Record<string, unknown> | null;
  created_at?: string | null;
}
export interface ThreadResult {
  escalation_id: string;
  kind: "duda" | "precio";
  status?: string | null;
  contact_name: string;
  messages: ThreadMessage[];
}

export interface ComposeResult {
  status: "draft";
  escalation_id: string;
  contact_name: string;
  draft: string;
  confident: boolean;
  reason?: string;
  /** S332: lo que Kira le dice al EQUIPO tras componer («¿lo envío?» o su repregunta). */
  kira_says?: string;
  thread_message?: ThreadMessage | null;
  thread_len?: number;
}

/** S304: lección que Kira destiló de la respuesta enviada. Nace `pending`; el equipo la
 *  aprueba o rechaza con un toque (misma API que la sección Lecciones). */
export interface LearningProposal {
  id: number;
  lesson: string;
  kind: string;
  confidence?: number;
}

export interface SendResult {
  status: "sent" | "taken" | "standby" | "error";
  message?: string;
  contact_name?: string;
  learning_proposal?: LearningProposal | null;
}

// ============================================================
// PANEL DE CONTEXTO (escritorio ≥1536, S332 F3) — lo que hay que mirar HOY, por rol
// ============================================================

export interface PanelOrderRef { nro: string; entrega?: string | null; estado?: string | null }
export interface PanelOperations {
  ventana_dias: number;
  vencidos: PanelOrderRef[];
  proximos: PanelOrderRef[];
  bloqueados: PanelOrderRef[];
  en_hold: PanelOrderRef[];
  activos: number;
}
export interface PanelFinance {
  mora_dias: number;
  mora_count: number;
  mora_total: number;
  merchants_sin_categorizar: number | null;
}
export interface PanelBandeja {
  count: number | null;
  quote: number;
  pedido: number;
  nuevo: number;
  top: Array<{ id: string; contact_name: string; question: string; waiting: string }>;
}
export interface PanelData {
  user: string;
  view: { operations: boolean; finance: boolean };
  updated_at: string;
  business_date: string;
  operations: PanelOperations | null;
  finance: PanelFinance | null;
  bandeja: PanelBandeja;
  partial_errors: string[];
}

/** `GET /api/noa/panel` — sólo equipo; los bloques operations/finance vienen null si el rol no los ve. */
export async function getPanel(force = false): Promise<PanelData> {
  const res = await apiFetch(`/api/noa/panel${force ? "?force=1" : ""}`);
  return res.json();
}

/** Lista las dudas pendientes (más viejas primero). */
export async function listInbox(): Promise<InboxQuestion[]> {
  const res = await apiFetch("/api/escalations/pending");
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

/** S332: hilo interno de una duda (apertura de Kira + turnos). Precio → messages vacío. */
export async function getEscalationThread(id: string): Promise<ThreadResult> {
  const res = await apiFetch(`/api/escalations/${id}/thread`);
  return res.json();
}

/** Paso 1: el motor compone un borrador desde el volcado del equipo. No envía.
 *  Lanza ApiError; 404/409 = la duda cambió de estado (la maneja el componente). */
export async function composeReply(id: string, respuesta: string): Promise<ComposeResult> {
  const res = await apiFetch(`/api/escalations/${id}/compose`, {
    method: "POST",
    json: { respuesta },
  });
  return res.json();
}

/** Paso 2: envía el texto EXACTO revisado al cliente. Devuelve el estado (sent/
 *  taken/standby/error) incluso en 409/502 — esos son flujos esperados, no throw.
 *  Un 401 (token vencido) SÍ propaga → logout global. */
export async function sendReply(id: string, message: string, rawInput = ""): Promise<SendResult> {
  try {
    const res = await apiFetch(`/api/escalations/${id}/send`, {
      method: "POST",
      json: { message, raw_input: rawInput },
    });
    return res.json();
  } catch (e) {
    // Solo los estados esperados (409 taken/standby, 502 error de envío) se
    // devuelven como SendResult; el resto (401/500/red) propaga.
    if (e instanceof ApiError && (e.status === 409 || e.status === 502)
        && e.data && typeof e.data === "object" && "status" in e.data) {
      return e.data as SendResult;
    }
    throw e;
  }
}

/** 'Esto lo manejo yo directo' — saca a Kira de pausa sin enviar. */
export async function declineEscalation(id: string): Promise<void> {
  await apiFetch(`/api/escalations/${id}/decline`, { method: "POST" });
}

// ============================================================
// LECCIONES DE KIRA — lo que aprendió y espera tu OK (S288)
// Las lecciones nacen `pending` (gobernanza S109: nada se inyecta al prompt sin
// revisión humana). Hasta hoy sólo se aprobaban por API.
// ============================================================

export interface KiraLearning {
  id: number;
  category: string;
  lesson: string;
  context?: string | null;
  status: "pending" | "approved" | "rejected";
  created_at?: string;
}

export async function listKiraLearnings(status = "pending"): Promise<{ learnings: KiraLearning[]; counts: Record<string, number> }> {
  const res = await apiFetch(`/api/kira/learnings?status=${encodeURIComponent(status)}&limit=50`);
  const data = await res.json();
  return { learnings: Array.isArray(data.learnings) ? data.learnings : [], counts: data.counts || {} };
}

export async function approveKiraLearning(id: number): Promise<void> {
  await apiFetch(`/api/kira/learnings/${id}/approve`, { method: "POST" });
}

export async function rejectKiraLearning(id: number, note = ""): Promise<void> {
  await apiFetch(`/api/kira/learnings/${id}/reject`, { method: "POST", json: { note } });
}

// ============================================================
// SKILLS PROPUESTAS POR NOA — procedimientos que esperan tu OK (S308)
// Nacen `pending`; aprobar manda el body_sha que se mostró (el servidor rechaza
// si el cuerpo cambió) y rechazar exige una nota para que Noa no lo repita.
// ============================================================

export interface SkillProposal {
  id: string;
  name: string;
  agent: "noa" | "kira" | "all";
  description: string;
  body: string;
  body_sha: string;
  version: number;
  status: "pending" | "approved" | "rejected" | "archived";
  origin?: string;
  replaces_id?: string | null;
  reason?: string | null;
  proposed_by?: string | null;
  created_at?: string;
}

export async function listSkillProposals(status = "pending"): Promise<{ skills: SkillProposal[]; counts: Record<string, number> }> {
  const res = await apiFetch(`/api/skills?status=${encodeURIComponent(status)}&limit=50`);
  const data = await res.json();
  return { skills: Array.isArray(data.skills) ? data.skills : [], counts: data.counts || {} };
}

export async function approveSkillProposal(id: string, bodySha: string): Promise<void> {
  await apiFetch(`/api/skills/${id}/approve`, { method: "POST", json: { body_sha: bodySha } });
}

export async function rejectSkillProposal(id: string, note: string): Promise<void> {
  await apiFetch(`/api/skills/${id}/reject`, { method: "POST", json: { note } });
}

// ============================================================
// ATLAS v2 (S331): propuestas de ads que esperan la decisión de Jesús.
// Aprobar manda `expected_hash` (lo que se mostró); el servidor devuelve el estado
// DURABLE (executed / failed / uncertain) — `uncertain` reserva el recurso hasta reconciliar.
// ============================================================
export interface AtlasProposal {
  id: number;
  platform: "meta" | "google";
  account_id: string;
  target_type: string;
  target_id: string;
  target_name: string | null;
  action_type: string;
  reasoning: string;
  expected_impact: string | null;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | null;
  status: string;
  exec_state: string | null;
  expected_hash: string;
  resource_key: string | null;
  proposed_at: string;
  approved_at: string | null;
  approved_by: string | null;
  seen_at: string | null;
  money_at_stake_usd: number;
  precondition: {
    previous_daily_budget_usd?: number | null;
    new_daily_budget_usd?: number | null;
    status_before?: string | null;
    keywords?: string[] | null;
    match_type?: string | null;
  };
  snapshot_metrics: Record<string, unknown>;
  execution_result?: Record<string, unknown> | null;
}

export interface AtlasProposalsResponse {
  proposals: AtlasProposal[];
  more: number;
  next_cursor: string | null;
  attention: AtlasProposal[];
  counts: { pending_total: number; attention: number };
}

export interface AtlasDecision {
  ok: boolean;
  id: number;
  status: string;
  exec_state?: string | null;
  persisted?: boolean;
  needs_reconcile?: boolean;
  error?: string | null;
  observed?: string;
}

export async function listAtlasProposals(limit = 3, after = ""): Promise<AtlasProposalsResponse> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (after) q.set("after", after);
  const res = await apiFetch(`/api/atlas/proposals?${q.toString()}`);
  return (await res.json()) as AtlasProposalsResponse;
}

export async function getAtlasProposal(id: number): Promise<AtlasProposal> {
  const res = await apiFetch(`/api/atlas/proposals/${id}`);
  return (await res.json()) as AtlasProposal;
}

export async function markAtlasProposalSeen(id: number): Promise<void> {
  await apiFetch(`/api/atlas/proposals/${id}/seen`, { method: "POST", json: {} });
}

export async function approveAtlasProposal(id: number, expectedHash: string): Promise<AtlasDecision> {
  const res = await apiFetch(`/api/atlas/proposals/${id}/approve`, { method: "POST", json: { expected_hash: expectedHash } });
  return (await res.json()) as AtlasDecision;
}

export async function rejectAtlasProposal(id: number, note: string): Promise<AtlasDecision> {
  const res = await apiFetch(`/api/atlas/proposals/${id}/reject`, { method: "POST", json: { note } });
  return (await res.json()) as AtlasDecision;
}

export async function reconcileAtlasProposal(id: number): Promise<AtlasDecision> {
  const res = await apiFetch(`/api/atlas/proposals/${id}/reconcile`, { method: "POST", json: {} });
  return (await res.json()) as AtlasDecision;
}

// ============================================================
// NOA · PROPUESTAS APROBABLES (S356, ADR 0087 F3)
// ============================================================

export interface NoaProposal {
  id: string;
  code: string;
  kind: "whatsapp_reply" | "email_draft";
  status: "pending" | "claimed" | "executed" | "failed" | "uncertain" | "rejected" | "expired";
  status_reason?: string | null;
  reason: string;
  responsibility_id: string;
  responsibility_title?: string | null;
  created_at: string;
  expires_at?: string | null;
  claimed_at?: string | null;
  finished_at?: string | null;
  payload_hash: string;
  detail: {
    to_name?: string; to_phone?: string; channel_label?: string; channel_id?: number; text?: string;
    from?: string; identity?: string; to?: string; subject?: string; body?: string; thread_id?: string;
  };
  evidence?: Record<string, unknown> | null;
  reject_note?: string | null;
  needs_reconcile: boolean;
  can_mark_sent: boolean;
  can_mark_not_sent: boolean;
}

export interface NoaProposalsResponse {
  open: NoaProposal[];
  recent: NoaProposal[];
  pending_count: number;
  attention_count: number;
}

/** Respuesta de una decisión: lo que vio ESTE request (`observed`) y el estado DURABLE de la fila. */
export interface NoaProposalDecision {
  outcome: string;
  observed?: string;
  durable_status?: string | null;
  needs_reconcile?: boolean;
  candidates?: { messageId: string; source: string; at: string }[];
  error?: string | null;
  proposal: NoaProposal | null;
}

/** Los 4xx de estas rutas traen el estado durable en el cuerpo: se devuelven como decisión. */
async function noaDecision(path: string, json: unknown): Promise<NoaProposalDecision> {
  try {
    const res = await apiFetch(path, { method: "POST", json });
    return (await res.json()) as NoaProposalDecision;
  } catch (e) {
    if (e instanceof ApiError && e.data && typeof e.data === "object" && "outcome" in e.data) {
      return e.data as NoaProposalDecision;
    }
    throw e;
  }
}

export async function listNoaProposals(): Promise<NoaProposalsResponse> {
  const res = await apiFetch("/api/noa/proposals");
  return (await res.json()) as NoaProposalsResponse;
}

export function approveNoaProposal(id: string, expectedHash: string): Promise<NoaProposalDecision> {
  return noaDecision(`/api/noa/proposals/${id}/approve`, { expected_hash: expectedHash });
}

export function rejectNoaProposal(id: string, note: string): Promise<NoaProposalDecision> {
  return noaDecision(`/api/noa/proposals/${id}/reject`, { note });
}

export function reconcileNoaProposal(id: string): Promise<NoaProposalDecision> {
  return noaDecision(`/api/noa/proposals/${id}/reconcile`, {});
}

export function resolveNoaProposal(id: string, outcome: "sent" | "not_sent", note: string): Promise<NoaProposalDecision> {
  return noaDecision(`/api/noa/proposals/${id}/resolve`, { outcome, note });
}

// ============================================================
// CHAT STREAMING
// ============================================================

export interface StreamEvent {
  type: "delta" | "tool_call" | "tool_result" | "card" | "done" | "error" | "hint" | "image";
  data: unknown;
}

/**
 * Streaming chat call.
 * El backend devuelve text/event-stream con eventos SSE.
 */
export async function* streamMessage(
  payload: SendMessagePayload,
  signal?: AbortSignal,
): AsyncIterableIterator<StreamEvent> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      /* noop */
    }
    if (res.status === 401) handleUnauthorized(token);
    throw new ApiError(res.status, detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // Procesar eventos SSE línea por línea
    let idx: number;
    // P2-4 audit: directive removed (rule not active in current eslint config)
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const rawEvent = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);

      if (!rawEvent) continue;

      // Parsear líneas SSE: `event: type` y `data: json`
      let eventType = "message";
      let dataStr = "";
      for (const line of rawEvent.split("\n")) {
        if (line.startsWith("event:")) eventType = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }

      if (!dataStr) continue;

      try {
        const data = JSON.parse(dataStr);
        yield { type: (eventType as StreamEvent["type"]) || data.type || "delta", data };
      } catch {
        yield { type: "delta", data: dataStr };
      }
    }
  }
}

// ============================================================
// IMAGES / GALLERY
// ============================================================

export async function listImages(
  opts: { limit?: number; before?: string; hidden?: boolean; signal?: AbortSignal } = {},
): Promise<{
  items: ChatImage[];
  next_cursor?: string | null;
}> {
  const params = new URLSearchParams();
  if (opts.limit) params.set("limit", String(opts.limit));
  if (opts.before) params.set("before", opts.before);
  if (opts.hidden) params.set("hidden", "true");
  const res = await apiFetch(`/api/chat/images?${params}`, { signal: opts.signal });
  return res.json();
}

/** Sin respuesta, quien pidió el cambio lo da por dudoso en vez de esperar para siempre. */
const IMAGE_CHANGE_TIMEOUT = 30_000;

export async function hideImage(messageId: string, hidden: boolean): Promise<void> {
  await apiFetch(`/api/chat/images/${messageId}/hide`, {
    method: "PATCH",
    json: { hidden },
    signal: AbortSignal.timeout(IMAGE_CHANGE_TIMEOUT),
  });
}

export async function deleteImage(messageId: string): Promise<void> {
  await apiFetch(`/api/chat/images/${messageId}`, {
    method: "DELETE",
    signal: AbortSignal.timeout(IMAGE_CHANGE_TIMEOUT),
  });
}

/** S163: blob de una imagen del CDN vía proxy de la API.
 *  cdn.koai360.com no expone CORS → fetch directo falla cross-origin; el
 *  proxy /api/chat/images/download la sirve con CORS del API. */
export async function fetchImageBlob(url: string): Promise<Blob> {
  const res = await apiFetch(
    `/api/chat/images/download?url=${encodeURIComponent(url)}`,
  );
  return res.blob();
}

export async function rateImage(messageId: string, rating: 1 | 2 | 3 | 4 | 5): Promise<void> {
  await apiFetch(`/api/chat/images/${messageId}/like`, {
    method: "POST",
    json: { rating },
  });
}

export async function unrateImage(messageId: string): Promise<void> {
  await apiFetch(`/api/chat/images/${messageId}/like`, { method: "DELETE" });
}

export async function fetchRatingsMap(): Promise<Record<string, 1 | 2 | 3 | 4 | 5>> {
  const res = await apiFetch("/api/chat/images/likes/ratings");
  return res.json();
}

// ============================================================
// PRIVATE GALLERY (PIN)
// ============================================================

export async function fetchPrivateStatus(): Promise<{ has_pin: boolean }> {
  const res = await apiFetch("/api/chat/private/status");
  return res.json();
}

export async function verifyPrivatePin(pin: string): Promise<boolean> {
  try {
    const res = await apiFetch("/api/chat/private/verify-pin", {
      method: "POST",
      json: { pin },
      // 401 acá = "PIN incorrecto", NO sesión inválida — sin esto un PIN mal
      // tipeado deslogueaba de TODA la app (P1 audit S158-b)
      skip401Handler: true,
    });
    const data = await res.json();
    return data.ok === true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return false;
    throw err;
  }
}

export async function setPrivatePin(pin: string, oldPin?: string): Promise<void> {
  await apiFetch("/api/chat/private/set-pin", {
    method: "POST",
    json: oldPin ? { pin, old_pin: oldPin } : { pin },
    skip401Handler: true, // 401 = old_pin incorrecto, no sesión inválida
  });
}

// ============================================================
// USER MEMORIES
// ============================================================

export async function listMemories(): Promise<UserMemory[]> {
  const res = await apiFetch("/api/chat/user-memories");
  const data = await res.json();
  return Array.isArray(data) ? data : data.items || [];
}

export async function createMemory(type: string, content: string): Promise<UserMemory> {
  const res = await apiFetch("/api/chat/user-memories", {
    method: "POST",
    json: { type, content },
  });
  return res.json();
}

export async function deleteMemory(id: string): Promise<void> {
  await apiFetch(`/api/chat/user-memories/${id}`, { method: "DELETE" });
}

// P2-5 audit: transcribeAudio era usada solo por VoiceModal (dead code, removed).
// El flow de voz live usa Deepgram streaming via WS (useDeepgramStream), no POST blob.

// ============================================================
// PUSH NOTIFICATIONS (S232)
// ============================================================

export async function getVapidKey(): Promise<string> {
  const res = await apiFetch("/api/push/vapid-key");
  const data = (await res.json()) as { publicKey?: string };
  if (!data.publicKey) {
    throw new ApiError(500, "El backend no tiene las claves VAPID configuradas");
  }
  return data.publicKey;
}

/** Registra el endpoint del navegador para que el backend pueda empujarle. */
export async function savePushSubscription(sub: PushSubscriptionJSON): Promise<void> {
  await apiFetch("/api/push/subscribe", {
    method: "POST",
    json: { endpoint: sub.endpoint, keys: sub.keys ?? {} },
  });
}

export async function deletePushSubscription(sub: PushSubscriptionJSON): Promise<void> {
  await apiFetch("/api/push/subscribe", {
    method: "DELETE",
    json: { endpoint: sub.endpoint, keys: sub.keys ?? {} },
  });
}

// ============================================================
// NOA 4.4 · Estudio de imagen (`/api/noa44/*`)
// ============================================================

/** Referencia del plan, en el orden de `plan.refs`. */
export interface StudioSubmitInput {
  id: string;
  /** Id en la galería: el servidor la resuelve y comprueba su privacidad, sin volver a subirla. */
  sourceId?: string;
  /** URL remota o data URL con los bytes. */
  src: string;
  serverAssetId?: string;
  serverAssetKey?: string;
}

export interface StudioSubmitContext {
  /** `localId`: el proyecto en este navegador. Con él, dos pestañas no crean dos en el servidor. */
  project: { localId: string; name: string; client: string; brand: BrandIdentity; serverProjectId?: string };
  /** La cuenta que pidió: lo que se acuerda entre pestañas no se mezcla con el de otra. */
  owner: string;
  /** La sesión sigue siendo la de quien pidió. Se mira antes de CADA llamada. */
  isOwner: () => boolean;
  /** De estas piezas, las que NO pueden salir ahora: ni la imagen ni lo que se habló de ella. Ver `heldBack`. */
  heldBack: (assetIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /** Corre en el mismo turno en que se reservan los traslados a privado: mientras dura no puede empezar ninguno. */
  inTurn: <T>(run: () => Promise<T>) => Promise<T>;
  /** Todas las imágenes de las que pudo salir el texto del pedido, aunque no las lleve. */
  heard?: readonly string[];
  onProject: (serverProjectId: string) => void;
  onAsset: (assetId: string, serverAssetId: string, serverAssetKey: string) => void;
  /**
   * Anota la orden en el disco antes de ejecutarla, para poder recuperar su imagen. Si devuelve `false` no se
   * genera nada.
   */
  onOrder: (order: Pick<StudioOrder, "orderId" | "body">) => Promise<boolean>;
  /** Máscara PNG que la persona vio y confirmó. Obligatoria si el plan trae puntos. */
  mask?: Blob;
  measure: (url: string) => Promise<{ width: number; height: number }>;
}

const NOTHING_SENT = "No se generó ninguna imagen ni hubo cargos.";
const STUDIO_OFF = `La ejecución del estudio todavía no está activada en el servidor. ${NOTHING_SENT}`;
const UNVERIFIED =
  "La orden quedó pendiente de verificar y no la repetí para evitar un doble cargo. Puede seguir generándose: espera unos minutos y revisa Consumo antes de volver a crear.";
/** Plazo máximo de una orden en el servidor; pasado, ya no está en curso. */
const RUN_LIMIT = 45 * 60_000;
const PREPARE_TIMEOUT = 60_000;
const UPLOAD_TIMEOUT = 120_000;
const RENDER_TIMEOUT = 300_000;
/** Motores que pueden tardar más que la conexión: cuánto los espera el servidor, con un minuto de margen. */
const SLOW_ENGINES: Partial<Record<EngineId, number>> = { "topaz-wonder-3.5": 16 * 60_000, "topaz-recover-3": 16 * 60_000, "flux-3-image": 11 * 60_000 };
const POLL_EVERY = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El servidor corta a los 85 s. */
const AGENT_TIMEOUT = 90_000;

/** Huella del `src`: un recorte o ajuste cambia los píxeles y obliga a subir de nuevo. */
export async function studioAssetKey(src: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(src));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Píxeles que cubre cada resolución de FLUX, con el 10 % de margen que admite el servidor. */
const FLUX_TIERS = [["1k", 1_050_000], ["1.5k", 2_360_000], ["2k", 4_200_000]] as const;

function requireRatio(engine: keyof typeof ENGINE_RATIOS, width: number, height: number): string {
  const options = ENGINE_RATIOS[engine];
  const best = nearestRatio(width, height, options);
  if (!best) throw new Error(`${width} × ${height} no es un formato que acepte este motor (${options.join(", ")}). Cámbialo en Dirección.`);
  return best;
}

/**
 * Tamaño para GPT Image: múltiplos de 16, lado ≤3840, hasta 3:1 y entre 655.360 y 8.294.400 píxeles.
 * Se busca entre los tamaños válidos el más parecido, para que redondear no rompa ningún límite.
 */
function openAiSize(width: number, height: number): string {
  const ratio = width / height;
  if (Math.max(ratio, 1 / ratio) > 3)
    throw new Error("GPT Image admite como máximo una proporción de 3:1. Cambia la medida en Dirección.");
  const target = Math.min(8_294_400, Math.max(655_360, width * height));
  let best = "";
  let score = Infinity;
  for (let w = 16; w <= 3840; w += 16) {
    for (const h of [Math.floor(w / ratio / 16) * 16, Math.ceil(w / ratio / 16) * 16]) {
      const off = Math.abs(w / (h * ratio) - 1);
      if (h < 16 || h > 3840 || w > h * 3 || h > w * 3 || w * h < 655_360 || w * h > 8_294_400 || off > 0.02) continue;
      const next = Math.abs((w * h) / target - 1) + off * 5;
      if (next < score) [best, score] = [`${w}x${h}`, next];
    }
  }
  return best;
}

/** Opciones que exige la orden según el motor elegido. */
export function studioRenderOptions(
  engine: Exclude<EngineId, "auto">,
  width: number,
  height: number,
): { size?: string; aspect_ratio?: string; resolution?: string } {
  switch (engine) {
    case "recraft":
    case "topaz":
      throw new Error("Este pedido usa una herramienta de antes. Elige la imagen en el lienzo y vuelve a pedirlo.");
    case "Recraft · quitar fondo":
    case "Recraft · vectorización":
      return {};
    case "topaz-wonder-3.5":
    case "topaz-recover-3":
      return { size: `${width}x${height}` };
    case "grok-imagine-image-2.0":
    case "recraftv4_vector":
      return { aspect_ratio: requireRatio(engine, width, height) };
    case "flux-3-image":
      if (width * height > FLUX_MAX_PIXELS)
        throw new Error(`${width} × ${height} pasa de lo que crea FLUX 3 (unos 16 megapíxeles). Baja la medida en Dirección.`);
      return {
        aspect_ratio: requireRatio(engine, width, height),
        resolution: FLUX_TIERS.find(([, pixels]) => width * height <= pixels * 1.1)?.[0] ?? "4k",
      };
    case "gemini-nano-banana-3": {
      const long = Math.max(width, height);
      return {
        aspect_ratio: requireRatio(engine, width, height),
        resolution: long <= 1376 ? "1K" : long <= 2752 ? "2K" : "4K",
      };
    }
    default:
      return { size: openAiSize(width, height) };
  }
}

/** El `detail` del servidor, que en el 422 de un plan es un objeto. */
function serverReason(err: unknown): string {
  if (!(err instanceof ApiError)) return "";
  const detail = (err.data as { detail?: unknown } | undefined)?.detail;
  if (typeof detail === "string") return detail;
  const { errors, message } = (detail ?? {}) as { errors?: unknown; message?: unknown };
  if (Array.isArray(errors)) return errors.join(" ");
  return typeof message === "string" ? message : "";
}

/** Estado de la orden que el render adjunta a sus errores. */
function orderState(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  const state = (err.data as { detail?: { status?: unknown } } | undefined)?.detail?.status;
  return typeof state === "string" ? state : undefined;
}

async function referenceBlob(src: string): Promise<Blob> {
  if (!src.startsWith("data:")) return fetchImageBlob(src);
  // Sin `fetch(dataUrl)`: la política de seguridad de la app no lo permite.
  const comma = src.indexOf(",");
  const bytes = Uint8Array.from(atob(src.slice(comma + 1)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: src.slice(5, src.indexOf(";")) });
}

async function postStudio<T>(path: string, init: FetchOpts, timeout: number): Promise<T> {
  const res = await apiFetch(path, { method: "POST", signal: AbortSignal.timeout(timeout), ...init });
  return res.json() as Promise<T>;
}

/** Movimiento del servidor (importes como texto) al formato del registro, o `null` si no cumple. */
function serverCharge(raw: unknown): ChargeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const cost = (raw as { cost_usd?: unknown }).cost_usd;
  try {
    return parseCharge({ ...raw, cost_usd: cost === null || cost === undefined ? null : Number(cost) });
  } catch {
    return null;
  }
}

type StudioGuard = Pick<StudioSubmitContext, "owner" | "isOwner" | "heldBack" | "inTurn">;
type StudioPost = <T>(path: string, init: FetchOpts, timeout?: number) => Promise<T>;

const GONE = `La sesión cambió, o una imagen de este pedido o de su conversación se retiró o se está moviendo. Revisa tu texto antes de repetirlo. ${NOTHING_SENT}`;

/**
 * De `ids`, las que no pueden salir: ya no están en el proyecto, se retiraron de la galería o se están moviendo.
 * Los traslados en curso se miran antes y después de lo lento (el disco): al final, para que cuente uno que empieza
 * mientras se revisa otra imagen; al principio, porque uno que se confirma a mitad ya no figura como en curso y el
 * disco pudo leerse antes.
 */
export async function heldBack(
  ids: readonly string[],
  look: {
    isPresent: (assetId: string) => boolean;
    /** Imágenes de galería de las que sale la pieza, con las retiradas que ya se conocían. */
    originsOf: (assetId: string) => { origin: string; cleared?: string[] }[];
    retired: (origin: string) => Promise<readonly string[]>;
    moving: () => Promise<readonly string[]>;
  },
): Promise<ReadonlySet<string>> {
  const held = new Set<string>();
  const before = await look.moving();
  await Promise.all(
    ids.map(async (id) => {
      for (const { origin, cleared } of look.originsOf(id))
        if ((await look.retired(origin)).some((token) => !cleared?.includes(token))) held.add(id);
    }),
  );
  const moving = new Set([...before, ...(await look.moving())]);
  for (const id of ids) if (!look.isPresent(id) || look.originsOf(id).some((o) => moving.has(o.origin))) held.add(id);
  return held;
}

/**
 * Comprueba y despacha en el mismo turno: entre una cosa y la otra no puede empezar un traslado. Sólo sale si pueden
 * salir TODAS las de `ids`. El turno se suelta con el pedido ya en camino, sin esperar la respuesta.
 */
async function dispatch<T>(ids: readonly string[], context: StudioGuard, send: () => Promise<T>): Promise<T> {
  const { sent } = await context.inTurn(async () => {
    const held = await context.heldBack(ids);
    // Al final: la llamada que sigue toma el token de la sesión de AHORA.
    if (held.size || !context.isOwner()) throw new Error(GONE);
    const sent = send();
    sent.catch(() => {}); // lo atiende quien espera la respuesta
    return { sent };
  });
  return sent;
}

/** `ids`: las imágenes del pedido y las que dieron origen a su texto. */
const guardedPost =
  (ids: readonly string[], context: StudioGuard): StudioPost =>
  (path, init, timeout = PREPARE_TIMEOUT) =>
    dispatch(ids, context, () => postStudio(path, init, timeout));

/* Acuerdos entre pestañas: un Web Lock para ir de a una y una nota en localStorage para la que llega después. */

const sharedKey = (kind: "project" | "offer", owner: string, id: string) => `noa44-${kind}:${encodeURIComponent(owner)}:${id}`;
const oneAtATime = <T>(name: string, run: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks
    ? // El plazo sólo corta la espera del turno.
      (navigator.locks.request(name, { signal: AbortSignal.timeout(PREPARE_TIMEOUT) }, run) as Promise<T>)
    : run();
const readShared = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeShared = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

/** Altas de esta pestaña, por si no hay Web Locks o localStorage. */
const created = new Map<string, Promise<string>>();
/**
 * El proyecto del servidor para `from` (el id local, o uno del servidor que ya no existe). Lo crea la primera pestaña
 * que lo pide; `shared`: lo había creado otro pedido.
 */
async function sharedProject(owner: string, from: string, create: () => Promise<{ id: string }>): Promise<{ id: string; shared: boolean }> {
  const key = sharedKey("project", owner, from);
  const going = created.get(key);
  if (going) return { id: await going, shared: true };
  let shared = false;
  const next = oneAtATime(key, async () => {
    const known = readShared(key);
    if (known && UUID.test(known)) {
      shared = true;
      return known;
    }
    const { id } = await create();
    writeShared(key, id);
    return id;
  });
  created.set(key, next);
  next.catch(() => created.delete(key));
  return { id: await next, shared };
}

interface OfferClaim {
  requestId: string;
  /** Intento: sólo sube si el anterior llegó a reservar una orden que no se ejecutó. */
  n: number;
  state: "claimed" | "free" | "used";
  /** No había nota antes de tomarla. */
  first?: boolean;
}
const readClaim = (key: string): OfferClaim | null => {
  try {
    return JSON.parse(readShared(key) ?? "null") as OfferClaim | null;
  } catch {
    return null;
  }
};

/**
 * Toma una propuesta para crearla, una sola vez entre pestañas y copias: el mensaje que la tiene conserva su id en
 * todas. La llave sale de ese id, así que aunque se pierda la nota el servidor reconoce el pedido repetido.
 * `busy`: otra pestaña la está enviando y todavía puede quedar libre.
 */
export function claimOffer(owner: string, messageId: string): Promise<{ requestId: string } | { problem: "used" | "busy" | "storage" }> {
  const key = sharedKey("offer", owner, messageId);
  return oneAtATime(key, async () => {
    const last = readClaim(key);
    if (last && last.state !== "free") return { problem: last.state === "claimed" ? "busy" : "used" };
    const n = last?.n ?? 1;
    const requestId = `req-${messageId}-${n}`;
    return writeShared(key, JSON.stringify({ requestId, n, state: "claimed", first: !last } satisfies OfferClaim)) ? { requestId } : { problem: "storage" };
  });
}

/** ¿Se sabe que esta propuesta quedó libre? Una copia guardada mientras se enviaba la sigue dando por aprobada. */
export const offerIsFree = (owner: string, messageId: string): boolean => readClaim(sharedKey("offer", owner, messageId))?.state === "free";

/**
 * Cómo terminó: `free` si seguro no se ejecutó (se puede volver a aprobar); `used` si salió o pudo cobrarse. Sin orden
 * reservada la llave se conserva: si otra copia ya la había usado, el servidor rechaza la segunda.
 * `undo`: no se envió porque el proyecto había cambiado en otra pestaña. Eso no dice si allá se usó: la nota vuelve a
 * lo que era.
 */
export function settleOffer(owner: string, messageId: string, requestId: string, state: "free" | "used" | "undo", reserved: boolean): Promise<void> {
  const key = sharedKey("offer", owner, messageId);
  return oneAtATime(key, async () => {
    const last = readClaim(key);
    if (last?.requestId !== requestId || last.state === "used") return;
    if (state === "undo" && last.first) return localStorage.removeItem(key);
    const next = state === "used" ? "used" : "free";
    writeShared(key, JSON.stringify({ requestId, n: last.n + (next === "free" && reserved ? 1 : 0), state: next } satisfies OfferClaim));
  });
}

interface ServerProject {
  id: string;
  name?: string;
  client?: string;
  brand?: Partial<BrandIdentity> | null;
}

const agentBrand = ({ name, ink, accent, paper }: BrandIdentity) => ({ name, ink, accent, paper, tone: "" });

/**
 * Crea el proyecto o, con `id`, lo pone al día. `client_key` evita duplicados aunque este navegador pierda sus notas: si
 * ya existía, el servidor devuelve AQUEL, con el nombre y la marca que tenía, y hay que actualizarlo.
 */
const saveStudioProject = async (
  post: StudioPost,
  { localId, name, client, brand }: StudioSubmitContext["project"],
  id?: string,
): Promise<ServerProject> => {
  const fields = { name: name.slice(0, 120), client, brand: agentBrand(brand) };
  const save = (json: object) => post<ServerProject>("/api/noa44/projects", { json });
  if (id) return save({ id, ...fields });
  const made = await save({ ...fields, private: false, client_key: localId.length <= 120 ? localId : null });
  const same =
    (made.name === undefined || made.name === fields.name) &&
    (made.client === undefined || made.client === client) &&
    (!made.brand || (["name", "ink", "accent", "paper"] as const).every((k) => (made.brand![k] ?? "") === brand[k]));
  return same ? made : save({ id: made.id, ...fields });
};

async function uploadStudioImage(post: StudioPost, blob: Blob, name: string): Promise<string> {
  const form = new FormData();
  form.append("file", blob, name);
  return (await post<{ asset_id: string }>("/api/noa44/assets/upload", { body: form }, UPLOAD_TIMEOUT)).asset_id;
}

/** Id en el servidor de una referencia; sólo se sube si todavía no está allá con estos píxeles. */
async function serverReference(
  post: StudioPost,
  input: StudioSubmitInput,
  tag: string,
  onAsset: StudioSubmitContext["onAsset"],
): Promise<string> {
  // También los que ya están en el servidor: ninguno lee un SVG como imagen.
  if (isSvg(input)) throw new Error(`${tag}: usa una imagen PNG, JPG o WebP. ${NOTHING_SENT}`);
  const key = await studioAssetKey(input.src);
  if (input.serverAssetId && input.serverAssetKey === key) return input.serverAssetId;
  if (input.sourceId && UUID.test(input.sourceId)) return input.sourceId;
  const blob = await referenceBlob(input.src);
  if (!/^image\/(png|jpeg|webp)$/.test(blob.type)) throw new Error(`${tag}: usa una imagen PNG, JPG o WebP. ${NOTHING_SENT}`);
  const id = await uploadStudioImage(post, blob, `referencia.${blob.type.slice(6)}`);
  onAsset(input.id, id, key);
  return id;
}

interface RenderedImage {
  image_generated?: boolean;
  image_url?: string;
  asset_id?: string;
  model?: string;
  width?: number;
  height?: number;
  event?: unknown;
}

interface ServerOrder {
  order_id: string;
  status: string;
  result?: RenderedImage | null;
}

/** ¿Hay una imagen de este proyecto generándose? Si no se puede saber, se sigue: el envío dirá por qué. */
async function inProgress(projectId: string): Promise<boolean> {
  try {
    let cursor = "";
    // Vienen de la más vieja a la más nueva: la que está en marcha puede no estar en la primera página.
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({ limit: "1", ...(cursor && { open_cursor: cursor }) });
      const res = await apiFetch(`/api/noa44/charges?${query}`, { signal: AbortSignal.timeout(PREPARE_TIMEOUT) });
      const data = (await res.json()) as {
        open_orders?: { status?: string; project_id?: string; dispatched_at?: string }[];
        next_open_cursor?: string | null;
      };
      const running = data.open_orders?.some(
        (o) => o.status === "dispatched" && o.project_id === projectId && Date.now() - Date.parse(o.dispatched_at ?? "") < RUN_LIMIT,
      );
      if (running) return true;
      if (!data.next_open_cursor) break;
      cursor = data.next_open_cursor;
    }
  } catch {
    // Se sigue.
  }
  return false;
}

async function delivered(result: RenderedImage, plan: StudioPlan, context: Pick<StudioSubmitContext, "measure">): Promise<SubmitPlanResult> {
  const { image_url: url, asset_id: assetId } = result;
  if (result.image_generated !== true || !url?.startsWith("https://") || !assetId)
    return { sent: true, text: `El servidor no devolvió una imagen. ${UNVERIFIED}` };
  const size =
    result.width && result.height
      ? { width: result.width, height: result.height }
      : await context.measure(url).catch(() => ({ width: plan.output.width, height: plan.output.height }));
  const event = serverCharge(result.event) ?? undefined;
  const cost =
    event && event.cost_usd !== null
      ? `Costo ${event.status === "confirmed" ? "confirmado" : "estimado"}: $${event.cost_usd} USD.`
      : "Costo pendiente de confirmar.";
  const tool = planTool(plan);
  const variants =
    (plan.output.count > 1 ? ` Se generó 1 de las ${plan.output.count} variantes pedidas.` : "") +
    (plan.output.format === "jpg" ? " El servidor todavía no permite elegir JPG: revisa el archivo antes de entregarlo." : "");
  return {
    sent: true,
    text: tool ? `${TOOLS[tool].done}: versión nueva en el lienzo.` : `Imagen lista en el lienzo.${variants}`,
    detail: `${result.model || plan.model} · ${cost}`,
    image: { url, assetId, ...size },
    event,
  };
}

/**
 * Proyecto → referencias → máscara (si hay zonas) → plan → orden → render. Sólo el último paso puede costar dinero: nada se
 * reintenta solo, y `plan.requestId` es la llave de idempotencia de la orden.
 */
export async function submitStudioPlan(
  plan: StudioPlan,
  inputs: StudioSubmitInput[],
  context: StudioSubmitContext,
): Promise<SubmitPlanResult> {
  const stop = (text: string): SubmitPlanResult => ({ sent: false, text });
  if (plan.scope !== "general")
    return stop(`Los proyectos privados no salen a proveedores externos. ${NOTHING_SENT}`);
  const { mask } = context;
  if (plan.points.length) {
    const problem = maskProblem(plan);
    if (problem) return stop(`${problem} ${NOTHING_SENT}`);
    if (!mask) return stop(`La edición por zonas necesita que confirmes la máscara. ${NOTHING_SENT}`);
  }
  if (!plan.requestId) return stop(`La solicitud no tiene llave. ${NOTHING_SENT}`);
  if (plan.errors.length) return stop(`${plan.errors.join(" ")} ${NOTHING_SENT}`);
  if (plan.output.format === "svg" && plan.engine !== "recraftv4_vector" && plan.engine !== "Recraft · vectorización")
    return stop(`Este motor no entrega SVG: elige PNG en Dirección o Recraft V4 Vector. ${NOTHING_SENT}`);
  const sources = plan.refs.map((ref) => inputs.find((r) => r.id === ref.id)?.src);
  if (new Set(sources).size < sources.length)
    return stop(`Dos referencias son la misma imagen: quita una y vuelve a crear. ${NOTHING_SENT}`);
  let options: ReturnType<typeof studioRenderOptions>;
  try {
    options = studioRenderOptions(plan.engine, plan.output.width, plan.output.height);
  } catch (err) {
    return stop(`${(err as Error).message} ${NOTHING_SENT}`);
  }

  const involved = [...new Set([...inputs.map((r) => r.id), ...(context.heard ?? [])])];
  const post = guardedPost(involved, context);
  /** Orden enviada a ejecutar: desde aquí puede haber cargo. */
  let rendering = "";
  let sentOrder: StudioOrder | undefined;
  try {
    const { serverProjectId } = context.project;
    // Si la conexión se cortó con la imagen en marcha, otra orden sería un segundo cargo.
    if (serverProjectId && context.isOwner() && (await inProgress(serverProjectId)))
      return stop(
        "Todavía hay una imagen de este proyecto generándose en el servidor. Espera unos minutos para no pagar dos veces. No se envió esta solicitud.",
      );
    // El plan toma cliente y marca del proyecto del servidor: se ponen al día en cada envío.
    const newProject = async (from: string): Promise<{ id: string }> => {
      const { id, shared } = await sharedProject(context.owner, from, () => saveStudioProject(post, context.project));
      return shared ? saveProject(id) : { id };
    };
    const saveProject = (id: string): Promise<{ id: string }> =>
      saveStudioProject(post, context.project, id).catch((err) => {
        // El proyecto guardado ya no existe (o es de otra cuenta): se crea otro. Apagado, también da 404.
        if (err instanceof ApiError && err.status === 404) return newProject(id);
        throw err;
      });
    const project = await (serverProjectId ? saveProject(serverProjectId) : newProject(context.project.localId));
    if (project.id !== serverProjectId) context.onProject(project.id);

    const byId = new Map(inputs.map((r) => [r.id, r]));
    const used = new Set<string>();
    const refs: { id: string; name: string; role: string }[] = [];
    for (const ref of plan.refs) {
      const input = byId.get(ref.id);
      if (!input) throw new Error(`Falta la imagen de ${ref.tag}. ${NOTHING_SENT}`);
      const id = await serverReference(post, input, ref.tag, context.onAsset);
      // El servidor nombra por contenido y el plan no admite repetidas.
      if (used.has(id)) throw new Error(`Dos referencias son la misma imagen: quita una y vuelve a crear. ${NOTHING_SENT}`);
      used.add(id);
      refs.push({ id, name: ref.name.slice(0, 120), role: ref.role });
    }

    const zones = plan.points.length > 0 && mask ? { mask_id: await uploadStudioImage(post, mask, "mascara.png"), mask_confirmed: true } : {};
    const saved = await post<{ plan_id: string }>("/api/noa44/plans", {
      json: {
        project_id: project.id,
        thread_id: plan.threadId,
        text: plan.source,
        refs,
        // Los puntos van todos en la base (`maskProblem`). El servidor admite tolerancias hasta 100.
        points: plan.points.map((p) => ({ id: refs[0].id, n: p.n, x: p.x, y: p.y, note: p.note, tol: Math.min(100, p.tolerance) })),
        engine: plan.engineKey ?? plan.engine,
        // Lo que se aprobó con un botón: el servidor no lo deduce del texto.
        operation: planOperation(plan),
        output: { count: Math.min(plan.output.count, 10), w: plan.output.width, h: plan.output.height },
        keep: plan.keep.slice(0, 2000),
        copy: plan.copy.slice(0, 2000),
        director: "auto",
      },
    });
    const body = { plan_id: saved.plan_id, variant: 1, idempotency_key: plan.requestId, ...options, ...zones };
    const order = await post<ServerOrder>("/api/noa44/orders", { json: body }).catch((err) => {
      if (err instanceof ApiError && err.status === 409 && /clave ya se us/i.test(serverReason(err))) return null;
      throw err;
    });
    // La nota de este navegador se perdió, pero el servidor recuerda la llave: ese pedido ya se había hecho.
    if (!order)
      return { ...stop(`Este pedido ya se había enviado antes y no lo repetí. Revisa Consumo. ${NOTHING_SENT}`), ran: true };
    if (order.status === "succeeded" && order.result) return await delivered(order.result, plan, context);
    const noted = await context.onOrder({ orderId: order.order_id, body });
    if (order.status !== "reserved") return { sent: true, text: `Esta solicitud ya se había enviado. ${UNVERIFIED}` };

    if (!noted)
      return stop(`No se pudo guardar la solicitud en este dispositivo. ${NOTHING_SENT}`);
    const result = await dispatch(involved, context, () => {
      rendering = order.order_id;
      sentOrder = { orderId: order.order_id, body, at: Date.now() };
      return postStudio<RenderedImage>(`/api/noa44/orders/${encodeURIComponent(order.order_id)}/render`, {}, RENDER_TIMEOUT);
    });
    return await delivered(result, plan, context);
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 0;
    const reason = serverReason(err);
    // Un 404 en el render es la ruta apagada o ausente: no llegó a ejecutarse nada.
    if (status === 404 && (rendering || !reason || /no habilitada|^not found$/i.test(reason))) return stop(STUDIO_OFF);
    const why = reason ? ` (${reason.replace(/[. ]+$/, "")})` : "";
    if (rendering) {
      const state = orderState(err);
      // `reserved`: no salió nada al proveedor, salvo con 409: ahí la está preparando otra ejecución y puede cobrarse.
      // 401/403 sin estado: se frenó antes de la ruta (p. ej. sesión vieja).
      if ((state === "reserved" && status !== 409) || (!state && (status === 401 || status === 403)))
        return stop(`No se pudo generar${why}. ${NOTHING_SENT}`);
      if (state === "failed")
        return {
          ...stop(`No se pudo completar la imagen${why}. La orden se cerró: revisa Consumo por si hubo cargo antes de volver a crear.`),
          ran: true,
        };
      // Se cortó la espera, no el trabajo: se pregunta por la orden hasta que termine. Preguntar no genera ni cobra.
      const limit = SLOW_ENGINES[plan.engine];
      if (limit && sentOrder && (!state || state === "dispatched") && (!status || status >= 500)) {
        while (Date.now() - sentOrder.at < limit && context.isOwner()) {
          await new Promise((resolve) => setTimeout(resolve, POLL_EVERY));
          const { state: now, ...found } = await recoverStudioOrder(sentOrder, plan, context);
          if (now !== "open") return found;
        }
      }
      return { sent: true, text: `No pude confirmar la imagen${why}. ${UNVERIFIED} Referencia: ${rendering}.` };
    }
    if (status === 503) return stop(STUDIO_OFF);
    if (err instanceof Error && err.message.endsWith(NOTHING_SENT)) return stop(err.message);
    return stop(`No se pudo enviar${reason ? `: ${reason}` : ""}. ${NOTHING_SENT}`);
  }
}

/**
 * Pregunta por una orden ya enviada repitiendo su reserva con la misma llave: el servidor devuelve la que existe,
 * con su imagen si terminó. Nunca llama al render, así que no puede cobrar.
 */
export async function recoverStudioOrder(
  order: StudioOrder,
  plan: StudioPlan,
  context: Pick<StudioSubmitContext, "isOwner" | "measure">,
): Promise<RecoverResult> {
  const open = (text: string): RecoverResult => ({ state: "open", sent: true, text });
  const closed = (text: string): RecoverResult => ({ state: "closed", sent: false, text });
  if (!context.isOwner()) return open("La sesión cambió: entra con la cuenta que hizo el pedido para recuperarlo.");
  try {
    const now = await postStudio<ServerOrder>("/api/noa44/orders", { json: order.body }, PREPARE_TIMEOUT);
    if (now.order_id !== order.orderId) return open("El servidor no encontró esta orden. Revisa Consumo antes de volver a crear.");
    switch (now.status) {
      case "succeeded": {
        const reply = now.result && (await delivered(now.result, plan, context));
        return reply?.image
          ? { ...reply, state: "done", text: `${reply.text} La recuperé del servidor sin cobrarla de nuevo.` }
          : open("La orden terminó, pero el servidor no devolvió la imagen. Revisa Consumo antes de volver a crear.");
      }
      case "failed":
        return { ...closed("La orden terminó sin imagen. Revisa Consumo por si hubo cargo antes de volver a crear."), ran: true };
      case "reserved":
        return Date.now() - order.at > ORDER_LIMIT
          ? closed(`La orden nunca llegó a ejecutarse. ${NOTHING_SENT}`)
          : open("El servidor todavía está preparando el pedido: puede salir y cobrarse. No lo repitas; vuelve a intentarlo en unos minutos.");
      case "dispatched":
        return open("La imagen todavía se está generando. Vuelve a intentarlo en unos minutos: no se cobra otra vez.");
      default:
        return open("El servidor todavía no sabe cómo terminó esta orden. Vuelve a intentarlo más tarde y revisa Consumo.");
    }
  } catch (err) {
    const reason = serverReason(err);
    return open(`No pude consultar la orden${reason ? ` (${reason.replace(/[. ]+$/, "")})` : ""}. No se generó ni se cobró nada nuevo: vuelve a intentarlo.`);
  }
}

export type StudioAgentContext = StudioGuard & Pick<StudioSubmitContext, "project" | "onProject" | "onAsset">;

export type StudioAgentResult =
  /** `refs`: las imágenes que NOA miró de verdad. */
  { ok: true; answer: AgentAnswer; refs: AgentLook[] } | { ok: false; text: string };

const FREE = "No hubo cargos.";

/** Medida para el agente, que admite de 1 a 32768; sin una útil, manda la del archivo. */
const pixels = (n: number): number | null => (n >= 1 && n <= 32_768 ? Math.round(n) : null);

/** Por qué no contestó NOA, en palabras de la persona. */
function agentFailure(err: unknown): string {
  if (err instanceof DOMException && err.name === "TimeoutError") return `NOA tardó demasiado en responder. Vuelve a preguntar. ${FREE}`;
  if (!(err instanceof ApiError))
    return err instanceof Error && err.message.endsWith(NOTHING_SENT) ? err.message : `No pude conectar con NOA. Revisa tu conexión y vuelve a preguntar. ${FREE}`;
  const reason = serverReason(err).replace(/[. ]+$/, "");
  switch (err.status) {
    case 401:
      return `Tu sesión venció. Entra de nuevo y repite la pregunta. ${FREE}`;
    case 403:
      // El servidor también lo usa para una imagen que no puede mirar.
      if (/referencia|imagen/i.test(reason)) return `${reason}. ${FREE}`;
      return `Tu cuenta no tiene acceso al modo Agente${reason ? ` (${reason})` : ""}. ${FREE}`;
    case 404:
      return !reason || /no habilitada|^not found$/i.test(reason)
        ? `El modo Agente todavía no está activado en el servidor. Puedes crear con el modo Imagen. ${FREE}`
        : `${reason}. ${FREE}`;
    case 422:
      return `${reason || "NOA no pudo leer este mensaje. Cámbialo y vuelve a preguntar"}. ${FREE}`;
    default:
      return `${reason || "NOA no está disponible en este momento. Vuelve a preguntar en unos minutos"}. ${FREE}`;
  }
}

/**
 * Modo Agente: NOA mira hasta 4 imágenes y responde, pide un cambio en el lienzo o PROPONE. Prepara el proyecto y
 * las imágenes, que no cuestan, y pregunta. Nunca crea planes ni órdenes: no puede generar ni cobrar.
 */
export async function askStudioAgent(
  request: AgentRequest,
  inputs: StudioSubmitInput[],
  context: StudioAgentContext,
): Promise<StudioAgentResult> {
  if (request.scope !== "general") return { ok: false, text: `Los proyectos privados no salen a proveedores externos. ${FREE}` };
  // También las imágenes de las que se venía hablando: la pregunta puede repetir lo que NOA leyó en ellas, y callar
  // sólo los turnos anteriores no alcanza.
  const about = [...new Set([...inputs.map((r) => r.id), ...request.history.flatMap((turn) => turn.about)])];
  const post = guardedPost(about, context);
  try {
    const { serverProjectId } = context.project;
    const newProject = async (from: string) => {
      const made = await sharedProject(context.owner, from, () => saveStudioProject(post, context.project));
      context.onProject(made.id);
      return made;
    };
    const project = serverProjectId ? { id: serverProjectId, shared: true } : await newProject(context.project.localId);

    const byId = new Map(inputs.map((r) => [r.id, r]));
    const ids = await Promise.all(
      request.refs.map(async (ref) => {
        const input = byId.get(ref.id);
        if (!input) throw new Error(`Falta la imagen de ${ref.tag}. ${NOTHING_SENT}`);
        try {
          return await serverReference(post, input, ref.tag, context.onAsset);
        } catch (err) {
          // Nadie la nombró y no se puede leer (un SVG, un enlace caído): se pregunta sin ella.
          if (ref.optional && context.isOwner() && !(await context.heldBack(about)).size && !(err instanceof ApiError && err.status === 401)) return null;
          throw err;
        }
      }),
    );
    // Dos piezas con los mismos píxeles son una sola imagen allá: cuenta la primera.
    const refs = request.refs.filter((_, i) => ids[i] && ids.indexOf(ids[i]) === i);
    const send = (id: string) =>
      post<unknown>(
        "/api/noa44/agent",
        {
          json: {
            project_id: id,
            message: request.message,
            history: request.history.map(({ role, text }) => ({ role, text })),
            refs: refs.map((r) => ({
              id: ids[request.refs.indexOf(r)],
              tag: r.tag,
              name: r.name.slice(0, 120),
              role: r.role,
              width: pixels(r.width),
              height: pixels(r.height),
              is_sketch: r.isSketch,
            })),
            canvas_summary: request.canvasSummary || null,
            engine: request.engine,
            format: request.format,
            brand: agentBrand(request.brand),
            private: false,
          },
        },
        AGENT_TIMEOUT,
      );
    const ask = (id: string, saved: boolean): Promise<unknown> =>
      send(id).catch(async (err) => {
        // El proyecto guardado ya no existe en el servidor (o es de otra cuenta): se crea otro y se pregunta ahí.
        if (!saved || !(err instanceof ApiError) || err.status !== 404 || !/proyecto no encontrado/i.test(serverReason(err))) throw err;
        const next = await newProject(id);
        return ask(next.id, next.shared);
      });
    const raw = await ask(project.id, project.shared);
    const answer = parseAgentAnswer(raw, refs.map((r) => r.tag));
    return answer ? { ok: true, answer, refs } : { ok: false, text: `No entendí la respuesta de NOA. Vuelve a preguntar. ${FREE}` };
  } catch (err) {
    return { ok: false, text: agentFailure(err) };
  }
}

/** Movimientos del servidor. La respuesta real trae `items`; `events` es el nombre del contrato. */
export async function listStudioCharges(): Promise<unknown[]> {
  const rows: unknown[] = [];
  const session = getAuthToken();
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const query = new URLSearchParams({ limit: "500", ...(cursor && { cursor }) });
    const res = await apiFetch(`/api/noa44/charges?${query}`, { signal: AbortSignal.timeout(PREPARE_TIMEOUT) });
    const data = (await res.json()) as { items?: unknown; events?: unknown; next_cursor?: string | null };
    // Nunca se juntan páginas de dos sesiones.
    if (getAuthToken() !== session) throw new Error("La sesión cambió mientras se leía el consumo.");
    const list = data.items ?? data.events;
    if (!Array.isArray(list)) break;
    rows.push(...list);
    if (!data.next_cursor) break;
    cursor = data.next_cursor;
  }
  return rows;
}

/**
 * Traduce ids del servidor a los de este dispositivo. Un movimiento ya anotado conserva a qué
 * proyecto y pieza quedó atado, y uno que lo contradiga se salta sin frenar el resto.
 */
export function localCharges(
  rows: readonly unknown[],
  ledger: readonly ChargeEvent[],
  projects: readonly StudioProject[],
): ChargeEvent[] {
  const byServer = new Map(projects.flatMap((p) => (p.serverProjectId ? [[p.serverProjectId, p] as const] : [])));
  const keyOf = (r: ChargeEvent) => JSON.stringify([r.provider, r.event_id]);
  const known = new Map(ledger.map((r) => [keyOf(r), r]));
  const out: ChargeEvent[] = [];
  for (const raw of rows) {
    let row = serverCharge(raw);
    if (!row) continue;
    const old = known.get(keyOf(row));
    if (old) {
      // Como el servidor: hasta confirmarse, la solicitud, el modelo y la hora pueden ser provisionales.
      const settled = old.status === "confirmed" && row.status === "confirmed";
      row = {
        ...row,
        project_id: old.project_id,
        asset_id: old.asset_id,
        ...(!settled && { request_id: old.request_id, model: old.model, occurred_at: old.occurred_at }),
      };
    }
    else {
      const project = byServer.get(row.project_id);
      const serverAsset = row.asset_id;
      if (project) {
        const piece = project.assets.find((a) => a.serverAssetId === serverAsset);
        // Con un envío en curso la pieza puede no estar todavía: anotarlo ya lo dejaría sin atar para siempre.
        if (!piece && project.threads.some((t) => t.pending)) continue;
        row = { ...row, project_id: project.id, asset_id: piece?.id ?? serverAsset };
      }
    }
    try {
      mergeCharges(old ? [old] : [], [row]);
    } catch {
      continue;
    }
    known.set(keyOf(row), row);
    out.push(row);
  }
  return out;
}
