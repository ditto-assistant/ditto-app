import { useNavigate, useSearchParams } from "@solidjs/router"
import { createEffect } from "solid-js"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { filesMemoryView, filesRouteState } from "@/hooks/useHomeScreen"
import { useImageViewer } from "@/hooks/useImageViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { LIBRARY_IMAGE_PARAM } from "@/lib/libraryImageRoute"

/**
 * Keeps the image open over the Library in the address (DITTO-3186): Back
 * closes the viewer and stays in the Library, and a reload or link opens the
 * same image.
 */
export function LibraryImageRoute() {
  const directory = useFilesDirectory()
  const surfaces = useSurfaceCoordinator()
  const viewer = useImageViewer()
  const modal = useModal()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const closeViewer = modal.createCloseHandler(ModalId.imageViewer)

  const inLibrary = () =>
    surfaces.surface() === "files" &&
    filesMemoryView() === "closed" &&
    !filesRouteState().artifactId
  const shown = () =>
    modal.getModalState(ModalId.imageViewer)
      ? viewer.mediaMetadata().artifact?.id
      : undefined
  const linked = () => {
    const value = params[LIBRARY_IMAGE_PARAM]
    return Array.isArray(value) ? value[0] : value
  }

  /** The image whose history entry was added here, so closing can remove it. */
  let added: string | undefined
  /** A closed image whose address has not changed yet; do not open it again. */
  let closing: string | undefined

  createEffect(
    () => {
      const library = inLibrary()
      const link = linked()
      const open = shown()
      return {
        library,
        link,
        open,
        // Only read the listing while a link waits for its image.
        file:
          library && link && !open
            ? directory.artifacts().find((artifact) => artifact.id === link)
            : undefined,
        waiting: library && link && !open ? directory.categoryPending() : false,
      }
    },
    ({ library, link, open, file, waiting }, previous) => {
      if (link !== closing) closing = undefined
      if (!library) {
        // Back can leave the Library altogether; its viewer goes with it.
        if (previous?.library && previous.link && open === previous.link)
          closeViewer()
        added = undefined
        return
      }
      if (open) {
        if (open === link) return
        if (!link && previous?.link && previous.open === open) {
          added = undefined
          closeViewer()
          return
        }
        // The first image adds an entry; paging to the next one keeps it.
        setParams({ [LIBRARY_IMAGE_PARAM]: open }, { replace: !!link })
        if (!link || added) added = open
        return
      }
      if (!link || link === closing) return
      if (previous?.open === link) {
        closing = link
        if (added === link) navigate(-1)
        else setParams({ [LIBRARY_IMAGE_PARAM]: undefined }, { replace: true })
        added = undefined
        return
      }
      if (file) directory.openArtifact(file)
      else if (!waiting) {
        // Not on the loaded pages: the file preview fetches it by id.
        closing = link
        setParams(
          { [LIBRARY_IMAGE_PARAM]: undefined, artifact: link },
          { replace: true }
        )
      }
    }
  )
  return null
}
