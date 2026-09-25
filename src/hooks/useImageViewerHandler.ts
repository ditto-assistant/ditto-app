import { track } from "@/lib/analytics"
import { type MediaMetadata, useImageViewer } from "./useImageViewer"
import { ModalId, useModal } from "./useModal"

export function useImageViewerHandler() {
  const { setMediaUrl, setReturnFocusTo } = useImageViewer()
  const { createOpenHandler } = useModal()
  const openImageViewer = createOpenHandler(ModalId.imageViewer)

  const handleImageClick = (src: string, metadata?: MediaMetadata) => {
    const activeElement = document.activeElement
    const menuTriggerId = activeElement
      ?.closest("[role=menu]")
      ?.getAttribute("aria-labelledby")
    const opener =
      (menuTriggerId && document.getElementById(menuTriggerId)) || activeElement
    setReturnFocusTo(
      opener instanceof HTMLElement && opener !== document.body ? opener : null
    )
    setMediaUrl(src, metadata)
    track("media", { action: "view", context: "image" })
    // SolidJS state updates are synchronous - no delay needed
    openImageViewer()
  }

  return { handleImageClick }
}
