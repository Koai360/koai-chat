/** Utilidades de archivos del estudio (descargas y lectura de imágenes locales). */

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

/**
 * En la PWA de iOS `<a download>` no guarda bien: allí se usa la hoja de compartir, UNA sola
 * vez con todos los archivos (cada toque permite una llamada).
 */
export async function downloadTexts(entries: { name: string; text: string }[], type: string): Promise<void> {
  const files = entries.map((e) => new File([e.text], e.name, { type }));
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      return;
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
    }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

export const downloadText = (name: string, text: string, type: string): Promise<void> =>
  downloadTexts([{ name, text }], type);

export function measureImage(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("No se pudo leer la imagen."));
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
