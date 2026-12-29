import { CircleAlert, Sparkles } from "lucide-react";
import { engineLabel, toolOffer, type StudioProject, type StudioToolProposal } from "@/lib/noa44StudioTypes";
import { pieceSrc } from "./board";

/**
 * Herramienta que NOA propone usar sobre una imagen. Los detalles y los avisos salen del plan REAL, con la imagen como
 * está ahora: lo que se lee aquí es lo que se cobra, y sólo con «Aplicar en el lienzo».
 */
export function StudioToolCard({
  project,
  threadId,
  offer,
  usedElsewhere,
  disabled,
  onDiscard,
  onApprove,
  onOpenPiece,
}: {
  project: StudioProject;
  threadId: string;
  offer: StudioToolProposal;
  /** Ya se aprobó en otra pestaña o en otra copia de este proyecto. */
  usedElsewhere: boolean;
  /** Hay otra solicitud o pregunta en curso. */
  disabled: boolean;
  onDiscard: () => void;
  onApprove: () => void;
  onOpenPiece: (assetId: string) => void;
}) {
  if (offer.state || usedElsewhere)
    return (
      <details className="nx-proposal" data-state={offer.state ?? "approved"}>
        <summary>
          {offer.state === "approved" ? "Herramienta aprobada" : offer.state ? "Herramienta descartada · sin cargos" : "Herramienta ya aprobada en otra copia"}
        </summary>
        <p>{offer.summary}</p>
      </details>
    );
  const { asset, plan, problems, changed } = toolOffer(project, threadId, offer);
  return (
    <div className="nx-proposal" role="group" aria-label={`Herramienta propuesta: ${offer.summary}`}>
      <b>{offer.summary}</b>
      {asset && (
        <div className="msgRefs44">
          <button type="button" title={asset.name} onClick={() => onOpenPiece(asset.id)}>
            <img src={pieceSrc(asset)} alt="" />
            {offer.ref.tag}
          </button>
        </div>
      )}
      {plan && asset && (
        <dl>
          <div>
            <dt>Herramienta</dt>
            <dd>
              {engineLabel(plan.engine)}
              {offer.tool === "upscale_topaz" && (
                <>
                  {` · ${offer.scale ?? 2}× → `}
                  <span className="whitespace-nowrap">
                    {asset.width * (offer.scale ?? 2)} × {asset.height * (offer.scale ?? 2)} px
                  </span>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt>Original</dt>
            <dd>
              {asset.width} × {asset.height} px
            </dd>
          </div>
        </dl>
      )}
      {[
        ...problems,
        ...(changed && !problems.length ? [`La imagen cambió desde que NOA la vio: medía ${offer.width} × ${offer.height} px.`] : []),
      ].map((text) => (
        <p key={text} data-tone="warning">
          <CircleAlert aria-hidden />
          {text}
        </p>
      ))}
      <div className="nx-actions">
        <button type="button" className="nx-create" disabled={disabled || problems.length > 0} onClick={onApprove}>
          <Sparkles />
          Aplicar en el lienzo (se cobra)
        </button>
        <button type="button" onClick={onDiscard}>
          Descartar
        </button>
      </div>
    </div>
  );
}
