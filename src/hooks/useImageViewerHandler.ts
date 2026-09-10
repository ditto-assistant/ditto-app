import { track } from "@/lib/analytics"
import { type MediaMetadata, useImageViewer } from "./useImageViewer"
import { ModalId, useModal } from "./useModal"

export function useImageViewerHandler() {
  const { setMediaUrl } = useImageViewer()
  const { createOpenHandler } = useModal()
  const openImageViewer = createOpenHandler(ModalId.imageViewer)

  const handleImageClick = (src: string, metadata?: MediaMetadata) => {
    setMediaUrl(src, metadata)
    track("media", { action: "view", context: "image" })
    // SolidJS state updates are synchronous - no delay needed
    openImageViewer()
  }

  return { handleImageClick }
}
