import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BarChart3, ChevronDown, Download, Images, MessagesSquare, Palette, Pencil, User } from "lucide-react";
import { Dialog } from "radix-ui";
import { toast } from "sonner";
import { Dropdown, DropdownItem, DropdownSeparator } from "@/components/ui/Dropdown";
import { IconButton } from "@/components/ui/IconButton";
import {
  MAX_POINTS,
  MAX_REFS,
  activeThread,
  addPoint,
  buildPlan,
  fileSlug,
  newId,
  newThread,
  nextSlot,
  projectToJson,
  removeAsset,
  removeReference,
  toggleSelection,
  updateThread,
  type ChargeEvent,
  type StudioAsset,
  type StudioMessage,
  type StudioPlan,
  type StudioProject,
  type StudioThread,
} from "@/lib/noa44StudioTypes";
import { ArtDirectionPanel } from "./ArtDirectionPanel";
import { ConsumptionPanel } from "./ConsumptionPanel";
import { BrandDialog, ImagesDialog, PointDialog, TextFieldDialog, ThreadsDialog } from "./ProjectDialogs";
import { StudioCanvas } from "./StudioCanvas";
import { StudioChat } from "./StudioChat";
import { StudioChatSplit } from "./StudioChatSplit";
import { IMAGE_ACCEPT, downloadText, readImageFile } from "./studioFiles";
import { useBackLayer } from "./useBackLayer";

const inFlight = new Set<string>();

/** Imagen que acompaña a la solicitud, en el orden de `plan.refs`. */
export interface PlanInput {
  id: string;
  tag: string;
  /** Id en la galería, si vino de allí. */
  sourceId?: string;
  /** URL remota o data URL con los bytes. */
  src: string;
}

export type SubmitPlan = (plan: StudioPlan, inputs: PlanInput[]) => Promise<string | void>;

type Panel = "images" | "threads" | "client" | "rename" | "brand" | "consumption" | "direction" | { point: number } | null;

export type ProjectUpdater = (change: (p: StudioProject) => StudioProject, options?: { touch?: boolean }) => void;

