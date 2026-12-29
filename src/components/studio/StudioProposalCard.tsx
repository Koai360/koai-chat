import { ArrowUp, CircleAlert } from "lucide-react";
import { engineLabel, formatOf, type StudioProject, type StudioProposal, type StudioThread } from "@/lib/noa44StudioTypes";
import { proposalPlan } from "@/lib/noa44Agent";
import { pieceSrc } from "./board";

/**
 * Lo que NOA propone crear. Motor, medida y avisos salen del plan REAL que se enviaría: lo que se lee aquí es lo que
 * se cobra. «Crear en el lienzo» es el único camino del modo Agente hacia un cobro.
 */
export function StudioProposalCard({
  project,
  thread,
  offer,
  heard,
  usedElsewhere,
  disabled,
  onChange,
  onApprove,
  onOpenPiece,
}: {
  project: StudioProject;
  thread: StudioThread;
  offer: StudioProposal;
  /** Imágenes que NOA conocía al escribirla. */
  heard?: readonly string[];
  /** Ya se aprobó en otra pestaña o en otra copia de este proyecto. */
  usedElsewhere: boolean;
  /** Hay otra solicitud o pregunta en curso. */
  disabled: boolean;
  onChange: (change: Partial<StudioProposal>) => void;
  onApprove: () => void;
  onOpenPiece: (assetId: string) => void;
}) {
  if (offer.state || usedElsewhere)
    return (
      <details className="nx-proposal" data-state={offer.state ?? "approved"}>
        <summary>
          {offer.state === "approved" ? "Propuesta aprobada" : offer.state ? "Propuesta descartada · sin cargos" : "Propuesta ya aprobada en otra copia"}
        </summary>
        <p>{offer.prompt}</p>
      </details>
    );
  const { plan } = proposalPlan(project, thread, offer, heard);
  const { width, height } = plan.output;
  const format = formatOf(width, height);
  // Las que de verdad van: cambiar el motor en el texto puede dejar alguna afuera.
  const refs = offer.refs.filter((r) => plan.refs.some((p) => p.id === r.id));
  const unmarked = offer.needsMask && !plan.points.length;
  return (
    <div className="nx-proposal" role="group" aria-label={`Propuesta: ${offer.summary}`}>
      <b>{offer.summary}</b>
      {refs.length > 0 && (
        <div className="msgRefs44">
          {refs.map((r) => {
            const asset = project.assets.find((a) => a.id === r.id);
            return (
              asset && (
                <button key={r.id} type="button" title={asset.name} onClick={() => onOpenPiece(r.id)}>
                  <img src={pieceSrc(asset)} alt="" />
                  {r.tag}
                </button>
              )
            );
          })}
        </div>
      )}
      <textarea
        aria-label="Instrucciones de la propuesta"
        value={offer.prompt}
        maxLength={8000}
        rows={4}
        onChange={(e) => onChange({ prompt: e.target.value })}
      />
      <dl>
        <div>
          <dt>Motor</dt>
          <dd>{engineLabel(plan.engine)}</dd>
        </div>
        <div>
          <dt>Formato</dt>
          <dd>
            {format && `${format[1]} · `}
            {width} × {height}
          </dd>
        </div>
      </dl>
      {unmarked && <p>Cambia una sola zona: al crear te pido que la marques en {offer.refs.map((r) => r.tag).join(" o ")}.</p>}
      {[...plan.errors, ...plan.warnings].map((text) => (
        <p key={text} data-tone="warning">
          <CircleAlert aria-hidden />
          {text}
        </p>
      ))}
      <div className="nx-actions">
        <button type="button" className="nx-create" disabled={disabled || plan.errors.length > 0} onClick={onApprove}>
          <ArrowUp />
          Crear en el lienzo (se cobra)
        </button>
        <button type="button" onClick={() => onChange({ state: "discarded" })}>
          Descartar
        </button>
      </div>
    </div>
  );
}
