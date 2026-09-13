import {
  Accessor,
  batch,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"

export interface MediaMetadata {
  contentType?: string
  filename?: string
  /**
   * Saves the file through an authenticated path (the artifact content API)
   * instead of the viewer's media URL. Provided by callers that know the
   * artifact; the viewer falls back to fetching its own URL when absent.
   */
  download?: () => Promise<unknown>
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
