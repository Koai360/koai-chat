import { AlertTriangle, ChevronRight, Image as ImageIcon, Inbox, Package, RefreshCw, Wallet, X } from "lucide-react";
import type { PanelData } from "@/lib/api";
import type { ChatImage } from "@/types/api";
import { navigate, type Route } from "@/lib/routing";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/cn";

interface ContextPanelProps {
  data: PanelData | null;
  images: ChatImage[];
  error: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  /** En pantallas chicas el panel es una hoja: ir a otra página la cierra. */
  sheet?: boolean;
}

/**
 * ContextPanel — «Hoy en KOAI» (4.4): lo que la persona tiene que mirar HOY, según su rol
 * (las mismas allowlists que los pulsos de Noa, ADR 0054). Bandeja, pedidos en producción,
 * cobranza y últimas imágenes; cada tarjeta es un atajo a su pantalla.
 *
 * Los datos los carga AppShell (el inicio y la campana usan los mismos). Un bloque sin permiso
 * no aparece; uno que falló se avisa, nunca se muestra como cero.
 */
export function ContextPanel({ data, images, error, refreshing, onRefresh, onClose, sheet = false }: ContextPanelProps) {
  const go = (route: Route) => {
    if (sheet) onClose();
    navigate(route);
  };

  const date = new Date().toLocaleDateString("es-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/New_York",
  });

  return (
    <aside
      id="hoy-en-koai"
      tabIndex={-1}
      aria-label="Hoy en KOAI"
      className={cn(
        "flex flex-col min-h-0 outline-none",
        sheet ? "flex-1 safe-bottom" : "h-full w-[290px] shrink-0 bg-[var(--color-bg-overlay)] border-l border-[#27272b]",
      )}
    >
      <div className="shrink-0 flex items-start justify-between gap-2 pl-[17px] pr-2.5 pt-5">
        <div className="min-w-0 pt-1.5">
          <h2 className="display text-[18.5px] font-semibold tracking-[-0.02em] leading-tight text-[var(--color-text)]">
            Hoy en KOAI
          </h2>
        </div>
        <div className="flex items-center shrink-0">
          <PanelButton label="Actualizar" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
          </PanelButton>
          <PanelButton label="Cerrar panel" onClick={onClose}>
            <X className="size-[18px]" />
          </PanelButton>
        </div>
      </div>
      <p className="shrink-0 -mt-1 px-[17px] text-[13.5px] text-[var(--color-text-muted)] first-letter:uppercase">{date} · Miami</p>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-[17px] pt-5 pb-6 space-y-3">
        {error && (
          <p role="status" className="flex items-start gap-2 text-[13px] leading-snug text-[var(--color-warning)]">
            <AlertTriangle className="size-4 shrink-0 mt-px" aria-hidden />
            <span>
              {data ? "No se pudo actualizar: esto es lo último que llegó. " : "No se pudo leer el estado del día. "}
              <button type="button" onClick={onRefresh} className="text-[var(--color-noa)] hover:underline">
                Reintentar
              </button>
            </span>
          </p>
        )}
        {!data && !error && <LoadingCards />}
        {data && (
          <>
            <BandejaCard b={data.bandeja} onOpen={() => go({ kind: "bandeja" })} />
            {data.operations && <OperationsCard ops={data.operations} />}
            {data.finance && <FinanceCard fin={data.finance} />}
          </>
        )}
        {images.length > 0 && <ImagesCard images={images} onOpen={() => go({ kind: "galeria" })} />}
        {data && data.partial_errors.length > 0 && (
          <p role="status" className="text-[12.5px] leading-snug text-[var(--color-warning)]">
            Una parte del resumen no respondió: puede faltar información.
          </p>
        )}
        {data && !data.operations && !data.finance && data.partial_errors.length === 0 && (
          <p className="text-[12.5px] leading-snug text-[var(--color-text-subtle)]">
            Tu perfil no incluye producción ni cobranza.
          </p>
        )}
      </div>
    </aside>
  );
}

