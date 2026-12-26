import { AlertTriangle, ChartColumn, Inbox, MessageCircle, Package, Sparkles, X, type LucideIcon } from "lucide-react";
import type { PanelData } from "@/lib/api";
import { navigate } from "@/lib/routing";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/cn";

interface ContextPanelProps {
  data: PanelData | null;
  error: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  /** Deja una pregunta escrita en el campo del chat; no la envía. */
  onPrompt: (text: string) => void;
  /** En pantallas chicas el panel es una hoja: cualquier atajo la cierra. */
  sheet?: boolean;
}

const DATE = new Intl.DateTimeFormat("es-US", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "America/New_York",
});

/** Cuántas consultas de la Bandeja se adelantan en «Próximas acciones». */
const NEXT_LIMIT = 3;

/**
 * ContextPanel — «Hoy en KOAI» (4.4): pedidos, cobranza y bandeja en una sola caja, y debajo lo
 * próximo por atender. Pedidos y cobranza dejan la pregunta lista en el chat; la Bandeja se abre.
 *
 * Los datos los carga AppShell (el inicio y la campana usan los mismos), con las allowlists de
 * los pulsos de Noa (ADR 0054). Un bloque sin permiso no aparece; uno que falló se avisa, nunca
 * se muestra como cero.
 */
export function ContextPanel({ data, error, refreshing, onRefresh, onClose, onPrompt, sheet = false }: ContextPanelProps) {
  const openInbox = () => {
    if (sheet) onClose();
    navigate({ kind: "bandeja" });
  };
  const ask = (text: string) => {
    if (sheet) onClose();
    onPrompt(text);
  };

  const next = data?.bandeja.top.slice(0, NEXT_LIMIT) ?? [];

  return (
    <aside
      id="hoy-en-koai"
      tabIndex={-1}
      aria-label="Hoy en KOAI"
      className={cn(
        "min-h-0 overflow-y-auto overscroll-contain outline-none px-[17px]",
        sheet
          ? "flex-1 pt-[20px] pb-[max(26px,env(safe-area-inset-bottom))]"
          : "h-full w-[290px] shrink-0 py-[26px] bg-[var(--color-bg-overlay)] border-l border-[#27272b]",
      )}
    >
      {sheet && <span aria-hidden className="absolute left-1/2 top-[7px] h-[4px] w-[36px] -translate-x-1/2 rounded-[4px] bg-[#4b4b52] md:hidden" />}
      <div className="mb-[15px] flex items-center justify-between gap-[12px]">
        <h2
          className={cn(
            "display font-bold tracking-[-0.65px] leading-tight text-[var(--color-text)]",
            sheet ? "text-[19.2px]" : "text-[18.56px]",
          )}
        >
          Hoy en KOAI
        </h2>
        <button
          type="button"
          aria-label="Cerrar panel"
          title="Cerrar panel"
          onClick={onClose}
          className="size-[36px] [@media(pointer:coarse)]:size-[44px] shrink-0 rounded-full bg-[#ffffff0a] flex items-center justify-center text-[#b8b8c1] hover:bg-[var(--color-hi)] hover:text-white transition-colors"
        >
          <X className="size-[20px]" strokeWidth={1.8} aria-hidden />
        </button>
      </div>
      <p className="-mt-[11px] mb-[24px] text-[14px] leading-normal capitalize text-[#b8b8c1]">{DATE.format(new Date())} · Miami</p>

      {error && (
        <p role="status" className="mb-4 flex items-start gap-2 text-[13px] leading-snug text-[var(--color-warning)]">
          <AlertTriangle className="size-4 shrink-0 mt-px" aria-hidden />
          <span>
            {data ? "No se pudo actualizar: esto es lo último que llegó. " : "No se pudo leer el estado del día. "}
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="text-[var(--color-noa)] hover:underline disabled:opacity-60"
            >
              {refreshing ? "Reintentando…" : "Reintentar"}
            </button>
          </span>
        </p>
      )}

      {!data && !error && (
        <div
          role="status"
          aria-label="Cargando el resumen de hoy"
          className="h-[203px] rounded-[14px] border border-[#1c1c1f] bg-[#101012] animate-pulse"
        />
      )}

      {data && (
        <>
          <DayBox data={data} onPrompt={ask} onOpenInbox={openInbox} />

          {data.partial_errors.length > 0 && (
            <p role="status" className="mt-3 px-[3px] text-[12.5px] leading-snug text-[var(--color-warning)]">
              Una parte del resumen no respondió: puede faltar información.
            </p>
          )}

          {next.length > 0 && (
            <section aria-labelledby="hoy-proximas">
              <h3 id="hoy-proximas" className="mx-[3px] mt-[15px] mb-[9px] text-[13.44px] font-bold leading-normal text-[#8bbaff]">
                Próximas acciones
              </h3>
              {next.map((item) => {
                const text = item.question.replace(/^💰\s*/, "").trim();
                return (
                  <ListItem
                    key={item.id}
                    // Kira marca con 💰 las consultas que traen una venta.
                    icon={text !== item.question.trim() ? Sparkles : MessageCircle}
                    title={text || item.contact_name}
                    detail={`Kira · ${item.waiting.replace(/^hace\s/, "") || item.contact_name}`}
                    hint={`${item.contact_name} · abrir en la Bandeja`}
                    onClick={openInbox}
                  />
                );
              })}
            </section>
          )}
        </>
      )}
    </aside>
  );
}

