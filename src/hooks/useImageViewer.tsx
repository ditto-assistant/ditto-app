import {
  Accessor,
  createContext,
  createSignal,
  JSX,
  useContext,
} from "solid-js"

interface MediaViewerContextType {
  mediaUrl: Accessor<string>
  setMediaUrl: (url: string) => void
}

const MediaViewerContext = createContext<MediaViewerContextType | null>(null)

/** @public - Used by App.tsx context provider */
export function MediaViewerProvider(props: { children: JSX.Element }) {
  const [mediaUrl, setMediaUrl] = createSignal("")
  return (
    <MediaViewerContext.Provider value={{ mediaUrl, setMediaUrl }}>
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
