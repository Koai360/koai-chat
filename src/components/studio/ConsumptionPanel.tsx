import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  MAX_LEDGER_BYTES,
  billingMonth,
  chargeTotals,
  chargesToCsv,
  chargesToJsonFiles,
  formatUsd,
  groupCharges,
  sampleCharges,
  type ChargeEvent,
  type ChargeGroup,
  type StudioProject,
} from "@/lib/noa44StudioTypes";
import { FIELD, LABEL } from "./fieldStyles";
import { StudioDialog } from "./StudioDialog";
import { downloadText } from "./studioFiles";

const GROUPS: [ChargeGroup, string][] = [
  ["model", "Modelo"],
  ["client", "Cliente"],
  ["project", "Proyecto"],
  ["month", "Mes"],
];

const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

function Select({
  label,
  value,
  all,
  options,
  onChange,
}: {
  label: string;
  value: string;
  all: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <label className={LABEL}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        <option value="">{all}</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Consumo por modelo, cliente, proyecto y mes (America/New_York). */
export function ConsumptionPanel({
  ledger,
  projects,
  initialProjectId = "",
  onImport,
  onClose,
}: {
  ledger: ChargeEvent[];
  projects: StudioProject[];
  initialProjectId?: string;
  onImport: (text: string, bytes: number) => Promise<ChargeEvent[]>;
  onClose: () => void;
}) {
  const [showSample, setShowSample] = useState(false);
  const [sample] = useState(() => sampleCharges(Date.now()));
  const [month, setMonth] = useState("");
  const [client, setClient] = useState("");
  const [project, setProject] = useState(initialProjectId);
  const [provider, setProvider] = useState("");
  const [group, setGroup] = useState<ChargeGroup>("model");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  /** Export partido: cada parte necesita su propio toque para poder compartirse. */
  const [split, setSplit] = useState<{ key: string; ledger: ChargeEvent[]; files: string[] } | null>(null);

  const byId = new Map(projects.map((p) => [p.id, p]));
  const projectName = (id: string) => byId.get(id)?.name ?? id;
  const clientOf = (r: ChargeEvent) => r.client || byId.get(r.project_id)?.client || "Sin cliente";
  const rows = showSample ? sample : ledger;
  const visible = rows.filter(
    (r) =>
      (!month || billingMonth(r.occurred_at) === month) &&
      (!client || clientOf(r) === client) &&
      (!project || r.project_id === project) &&
      (!provider || r.provider === provider),
  );
  const totals = chargeTotals(visible);
  const filterKey = JSON.stringify([month, client, project, provider]);
  const parts = !showSample && split?.key === filterKey && split.ledger === ledger ? split.files : null;
  const exportJson = () => {
    const files = chargesToJsonFiles(visible);
    if (files.length === 1) void downloadText("noa-consumo.json", files[0], "application/json");
    else setSplit({ key: filterKey, ledger, files });
  };
  const groups = groupCharges(
    visible.map((r) => ({ ...r, client: clientOf(r) })),
    group,
  );
  const options = (values: string[]): [string, string][] => unique(values).map((v) => [v, v]);

  const clearFilters = () => {
    setMonth("");
    setClient("");
    setProject("");
    setProvider("");
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_LEDGER_BYTES) {
      toast.error("El archivo supera los 8 MB.");
      return;
    }
    setBusy(true);
    try {
      const merged = await onImport(await f.text(), f.size);
      clearFilters();
      toast.success(`Registro actualizado: ${merged.length} movimientos`);
    } catch (err) {
      // El lote se rechaza entero: el registro anterior queda como estaba.
      toast.error(err instanceof Error ? err.message : "No se pudo importar el archivo.");
    } finally {
      setBusy(false);
    }
  };

  const summary: [string, string, string][] = [
    ["Confirmado", formatUsd(totals.confirmed), "text-white"],
    ["Estimado", formatUsd(totals.estimated), "text-[var(--color-warning)]"],
    ["Pendiente", `${totals.pending} sin monto`, "text-[var(--color-info)]"],
  ];

  return (
    <StudioDialog
      title="Consumo de imágenes"
      onClose={onClose}
      wide
      footer={
        <>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void importFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            size="sm"
            loading={busy}
            disabled={showSample}
            leadingIcon={<Upload className="size-4" />}
            onClick={() => file.current?.click()}
          >
            Importar JSON
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={showSample || !visible.length}
            leadingIcon={<Download className="size-4" />}
            onClick={exportJson}
          >
            JSON
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={showSample || !visible.length}
            leadingIcon={<Download className="size-4" />}
            // BOM: sin él Excel en Windows rompe los acentos.
            onClick={() => void downloadText("noa-consumo.csv", String.fromCharCode(0xfeff) + chargesToCsv(visible), "text/csv;charset=utf-8")}
          >
            CSV
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {parts && (
          <div role="status" className="space-y-2 rounded-[12px] border border-[var(--color-warning)]/40 p-3">
            <p className="text-[12px] text-[var(--color-warning)]">
              El registro se divide en {parts.length} archivos para poder volver a importarlo. Guarda todos.
            </p>
            <div className="flex flex-wrap gap-2">
              {parts.map((text, i) => (
                <Button
                  key={i}
                  type="button"
                  size="sm"
                  onClick={() => void downloadText(`noa-consumo-${i + 1}.json`, text, "application/json")}
                >
                  Parte {i + 1}
                </Button>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className={cn("text-[12px]", showSample ? "font-semibold text-[var(--color-warning)]" : "text-white/55")}>
            {showSample ? "EJEMPLO · datos ilustrativos ficticios, sin cargos reales" : "Mis registros · costos de API en USD"}
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setShowSample((v) => !v);
              clearFilters();
            }}
          >
            {showSample ? "Mis registros" : "Ver ejemplo"}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Select label="Mes (Miami)" value={month} all="Todo el período" onChange={setMonth} options={options(rows.map((r) => billingMonth(r.occurred_at))).reverse()} />
          <Select label="Cliente" value={client} all="Todos" onChange={setClient} options={options(rows.map(clientOf))} />
          <Select
            label="Proyecto"
            value={project}
            all="Todos"
            onChange={setProject}
            options={unique([...rows.map((r) => r.project_id), project]).map((id) => [id, projectName(id)])}
          />
          <Select label="Proveedor" value={provider} all="Todos" onChange={setProvider} options={options(rows.map((r) => r.provider))} />
        </div>

        <dl className="grid grid-cols-3 gap-2">
          {summary.map(([label, value, tone]) => (
            <div key={label} className="min-w-0 rounded-[12px] border border-[var(--color-border-hi)] p-3">
              <dt className="text-[11px] text-white/55">{label}</dt>
              <dd className={cn("break-words font-mono text-sm font-semibold", tone)}>{value}</dd>
            </div>
          ))}
        </dl>

        <div role="group" aria-label="Agrupar por" className="flex flex-wrap gap-1.5">
          {GROUPS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={group === id}
              onClick={() => setGroup(id)}
              className={cn(
                "h-8 rounded-full border px-3 text-[12px]",
                group === id
                  ? "border-[var(--color-noa)]/50 bg-[var(--color-noa-soft)] text-[var(--color-noa)]"
                  : "border-[var(--color-border-hi)] text-white/70",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {!visible.length ? (
          <p className="text-sm text-white/50">
            {rows.length ? "No hay movimientos con esos filtros." : "Todavía no hay movimientos. Importa un JSON o mira el ejemplo."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="text-white/50">
                <tr>
                  <th className="py-1 pr-2 font-medium">{GROUPS.find(([id]) => id === group)![1]}</th>
                  <th className="px-2 text-right font-medium">Confirmado</th>
                  <th className="px-2 text-right font-medium">Estimado</th>
                  <th className="pl-2 text-right font-medium">Pend.</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.key} className="border-t border-[var(--color-border)]">
                    <td className="max-w-[240px] break-words py-1.5 pr-2 text-white/85">
                      {group === "project" ? projectName(g.key) : g.key}
                    </td>
                    <td className="px-2 text-right font-mono">{formatUsd(g.totals.confirmed)}</td>
                    <td className="px-2 text-right font-mono text-white/70">{formatUsd(g.totals.estimated)}</td>
                    <td className="pl-2 text-right font-mono text-white/70">{g.totals.pending}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] text-white/40">
          {totals.requests} solicitudes. Solo lo confirmado se compara con la factura. Impuestos y descuentos van aparte.
        </p>
      </div>
    </StudioDialog>
  );
}
