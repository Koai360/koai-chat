import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  PanelLeft,
  PanelLeftClose,
  SquarePen,
  Image as ImageIcon,
  Clock,
  Inbox,
  Settings,
  LogOut,
  User,
  MoreHorizontal,
  MessageCircle,
  Plus,
  Layers,
  Pencil,
  Trash2,
  Bell,
  Brain,
  Check,
  ChevronDown,
  Folder,
  FolderInput,
  LayoutGrid,
  Pin,
  PinOff,
  Search,
  Sun,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { NoaWordmark } from "@/components/brand/NoaWordmark";
import { IconButton } from "@/components/ui/IconButton";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { InlineConfirm, InlineRename } from "@/components/ui/InlineConfirm";
import { cn } from "@/lib/cn";
import type { AuthUser, Conversation } from "@/types/api";
import { navigate, type Route } from "@/lib/routing";
import { renameConversation as apiRenameConversation, deleteConversation as apiDeleteConversation } from "@/lib/api";
import { PROJECT_NAME_MAX, useChatOrganization, type ChatProject } from "@/lib/chatProjects";
import { openPalette, MOD_LABEL } from "@/hooks/useHotkeys";

/** S332: ≥1280px es escritorio "de verdad" — el sidebar expandido cabe al lado del chat
 *  (272 + 720 + aire) sin comprimir nada. Entre 768 y 1279 (tablet, ventana chica) se
 *  mantiene el rail con overlay. */
const XL_QUERY = "(min-width: 1280px)";
const PINNED_KEY = "noa.sidebar.pinned";

function useIsXL(): boolean {
  const [xl, setXL] = useState(() => typeof window !== "undefined" && window.matchMedia(XL_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(XL_QUERY);
    const update = () => setXL(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return xl;
}

/** Preferencia por-navegador: anclado por defecto en escritorio; si la persona lo colapsa,
 *  se respeta hasta que lo vuelva a abrir. localStorage puede fallar (privado/bloqueado):
 *  el default sigue siendo "anclado". */
function usePinned(): [boolean, (v: boolean) => void] {
  const [pinned, setPinnedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PINNED_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const setPinned = (v: boolean) => {
    setPinnedState(v);
    try {
      localStorage.setItem(PINNED_KEY, v ? "1" : "0");
    } catch {
      /* preferencia no persistida: no es crítico */
    }
  };
  return [pinned, setPinned];
}

const COLLAPSED_KEY = "noa.sidebar.collapsed";
type SectionId = "proyectos" | "fijados" | "recientes";

/** Secciones plegadas (por navegador). */
function useCollapsed(): [Set<string>, (id: string) => void] {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((v): v is string => typeof v === "string") : []);
    } catch {
      return new Set();
    }
  });
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
    } catch {
      /* preferencia no persistida: no es crítico */
    }
  };
  return [collapsed, toggle];
}

interface SidebarProps {
  user: AuthUser;
  route: Route;
  conversations: Conversation[];
  activeConversationId: string | null;
  /** Pendientes de la Bandeja (los cuenta AppShell); null mientras no se sabe. */
  inboxCount: number | null;
  /** Abre «Hoy en KOAI». */
  onOpenDay: () => void;
  onLogout: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onConversationsChanged?: () => void;
  /**
   * P1-3 audit: borrar conv pasa por useChat.deleteConversation que limpia
   * activeId + messages si el chat borrado era el activo. Si NO se pasa,
   * cae a apiDeleteConversation raw (genera ghost state — solo legacy).
   */
  onDeleteConversation?: (id: string) => Promise<void>;
  isMobile?: boolean;
  onCloseMobile?: () => void;
}

/**
 * Sidebar — tres modos según el ancho (S332, rediseño de escritorio):
 *
 * - **≥1280px (xl), anclado** (default): panel de 272px EN FLUJO con labels, recientes,
 *   navegación y usuario. Empuja el contenido, no lo tapa. Se puede colapsar al rail.
 * - **≥768px (md) o xl colapsado**: rail de 60px. A diferencia del rail viejo (☰ ✎ 👤), este
 *   lleva SIEMPRE la navegación primaria (Bandeja con badge, Galería, Historial):
 *   ir a la Bandeja ya no exige abrir el menú. ☰ abre el overlay de 280px (md) o re-ancla (xl).
 * - **Mobile** (`isMobile`): siempre expandido, vive dentro del Sheet drawer.
 *
 * 4.4: Configuración vive SÓLO junto al perfil, abajo.
 */
