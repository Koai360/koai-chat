import { AffectedProjects, type ProjectLookup } from "./AffectedProjects";
import { ConfirmDialog } from "./ConfirmDialog";
import { imagesLabel } from "./imageMeta";
import type { GalleryImage } from "./types";

interface DeleteConfirmModalProps {
  images: GalleryImage[];
  projects: ProjectLookup;
  projectsChanged: boolean;
  onRetryProjects: () => void;
  busy: boolean;
  overViewer: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteConfirmModal({ images, projects, projectsChanged, onRetryProjects, ...props }: DeleteConfirmModalProps) {
  return (
    <ConfirmDialog
      {...props}
      images={images}
      title={`¿Eliminar ${imagesLabel(images.length)}?`}
      confirmLabel="Eliminar"
      busyLabel="Eliminando…"
      danger
      confirmDisabled={!Array.isArray(projects)}
    >
      <p>El borrado es definitivo.</p>
      <AffectedProjects images={images} lookup={projects} changed={projectsChanged} onRetry={onRetryProjects} />
    </ConfirmDialog>
  );
}
