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
  contentType?: string
  filename?: string
  /**
   * The artifact behind the media, when the opener knows it. The viewer then
   * saves through the authenticated content API instead of fetching its
   * display URL, which is a presigned storage URL that expires.
   */
  artifact?: ArtifactFileDownloadTarget & { kg?: string }
}

export interface MediaGalleryItem {
  url: string
  filename: string
  error?: boolean
  retry?: () => void
}

interface MediaViewerContextType {
  mediaUrl: Accessor<string>
  mediaMetadata: Accessor<MediaMetadata>
  setMediaUrl: (url: string, metadata?: MediaMetadata) => void
  mediaGallery: Accessor<MediaGalleryItem[]>
  mediaGalleryIndex: Accessor<number>
  setMediaGallery: (
    id: string,
    items: MediaGalleryItem[],
    index: number
  ) => void
  updateMediaGalleryItem: (
    id: string,
    index: number,
    url: string,
    error?: boolean
  ) => void
  retryMediaGalleryItem: () => void
  moveMediaGallery: (delta: number) => void
}

const MediaViewerContext = createContext<MediaViewerContextType | null>(null)

/** @public - Used by App.tsx context provider */
export function MediaViewerProvider(props: { children: JSX.Element }) {
  const [mediaUrl, setUrl] = createSignal("")
  const [mediaMetadata, setMediaMetadata] = createSignal<MediaMetadata>({})
  const [mediaGallery, setMediaGalleryItems] = createSignal<MediaGalleryItem[]>(
    []
  )
  const [mediaGalleryIndex, setMediaGalleryIndex] = createSignal(0)
  let galleryId = ""
  const setMediaUrl = (url: string, metadata: MediaMetadata = {}) => {
    batch(() => {
      galleryId = ""
      setMediaGalleryItems([])
      setMediaMetadata(metadata)
      setUrl(url)
    })
  }
  const selectGalleryItem = (index: number) => {
    const item = mediaGallery()[index]
    if (!item) return
    batch(() => {
      setMediaGalleryIndex(index)
      setMediaMetadata({ contentType: "image/*", filename: item.filename })
      setUrl(item.url)
    })
  }
  const setMediaGallery = (
    id: string,
    items: MediaGalleryItem[],
    index: number
  ) => {
    galleryId = id
    setMediaGalleryItems(items)
    selectGalleryItem(index)
  }
  const updateMediaGalleryItem = (
    id: string,
    index: number,
    url: string,
    error = false
  ) => {
    if (galleryId !== id) return
    setMediaGalleryItems((items) =>
      items.map((item, position) =>
        position === index ? { ...item, url, error } : item
      )
    )
    if (mediaGalleryIndex() === index) setUrl(url)
  }
  const retryMediaGalleryItem = () => {
    const index = mediaGalleryIndex()
    const item = mediaGallery()[index]
    if (!item?.retry) return
    setMediaGalleryItems((items) =>
      items.map((entry, position) =>
        position === index ? { ...entry, error: false } : entry
      )
    )
    item.retry()
  }
  const moveMediaGallery = (delta: number) => {
    const next = mediaGalleryIndex() + delta
    if (next >= 0 && next < mediaGallery().length) selectGalleryItem(next)
  }
  return (
    <MediaViewerContext.Provider
      value={{
        mediaUrl,
        mediaMetadata,
        setMediaUrl,
        mediaGallery,
        mediaGalleryIndex,
        setMediaGallery,
        updateMediaGalleryItem,
        retryMediaGalleryItem,
        moveMediaGallery,
      }}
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
