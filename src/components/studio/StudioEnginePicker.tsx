import { Box, ChevronDown } from "lucide-react";
import { ENGINES, engineLabel, pickEngine, type EngineId } from "@/lib/noa44StudioTypes";
import { StudioMenu } from "./StudioMenu";

/** Selector del motor de imagen, DENTRO del lienzo. */
export function StudioEnginePicker({
  value: saved,
  resolved,
  onChange,
}: {
  value: EngineId;
  /** Motor que "Auto" usaría con lo que hay ahora. */
  resolved: EngineId;
  onChange: (engine: EngineId) => void;
}) {
  // Un hilo de antes puede traer «Topaz» o «Recraft», que ya no se eligen aquí.
  const value = pickEngine(saved);
  return (
    <StudioMenu
      title="Motor de imagen"
      width={300}
      trigger={
        <button
          type="button"
          id="nxModel"
          aria-label={`Motor de imagen: ${engineLabel(value)}`}
          title={value === "auto" ? `Auto · ahora usaría ${engineLabel(resolved)}` : engineLabel(value)}
        >
          <Box />
          <span>{engineLabel(value)}</span>
          <ChevronDown />
        </button>
      }
      options={ENGINES.map((e) => ({ key: e.id, label: e.label, hint: e.hint, on: e.id === value, onSelect: () => onChange(e.id) }))}
    />
  );
}
