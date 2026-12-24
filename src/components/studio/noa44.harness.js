import { createElement as h, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { ImageStudioPage } from "../pages/ImageStudioPage.tsx";
import "../../styles/globals.css";

const ownerKey = new URLSearchParams(location.search).get("o") ?? "harness";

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

createRoot(document.getElementById("root")).render(h(StrictMode, null, h(Harness)));
