import { Menu, MessageSquarePlus } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { ModelModeBridge, ModelPicker } from "@/components/chat/ModelPicker";
import type { ModelMode } from "@/lib/autoThinking";

interface TopBarProps {
  onMenu: () => void;
  onNewChat: () => void;
  modelMode: ModelMode;
  onModelModeChange: (mode: ModelMode) => void;
}

/**
 * TopBar — barra superior mínima para mobile.
 *
 * Desktop NO usa este componente — el sidebar tiene su propio header.
 * Mobile: ☰ menu izq · ModelPicker centro · ✎ new chat der.
 * En escritorio se oculta por CSS pero sigue montado: ModelModeBridge le pasa el modo
 * al selector compacto del campo de escritura.
 *
 * Touch targets HIG iOS: 44×44 mínimo en los IconButtons.
 */
export function TopBar({ onMenu, onNewChat, modelMode, onModelModeChange }: TopBarProps) {
  return (
    <header
      className="md:hidden flex items-center justify-between min-h-[60px] px-3 pb-2 relative z-20 bg-[var(--color-bg)]"
      style={{ paddingTop: "calc(var(--sat) + 0.5rem)" }}
    >
      <IconButton
        icon={<Menu className="size-[24px]" strokeWidth={1.9} />}
        label="Abrir menú"
        variant="ghost"
        size="lg"
        onClick={onMenu}
        className="text-[var(--color-noa)]! hover:text-[var(--color-noa)]!"
      />

      <ModelPicker mode={modelMode} onChange={onModelModeChange} />
      <ModelModeBridge mode={modelMode} onChange={onModelModeChange} />

      <IconButton
        icon={<MessageSquarePlus className="size-[23px]" strokeWidth={1.9} />}
        label="Nuevo chat"
        variant="ghost"
        size="lg"
        onClick={onNewChat}
        className="text-[var(--color-noa)]! hover:text-[var(--color-noa)]!"
      />
    </header>
  );
}
