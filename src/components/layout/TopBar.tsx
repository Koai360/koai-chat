import { Bell, Inbox, Menu, MessageSquarePlus, Settings, Sun } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { Dropdown, DropdownItem } from "@/components/ui/Dropdown";
import { ModelModeBridge, ModelPicker } from "@/components/chat/ModelPicker";
import { navigate } from "@/lib/routing";
import { cn } from "@/lib/cn";
import type { ModelMode } from "@/lib/autoThinking";

interface TopBarProps {
  onMenu: () => void;
  onNewChat: () => void;
  modelMode: ModelMode;
  onModelModeChange: (mode: ModelMode) => void;
  /** Título de la conversación abierta; vacío = chat nuevo. */
  title?: string | null;
  /** Estamos en el chat: título en móvil y barra de escritorio (las demás páginas traen su encabezado). */
  desktop: boolean;
  inboxCount: number | null;
  dayOpen: boolean;
  onToggleDay: () => void;
}

/**
 * TopBar — encabezado del chat.
 *
 * Móvil: ☰ · título y modelo en dos líneas · nuevo chat (44×44 mínimo).
 * Escritorio (4.4): KOAI Studios · campana · «Hoy», que abre y cierra el panel del día.
 * La parte móvil se oculta por CSS pero sigue montada: ModelModeBridge le pasa el modo al
 * selector compacto del campo de escritura.
 */
export function TopBar({
  onMenu,
  onNewChat,
  modelMode,
  onModelModeChange,
  title,
  desktop,
  inboxCount,
  dayOpen,
  onToggleDay,
}: TopBarProps) {
  return (
    <>
      <header
        className="md:hidden shrink-0 flex items-center justify-between min-h-[60px] px-3 pb-1.5 relative z-20 bg-[var(--color-bg)]"
        style={{ paddingTop: "calc(var(--sat) + 0.375rem)" }}
      >
        <IconButton
          icon={<Menu className="size-[24px]" strokeWidth={1.9} />}
          label="Abrir menú"
          variant="ghost"
          size="lg"
          onClick={onMenu}
          className="shrink-0 text-[var(--color-noa)]! hover:text-[var(--color-noa)]!"
        />

        <div className="flex-1 min-w-0 flex flex-col items-center">
          {desktop && (
            <p className="max-w-full truncate px-2 text-[12px] leading-4 text-[var(--color-text-subtle)]">
              {title || "Nueva conversación"}
            </p>
          )}
          {/* En el chat la línea de arriba es el título: el rótulo «Noa» del selector sobra. */}
          <ModelPicker
            mode={modelMode}
            onChange={onModelModeChange}
            className={desktop ? "[&>span>span:first-child]:hidden" : undefined}
          />
          <ModelModeBridge mode={modelMode} onChange={onModelModeChange} />
        </div>

        <IconButton
          icon={<MessageSquarePlus className="size-[23px]" strokeWidth={1.9} />}
          label="Nuevo chat"
          variant="ghost"
          size="lg"
          onClick={onNewChat}
          className="shrink-0 text-[var(--color-noa)]! hover:text-[var(--color-noa)]!"
        />
      </header>

      {desktop && (
        <div className="hidden md:flex shrink-0 items-center gap-2 h-[66px] pl-7 pr-7 relative z-20 [@media(max-height:480px)]:hidden">
          <p className="flex-1 min-w-0 flex items-baseline gap-2 text-[15px] text-[var(--color-text)]">
            <span className="shrink-0">KOAI Studios</span>
            {title && <span className="truncate text-[13.5px] text-[var(--color-text-subtle)]">{title}</span>}
          </p>
          <Dropdown
            trigger={
              <button
                type="button"
                aria-label={inboxCount ? `Avisos · ${inboxCount} por revisar` : "Avisos"}
                title="Avisos"
                className="relative size-10 rounded-full flex items-center justify-center text-[var(--color-text-body)] hover:bg-[var(--color-hi)] hover:text-white transition-colors"
              >
                <Bell className="size-[18px]" strokeWidth={1.8} />
                {inboxCount ? (
                  <span aria-hidden className="absolute right-[7px] top-[6px] size-[7px] rounded-full bg-[var(--color-noa)]" />
                ) : null}
              </button>
            }
          >
            <DropdownItem icon={<Inbox className="size-4" />} onClick={() => navigate({ kind: "bandeja" })}>
              {inboxCount ? `Bandeja · ${inboxCount} por revisar` : inboxCount === 0 ? "Bandeja al día" : "Bandeja"}
            </DropdownItem>
            <DropdownItem
              icon={<Settings className="size-4" />}
              onClick={() => navigate({ kind: "config", tab: "notificaciones" })}
            >
              Ajustes de avisos
            </DropdownItem>
          </Dropdown>
          <button
            type="button"
            onClick={onToggleDay}
            aria-expanded={dayOpen}
            title="Hoy en KOAI"
            className={cn(
              "flex items-center gap-2.5 h-[36px] [@media(pointer:coarse)]:h-11 rounded-xl border px-3.5 text-[14px] text-[var(--color-text)] transition-colors",
              dayOpen
                ? "bg-[var(--color-hi)] border-[var(--color-border-hi)]"
                : "bg-[#0c0c0e] border-[#1c1c1f] hover:bg-[var(--color-hi)]",
            )}
          >
            <Sun className="size-[17px]" strokeWidth={1.8} aria-hidden />
            Hoy
          </button>
        </div>
      )}
    </>
  );
}