/** La caja del día: una fila por área que la persona puede ver. */
function DayBox({
  data,
  onPrompt,
  onOpenInbox,
}: {
  data: PanelData;
  onPrompt: (text: string) => void;
  onOpenInbox: () => void;
}) {
  const { operations: ops, finance: fin, bandeja } = data;
  return (
    <div className="rounded-[14px] border border-[#1c1c1f] bg-[#101012] px-[3px] py-[6px]">
      {ops && (
        <ListItem
          accent
          icon={Package}
          title={`${ops.activos} ${ops.activos === 1 ? "pedido" : "pedidos"}`}
          detail="En producción"
          onClick={() => onPrompt("¿Qué pedidos tenemos hoy en producción?")}
        />
      )}
      {fin && (
        <ListItem
          accent
          icon={ChartColumn}
          title={fin.mora_count === 0 ? "Cobranza al día" : `${formatMoney(fin.mora_total)} por cobrar`}
          // El servidor sólo cuenta como mora lo vencido hace más de `mora_dias`: sin decirlo, «al día» sería falso.
          detail={`${fin.mora_count === 0 ? "Sin facturas vencidas" : `${fin.mora_count} ${fin.mora_count === 1 ? "factura" : "facturas"}`} (+${fin.mora_dias} días)`}
          onClick={() => onPrompt("¿Qué facturas necesitan seguimiento hoy?")}
        />
      )}
      <ListItem
        accent
        icon={Inbox}
        title="Bandeja"
        detail={bandeja.count === null ? "Sin dato" : bandeja.count === 0 ? "Al día" : `${bandeja.count} por revisar`}
        onClick={onOpenInbox}
      />
    </div>
  );
}

function ListItem({
  icon: Icon,
  title,
  detail,
  hint,
  accent = false,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  hint?: string;
  accent?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className="flex w-full items-start gap-[12px] rounded-[9px] p-[11px] text-left hover:bg-[var(--color-hi)] transition-colors"
    >
      <Icon
        className={cn("mt-[2px] size-[18px] shrink-0", accent ? "text-[#8bbaff]" : "text-[#b8b8c1]")}
        strokeWidth={1.8}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] leading-[1.35] text-[var(--color-text)]">{title}</span>
        <span className="mt-[4px] block truncate text-[12.64px] leading-[1.35] text-[#b8b8c1]">{detail}</span>
      </span>
    </button>
  );
}
