/** Utilidades de archivos del estudio (descargas y lectura de imágenes locales). */

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

export const downloadText = (name: string, text: string, type: string): Promise<void> => downloadFile(new File([text], name, { type }));

/** En la PWA de iOS `<a download>` no guarda bien: allí se usa la hoja de compartir. */
export async function downloadFile(file: File): Promise<void> {
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function measureImage(src: string, signal?: AbortSignal): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Medición cancelada."));
    const img = new Image();
    // Cancelar suelta la carga y con ella la URL: una pieza privada no queda retenida al bloquear.
    const cancel = () => {
      img.onload = img.onerror = null;
      img.src = "";
      reject(new Error("Medición cancelada."));
    };
    const settle = (done: () => void) => {
      signal?.removeEventListener("abort", cancel);
      done();
    };
    img.onload = () => settle(() => resolve({ width: img.naturalWidth, height: img.naturalHeight }));
    img.onerror = () => settle(() => reject(new Error("No se pudo leer la imagen.")));
    signal?.addEventListener("abort", cancel, { once: true });
    img.src = src;
  });
}

export async function readImageFile(file: File): Promise<{ name: string; src: string; width: number; height: number }> {
  if (!IMAGE_ACCEPT.split(",").includes(file.type)) throw new Error(`${file.name}: usa PNG, JPG o WebP.`);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name}: supera los 15 MB.`);
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${file.name}: no se pudo leer.`));
    reader.readAsDataURL(file);
  });
  return { name: file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "Imagen", src, ...(await measureImage(src)) };
}