function PanelButton({ label, children, ...rest }: { label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="size-9 [@media(pointer:coarse)]:size-11 rounded-full flex items-center justify-center text-[var(--color-text-muted)] hover:text-white hover:bg-[var(--color-hi)] transition-colors"
      {...rest}
    >
      {children}
    </button>
  );
}

function LoadingCards() {
  return (
    <div className="space-y-3" role="status" aria-label="Cargando el resumen de hoy">
      {[92, 116, 92].map((height, i) => (
        <div key={i} style={{ height }} className="rounded-xl border border-[#1c1c1f] bg-[#0c0c0e] animate-pulse" />
      ))}
    </div>
  );
}

/** Tarjeta del día: icono, cifra y detalle. Con `onOpen`, el encabezado entero es el atajo. */
function Card({
  icon,
  title,
  subtitle,
  onOpen,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onOpen?: () => void;
  children?: React.ReactNode;
}) {
  const head = (
    <>
      <span className="shrink-0 mt-0.5 text-[var(--color-accent)]">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-[14.5px] leading-snug text-[var(--color-text)]">{title}</span>
        <span className="block mt-0.5 text-[12.5px] leading-snug text-[var(--color-text-muted)]">{subtitle}</span>
      </span>
      {onOpen && <ChevronRight className="size-4 shrink-0 mt-1 text-[var(--color-text-subtle)]" aria-hidden />}
    </>
  );
  return (
    <section className="rounded-xl border border-[#1c1c1f] bg-[#0c0c0e] overflow-hidden">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="w-full flex items-start gap-3 px-3.5 py-3 text-left hover:bg-[var(--color-hi)] transition-colors"
        >
          {head}
        </button>
      ) : (
        <div className="flex items-start gap-3 px-3.5 py-3">{head}</div>
      )}
      {children && <div className="px-3.5 pb-3 space-y-2.5">{children}</div>}
    </section>
  );
}

const SHORT_DATE = new Intl.DateTimeFormat("es", { day: "2-digit", month: "short" });
function fmtDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso + (iso.length === 10 ? "T12:00:00" : ""));
  return Number.isNaN(d.getTime()) ? "" : SHORT_DATE.format(d);
}

type Order = { nro: string; entrega?: string | null; estado?: string | null };
const TONES = {
  danger: "text-[var(--color-danger)]",
  noa: "text-[var(--color-noa)]",
  warning: "text-[var(--color-warning)]",
} as const;

function OrderGroup({ title, items, tone }: { title: string; items: Order[]; tone: keyof typeof TONES }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className={cn("text-[12px] font-medium mb-1", TONES[tone])}>
        {title} · {items.length}
      </p>
      <ul className="space-y-1">
        {items.slice(0, 6).map((o) => (
          <li key={o.nro} className="flex items-center gap-2 text-[12.5px] leading-snug">
            <span className="mono text-[12px] shrink-0 text-[var(--color-text)]">{o.nro}</span>
            <span className="flex-1 min-w-0 truncate text-[var(--color-text-muted)]">{o.estado ?? ""}</span>
            {o.entrega && (
              <span className="mono text-[11px] shrink-0 tabular-nums text-[var(--color-text-subtle)]">{fmtDate(o.entrega)}</span>
            )}
          </li>
        ))}
        {items.length > 6 && <li className="text-[12px] text-[var(--color-text-subtle)]">y {items.length - 6} más</li>}
      </ul>
    </div>
  );
}

