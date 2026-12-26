import { Box, ChevronDown } from "lucide-react";
import { ENGINES, engineLabel, type EngineId } from "@/lib/noa44StudioTypes";
import { StudioMenu } from "./StudioMenu";

/** Selector del motor de imagen, DENTRO del lienzo. */
export function StudioEnginePicker({
  value,
  resolved,
  onChange,
}: {
  value: EngineId;
  /** Motor que "Auto" usaría con lo que hay ahora. */
  resolved: EngineId;
  onChange: (engine: EngineId) => void;
}) {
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
