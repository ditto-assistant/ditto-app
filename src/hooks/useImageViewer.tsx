import {
  Accessor,
  batch,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"
import type { ArtifactFileDownloadTarget } from "@/hooks/useArtifactFileDownload"

export interface MediaMetadata {
  type?: "image" | "pdf" | "audio" | "video" | "markdown" | "csv" | "file"
  contentType?: string
  filename?: string
  /**
   * The artifact behind the media, when the opener knows it. The viewer then
   * saves through the authenticated content API instead of fetching its
   * display URL, which is a presigned storage URL that expires.
   */
  artifact?: ArtifactFileDownloadTarget & { kg?: string }
}

interface MediaViewerContextType {
  mediaUrl: Accessor<string>
  mediaMetadata: Accessor<MediaMetadata>
  setMediaUrl: (url: string, metadata?: MediaMetadata) => void
}

const MediaViewerContext = createContext<MediaViewerContextType | null>(null)

/** @public - Used by App.tsx context provider */
export function MediaViewerProvider(props: { children: JSX.Element }) {
  const [mediaUrl, setUrl] = createSignal("")
  const [mediaMetadata, setMediaMetadata] = createSignal<MediaMetadata>({})
  const setMediaUrl = (url: string, metadata: MediaMetadata = {}) => {
    batch(() => {
      setMediaMetadata(metadata)
      setUrl(url)
    })
  }
  return (
    <MediaViewerContext.Provider
      value={{ mediaUrl, mediaMetadata, setMediaUrl }}
    >
      {props.children}
    </MediaViewerContext.Provider>
  )
}

// Legacy support - keep the old name for backward compatibility
export const ImageViewerProvider = MediaViewerProvider

export function useMediaViewer() {
  const context = useContext(MediaViewerContext)
  if (!context) {
    throw new Error("useMediaViewer must be used within a MediaViewerProvider")
  }
  return context
}

// Legacy support - keep the old name for backward compatibility
export const useImageViewer = useMediaViewer