/** Lienzo a pantalla completa de un proyecto. */
export function StudioWorkspace({
  project,
  projects,
  ledger,
  update,
  onImportEvents,
  onSubmitPlan,
  saveNow,
  onSettle,
  notice,
  onClose,
}: {
  project: StudioProject;
  projects: StudioProject[];
  ledger: ChargeEvent[];
  update: ProjectUpdater;
  onImportEvents: (text: string, bytes: number) => Promise<ChargeEvent[]>;
  onSubmitPlan?: SubmitPlan;
  /** Guardado inmediato; ausente si no hay almacenamiento persistente. */
  saveNow?: () => Promise<"saved" | "conflict" | "failed">;
  onSettle: (requestId: string, change: (t: StudioThread) => StudioThread) => void;
  /** Aviso de almacenamiento (sin persistencia, privado…). */
  notice: string | null;
  onClose: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [markMode, setMarkMode] = useState(false);
  const sending = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const close = useBackLayer(onClose);
  const thread = activeThread(project);
  const plan = buildPlan(project, thread);
  const busy = Boolean(thread.pending);
  /** En vuelo desde ESTE montaje o desde uno anterior de la misma sesión. */
  const live = Boolean(thread.pending && inFlight.has(thread.pending));

  const editThread = (change: (t: StudioThread) => StudioThread, touch = false, threadId = thread.id) =>
    update((p) => updateThread(p, threadId, change), { touch });

  /** Sobre lo vigente: si la pieza se retiró a mitad del gesto, no vuelve como referencia. */
  const editPiece = (assetId: string, change: (t: StudioThread) => StudioThread, touch = false) =>
    update((p) => (p.assets.some((a) => a.id === assetId) ? updateThread(p, thread.id, change) : p), { touch });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable], [role=dialog]:not([data-studio-workspace])")) return;
      if (e.key.toLowerCase() === "m") setMarkMode((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggle = (assetId: string) => {
    if (toggleSelection(thread, assetId).reason === "full") toast.warning(`Máximo ${MAX_REFS} referencias.`);
    else if (toggleSelection(thread, assetId).reason === "has-points")
      toast.info("Tiene puntos: quita la referencia desde el chat.");
    editPiece(assetId, (t) => toggleSelection(t, assetId).thread);
  };

  const mark = (assetId: string, x: number, y: number) => {
    const result = addPoint(thread, assetId, x, y);
    if (!result.point) {
      toast.warning(result.reason === "points-full" ? `Máximo ${MAX_POINTS} puntos.` : `Máximo ${MAX_REFS} referencias.`);
      return;
    }
    // Sobre el hilo vigente: una respuesta que llegue a la vez no se pierde.
    editPiece(assetId, (t) => addPoint(t, assetId, x, y).thread, true);
  };

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: Omit<StudioAsset, "x" | "y">[] = [];
    for (const file of Array.from(files)) {
      try {
        added.push({ id: newId("a"), ...(await readImageFile(file)) });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "No se pudo añadir la imagen.");
      }
    }
    if (!added.length) return;
    update((p) => {
      const assets = [...p.assets];
      for (const a of added) assets.push({ ...a, ...nextSlot(assets) });
      return { ...p, assets };
    });
  };

  const send = async () => {
    if (sending.current || thread.pending) return;
    const current = buildPlan(project, thread);
    if (current.errors.length) {
      toast.error(current.errors.join(" "));
      return;
    }
    const threadId = thread.id;
    const append = (message: Omit<StudioMessage, "id" | "at">) =>
      editThread((t) => ({ ...t, messages: [...t.messages, { ...message, id: newId("msg"), at: Date.now() }] }), true, threadId);

    const requestId = newId("req");
    const request: StudioPlan = { ...current, requestId };
    append({ from: "user", text: current.source || current.points.map((p) => `${p.n}. ${p.note}`).join("\n"), plan: request });
    editThread((t) => ({ ...t, draft: "" }), false, threadId);
    // Sin almacenamiento persistente no hay dónde anotar la llave: no se envía nada facturable.
    if (!onSubmitPlan || !saveNow) {
      append({
        from: "noa",
        text: `Plan preparado (vista previa). No se generó ninguna imagen ni hubo cargos: ${
          onSubmitPlan ? "este navegador no permite guardar la solicitud" : "la ejecución todavía no está conectada"
        }.`,
      });
      return;
    }
    const sentPoints = new Set(thread.points.map((p) => p.id));
    const assets = new Map(project.assets.map((a) => [a.id, a]));
    const inputs: PlanInput[] = request.refs.map((r) => {
      const asset = assets.get(r.id)!;
      return { id: r.id, tag: r.tag, sourceId: asset.sourceId, src: asset.src };
    });
    sending.current = true;
    inFlight.add(requestId);
    editThread((t) => ({ ...t, pending: requestId }), true, threadId);
    /** Responde y libera la llave; `done` son los puntos que ya viajaron. */
    const settle = (text: string, done?: Set<string>) =>
      onSettle(requestId, (t) => ({
        ...t,
        pending: undefined,
        // Solo los puntos enviados: los marcados mientras se esperaba se quedan.
        points: done ? t.points.filter((p) => !done.has(p.id)) : t.points,
        messages: [...t.messages, { id: newId("msg"), at: Date.now(), from: "noa", text }],
      }));
    try {
      // La llave queda escrita ANTES de enviar: si la pestaña muere, se sabe que hubo un envío.
      if ((await saveNow()) !== "saved") {
        settle("No se envió: no se pudo guardar la solicitud. Revisa el aviso y vuelve a intentarlo.");
        return;
      }
      const reply = await onSubmitPlan(request, inputs);
      settle(reply || "Solicitud enviada.", sentPoints);
    } catch {
      // Puede haber habido cargo: no se reintenta solo.
      settle("No pude confirmar el envío. Revisa el consumo antes de reintentar.");
    } finally {
      inFlight.delete(requestId);
      sending.current = false;
    }
  };

  const point = typeof panel === "object" && panel ? thread.points.find((p) => p.n === panel.point) : undefined;
  // Se retiró su imagen: si no, el próximo punto con ese número lo abriría solo.
  if (typeof panel === "object" && panel && !point) setPanel(null);
  /** Si una pieza se retira con un panel abierto, este se rehace: su copia tenía los @Imagen viejos. */
  const refs = thread.selection.join(" ");
  const closePanel = () => setPanel(null);
  const pickFiles = () => fileInput.current?.click();

  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          data-studio-workspace
          // Se cierra solo con "Volver" o "atrás"; un toque en un aviso no lo cierra.
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // Vuelve a la ficha del proyecto (aunque se haya creado desde el formulario). Si la
            // búsqueda la oculta, a «Nuevo proyecto».
            const tile = document.querySelector<HTMLElement>(`[data-project-tile="${CSS.escape(project.id)}"]`);
            (tile ?? document.querySelector<HTMLElement>("[data-new-project]"))?.focus();
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            setMarkMode(false);
          }}
          className="fixed inset-x-0 top-0 z-40 flex flex-col bg-[var(--color-bg)] text-white outline-none"
          style={{ height: "var(--vvh, 100dvh)", transform: "translateY(var(--vv-shift, 0px))" }}
        >
          <Dialog.Title className="sr-only">Lienzo de {project.name}</Dialog.Title>
      <header className="flex shrink-0 items-center gap-1 border-b border-[var(--color-border-hi)] bg-[var(--color-bg-elevated)] px-2 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))]">
        <IconButton label="Volver" icon={<ArrowLeft className="size-5" />} onClick={close} />
        <Dropdown
          align="start"
          trigger={
            <button type="button" className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-left hover:bg-white/[0.06]">
              <span className="min-w-0">
                <span className="block truncate font-[family-name:var(--font-display)] text-[14px] font-semibold">
                  {project.name}
                </span>
                <span className="block truncate text-[11px] text-white/50">
                  {[thread.name, project.client].filter(Boolean).join(" · ")}
                </span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-white/60" />
            </button>
          }
        >
          <DropdownItem icon={<Images className="size-4" />} onClick={() => setPanel("images")}>
            Imágenes
          </DropdownItem>
          <DropdownItem icon={<MessagesSquare className="size-4" />} onClick={() => setPanel("threads")}>
            Hilos
          </DropdownItem>
          <DropdownItem icon={<User className="size-4" />} onClick={() => setPanel("client")}>
            Cliente
          </DropdownItem>
          <DropdownItem icon={<Pencil className="size-4" />} onClick={() => setPanel("rename")}>
            Renombrar
          </DropdownItem>
          <DropdownItem icon={<Palette className="size-4" />} onClick={() => setPanel("brand")}>
            Identidad de marca
          </DropdownItem>
          <DropdownItem icon={<BarChart3 className="size-4" />} onClick={() => setPanel("consumption")}>
            Consumo
          </DropdownItem>
          <DropdownSeparator />
          <DropdownItem
            icon={<Download className="size-4" />}
            onClick={() => {
              if (project.zone === "private") toast.info("Un proyecto privado no se exporta: quedaría sin cifrar en el dispositivo.");
              else void downloadText(`${fileSlug(project.name)}-NOA.json`, projectToJson(project), "application/json");
            }}
          >
            Exportar JSON (copia editable)
          </DropdownItem>
        </Dropdown>
      </header>
      {notice && (
        <p role="status" className="shrink-0 bg-[var(--color-warning-soft)] px-3 py-1 text-[12px] text-[var(--color-warning)]">
          {notice}
        </p>
      )}

      <StudioChatSplit
        markMode={markMode}
        canvas={
          <StudioCanvas
            assets={project.assets}
            selection={thread.selection}
            points={thread.points}
            markMode={markMode}
            onToggle={toggle}
            // Una pieza retirada entre los dos toques no vuelve como referencia.
            onRestoreSelection={(selection) =>
              update(
                (p) =>
                  updateThread(p, thread.id, (t) => ({
                    ...t,
                    selection: selection.filter((id) => p.assets.some((a) => a.id === id)),
                  })),
                { touch: false },
              )
            }
            onAddPoint={mark}
            onEditPoint={(n) => setPanel({ point: n })}
            onToggleMarkMode={() => setMarkMode((v) => !v)}
            onAddImages={pickFiles}
          />
        }
        chat={
          <StudioChat
            project={project}
            thread={thread}
            plan={plan}
            busy={busy}
            unconfirmed={busy && !live}
            onDismissPending={() => editThread((t) => ({ ...t, pending: undefined }))}
            onDraft={(draft) => editThread((t) => ({ ...t, draft }))}
            onSend={() => void send()}
            onRemoveRef={(id) => editThread((t) => removeReference(t, id))}
            onEditPoint={(n) => setPanel({ point: n })}
            onEngine={(engine) => editThread((t) => ({ ...t, engine }))}
            onDirection={() => setPanel("direction")}
          />
        }
      />

      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          void addImages(e.target.files);
          e.target.value = "";
        }}
      />

      {panel === "images" && (
        <ImagesDialog
          project={project}
          selection={thread.selection}
          onToggle={toggle}
          onRemove={(id) => update((p) => removeAsset(p, id))}
          onAdd={pickFiles}
          onClose={closePanel}
        />
      )}
      {panel === "threads" && (
        <ThreadsDialog
          threads={project.threads}
          activeId={thread.id}
          onClose={closePanel}
          onOpen={(id) => update((p) => ({ ...p, activeThreadId: id }), { touch: false })}
          onNew={() =>
            update((p) => {
              const next = newThread(`Hilo ${p.threads.length + 1}`, thread.engine);
              return { ...p, threads: [...p.threads, next], activeThreadId: next.id };
            })
          }
          onRename={(id, name) => editThread((t) => ({ ...t, name }), true, id)}
        />
      )}
      {panel === "client" && (
        <TextFieldDialog
          title="Cliente"
          label="Nombre del cliente"
          initial={project.client}
          maxLength={100}
          onSave={(client) => update((p) => ({ ...p, client }))}
          onClose={closePanel}
        />
      )}
      {panel === "rename" && (
        <TextFieldDialog
          title="Renombrar proyecto"
          label="Nombre"
          initial={project.name}
          maxLength={80}
          required
          onSave={(name) => update((p) => ({ ...p, name }))}
          onClose={closePanel}
        />
      )}
      {panel === "brand" && (
        <BrandDialog brand={project.brand} onSave={(brand) => update((p) => ({ ...p, brand }))} onClose={closePanel} />
      )}
      {panel === "consumption" && (
        <ConsumptionPanel
          ledger={ledger}
          projects={projects}
          initialProjectId={project.id}
          onImport={onImportEvents}
          onClose={closePanel}
        />
      )}
      {panel === "direction" && (
        <ArtDirectionPanel
          key={refs}
          project={project}
          thread={thread}
          onClose={closePanel}
          onApply={(direction, brand, engine) => {
            update((p) => {
              // El panel copia los roles al abrirse: los de una pieza retirada después no vuelven.
              const roles = Object.fromEntries(Object.entries(direction.roles).filter(([id]) => p.assets.some((a) => a.id === id)));
              return updateThread({ ...p, brand }, thread.id, (t) => ({ ...t, direction: { ...direction, roles }, engine }));
            });
            closePanel();
            toast.success("Dirección guardada en este hilo");
          }}
        />
      )}
      {point && (
        <PointDialog
          key={`${point.id} ${refs}`}
          point={point}
          src={project.assets.find((a) => a.id === point.assetId)?.src ?? ""}
          onClose={closePanel}
          onSave={(note, tol) =>
            editThread((t) => ({ ...t, points: t.points.map((p) => (p.id === point.id ? { ...p, note, tol } : p)) }), true)
          }
          onRemove={() => editThread((t) => ({ ...t, points: t.points.filter((p) => p.id !== point.id) }), true)}
        />
      )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