function OperationsCard({ ops }: { ops: NonNullable<PanelData["operations"]> }) {
  const stopped = [...ops.bloqueados, ...ops.en_hold.map((h) => ({ ...h, estado: `en pausa · ${h.estado ?? ""}` }))];
  const calm = ops.vencidos.length === 0 && ops.proximos.length === 0 && stopped.length === 0;
  return (
    <Card
      icon={<Package className="size-[18px]" strokeWidth={1.8} />}
      title={`${ops.activos} ${ops.activos === 1 ? "pedido" : "pedidos"} en producción`}
      subtitle={calm ? `Ninguno vencido ni por entregar en ${ops.ventana_dias} días` : "Lo que pide atención"}
    >
      {!calm && (
        <>
          <OrderGroup title="Vencidos" items={ops.vencidos} tone="danger" />
          <OrderGroup title={`Por entregar en ${ops.ventana_dias} días`} items={ops.proximos} tone="noa" />
          <OrderGroup title="Detenidos" items={stopped} tone="warning" />
        </>
      )}
    </Card>
  );
}

function FinanceCard({ fin }: { fin: NonNullable<PanelData["finance"]> }) {
  const merchants = fin.merchants_sin_categorizar;
  return (
    <Card
      icon={<Wallet className="size-[18px]" strokeWidth={1.8} />}
      title={fin.mora_count === 0 ? "Cobranza al día" : `${formatMoney(fin.mora_total)} por cobrar`}
      subtitle={
        fin.mora_count === 0
          ? `Nada vencido hace más de ${fin.mora_dias} días`
          : `${fin.mora_count} ${fin.mora_count === 1 ? "factura vencida" : "facturas vencidas"} hace más de ${fin.mora_dias} días`
      }
    >
      {merchants ? (
        <p className="text-[12.5px] text-[var(--color-text-muted)]">
          {merchants} {merchants === 1 ? "comercio nuevo" : "comercios nuevos"} sin categorizar
        </p>
      ) : undefined}
    </Card>
  );
}

function BandejaCard({ b, onOpen }: { b: PanelData["bandeja"]; onOpen: () => void }) {
  const detail = [
    b.quote ? `${b.quote} con cotización` : null,
    b.pedido ? `${b.pedido} con pedido` : null,
    b.nuevo ? `${b.nuevo} sin cotizar` : null,
  ].filter(Boolean);
  return (
    <Card
      icon={<Inbox className="size-[18px]" strokeWidth={1.8} />}
      title={b.count === null ? "Bandeja" : b.count === 0 ? "Bandeja al día" : `Bandeja · ${b.count} por revisar`}
      subtitle={
        b.count === null
          ? "Sin dato por ahora"
          : b.count === 0
            ? "Kira no espera respuesta"
            : detail.join(" · ") || "Kira espera respuesta"
      }
      onOpen={onOpen}
    >
      {b.top.length > 0 ? (
        <ul className="space-y-2">
          {b.top.map((t) => (
            <li key={t.id} className="text-[12.5px] leading-snug">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 min-w-0 truncate text-[var(--color-text)]">{t.contact_name}</span>
                <span className="mono text-[10.5px] shrink-0 text-[var(--color-text-subtle)]">{t.waiting.replace(/^hace\s/, "")}</span>
              </div>
              <p className="line-clamp-1 text-[var(--color-text-muted)]">{t.question.replace(/^💰\s*/, "")}</p>
            </li>
          ))}
        </ul>
      ) : undefined}
    </Card>
  );
}

function ImagesCard({ images, onOpen }: { images: ChatImage[]; onOpen: () => void }) {
  return (
    <Card
      icon={<ImageIcon className="size-[18px]" strokeWidth={1.8} />}
      title="Imágenes recientes"
      subtitle="Abrir la galería"
      onOpen={onOpen}
    >
      <div className="grid grid-cols-3 gap-1.5">
        {images.map((img) => (
          <button
            key={img.id}
            type="button"
            onClick={onOpen}
            className="aspect-square rounded-lg overflow-hidden bg-white/[0.04] hover:ring-1 hover:ring-[var(--color-noa)]/50 transition"
            aria-label={img.prompt ? `Imagen: ${img.prompt.slice(0, 60)}` : "Imagen"}
          >
            <img src={img.url} alt="" loading="lazy" className="size-full object-cover" />
          </button>
        ))}
      </div>
    </Card>
  );
}
