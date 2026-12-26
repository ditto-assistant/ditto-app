import {
  Accessor,
  createContext,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"
import type { ArtifactFileDownloadTarget } from "@/hooks/useArtifactFileDownload"
import type { JSX } from "@solidjs/web"

export interface MediaMetadata {
  /** The viewer owns this blob URL and releases it on replacement or close. */
  ownedObjectURL?: boolean
  contentType?: string
  filename?: string
  sizeBytes?: number
  /** Already loaded neighbors; the viewer never fetches a directory. */
  gallery?: readonly ImageViewerItem[]
  /**
   * The artifact behind the media, when the opener knows it. The viewer then
   * saves through the authenticated content API instead of fetching its
   * display URL, which is a presigned storage URL that expires.
   */
  artifact?: ArtifactFileDownloadTarget & {
    kg?: string
    kgId?: string
    /** The chat turn behind a generated image, so a report can name it. */
    sourcePairID?: string
    /** When the file was saved, for the viewer's Information panel. */
    createdAt?: string
    /** Who made it, when the opener can name them. Never a raw id. */
    agentName?: string
  }
  /**
   * Custom download handler for media whose URL cannot be fetched directly by
   * the renderer (e.g., local desktop Discord CDN attachments fetched via IPC).
   */
  onDownload?: () => Promise<void> | void
}

export interface ImageViewerItem extends Omit<MediaMetadata, "gallery"> {
  url: string
  /** Prefer the directory's small preview over the original signed URL. */
  thumbnailURL?: string
  error?: boolean
  retry?: () => void
}
export interface MediaGalleryItem extends ImageViewerItem {
  filename: string
}

interface MediaViewerContextType {
  mediaUrl: Accessor<string>
  mediaMetadata: Accessor<MediaMetadata>
  setMediaUrl: (url: string, metadata?: MediaMetadata) => void
  mediaGallery: Accessor<readonly ImageViewerItem[]>
  returnFocusTo: Accessor<HTMLElement | null>
  setReturnFocusTo: (element: HTMLElement | null) => void
  selectMedia: (item: ImageViewerItem) => void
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
  const [mediaGallery, setMediaGalleryItems] = createSignal<
    readonly ImageViewerItem[]
  >([])
  const [mediaGalleryIndex, setMediaGalleryIndex] = createSignal(0)
  const [returnFocusTo, setReturnFocusTo] = createSignal<HTMLElement | null>(
    null
  )
  let ownedURL: string | undefined
  let galleryId = ""
  const releaseOwnedURL = () => {
    if (ownedURL) URL.revokeObjectURL(ownedURL)
    ownedURL = undefined
  }
  onCleanup(releaseOwnedURL)
  const setMediaUrl = (url: string, metadata: MediaMetadata = {}) => {
    releaseOwnedURL()
    ownedURL = metadata.ownedObjectURL ? url : undefined
    galleryId = ""
    setMediaGalleryItems(metadata.gallery ?? [])
    setMediaGalleryIndex(
      metadata.gallery?.findIndex((item) =>
        metadata.artifact
          ? item.artifact?.id === metadata.artifact.id &&
            item.artifact.agentId === metadata.artifact.agentId
          : item.url === url
      ) ?? 0
    )
    setMediaMetadata(metadata)
    setUrl(url)
  }
  const selectGalleryItem = (index: number, gallery = mediaGallery()) => {
    const item = gallery[index]
    if (!item) return
    setMediaGalleryIndex(index)
    setMediaMetadata({
      contentType: "image/*",
      ...item,
      gallery,
    })
    setUrl(item.url)
  }
  const setMediaGallery = (
    id: string,
    items: MediaGalleryItem[],
    index: number
  ) => {
    releaseOwnedURL()
    galleryId = id
    setMediaGalleryItems(items)
    selectGalleryItem(index, items)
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
  const selectMedia = (item: ImageViewerItem) => {
    const gallery = mediaGallery()
    if (!gallery.includes(item)) return
    setMediaGalleryIndex(gallery.indexOf(item))
    setMediaMetadata({ contentType: "image/*", ...item, gallery })
    setUrl(item.url)
  }
  return (
    <MediaViewerContext
      value={{
        mediaUrl,
        mediaMetadata,
        setMediaUrl,
        mediaGallery,
        returnFocusTo,
        setReturnFocusTo,
        selectMedia,
        mediaGalleryIndex,
        setMediaGallery,
        updateMediaGalleryItem,
        retryMediaGalleryItem,
        moveMediaGallery,
      }}
    >
      {props.children}
    </MediaViewerContext>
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

/** Eager modal lifetime: cleanup also runs when lazy content never mounts. */
export function MediaViewerModalScope(props: { children: JSX.Element }) {
  const { mediaMetadata, setMediaUrl, setReturnFocusTo } = useMediaViewer()
  onCleanup(() => {
    setReturnFocusTo(null)
    if (mediaMetadata().ownedObjectURL) setMediaUrl("")
  })
  return props.children
}
