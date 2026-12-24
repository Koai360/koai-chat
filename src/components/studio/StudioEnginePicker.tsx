import { Check, ChevronDown, Wand2 } from "lucide-react";
import { Dropdown, DropdownItem } from "@/components/ui/Dropdown";
import { ENGINES, engineLabel, type EngineId } from "@/lib/noa44StudioTypes";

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
    <Dropdown
      side="top"
      align="start"
      trigger={
        <button
          type="button"
          aria-label={`Motor de imagen: ${engineLabel(value)}`}
          className="flex h-9 min-w-0 items-center gap-1.5 rounded-[10px] border border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] px-2.5 text-[12px] text-white/85 hover:text-white"
        >
          <Wand2 className="size-3.5 shrink-0" />
          <span className="truncate">{value === "auto" ? `Auto · ${engineLabel(resolved)}` : engineLabel(value)}</span>
          <ChevronDown className="size-3.5 shrink-0" />
        </button>
      }
    >
      <div className="w-[280px] max-w-full">
        {ENGINES.map((e) => (
          <DropdownItem
            key={e.id}
            onClick={() => onChange(e.id)}
            icon={<Check className={e.id === value ? "size-4 text-[var(--color-noa)]" : "size-4 opacity-0"} />}
          >
            <span className="flex flex-col">
              <span>{e.label}</span>
              <span className="text-[11px] leading-snug text-white/50">{e.hint}</span>
            </span>
          </DropdownItem>
        ))}
      </div>
    </Dropdown>
  );
}
