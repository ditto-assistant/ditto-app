import { useImageViewer } from "./useImageViewer"
import { ModalId, useModal } from "./useModal"

export function useImageViewerHandler() {
  const { setMediaUrl } = useImageViewer()
  const { createOpenHandler } = useModal()
  const openImageViewer = createOpenHandler(ModalId.imageViewer)

  const handleImageClick = (src: string) => {
    setMediaUrl(src)
    // SolidJS state updates are synchronous - no delay needed
    openImageViewer()
  }

  return { handleImageClick }
}
