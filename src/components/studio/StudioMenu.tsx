import { DropdownMenu as DM } from "radix-ui";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface StudioOption {
  key: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  on?: boolean;
  onSelect: () => void;
}

/** Menú del compositor, con las medidas del prototipo (`#nxPool`). */
export function StudioMenu({
  trigger,
  title,
  note,
  options,
  width = 268,
}: {
  trigger: ReactNode;
  title: string;
  /** Aclaración bajo el título. */
  note?: string;
  options: StudioOption[];
  width?: number;
}) {
  return (
    <DM.Root>
      <DM.Trigger asChild>{trigger}</DM.Trigger>
      <DM.Portal>
        <DM.Content
          side="top"
          align="start"
          alignOffset={-7}
          sideOffset={6}
          collisionPadding={8}
          className="nx-pool"
          style={{ width, maxHeight: "min(510px, var(--radix-dropdown-menu-content-available-height))" }}
        >
          <DM.Label className="nx-heading">
            {title}
            {note && <span className="block font-normal">{note}</span>}
          </DM.Label>
          {options.map((o) => (
            <DM.Item key={o.key} onSelect={o.onSelect} className={cn("nx-option", o.on && "on")}>
              {o.icon}
              <span>
                {o.label}
                {o.hint && <small>{o.hint}</small>}
              </span>
              {o.on && <Check aria-label="Elegido" />}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
