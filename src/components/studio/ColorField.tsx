import { useState } from "react";
import type { BrandIdentity } from "@/lib/noa44StudioTypes";
import { cn } from "@/lib/cn";
import { FIELD_BASE } from "./fieldStyles";
import { brandColors, isHex } from "./noteArt";

const PRO_COLORS: readonly (readonly [color: string, name: string])[] = [
  ["#ffffff", "Blanco"],
  ["#111114", "Negro"],
  ["#d1ff03", "Lima"],
  ["#44ddfc", "Cian"],
  ["#c8553d", "Terracota"],
  ["#f5ecd7", "Crema"],
];

export function Swatch({ color, name, active, onPick, className }: { color: string; name: string; active: boolean; onPick: (color: string) => void; className?: string }) {
  return (
    <button
      type="button"
      title={`${name} · ${color}`}
      aria-label={`${name} ${color}`}
      aria-pressed={active}
      onClick={() => onPick(color)}
      className={cn(
        "shrink-0 rounded-full border border-white/25",
        className ?? "size-7 max-md:size-9",
        active && "outline-2 outline-offset-2 outline-[var(--color-noa)]",
      )}
      style={{ background: color }}
    />
  );
}

/** Color con los de la marca primero, los de siempre, uno libre y el código a mano. */
export function ColorField({
  label,
  value,
  brand,
  extra = [],
  onChange,
}: {
  label: string;
  value: string;
  brand: BrandIdentity;
  /** Van antes que los de siempre. */
  extra?: readonly (readonly [color: string, name: string])[];
  onChange: (color: string) => void;
}) {
  /** Lo que se está escribiendo, hasta que sea un color. */
  const [typed, setTyped] = useState<string | null>(null);
  const pick = (color: string) => {
    setTyped(null);
    onChange(color);
  };
  const same = (color: string) => color.toLowerCase() === value.toLowerCase();
  const own = brandColors(brand);
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      <span className="text-[12px] font-medium text-white/65">{label}</span>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <span className="flex items-center gap-2 rounded-full border border-[#303036] py-1 pl-2.5 pr-1.5">
          <span className="text-[11px] text-white/65">Marca</span>
          {own.map(([c, name]) => (
            <Swatch key={c} color={c} name={`Marca · ${name}`} active={same(c)} onPick={pick} />
          ))}
        </span>
        {[...extra, ...PRO_COLORS].map(([c, name]) => (
          <Swatch key={c} color={c} name={name} active={same(c)} onPick={pick} />
        ))}
        <span className="flex items-center gap-1.5">
          <input
            type="color"
            aria-label="Otro color"
            value={value}
            onChange={(e) => pick(e.target.value)}
            className="size-9 cursor-pointer rounded-lg bg-transparent max-md:size-[40px]"
          />
          <input
            aria-label={`Código de color: ${label}`}
            value={typed ?? value.toUpperCase()}
            maxLength={7}
            spellCheck={false}
            autoCapitalize="characters"
            aria-invalid={typed !== null && !isHex(typed) ? true : undefined}
            onChange={(e) => {
              const raw = e.target.value.trim();
              const hex = raw && !raw.startsWith("#") ? `#${raw}` : raw;
              setTyped(hex);
              if (isHex(hex)) onChange(hex.toLowerCase());
            }}
            onBlur={() => setTyped(null)}
            className={cn(FIELD_BASE, "!h-9 w-[98px] font-[family-name:var(--font-mono)] uppercase max-md:!h-10")}
          />
        </span>
      </div>
    </div>
  );
}
