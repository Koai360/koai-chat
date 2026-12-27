import { createElement as h, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { ImageStudioPage } from "../pages/ImageStudioPage.tsx";
import { StudioWorkspace } from "./StudioWorkspace.tsx";
import { askStudioAgent, submitStudioPlan } from "../../lib/api.ts";
import { newProject } from "../../lib/noa44StudioTypes.ts";
import "../../styles/globals.css";

const params = new URLSearchParams(location.search);
const ownerKey = params.get("o") ?? "harness";

function Harness() {
  const [shown, setShown] = useState(true);
  // La prueba sale del estudio y vuelve sin recargar la pestaña.
  window.__setStudio = setShown;
  return h(
    "div",
    { style: { height: "100dvh" } },
    shown ? h(ImageStudioPage, { ownerKey }) : null,
    h(Toaster, { theme: "dark", position: "top-center" }),
  );
}

const nothing = () => {};
/** Un lienzo privado con los conectores reales: por la app sólo se llega desde la galería, con PIN. */
function PrivateCanvas() {
  const [project, setProject] = useState(() => {
    const p = newProject("Privado", "", "private", Date.now());
    return { ...p, threads: p.threads.map((t) => ({ ...t, mode: "agent" })) };
  });
  const owned = { owner: ownerKey, isOwner: () => true, heldBack: async () => new Set(), inTurn: (run) => run() };
  return h(StudioWorkspace, {
    ownerKey,
    project,
    projects: [project],
    ledger: [],
    retired: new Map(),
    update: (change) => setProject(change),
    onImportEvents: async () => [],
    onSubmitPlan: (plan, inputs, context) => submitStudioPlan(plan, inputs, { ...context, ...owned }),
    onAskAgent: (request, inputs, context) => askStudioAgent(request, inputs, { ...context, ...owned }),
    saveNow: async () => "saved",
    onSettle: nothing,
    onPlace: nothing,
    onClose: nothing,
    notice: null,
  });
}

createRoot(document.getElementById("root")).render(h(StrictMode, null, h(params.has("privado") ? PrivateCanvas : Harness)));
