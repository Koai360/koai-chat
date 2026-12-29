import { useState } from "react";
import { Check, Download } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  ENGINES,
  ROLES,
  buildPlan,
  engineLabel,
  fileSlug,
  isEngineId,
  pickEngine,
  updateThread,
  type ArtDirection,
  type BrandIdentity,
  type EngineId,
  type OutputSpec,
  type RefRole,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";
import { FIELD, FIELD_BASE, LABEL, TEXTAREA } from "./fieldStyles";
import { StudioDialog } from "./StudioDialog";
import { downloadText } from "./studioFiles";

const bounded = (value: string, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && value.trim() ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Dirección de arte del hilo con vista previa del plan. No ejecuta ninguna llamada. */
export function ArtDirectionPanel({
  project,
  thread,
  onApply,
  onClose,
}: {
  project: StudioProject;
  thread: StudioThread;
  onApply: (direction: ArtDirection, brand: BrandIdentity, engine: EngineId) => void;
  onClose: () => void;
}) {
  const [roles, setRoles] = useState(thread.direction.roles);
  const [keep, setKeep] = useState(thread.direction.keep);
  const [copy, setCopy] = useState(thread.direction.copy);
  const [brand, setBrand] = useState(project.brand);
  const [engine, setEngine] = useState(pickEngine(thread.engine));
  const [format, setFormat] = useState(thread.direction.output.format);
  const [width, setWidth] = useState(String(thread.direction.output.width));
  const [height, setHeight] = useState(String(thread.direction.output.height));
  const [count, setCount] = useState(String(thread.direction.output.count));

  const output: OutputSpec = {
    format,
    width: bounded(width, 64, 8192, thread.direction.output.width),
    height: bounded(height, 64, 8192, thread.direction.output.height),
    count: bounded(count, 1, 4, 1),
  };
  const direction: ArtDirection = { roles, keep, copy, output };
  const draftThread: StudioThread = { ...thread, engine, direction };
  const draftProject = updateThread({ ...project, brand }, thread.id, () => draftThread);
  const plan = buildPlan(draftProject, draftThread);
  const byId = new Map(project.assets.map((a) => [a.id, a]));

  return (
    <StudioDialog
      title="Dirección de arte"
      onClose={onClose}
      wide
      footer={
        <>
          <Button
            type="button"
            leadingIcon={<Download className="size-4" />}
            disabled={project.zone === "private"}
            onClick={() =>
              void downloadText(`noa-plan-${fileSlug(project.name)}.json`, JSON.stringify(plan, null, 2), "application/json")
            }
          >
            Guardar plan JSON
          </Button>
          <Button type="button" variant="primary" onClick={() => onApply(direction, brand, engine)}>
            Aplicar al hilo
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-4">
          <label className={LABEL}>
            Motor
            <select
              value={engine}
              onChange={(e) => isEngineId(e.target.value) && setEngine(e.target.value)}
              className={FIELD}
            >
              {ENGINES.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="font-normal text-white/50">{ENGINES.find((o) => o.id === engine)?.hint}</span>
          </label>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[12px] font-medium text-white/65">Qué aporta cada referencia</legend>
            {!plan.refs.length && <p className="text-[12px] text-white/45">Sin referencias. Selecciónalas en el lienzo.</p>}
            {plan.refs.map((r) => (
              <label key={r.id} className="flex items-center gap-2">
                <img src={byId.get(r.id)?.src} alt="" className="size-10 shrink-0 rounded-md object-cover" />
                <span className="min-w-0 flex-1 text-[12px]">
                  <span className="block text-white/90">{r.tag}</span>
                  <span className="block truncate text-white/50">{r.name}</span>
                </span>
                <select
                  value={r.role}
                  onChange={(e) => setRoles((prev) => ({ ...prev, [r.id]: e.target.value as RefRole }))}
                  className={`${FIELD_BASE} w-40 shrink-0`}
                >
                  {ROLES.map((role) => (
                    <option key={role}>{role}</option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>

          <label className={LABEL}>
            Mantener intacto
            <textarea
              rows={2}
              maxLength={240}
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
              placeholder="Ej. Forma, encuadre y bordado original"
              className={TEXTAREA}
            />
          </label>
          <label className={LABEL}>
            Texto exacto de la pieza
            <input
              maxLength={160}
              value={copy}
              onChange={(e) => setCopy(e.target.value)}
              placeholder="Se entrega como capa independiente"
              className={FIELD}
            />
          </label>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[12px] font-medium text-white/65">Identidad de marca</legend>
            <input
              maxLength={48}
              value={brand.name}
              onChange={(e) => setBrand({ ...brand, name: e.target.value })}
              placeholder="Nombre de la marca"
              aria-label="Nombre de la marca"
              className={FIELD}
            />
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["ink", "Tinta"],
                  ["accent", "Acento"],
                  ["paper", "Papel"],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className={LABEL}>
                  {label}
                  <input
                    type="color"
                    value={brand[field]}
                    onChange={(e) => setBrand({ ...brand, [field]: e.target.value })}
                    className="h-10 w-full rounded-[10px] bg-transparent"
                  />
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="grid grid-cols-4 gap-2">
            <legend className="mb-1.5 text-[12px] font-medium text-white/65">Salida</legend>
            <label className={LABEL}>
              Formato
              <select value={plan.output.format} disabled={plan.engine === "recraftv4_vector" && plan.selection !== "auto"} onChange={(e) => setFormat(e.target.value as OutputSpec["format"])} className={FIELD}>
                <option value="png">PNG</option>
                <option value="jpg">JPG</option>
                <option value="svg">SVG</option>
              </select>
            </label>
            <label className={LABEL}>
              Ancho
              <input inputMode="numeric" value={width} onChange={(e) => setWidth(e.target.value)} className={FIELD} />
            </label>
            <label className={LABEL}>
              Alto
              <input inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} className={FIELD} />
            </label>
            <label className={LABEL}>
              Variantes
              <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} className={FIELD} />
            </label>
          </fieldset>
        </div>

        <section aria-label="Vista previa del plan" className="h-fit space-y-3 rounded-[16px] border border-[var(--color-border-hi)] p-4">
          <p className="text-[11px] uppercase tracking-wide text-white/50">
            {plan.task} · {plan.selection === "auto" ? "Sugerencia de Auto" : "Selección manual"}
          </p>
          <p className="font-[family-name:var(--font-display)] text-base font-semibold">{engineLabel(plan.engine)}</p>
          <p className="text-[12px] text-white/50">Vista previa: no se ejecuta nada ni genera cargos.</p>
          {plan.errors.length > 0 && (
            <ul role="alert" className="space-y-1 text-[12px] text-[var(--color-danger)]">
              {plan.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {plan.warnings.map((w) => (
            <p key={w} className="text-[12px] text-[var(--color-warning)]">
              {w}
            </p>
          ))}
          <ul className="space-y-1 text-[12px] text-white/75">
            {plan.qa.map((q) => (
              <li key={q} className="flex gap-1.5">
                <Check className="mt-0.5 size-3.5 shrink-0 text-[var(--color-noa)]" />
                {q}
              </li>
            ))}
          </ul>
          <details className="text-[12px] text-white/60">
            <summary className="cursor-pointer">Instrucciones para el motor</summary>
            <p className="mt-2 whitespace-pre-wrap break-words">{plan.instructions}</p>
          </details>
        </section>
      </div>
    </StudioDialog>
  );
}