export function Sidebar({
  user,
  route,
  conversations,
  activeConversationId,
  inboxCount,
  onOpenDay,
  onLogout,
  onNewChat,
  onSelectConversation,
  onConversationsChanged,
  onDeleteConversation,
  isMobile = false,
  onCloseMobile,
}: SidebarProps) {
  const [expanded, setExpanded] = useState(false);
  const isXL = useIsXL();
  const [pinned, setPinned] = usePinned();
  const docked = isXL && pinned;
  const open = isMobile || docked || expanded;

  // P2-12 audit: cerrar overlay desktop con Escape (mobile usa Sheet de vaul
  // que ya tiene Escape). Listener global porque el motion.aside puede no
  // tener foco al abrir y el evento sube al document.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  if (isMobile) {
    return (
      <SidebarContent
        user={user}
        route={route}
        conversations={conversations}
        activeConversationId={activeConversationId}
        inboxCount={inboxCount}
        onOpenDay={() => {
          onCloseMobile?.();
          onOpenDay();
        }}
        onLogout={onLogout}
        onNewChat={() => {
          onNewChat();
          onCloseMobile?.();
        }}
        onSelectConversation={(id) => {
          onSelectConversation(id);
          onCloseMobile?.();
        }}
        onConversationsChanged={onConversationsChanged}
        onDeleteConversation={onDeleteConversation}
        onCollapse={onCloseMobile}
      />
    );
  }

  // ── Escritorio anclado: panel en flujo ──
  if (docked) {
    return (
      <aside
        className={cn(
          "hidden md:flex flex-col shrink-0 h-full w-[264px] z-30 relative",
          "bg-[var(--color-rail)]/95 border-r border-[var(--color-border)]",
        )}
      >
        <SidebarContent
          user={user}
          route={route}
          conversations={conversations}
          activeConversationId={activeConversationId}
          inboxCount={inboxCount}
          recentLimit={18}
          onOpenDay={onOpenDay}
          onLogout={onLogout}
          onNewChat={onNewChat}
          onSelectConversation={onSelectConversation}
          onConversationsChanged={onConversationsChanged}
          onDeleteConversation={onDeleteConversation}
          onCollapse={() => setPinned(false)}
        />
      </aside>
    );
  }

  const toggle = () => {
    if (isXL) {
      setPinned(true);
    } else {
      setExpanded((v) => !v);
    }
  };

  return (
    <>
      {/* Rail (60px): toggle + nuevo chat arriba · navegación primaria en el medio · cuenta abajo */}
      <aside
        className={cn(
          "hidden md:flex flex-col items-center justify-between",
          "w-[60px] h-full shrink-0",
          "bg-[var(--color-rail)]/95 border-r border-[var(--color-border)]",
          "pt-[calc(var(--sat)+0.75rem)] pb-[calc(var(--sab)+0.75rem)] z-30 relative",
        )}
      >
        <div className="flex flex-col items-center gap-2">
          <IconButton
            icon={
              open ? (
                <PanelLeftClose className="size-[22px]" strokeWidth={2} />
              ) : (
                <PanelLeft className="size-[22px]" strokeWidth={2} />
              )
            }
            label={open ? "Cerrar menú" : isXL ? "Anclar menú" : "Abrir menú"}
            variant="ghost"
            size="lg"
            onClick={toggle}
            active={open}
          />
          <IconButton
            icon={<SquarePen className="size-[20px]" strokeWidth={2} />}
            label="Nuevo chat"
            variant="ghost"
            size="lg"
            onClick={onNewChat}
          />
          <IconButton
            icon={<Search className="size-[20px]" strokeWidth={2} />}
            label={`Buscar (${MOD_LABEL}K)`}
            variant="ghost"
            size="lg"
            onClick={openPalette}
          />
        </div>

        <nav aria-label="Secciones" className="flex flex-col items-center gap-1">
          <RailLink
            icon={<Inbox className="size-[20px]" strokeWidth={2} />}
            label="Bandeja"
            active={route.kind === "bandeja"}
            badge={inboxCount}
            onClick={() => navigate({ kind: "bandeja" })}
          />
          <RailLink
            icon={<ImageIcon className="size-[20px]" strokeWidth={2} />}
            label="Galería"
            active={route.kind === "galeria"}
            onClick={() => navigate({ kind: "galeria" })}
          />
          <RailLink
            icon={<Layers className="size-[20px]" strokeWidth={2} />}
            label="Creación de imágenes"
            active={route.kind === "creacion-imagenes"}
            onClick={() => navigate({ kind: "creacion-imagenes" })}
          />
          <RailLink
            icon={<Clock className="size-[20px]" strokeWidth={2} />}
            label="Historial"
            active={route.kind === "historial"}
            onClick={() => navigate({ kind: "historial" })}
          />
        </nav>

        <Dropdown
          trigger={
            <button
              aria-label="Cuenta"
              className="size-9 rounded-full overflow-hidden ring-1 ring-white/10 hover:ring-white/30 transition"
            >
              {user.picture ? (
                <img src={user.picture} alt={user.name} className="size-full object-cover" />
              ) : (
                <div className="size-full flex items-center justify-center bg-white/[0.08] text-white/80 text-sm font-medium">
                  {user.name?.[0]?.toUpperCase() ?? "U"}
                </div>
              )}
            </button>
          }
          align="end"
          side="right"
        >
          <div className="px-3 py-2 mb-1">
            <p className="text-sm text-white/95 font-medium truncate">{user.name}</p>
            <p className="text-xs text-white/45 truncate">{user.email}</p>
          </div>
          <DropdownSeparator />
          <DropdownItem
            icon={<Settings className="size-4" />}
            onClick={() => navigate({ kind: "config" })}
          >
            Configuración
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem
            icon={<LogOut className="size-4" />}
            variant="danger"
            onClick={onLogout}
          >
            Cerrar sesión
          </DropdownItem>
        </Dropdown>
      </aside>

      {/* Overlay expandido (280px) — sólo md..xl; en xl el toggle ancla el panel en flujo */}
      <AnimatePresence>
        {expanded && !isXL && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="hidden md:block fixed inset-0 z-30 bg-black/30"
              onClick={() => setExpanded(false)}
            />
            <motion.aside
              initial={{ x: -32, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -32, opacity: 0 }}
              transition={{ type: "spring", stiffness: 320, damping: 30 }}
              className={cn(
                "hidden md:flex flex-col",
                "fixed left-14 top-0 bottom-0 z-40",
                "w-[280px]",
                "bg-[var(--color-rail)] border-r border-[var(--color-border-hi)]",
                "shadow-[20px_0_60px_rgba(0,0,0,0.55)]",
              )}
            >
              <SidebarContent
                user={user}
                route={route}
                conversations={conversations}
                activeConversationId={activeConversationId}
                inboxCount={inboxCount}
                onOpenDay={() => {
                  onOpenDay();
                  setExpanded(false);
                }}
                onLogout={onLogout}
                onNewChat={() => {
                  onNewChat();
                  setExpanded(false);
                }}
                onSelectConversation={(id) => {
                  onSelectConversation(id);
                  setExpanded(false);
                }}
                onConversationsChanged={onConversationsChanged}
                onDeleteConversation={onDeleteConversation}
                onCollapse={() => setExpanded(false)}
              />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

/** Ícono de navegación en el rail, con badge de pendientes. El tooltip nativo (title) alcanza
 *  en escritorio: el label completo vive en el panel anclado. */
function RailLink({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  badge?: number | null;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={badge ? `${label} · ${badge} pendientes` : label}
      aria-current={active ? "page" : undefined}
      title={label}
      className={cn(
        "relative size-11 rounded-xl flex items-center justify-center transition-colors duration-150",
        active
          ? "bg-[var(--color-hi)] text-[var(--color-noa)]"
          : "text-[var(--color-text-body)] hover:bg-[var(--color-hi)] hover:text-white",
      )}
    >
      {icon}
      {active && (
        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-r-full bg-[var(--color-noa)]" />
      )}
      {badge ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--color-noa)] text-black text-[10px] font-semibold leading-[18px] text-center tabular-nums">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}

// ===================================================================
// Sidebar content — el contenido del sidebar expandido (mobile drawer, overlay y panel anclado)
// ===================================================================

interface SidebarContentProps {
  user: AuthUser;
  route: Route;
  conversations: Conversation[];
  activeConversationId: string | null;
  inboxCount: number | null;
  onOpenDay: () => void;
  /** Cuántas recientes mostrar: 5 en overlay/drawer (poco alto útil), más en el panel anclado. */
  recentLimit?: number;
  onLogout: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onConversationsChanged?: () => void;
  onDeleteConversation?: (id: string) => Promise<void>;
  onCollapse?: () => void;
}

function SidebarContent({
  user,
  route,
  conversations,
  activeConversationId,
  inboxCount,
  onOpenDay,
  recentLimit = 5,
  onLogout,
  onNewChat,
  onSelectConversation,
  onConversationsChanged,
  onDeleteConversation,
  onCollapse,
}: SidebarContentProps) {
  const { projects, assigned, pinned, actions } = useChatOrganization(user.id);
  const [collapsed, toggleCollapsed] = useCollapsed();
  const [openProjects, setOpenProjects] = useState<Set<string>>(() => new Set());
  const [creatingProject, setCreatingProject] = useState(false);

  const byId = new Map(conversations.map((c) => [c.id, c]));
  const pinnedChats = pinned.flatMap((id) => byId.get(id) ?? []);
  const unpinned = conversations.filter((c) => !pinned.includes(c.id));
  const recent = unpinned.slice(0, recentLimit);

  const toggleProject = (id: string) =>
    setOpenProjects((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const row = (c: Conversation, nested = false) => (
    <ConversationRow
      key={c.id}
      conversation={c}
      active={c.id === activeConversationId}
      nested={nested}
      pinned={pinned.includes(c.id)}
      projects={projects}
      projectId={assigned[c.id] ?? null}
      onSelect={() => onSelectConversation(c.id)}
      onTogglePin={() => actions.togglePin(c.id)}
      onMove={(projectId) => {
        actions.moveChat(c.id, projectId);
        if (projectId) setOpenProjects((prev) => new Set(prev).add(projectId));
      }}
      onMoveToNew={(name) => actions.createProject(name, c.id)}
      onConversationsChanged={onConversationsChanged}
      onDeleteConversation={onDeleteConversation}
    />
  );

  return (
    <div className="flex flex-col h-full safe-top safe-bottom">
      {/* Header: marca a la izquierda, colapsar a la derecha */}
      <div className="flex items-center justify-between gap-2.5 pl-[14px] pr-[12px] py-[17px]">
        <NoaWordmark height={42} />
        {onCollapse && (
          <IconButton
            icon={<PanelLeftClose className="size-5" />}
            label="Colapsar menú"
            variant="ghost"
            size="md"
            onClick={onCollapse}
          />
        )}
      </div>

      {/* New chat */}
      <div className="px-[14px] pt-[4px] pb-[12px]">
        <button
          onClick={onNewChat}
          title={`Nuevo chat · ${MOD_LABEL}⇧O`}
          className={cn(
            "w-full flex items-center gap-[12px] px-[13px] h-[43px] [@media(pointer:coarse)]:h-[44px] rounded-[12px]",
            "bg-[var(--color-noa)] text-[#111600] text-[14.64px] font-bold",
            "transition-[filter] duration-200 ease-out hover:brightness-110",
          )}
        >
          <SquarePen className="size-[20px] shrink-0" strokeWidth={1.9} aria-hidden />
          <span className="flex-1 text-left">Nuevo chat</span>
          <Plus className="size-[17px] shrink-0" strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* Navegación, proyectos, fijados y recientes comparten el desplazamiento */}
      <div className="flex-1 overflow-y-auto px-[14px] pb-3 min-h-0">
        <div className="flex flex-col">
          {/* S332 F1: buscador ⌘K a la vista — el atajo se descubre leyéndolo acá */}
          <button onClick={openPalette} className={cn(NAV_ITEM, NAV_IDLE)}>
            <Search className="size-[20px] shrink-0" />
            <span className="flex-1 text-left">Buscar en chats</span>
            <kbd className="text-[12px] leading-none text-[var(--color-text-subtle)] border border-[var(--color-border-hi)] rounded-[5px] px-[6px] py-[4px]" style={{ fontFamily: "var(--font-body)" }}>{MOD_LABEL === "⌘" ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <NavItem
            icon={<Inbox className="size-[20px]" />}
            label="Bandeja"
            active={route.kind === "bandeja"}
            badge={inboxCount}
            onClick={() => navigate({ kind: "bandeja" })}
          />
          <NavItem
            icon={<Layers className="size-[20px]" />}
            label="Creación de imágenes"
            active={route.kind === "creacion-imagenes"}
            onClick={() => navigate({ kind: "creacion-imagenes" })}
          />
          <NavItem
            icon={<ImageIcon className="size-[20px]" />}
            label="Galería"
            active={route.kind === "galeria"}
            onClick={() => navigate({ kind: "galeria" })}
          />
          <Dropdown
            align="start"
            trigger={
              <button
                className={cn(
                  NAV_ITEM,
                  // Historial vive acá dentro: con él abierto, la fila marca dónde se está.
                  route.kind === "historial" ? "bg-[var(--color-hi)] text-white" : NAV_IDLE,
                  "data-[state=open]:bg-[var(--color-hi)]",
                )}
              >
                <LayoutGrid className={cn("size-[20px] shrink-0", route.kind === "historial" && "text-[var(--color-noa)]")} />
                <span className="flex-1 text-left">Más opciones</span>
              </button>
            }
          >
            <DropdownItem icon={<Sun className="size-4" />} onClick={onOpenDay}>
              Hoy en KOAI
            </DropdownItem>
            <DropdownItem icon={<Clock className="size-4" />} onClick={() => navigate({ kind: "historial" })}>
              Historial
            </DropdownItem>
            <DropdownItem icon={<Brain className="size-4" />} onClick={() => navigate({ kind: "config", tab: "memoria" })}>
              Memoria
            </DropdownItem>
            <DropdownItem icon={<Wrench className="size-4" />} onClick={() => navigate({ kind: "config", tab: "tools" })}>
              Herramientas
            </DropdownItem>
            <DropdownItem icon={<Bell className="size-4" />} onClick={() => navigate({ kind: "config", tab: "notificaciones" })}>
              Notificaciones
            </DropdownItem>
          </Dropdown>
        </div>

        <Section
          id="proyectos"
          title="Proyectos"
          collapsed={collapsed}
          onToggle={toggleCollapsed}
          action={
            <button
              type="button"
              aria-label="Crear proyecto de chats"
              title="Crear proyecto de chats"
              onClick={() => {
                if (collapsed.has("proyectos")) toggleCollapsed("proyectos");
                setCreatingProject(true);
              }}
              className="size-7 [@media(pointer:coarse)]:size-11 rounded-md flex items-center justify-center text-[var(--color-text-body)] hover:bg-[var(--color-hi)] hover:text-white transition-colors"
            >
              <Plus className="size-4" />
            </button>
          }
        >
          {creatingProject && (
            <ProjectNameField
              onSubmit={(name) => {
                const error = actions.createProject(name);
                if (!error) setCreatingProject(false);
                return error;
              }}
              onCancel={() => setCreatingProject(false)}
            />
          )}
          {projects.map((p, i) => (
            <ProjectRow
              key={p.id}
              project={p}
              color={FOLDER_COLORS[i % FOLDER_COLORS.length]}
              open={openProjects.has(p.id)}
              onToggle={() => toggleProject(p.id)}
              onRename={(name) => actions.renameProject(p.id, name)}
              onDelete={() => actions.deleteProject(p.id)}
            >
              {conversations.filter((c) => assigned[c.id] === p.id).map((c) => row(c, true))}
            </ProjectRow>
          ))}
          {projects.length === 0 && !creatingProject && (
            <p className="px-3 py-1.5 text-[12.5px] text-[var(--color-text-subtle)]">Agrupa tus chats en carpetas.</p>
          )}
        </Section>

        {pinnedChats.length > 0 && (
          <Section id="fijados" title="Fijados" collapsed={collapsed} onToggle={toggleCollapsed}>
            {pinnedChats.map((c) => row(c))}
          </Section>
        )}

        <Section id="recientes" title="Recientes" collapsed={collapsed} onToggle={toggleCollapsed}>
          {recent.length === 0 && (
            <p className="px-3 py-1.5 text-[12.5px] text-[var(--color-text-subtle)]">
              {conversations.length === 0 ? "Sin conversaciones aún" : "Todos tus chats están fijados."}
            </p>
          )}
          {recent.map((c) => row(c))}
          {unpinned.length > recentLimit && (
            <button
              onClick={() => navigate({ kind: "historial" })}
              className="text-[12.5px] text-[var(--color-text-subtle)] hover:text-white px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] text-left transition"
            >
              ver todas →
            </button>
          )}
        </Section>
      </div>

      {/* User chip */}
      <div className="mx-3.5 border-t border-[var(--color-border)] py-3">
        <Dropdown
          trigger={
            <button className="w-full flex items-center gap-3 p-1.5 rounded-[10px] hover:bg-[var(--color-hi)] transition">
              {user.picture ? (
                <img
                  src={user.picture}
                  alt={user.name}
                  className="size-8 rounded-full object-cover ring-1 ring-white/10"
                />
              ) : (
                <div className="size-8 rounded-full bg-white/[0.08] flex items-center justify-center ring-1 ring-white/10">
                  <User className="size-4 text-white/60" />
                </div>
              )}
              <div className="flex-1 min-w-0 text-left">
                <p className="text-sm text-white/95 truncate font-medium">{user.name}</p>
                <p className="text-[12px] text-[var(--color-text-subtle)] truncate">{user.email}</p>
              </div>
              <Settings className="size-[18px] shrink-0 text-[var(--color-text-subtle)]" aria-hidden />
            </button>
          }
          align="start"
          side="top"
        >
          <DropdownItem
            icon={<Settings className="size-4" />}
            onClick={() => navigate({ kind: "config" })}
          >
            Configuración
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem
            icon={<LogOut className="size-4" />}
            variant="danger"
            onClick={onLogout}
          >
            Cerrar sesión
          </DropdownItem>
        </Dropdown>
      </div>
    </div>
  );
}

const NAV_ITEM =
  "w-full flex items-center gap-[12px] px-[13px] min-h-[42px] [@media(pointer:coarse)]:min-h-[44px] rounded-[10px] text-[14.64px] transition-colors duration-150";
const NAV_IDLE = "text-[var(--color-text-body)] hover:bg-[var(--color-hi)] hover:text-white";
const FOLDER_COLORS = ["#a678ff", "#50bfff", "#b6d94f", "#68d6b4", "#ffb454"];

function NavItem({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  badge?: number | null;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        NAV_ITEM,
        active ? "bg-[var(--color-hi)] text-white" : NAV_IDLE,
      )}
    >
      <span className={cn("shrink-0", active ? "text-[var(--color-noa)]" : "text-[#b8b8c1]")}>{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {badge ? (
        <span className="min-w-[20px] h-5 px-1.5 rounded-md bg-[var(--color-noa-soft)] text-[var(--color-noa)] text-[12px] font-semibold leading-5 text-center tabular-nums">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}

/** Bloque plegable de la barra: título con flecha y, a la derecha, su acción. */
function Section({
  id,
  title,
  collapsed,
  onToggle,
  action,
  children,
}: {
  id: SectionId;
  title: string;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const open = !collapsed.has(id);
  return (
    <section aria-label={title} className="mt-4">
      <div className="flex items-center justify-between pr-1 mb-1">
        <button
          type="button"
          onClick={() => onToggle(id)}
          aria-expanded={open}
          className="flex items-center gap-1.5 px-3 min-h-[28px] [@media(pointer:coarse)]:min-h-[44px] text-[13px] font-semibold text-[var(--color-text-subtle)] hover:text-[var(--color-text-body)] transition-colors"
        >
          {title}
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", !open && "-rotate-90")} aria-hidden />
        </button>
        {action}
      </div>
      {open && <div className="flex flex-col">{children}</div>}
    </section>
  );
}

/** Nombre de un proyecto, en el lugar. Enter guarda, Escape cancela; un nombre repetido se avisa. */
function ProjectNameField({
  value = "",
  onSubmit,
  onCancel,
}: {
  value?: string;
  /** Devuelve el error a mostrar, o null si se guardó. */
  onSubmit: (name: string) => string | null;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const cancel = () => {
    closed.current = true;
    onCancel();
  };
  const commit = () => {
    if (closed.current) return;
    if (!draft.trim() || draft.trim() === value) {
      cancel();
      return;
    }
    const problem = onSubmit(draft);
    if (problem) setError(problem);
    else closed.current = true;
  };

  return (
    <div className="px-1 py-1">
      <div className="flex items-center gap-1">
        <input
          ref={ref}
          value={draft}
          maxLength={PROJECT_NAME_MAX}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              cancel();
            }
          }}
          placeholder="Nombre del proyecto"
          aria-label="Nombre del proyecto"
          aria-invalid={error ? true : undefined}
          className="flex-1 min-w-0 h-9 px-2.5 rounded-md bg-[var(--color-bg-input)] border border-[var(--color-noa)]/40 text-[13.5px] [@media(pointer:coarse)]:text-[16px] text-white outline-none"
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={commit}
          aria-label="Guardar proyecto"
          className="shrink-0 size-8 [@media(pointer:coarse)]:size-11 rounded-md flex items-center justify-center text-[var(--color-noa)] hover:bg-[var(--color-noa-soft)] transition-colors"
        >
          <Check className="size-4" />
        </button>
      </div>
      {error && (
        <p role="alert" className="px-1.5 pt-1 text-[12px] text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

// Con ratón no ocupa lugar hasta pasar por la fila: el título usa todo el ancho. Sigue siendo enfocable con Tab.
const ROW_MENU =
  "shrink-0 h-7 w-7 [@media(pointer:coarse)]:size-11 rounded-md flex items-center justify-center overflow-hidden text-white/55 hover:text-white hover:bg-white/[0.08] [@media(pointer:fine)]:not-group-hover:not-focus-visible:not-data-[state=open]:w-0 [@media(pointer:fine)]:not-group-hover:not-focus-visible:not-data-[state=open]:opacity-0";

function ProjectRow({
  project,
  color,
  open,
  onToggle,
  onRename,
  onDelete,
  children,
}: {
  project: ChatProject;
  color: string;
  open: boolean;
  onToggle: () => void;
  onRename: (name: string) => string | null;
  onDelete: () => void;
  children: React.ReactNode[];
}) {
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  if (mode === "rename") {
    return (
      <ProjectNameField
        value={project.name}
        onSubmit={(name) => {
          const error = onRename(name);
          if (!error) setMode("view");
          return error;
        }}
        onCancel={() => setMode("view")}
      />
    );
  }
  if (mode === "delete") {
    return (
      <InlineConfirm
        question={`¿Eliminar «${project.name}»?`}
        confirmLabel="Eliminar"
        onConfirm={onDelete}
        onCancel={() => setMode("view")}
      />
    );
  }
  return (
    <div>
      <div className="group flex items-center gap-1 pl-[14px] pr-1 min-h-[39px] rounded-[9px] text-[var(--color-text)] hover:bg-[var(--color-hi)] transition-colors duration-150">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex-1 flex items-center gap-[12px] min-w-0 min-h-[39px] [@media(pointer:coarse)]:min-h-[44px] text-left"
        >
          <Folder className="size-[17px] shrink-0" style={{ color }} aria-hidden />
          <span className="flex-1 text-[14.5px] truncate">{project.name}</span>
          {children.length > 0 && (
            <span className="text-[12px] text-[var(--color-text-subtle)] tabular-nums">{children.length}</span>
          )}
        </button>
        <Dropdown
          align="end"
          side="right"
          trigger={
            <button type="button" aria-label="Opciones del proyecto" className={ROW_MENU}>
              <MoreHorizontal className="size-4" />
            </button>
          }
        >
          <DropdownItem icon={<Pencil className="size-4" />} onClick={() => setMode("rename")}>
            Renombrar
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem icon={<Trash2 className="size-4" />} variant="danger" onClick={() => setMode("delete")}>
            Eliminar proyecto
          </DropdownItem>
        </Dropdown>
      </div>
      {open && (
        <div className="ml-5 pl-1.5 border-l border-[var(--color-border-hi)] flex flex-col gap-0.5">
          {children.length > 0 ? (
            children
          ) : (
            <p className="px-2.5 py-1.5 text-[12.5px] text-[var(--color-text-subtle)]">
              Vacío. Mueve chats desde su menú «···».
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Un chat de la lista: abrir, fijar, mover de carpeta, renombrar y borrar, todo en la fila. */
function ConversationRow({
  conversation: c,
  active,
  nested,
  pinned,
  projects,
  projectId,
  onSelect,
  onTogglePin,
  onMove,
  onMoveToNew,
  onConversationsChanged,
  onDeleteConversation,
}: {
  conversation: Conversation;
  active: boolean;
  nested: boolean;
  pinned: boolean;
  projects: ChatProject[];
  projectId: string | null;
  onSelect: () => void;
  onTogglePin: () => void;
  onMove: (projectId: string | null) => void;
  onMoveToNew: (name: string) => string | null;
  onConversationsChanged?: () => void;
  onDeleteConversation?: (id: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"view" | "rename" | "delete" | "move" | "move-new">("view");
  const [busy, setBusy] = useState(false);
  const title = c.title || "Nueva conversación";

  const rename = async (next: string) => {
    setMode("view");
    try {
      await apiRenameConversation(c.id, next);
      onConversationsChanged?.();
    } catch (err) {
      console.warn("[Sidebar] rename failed", err);
      toast.error("No se pudo renombrar el chat.");
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      // P1-3 audit fix: si está disponible, usar useChat.deleteConversation
      // que limpia activeId + messages cuando se borra la activa. Sino fallback
      // al raw API (legacy, deja ghost state).
      if (onDeleteConversation) {
        await onDeleteConversation(c.id);
      } else {
        await apiDeleteConversation(c.id);
        onConversationsChanged?.();
      }
      // S158-b: si se borró la conversación ACTIVA, sincronizar la URL a chat
      // vacío — sino el hash apunta a una conv inexistente
      if (active) navigate({ kind: "chat" });
    } catch (err) {
      console.warn("[Sidebar] delete failed", err);
      toast.error("No se pudo borrar el chat.");
    } finally {
      setBusy(false);
      setMode("view");
    }
  };

  if (mode === "delete") {
    return (
      <InlineConfirm
        question={`¿Borrar «${title}»?`}
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setMode("view")}
      />
    );
  }
  if (mode === "rename") {
    return (
      <InlineRename
        value={c.title || ""}
        onSubmit={(next) => void rename(next)}
        onCancel={() => setMode("view")}
        className="px-1 py-1"
      />
    );
  }
  if (mode === "move-new") {
    return (
      <ProjectNameField
        onSubmit={(name) => {
          const error = onMoveToNew(name);
          if (!error) setMode("view");
          return error;
        }}
        onCancel={() => setMode("view")}
      />
    );
  }
  if (mode === "move") {
    return (
      <MovePicker
        title={title}
        projects={projects}
        current={projectId}
        onPick={(id) => {
          setMode("view");
          onMove(id);
        }}
        onNew={() => setMode("move-new")}
        onCancel={() => setMode("view")}
      />
    );
  }

  return (
    <div
      className={cn(
        "group w-full flex items-center gap-1 pr-1 rounded-[9px]",
        nested ? "pl-2.5" : "pl-[14px]",
        "transition-colors duration-150 min-h-[39px]",
        active
          ? "bg-[var(--color-wash)] text-[var(--color-accent)]"
          : "text-[var(--color-text)] hover:bg-[var(--color-hi)]",
      )}
    >
      <button
        onClick={onSelect}
        className="flex-1 flex items-center gap-[12px] min-w-0 min-h-[39px] [@media(pointer:coarse)]:min-h-[44px] text-left"
      >
        {pinned && !nested ? (
          <Pin className={cn("size-4 shrink-0", !active && "text-[var(--color-text-subtle)]")} aria-hidden />
        ) : (
          <MessageCircle className={cn("size-4 shrink-0", !active && "text-[var(--color-text-subtle)]")} aria-hidden />
        )}
        <span className="flex-1 text-[14.5px] truncate">{title}</span>
      </button>
      <Dropdown
        align="end"
        side="right"
        trigger={
          <button aria-label="Opciones del chat" className={ROW_MENU} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal className="size-4" />
          </button>
        }
      >
        <DropdownItem icon={pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />} onClick={onTogglePin}>
          {pinned ? "Desfijar" : "Fijar"}
        </DropdownItem>
        <DropdownItem icon={<FolderInput className="size-4" />} onClick={() => setMode("move")}>
          Mover a proyecto
        </DropdownItem>
        <DropdownItem icon={<Pencil className="size-4" />} onClick={() => setMode("rename")}>
          Renombrar
        </DropdownItem>
        <DropdownSeparator />
        <DropdownItem icon={<Trash2 className="size-4" />} variant="danger" onClick={() => setMode("delete")}>
          Borrar
        </DropdownItem>
      </Dropdown>
    </div>
  );
}

function MovePicker({
  title,
  projects,
  current,
  onPick,
  onNew,
  onCancel,
}: {
  title: string;
  projects: ChatProject[];
  current: string | null;
  onPick: (projectId: string | null) => void;
  onNew: () => void;
  onCancel: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  // Al fondo de la lista quedaría cortado: que se vea entero al abrir.
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    first.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }, []);
  const option =
    "w-full flex items-center gap-2.5 px-2.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] rounded-md text-left text-[13.5px] text-[var(--color-text)] hover:bg-[var(--color-hi)] transition-colors";
  return (
    <div
      role="group"
      aria-label={`Mover «${title}» a un proyecto`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
      className="rounded-[10px] border border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] p-1.5"
    >
      <p className="px-2.5 pt-1 pb-1.5 text-[12px] text-[var(--color-text-subtle)] truncate">Mover «{title}» a…</p>
      {[{ id: null, name: "Sin proyecto" }, ...projects].map((p, i) => (
        <button
          key={p.id ?? "none"}
          ref={i === 0 ? first : undefined}
          type="button"
          aria-pressed={current === p.id}
          onClick={() => onPick(p.id)}
          className={option}
        >
          <Folder
            className="size-4 shrink-0"
            style={{ color: p.id === null ? "var(--color-text-subtle)" : FOLDER_COLORS[(i - 1) % FOLDER_COLORS.length] }}
            aria-hidden
          />
          <span className="flex-1 truncate">{p.name}</span>
          {current === p.id && <Check className="size-4 shrink-0 text-[var(--color-noa)]" aria-hidden />}
        </button>
      ))}
      <button type="button" onClick={onNew} className={option}>
        <Plus className="size-4 shrink-0 text-[var(--color-noa)]" aria-hidden />
        Crear proyecto…
      </button>
      <button type="button" onClick={onCancel} className={cn(option, "text-[var(--color-text-muted)]")}>
        <span className="size-4" aria-hidden />
        Cancelar
      </button>
    </div>
  );
}
