import type { ChatImage } from "@/types/api";

/**
 * Imagen de galería. El backend manda `meta` además de los campos de ChatImage;
 * peso, costo y proyectos se muestran solo cuando vienen.
 */
export type GalleryImage = ChatImage & {
  meta?: Record<string, unknown> | null;
  cost_usd?: number | null;
  size_bytes?: number | null;
  projects?: Array<string | { name?: string }> | null;
};

/** `designs`: piezas que ya se usan en un lienzo; `chat`: las que siguen solo en la conversación. */
export type GalleryFilter = "all" | "favorites" | "designs" | "chat";
export type GallerySort = "recent" | "name" | "oldest" | "rating";

/** Puntos de enganche para integrar la bóveda privada y el lienzo. */
export interface GalleryIntegrationProps {
  /** Id del usuario: la cuenta cuyos lienzos se avisan y se limpian. */
  ownerKey: string;
  onBack: () => void;
  /** Lleva imágenes del dispositivo a un lienzo nuevo. Sin esto no se ofrece «Importar». */
  onImport?: (files: File[]) => void;
  /** Abre la imagen en el lienzo. Sin esto el botón queda deshabilitado. */
  onOpenInStudio?: (image: GalleryImage) => void;
  /** Reemplaza el traslado por defecto (hideImage + PIN). Devuelve los ids que sí se movieron. */
  onMoveToPrivate?: (images: GalleryImage[]) => Promise<string[]>;
  onMoveToGeneral?: (images: GalleryImage[]) => Promise<string[]>;
}
