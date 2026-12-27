import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Flag,
  Info,
  Pause,
  Play,
  RotateCw,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import { FLAG_ARTIFACT_LINK_REFRESH } from "@/api/features"
import {
  isRefreshableStorageURL,
  refreshStorageURL,
} from "@/api/storageRefresh"
import { toUserFacingError } from "@/lib/errors"
import Modal from "@/components/modals/Modal"
import GeneratedImageReportDialog from "@/components/files/GeneratedImageReportDialog"
import PdfPreview from "@/components/PdfPreview"
import TextAttachmentPreview from "@/components/TextAttachmentPreview"
import { Button } from "@/components/ui/button"
import {
  type ImageViewerItem,
  type MediaMetadata,
  useImageViewer,
} from "@/hooks/useImageViewer"
import { msg, useT } from "@/i18n"
import type { ReportableImage } from "@/hooks/useGeneratedImageReport"
import { isGeneratedImageArtifact } from "@/lib/artifactTypes"
import { useArtifactFileDownload } from "@/hooks/useArtifactFileDownload"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  isExpiredStorageDownloadError,
  saveRemoteFile,
} from "@/lib/artifactFileDownload"
import { fetchPdfPreviewBlob } from "@/lib/pdfPreview"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { formatMediaTime } from "@/lib/time"
import "./ImageViewer.css"
import { ModalId } from "@/hooks/useModal"
import type { JSX } from "@solidjs/web"

type MediaType =
  | "image"
  | "pdf"
  | "audio"
  | "video"
  | "markdown"
  | "csv"
  | "json"
  | "subtitle"

interface MediaViewerProps {
  url: string
  type: MediaType
  filename?: string
  /** The artifact behind the media, when known (see MediaMetadata). */
  artifact?: MediaMetadata["artifact"]
  onDownload?: MediaMetadata["onDownload"]
  contentType?: string
  sizeBytes?: number
  gallery: readonly ImageViewerItem[]
  galleryError: boolean
  onGalleryRetry: () => void
  onSelect: (item: ImageViewerItem) => void
  /** Present only for an image Ditto generated. */
  onReport?: (trigger: HTMLElement) => void
  returnFocusTo: HTMLElement | null
}

export default function ImageViewer() {
  const {
    mediaUrl,
    mediaMetadata,
    setMediaUrl,
    mediaGallery,
    mediaGalleryIndex,
    selectMedia,
    retryMediaGalleryItem,
    returnFocusTo,
    setReturnFocusTo,
  } = useImageViewer()
  onCleanup(() => {
    setReturnFocusTo(null)
    if (mediaMetadata().ownedObjectURL) setMediaUrl("")
  })

  // Determine media type from URL
  const getMediaType = (url: string): MediaType => {
    const mime = mediaMetadata().contentType?.split(";")[0].trim().toLowerCase()
    if (mime === "text/markdown" || mime === "text/x-markdown")
      return "markdown"
    if (
      mime === "application/json" &&
      /[.]json$/i.test(mediaMetadata().filename ?? "")
    )
      return "json"
    if (
      mime === "text/vtt" ||
      mime === "text/srt" ||
      mime === "application/x-subrip"
    )
      return "subtitle"
    if (mime === "text/csv") return "csv"
    if (mime === "application/pdf") return "pdf"
    if (mime?.startsWith("audio/")) return "audio"
    if (mime?.startsWith("video/")) return "video"
    if (mime?.startsWith("image/")) return "image"
    const pathname = url.split(/[?#]/)[0].toLowerCase()
    if (/[.](md|markdown|mdown)$/.test(pathname)) return "markdown"
    if (/[.]json$/.test(pathname)) return "json"
    if (/[.](srt|vtt)$/.test(pathname)) return "subtitle"
    if (/[.]csv$/.test(pathname)) return "csv"
    if (/[.]pdf$/.test(pathname)) return "pdf"
    if (/\.(mp3|wav|ogg|flac|m4a|aac)$/.test(pathname)) return "audio"
    if (/\.(mp4|webm|avi|mov|m4v)$/.test(pathname)) return "video"
    return "image"
  }

  const mediaType = createMemo(() => getMediaType(mediaUrl()))

  const [reporting, setReporting] = createSignal<ReportableImage | null>(null)
  let reportTrigger: HTMLElement | undefined
  const openReport = (trigger: HTMLElement): void => {
    const artifact = mediaMetadata().artifact
    if (!artifact) return
    reportTrigger = trigger
    setReporting({ ...artifact })
  }

  const filename = createMemo(() => {
    if (mediaMetadata().filename) return mediaMetadata().filename
    const baseFilename = mediaUrl().split("/").pop()?.split("?")[0] || "file"
    // Strip timestamp prefix (everything before first underscore for uploaded files)
    const parts = baseFilename.split("_")
    if (parts.length > 1 && /^\d{19}$/.test(parts[0])) {
      // Check if first part is a 19-digit timestamp
      return parts.slice(1).join("_")
    }
    return baseFilename
  })

  return (
    <>
      <MediaViewer
        url={mediaUrl()}
        type={mediaType()}
        filename={filename()}
        artifact={mediaMetadata().artifact}
        onDownload={mediaMetadata().onDownload}
        contentType={mediaMetadata().contentType}
        sizeBytes={mediaMetadata().sizeBytes}
        gallery={mediaGallery()}
        galleryError={!!mediaGallery()[mediaGalleryIndex()]?.error}
        onGalleryRetry={retryMediaGalleryItem}
        onSelect={selectMedia}
        onReport={
          isGeneratedImageArtifact(mediaMetadata().artifact ?? {})
            ? openReport
            : undefined
        }
        returnFocusTo={returnFocusTo()}
      />
      {/* Beside the viewer, not inside it: typing in the report must not reach
          the viewer's zoom and arrow keys. */}
      <Show when={reporting()}>
        {(image) => (
          <GeneratedImageReportDialog
            image={image()}
            onClose={() => setReporting(null)}
            returnFocus={() => reportTrigger}
          />
        )}
      </Show>
    </>
  )
}

const MIME_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/

/**
 * Whether recovered artifact bytes positively declare a type that is not an
 * image (an HTML or JSON error body, a PDF). An undeclared type, generic
 * octet-stream, or a value that is not a MIME type at all says nothing about
 * the bytes, and `<img>` decodes them by signature. Chat attachments were
 * long stored with the memory content kind "image" as their type, which both
 * Chromium and WebKit pass through verbatim as `Blob.type` (DITTO-2388).
 */
export const declaresNonImageType = (blobType: string): boolean => {
  const type = blobType.split(";")[0].trim().toLowerCase()
  return (
    MIME_TYPE.test(type) &&
    !type.startsWith("image/") &&
    type !== "application/octet-stream"
  )
}

function MediaViewer(props: MediaViewerProps) {
  const t = useT()
  const [controlsVisible, setControlsVisible] = createSignal(true)
  const [infoOpen, setInfoOpen] = createSignal(false)
  const [imageStatus, setImageStatus] = createSignal<
    "loading" | "ready" | "error"
  >("loading")
  const [imageURL, setImageURL] = createSignal(props.url)
  const [imageAttempt, setImageAttempt] = createSignal(0)
  const [imageError, setImageError] = createSignal("")
  let imageRequest = 0
  let imageController: AbortController | undefined
  let recoveredImageURL: string | undefined
  let triedAuthenticatedImage = false
  const clearRecoveredImage = (): void => {
    if (recoveredImageURL) URL.revokeObjectURL(recoveredImageURL)
    recoveredImageURL = undefined
  }
  onCleanup(() => {
    imageRequest += 1
    imageController?.abort()
    clearRecoveredImage()
  })
  // Artifact display URLs expire. Fetch the actual image through the same
  // authenticated content endpoint used by Download instead of retrying an
  // expired signed URL forever. The captured identity prevents a slow retry
  // from replacing another gallery item after navigation.
  const retryImage = async (): Promise<void> => {
    const request = ++imageRequest
    imageController?.abort()
    const requestController = new AbortController()
    imageController = requestController
    const artifact = props.artifact
    triedAuthenticatedImage = true
    setImageError("")
    setImageStatus("loading")
    if (!artifact) {
      setImageAttempt((attempt) => attempt + 1)
      return
    }
    if (artifact.kg === undefined || !artifact.agentId) {
      setImageError(t(msg("Wait for the workspace to load, then try again.")))
      setImageStatus("error")
      return
    }
    try {
      const response = await fetchAgentArtifactContent(
        artifact.agentId,
        artifact.id,
        { kg: artifact.kg, download: true, signal: requestController.signal }
      )
      const blob = await response.blob()
      if (request !== imageRequest) return
      if (!blob.size || declaresNonImageType(blob.type)) {
        throw new Error("Artifact content was not a displayable image")
      }
      clearRecoveredImage()
      recoveredImageURL = URL.createObjectURL(blob)
      setImageURL(recoveredImageURL)
      setImageAttempt((attempt) => attempt + 1)
    } catch (error) {
      if (request !== imageRequest || requestController.signal.aborted) return
      setImageError(toUserFacingError(error, t).message)
      setImageStatus("error")
    }
  }
  const handleImageError = (): void => {
    if (props.artifact && !triedAuthenticatedImage) {
      void retryImage()
      return
    }
    setImageError(
      (current) =>
        current ||
        t(msg("The image couldn't be displayed. Try downloading the original."))
    )
    setImageStatus("error")
  }
  const imageReady = (): boolean =>
    imageStatus() === "ready" && !props.galleryError
  let infoButton: HTMLButtonElement | undefined
  const createdLabel = (): string => {
    const at = Date.parse(props.artifact?.createdAt || "")
    if (!at) return ""
    return new Date(at).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    })
  }
  const [manualScale, setScale] = createSignal(1)
  const [fitMode, setFitMode] = createSignal(true)
  const [imageSize, setImageSize] = createSignal({ width: 0, height: 0 })
  const [viewport, setViewport] = createSignal({ width: 0, height: 0 })
  const fitScale = (view = viewport()) => {
    const image = imageSize()
    return image.width && image.height && view.width && view.height
      ? Math.min(1, view.width / image.width, view.height / image.height)
      : 1
  }
  const scale = () => (fitMode() ? fitScale() : manualScale())
  const [position, setPosition] = createSignal({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = createSignal(false)
  const [isPinching, setIsPinching] = createSignal(false)
  const [dragStart, setDragStart] = createSignal({ x: 0, y: 0 })
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)

  // Pinch zoom state (using refs to avoid reactivity overhead during gestures)
  let pinchStartDistance = 0
  let pinchStartScale = 1
  // The point in IMAGE coordinates that was under the pinch center at gesture start
  // This stays fixed as we zoom, making the zoom feel anchored to what you're looking at
  let pinchImagePoint = { x: 0, y: 0 }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let audioRef!: HTMLAudioElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef!: HTMLDivElement
  let zoomOutRef: HTMLButtonElement | undefined
  let zoomInRef: HTMLButtonElement | undefined

  const boundedPosition = (
    next: { x: number; y: number },
    zoom = scale(),
    view = viewport()
  ) => {
    const maxX = Math.max(0, (imageSize().width * zoom - view.width) / 2)
    const maxY = Math.max(0, (imageSize().height * zoom - view.height) / 2)
    return {
      x: Math.max(-maxX, Math.min(maxX, next.x)),
      y: Math.max(-maxY, Math.min(maxY, next.y)),
    }
  }
  onSettled(() => {
    const measure = () => {
      // Leave room for the toolbar without changing the image's base dimensions.
      const view = {
        width: Math.max(1, containerRef.clientWidth - 32),
        height: Math.max(1, containerRef.clientHeight - 96),
      }
      setViewport(view)
      setPosition((current) =>
        boundedPosition(
          current,
          fitMode() ? fitScale(view) : manualScale(),
          view
        )
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(containerRef)
    return () => observer.disconnect()
  })
  createEffect(
    () =>
      [
        props.url,
        props.artifact?.agentId,
        props.artifact?.id,
        props.artifact?.kg,
      ] as const,
    (current, previous) => {
      if (
        previous &&
        current.some((value, index) => value !== previous[index])
      ) {
        imageRequest += 1
        imageController?.abort()
        clearRecoveredImage()
        triedAuthenticatedImage = false
        setImageURL(props.url)
        setImageError("")
        setImageSize({ width: 0, height: 0 })
        setImageStatus("loading")
        setImageAttempt((attempt) => attempt + 1)
      }
      setFitMode(true)
      setPosition({ x: 0, y: 0 })
      setIsDragging(false)
      setIsPinching(false)
      setControlsVisible(true)
    }
  )

  // Audio event handlers
  createEffect(
    () => props.type,
    (type) => {
      const audio = audioRef
      if (!audio || type !== "audio") return

      const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
      const handleLoadedMetadata = () => setDuration(audio.duration)
      const handleEnded = () => setIsPlaying(false)

      audio.addEventListener("timeupdate", handleTimeUpdate)
      audio.addEventListener("loadedmetadata", handleLoadedMetadata)
      audio.addEventListener("ended", handleEnded)

      return () => {
        audio.removeEventListener("timeupdate", handleTimeUpdate)
        audio.removeEventListener("loadedmetadata", handleLoadedMetadata)
        audio.removeEventListener("ended", handleEnded)
      }
    }
  )

  const linkRefreshEnabled = useCachedFeature(FLAG_ARTIFACT_LINK_REFRESH)
  const loadPdfFallback = createMemo<
    ((signal: AbortSignal) => Promise<Blob>) | undefined
  >(() => {
    if (!linkRefreshEnabled() || props.type !== "pdf") return undefined
    const artifact = props.artifact
    if (artifact && artifact.kg !== undefined) {
      const agentId = artifact.agentId || "main"
      const artifactId = artifact.id
      const kg = artifact.kg
      return async (signal: AbortSignal): Promise<Blob> => {
        const response = await fetchAgentArtifactContent(agentId, artifactId, {
          kg,
          signal,
        })
        return response.blob()
      }
    }
    const sourceURL = props.url
    if (!isRefreshableStorageURL(sourceURL)) return undefined
    return async (signal: AbortSignal): Promise<Blob> => {
      const refreshed = await refreshStorageURL(sourceURL, { signal })
      return fetchPdfPreviewBlob(refreshed.url, signal)
    }
  })

  const fileDownload = useArtifactFileDownload({
    entry: "media_viewer",
    kg: () => props.artifact?.kg,
  })
  const [savingMedia, setSavingMedia] = createSignal(false)
  const downloading = () =>
    savingMedia() ||
    (props.artifact ? fileDownload.downloading(props.artifact.id) : false)
  // Save the bytes instead of opening the media URL in a new tab: a presigned
  // storage URL renders inline (or 403s once it expires) rather than
  // downloading, which is what this button promises (#2703).
  const handleDownload = async () => {
    if (downloading()) return
    triggerHaptic(HapticPattern.Medium)
    if (props.artifact) {
      await fileDownload.download(props.artifact, { kg: props.artifact.kg })
      return
    }
    // URL-only media (chat images, screenshots, unmaterialized PDFs): read the
    // URL the viewer itself renders from and save it, or delegate to a custom
    // handler. Behind artifact_link_refresh, retry once with a fresh storage
    // URL when an expired signature fails.
    setSavingMedia(true)
    try {
      if (props.onDownload) {
        await props.onDownload()
      } else {
        const sourceURL = props.url
        const filename = props.filename || "file"
        try {
          await saveRemoteFile(sourceURL, filename)
        } catch (primaryError) {
          if (
            !linkRefreshEnabled() ||
            !isRefreshableStorageURL(sourceURL) ||
            !isExpiredStorageDownloadError(primaryError)
          ) {
            throw primaryError
          }
          const refreshed = await refreshStorageURL(sourceURL)
          await saveRemoteFile(refreshed.url, filename)
        }
      }
    } catch (error) {
      console.error("Failed to save media:", error)
      toast.error(t(msg("Failed to download file")))
    } finally {
      setSavingMedia(false)
    }
  }

  const toggleControls = (e: MouseEvent) => {
    if (isDragging() || isPinching()) return // Don't toggle controls if we're dragging or pinching

    // Check if click was on a control button
    const target = e.target as HTMLElement
    if (
      target.closest(".media-viewer-controls") ||
      target.closest(".media-control-button")
    ) {
      return // Don't toggle if clicking on controls
    }

    e.stopPropagation()
    triggerHaptic(HapticPattern.Light)
    setControlsVisible((prev) => !prev)
  }

  // Audio controls
  const handlePlayPause = () => {
    const audio = audioRef
    if (!audio) return

    if (isPlaying()) {
      audio.pause()
    } else {
      audio.play()
    }
    setIsPlaying(!isPlaying())
  }

  const handleSeek = (
    e: Event & { currentTarget: HTMLInputElement; target: HTMLInputElement }
  ) => {
    const audio = audioRef
    if (!audio) return

    const newTime = (parseFloat(e.currentTarget.value) / 100) * duration()
    audio.currentTime = newTime
    setCurrentTime(newTime)
  }

  // Download button for the header
  const HeaderDownloadButton = (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => void handleDownload()}
      disabled={downloading()}
      class="text-muted-foreground hover:text-foreground"
      aria-label={t(msg("Download file"))}
    >
      <Download size={18} />
    </Button>
  )

  const handleZoomIn = () => {
    if (!imageReady()) return
    triggerHaptic(HapticPattern.Light)
    zoomTo(scale() * 1.5)
  }

  const handleZoomOut = () => {
    if (!imageReady()) return
    triggerHaptic(HapticPattern.Light)
    zoomTo(scale() / 1.5)
  }

  const handleReset = () => {
    if (!imageReady()) return
    triggerHaptic(HapticPattern.Medium)
    setFitMode(true)
    setPosition({ x: 0, y: 0 })
  }

  const zoomTo = (requested: number) => {
    if (!imageReady()) return
    const next = Math.min(4, Math.max(fitScale(), requested))
    // Keep keyboard focus inside the modal if the active zoom button hits its
    // bound and becomes disabled (otherwise browsers drop focus to BODY and
    // Escape can miss the lightbox).
    if (next <= fitScale() && document.activeElement === zoomOutRef) {
      zoomInRef?.focus({ preventScroll: true })
    } else if (next >= 4 && document.activeElement === zoomInRef) {
      zoomOutRef?.focus({ preventScroll: true })
    }
    setScale(next)
    setFitMode(next <= fitScale())
    setPosition((current) => boundedPosition(current, next))
  }
  createEffect(
    () => [imageReady(), scale() <= fitScale(), scale() >= 4] as const,
    ([ready, atMin, atMax]) => {
      if (!ready) return
      if (atMin && document.activeElement === zoomOutRef) {
        zoomInRef?.focus({ preventScroll: true })
      } else if (atMax && document.activeElement === zoomInRef) {
        zoomOutRef?.focus({ preventScroll: true })
      }
    }
  )
  const handleActualSize = () => {
    if (!imageReady()) return
    setScale(1)
    setFitMode(false)
    setPosition({ x: 0, y: 0 })
  }

  // Pinch zoom handling
  const handleWheel = (e: WheelEvent) => {
    // Only handle pinch zoom (ctrl + wheel) to be desktop-friendly
    if (e.ctrlKey) {
      e.preventDefault()
      const delta = e.deltaY * -0.01
      zoomTo(scale() + delta)
    }
  }

  // Unified touch event handling for pinch zoom
  createEffect(
    () => props.type,
    (type) => {
      const container = containerRef
      if (!container || type !== "image") return

      const getDistance = (t1: Touch, t2: Touch) =>
        Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY)

      const getCenter = (t1: Touch, t2: Touch) => ({
        x: (t1.clientX + t2.clientX) / 2,
        y: (t1.clientY + t2.clientY) / 2,
      })

      const handleTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          e.preventDefault()
          setIsPinching(true)
          setIsDragging(false)

          pinchStartDistance = getDistance(e.touches[0], e.touches[1])
          pinchStartScale = scale()

          // Calculate pinch center in screen coords relative to container center
          const containerRect = container.getBoundingClientRect()
          const center = getCenter(e.touches[0], e.touches[1])
          const pinchScreenX =
            center.x - containerRect.left - containerRect.width / 2
          const pinchScreenY =
            center.y - containerRect.top - containerRect.height / 2

          // Convert to IMAGE coordinates - this is the point in the image under the pinch
          // This accounts for current pan position, so zoom feels anchored to content
          const currentPos = position()
          pinchImagePoint = {
            x: (pinchScreenX - currentPos.x) / pinchStartScale,
            y: (pinchScreenY - currentPos.y) / pinchStartScale,
          }
        }
      }

      const handleTouchMove = (e: TouchEvent) => {
        if (!isPinching() || e.touches.length !== 2) return
        e.preventDefault()

        // Get current pinch center in screen coords
        const containerRect = container.getBoundingClientRect()
        const currentCenter = getCenter(e.touches[0], e.touches[1])
        const pinchScreenX =
          currentCenter.x - containerRect.left - containerRect.width / 2
        const pinchScreenY =
          currentCenter.y - containerRect.top - containerRect.height / 2

        // Calculate new scale
        const currentDistance = getDistance(e.touches[0], e.touches[1])
        const scaleRatio = currentDistance / pinchStartDistance
        const newScale = Math.min(
          Math.max(pinchStartScale * scaleRatio, fitScale()),
          4
        )

        // Calculate position so the same IMAGE point stays under the current pinch center
        // This makes zoom feel anchored to what you're looking at, even after panning
        const newPosition = {
          x: pinchScreenX - pinchImagePoint.x * newScale,
          y: pinchScreenY - pinchImagePoint.y * newScale,
        }

        // If zooming back to 1x, reset position
        if (newScale <= fitScale()) {
          setPosition({ x: 0, y: 0 })
        } else {
          setPosition(boundedPosition(newPosition, newScale))
        }

        setScale(newScale)
        setFitMode(newScale <= fitScale())
      }

      const handleTouchEnd = (e: TouchEvent) => {
        if (e.touches.length < 2) {
          setIsPinching(false)
        }
      }

      container.addEventListener("touchstart", handleTouchStart, {
        passive: false,
      })
      container.addEventListener("touchmove", handleTouchMove, {
        passive: false,
      })
      container.addEventListener("touchend", handleTouchEnd)
      container.addEventListener("touchcancel", handleTouchEnd)

      return () => {
        container.removeEventListener("touchstart", handleTouchStart)
        container.removeEventListener("touchmove", handleTouchMove)
        container.removeEventListener("touchend", handleTouchEnd)
        container.removeEventListener("touchcancel", handleTouchEnd)
      }
    }
  )

  // Dragging functionality
  const handleMouseDown = (e: MouseEvent) => {
    if (
      e.button === 0 &&
      scale() > fitScale() &&
      !(e.target as Element).closest("button")
    ) {
      e.preventDefault()
      setIsDragging(true)
      setDragStart({ x: e.clientX - position().x, y: e.clientY - position().y })
    }
  }

  const handleTouchStartDrag = (e: TouchEvent) => {
    // Only start drag if single finger and not pinching and zoomed in
    if (
      scale() > fitScale() &&
      e.touches.length === 1 &&
      !isPinching() &&
      !(e.target as Element).closest("button")
    ) {
      setIsDragging(true)
      setDragStart({
        x: e.touches[0].clientX - position().x,
        y: e.touches[0].clientY - position().y,
      })
    }
  }

  const handleMouseMove = (e: MouseEvent) => {
    if (isDragging()) {
      const newPosition = {
        x: e.clientX - dragStart().x,
        y: e.clientY - dragStart().y,
      }
      setPosition(boundedPosition(newPosition))
    }
  }

  const handleTouchMoveDrag = (e: TouchEvent) => {
    // Only drag if single finger and not pinching
    if (isDragging() && e.touches.length === 1 && !isPinching()) {
      e.preventDefault()
      const newPosition = {
        x: e.touches[0].clientX - dragStart().x,
        y: e.touches[0].clientY - dragStart().y,
      }
      setPosition(boundedPosition(newPosition))
    }
  }

  const handleDragEnd = () => {
    setIsDragging(false)
  }

  // Double-click to reset zoom (ignore rapid clicks/taps on toolbar or nav buttons)
  const handleDoubleClick = (e: MouseEvent) => {
    if (
      e.target instanceof Element &&
      e.target.closest("button, .media-viewer-controls, .image-viewer-nav")
    ) {
      return
    }
    if (!fitMode()) {
      handleReset()
    } else {
      handleActualSize()
    }
  }

  const galleryIndex = createMemo(() =>
    props.gallery.findIndex((item) =>
      props.artifact
        ? item.artifact?.id === props.artifact.id &&
          item.artifact.agentId === props.artifact.agentId
        : item.url === props.url
    )
  )
  const hasGallery = () => props.gallery.length > 1 && galleryIndex() >= 0
  const selectNeighbor = (direction: number) => {
    const item = props.gallery[galleryIndex() + direction]
    if (hasGallery() && item) props.onSelect(item)
  }
  const closeInfo = () => {
    setInfoOpen(false)
    infoButton?.focus()
  }
  // Intercept Escape in the capture phase while the Information panel is open
  // so it closes only the panel even when focus is in the modal header outside
  // .image-viewer-shell (and never leaks to an underlying fullscreen preview).
  createEffect(infoOpen, (open) => {
    if (!open) return
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      closeInfo()
    }
    window.addEventListener("keydown", onEscapeCapture, true)
    return () => window.removeEventListener("keydown", onEscapeCapture, true)
  })
  const handleImageKeyDown: JSX.EventHandler<HTMLElement, KeyboardEvent> = (
    event
  ) => {
    if (
      props.type !== "image" ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return
    if (event.key === "Escape" && infoOpen()) {
      event.preventDefault()
      closeInfo()
      return
    }
    const actions: Record<string, () => void> = {
      "+": handleZoomIn,
      "=": handleZoomIn,
      "-": handleZoomOut,
      "0": handleReset,
      "1": handleActualSize,
      ArrowLeft: () => selectNeighbor(-1),
      ArrowRight: () => selectNeighbor(1),
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    setControlsVisible(true)
    action()
  }
  const imageHeader = (titleId: string, onClose: () => void) =>
    props.type === "image" ? (
      <header class="image-viewer-header" onKeyDown={handleImageKeyDown}>
        <button
          type="button"
          class="image-viewer-icon"
          aria-label={t(msg("Close image viewer"))}
          onClick={onClose}
        >
          <ArrowLeft size={22} />
        </button>
        <div class="image-viewer-heading">
          <h2 id={titleId} title={props.filename}>
            {props.filename || t(msg("Image"))}
          </h2>
          <Show when={hasGallery()}>
            <span class="image-viewer-count media-gallery-count">
              {galleryIndex() + 1} / {props.gallery.length}
            </span>
          </Show>
        </div>
        <button
          type="button"
          class="image-viewer-icon"
          aria-label={t(msg("Download file"))}
          disabled={downloading()}
          onClick={() => void handleDownload()}
        >
          <Download size={20} />
        </button>
        <Show when={props.onReport}>
          {(report) => (
            <button
              type="button"
              class="image-viewer-icon"
              aria-label={t(msg("Report image"))}
              aria-haspopup="dialog"
              onClick={(event) => report()(event.currentTarget)}
            >
              <Flag size={20} aria-hidden="true" />
            </button>
          )}
        </Show>
        <button
          ref={(element) => {
            infoButton = element
          }}
          type="button"
          class="image-viewer-icon"
          aria-label={t(msg("Image information"))}
          aria-expanded={infoOpen() ? "true" : "false"}
          aria-controls="image-viewer-information"
          onClick={() => setInfoOpen((open) => !open)}
        >
          <Info size={20} />
        </button>
      </header>
    ) : undefined

  const renderMediaContent = () => {
    switch (props.type) {
      case "markdown":
      case "json":
      case "subtitle":
      case "csv":
        return <TextAttachmentPreview url={props.url} kind={props.type} />
      case "pdf":
        return (
          <PdfPreview
            url={props.url}
            filename={props.filename ?? "PDF"}
            loadFallback={loadPdfFallback()}
            onDownload={() => void handleDownload()}
            downloading={downloading()}
            preferDownloadRecovery={
              linkRefreshEnabled() &&
              Boolean(props.artifact && props.artifact.kg !== undefined)
            }
            class="media-viewer-content pdf-viewer"
          />
        )

      case "audio":
        return (
          <div class="audio-player-container">
            <audio
              ref={audioRef}
              src={props.url}
              preload="metadata"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
            />
            <div class="audio-player-controls">
              <button
                class="media-control-button play-pause"
                onClick={() => {
                  triggerHaptic(HapticPattern.Light)
                  handlePlayPause()
                }}
                title={isPlaying() ? t(msg("Pause")) : t(msg("Play"))}
                aria-label={isPlaying() ? t(msg("Pause")) : t(msg("Play"))}
              >
                <Show when={isPlaying()} fallback={<Play size={24} />}>
                  <Pause size={24} />
                </Show>
              </button>

              <div class="audio-progress-container">
                <span class="audio-time">{formatMediaTime(currentTime())}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={duration() ? (currentTime() / duration()) * 100 : 0}
                  onInput={handleSeek}
                  class="audio-progress"
                  aria-label={t(msg("Audio progress"))}
                />
                <span class="audio-time">{formatMediaTime(duration())}</span>
              </div>

              <div class="audio-info">
                <Volume2 size={16} />
                <span>{props.filename}</span>
              </div>
            </div>
          </div>
        )

      case "video":
        return (
          <video
            src={props.url}
            controls
            class="media-viewer-content video-player"
            preload="metadata"
          />
        )

      default: // image
        return (
          <Show when={imageAttempt() + 1} keyed>
            {(attempt) => (
              <img
                src={imageURL()}
                alt={props.filename || t(msg("Media preview"))}
                draggable={false}
                onLoad={(event) => {
                  if (attempt !== imageAttempt() + 1) return
                  setImageSize({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                  setImageStatus("ready")
                }}
                onError={() => {
                  if (attempt !== imageAttempt() + 1) return
                  handleImageError()
                }}
                class="media-viewer-content image-viewer-img"
                style={{
                  width: imageSize().width
                    ? `${imageSize().width}px`
                    : undefined,
                  height: imageSize().height
                    ? `${imageSize().height}px`
                    : undefined,
                  transform: `translate(-50%, -50%) translate(${position().x}px, ${position().y}px) scale(${scale()})`,
                  visibility: imageStatus() === "ready" ? "visible" : "hidden",
                }}
              />
            )}
          </Show>
        )
    }
  }

  const canZoom = () => props.type === "image"
  const showZoomControls = () => canZoom() && controlsVisible() && !infoOpen()

  return (
    <Modal
      id={ModalId.imageViewer}
      title={
        props.filename ||
        t(msg("{{type}} Preview"), {
          type: props.type.charAt(0).toUpperCase() + props.type.slice(1),
        })
      }
      headerRightContent={HeaderDownloadButton}
      headerOverride={imageHeader}
      returnFocusTo={props.returnFocusTo}
    >
      <div
        class={canZoom() ? "image-viewer-shell" : "media-viewer-shell"}
        onKeyDown={handleImageKeyDown}
      >
        <div
          class={`media-viewer-container ${props.type} ${scale() > fitScale() ? "is-zoomed" : ""}`}
          ref={containerRef}
          // This viewer owns its own pinch (magnify the media). Without the
          // opt-out, pinching a photo would also resize every label in the app.
          data-native-pinch=""
          tabindex={canZoom() ? 0 : undefined}
          aria-label={canZoom() ? t(msg("Image canvas")) : undefined}
          onFocusIn={() => setControlsVisible(true)}
          onWheel={canZoom() ? handleWheel : undefined}
          onMouseDown={canZoom() ? handleMouseDown : undefined}
          onMouseMove={canZoom() ? handleMouseMove : undefined}
          onMouseUp={canZoom() ? handleDragEnd : undefined}
          onMouseLeave={canZoom() ? handleDragEnd : undefined}
          onTouchStart={canZoom() ? handleTouchStartDrag : undefined}
          onTouchMove={canZoom() ? handleTouchMoveDrag : undefined}
          onTouchEnd={canZoom() ? handleDragEnd : undefined}
          onClick={canZoom() ? toggleControls : undefined}
          onDblClick={canZoom() ? handleDoubleClick : undefined}
          style={{
            cursor: canZoom()
              ? isDragging()
                ? "grabbing"
                : scale() > fitScale()
                  ? "grab"
                  : "default"
              : "default",
          }}
        >
          {renderMediaContent()}

          <Show
            when={
              canZoom() && (imageStatus() !== "ready" || props.galleryError)
            }
          >
            <div
              class="image-viewer-status"
              role={
                imageStatus() === "error" || props.galleryError
                  ? "alert"
                  : "status"
              }
            >
              <Show
                when={props.galleryError}
                fallback={
                  <Show
                    when={imageStatus() === "error"}
                    fallback={<span>{t(msg("Loading image…"))}</span>}
                  >
                    <strong>{t(msg("Image couldn’t be loaded"))}</strong>
                    <span>
                      {imageError() ||
                        t(msg("Check your connection and try again."))}
                    </span>
                    <button
                      type="button"
                      class="image-viewer-recovery is-primary"
                      onClick={(event) => {
                        event.stopPropagation()
                        void retryImage()
                        containerRef?.focus()
                      }}
                    >
                      <RotateCw size={16} aria-hidden="true" />
                      {t(msg("Try again"))}
                    </button>
                    <button
                      type="button"
                      class="image-viewer-recovery"
                      disabled={downloading()}
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleDownload()
                      }}
                    >
                      {t(msg("Download original"))}
                    </button>
                  </Show>
                }
              >
                <button
                  type="button"
                  class="image-viewer-recovery"
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onGalleryRetry()
                  }}
                >
                  {t(msg("Attachment unavailable · Try again"))}
                </button>
              </Show>
            </div>
          </Show>
          <Show when={canZoom() && hasGallery()}>
            <button
              type="button"
              class="image-viewer-icon image-viewer-previous"
              aria-label={t(msg("Previous image"))}
              disabled={galleryIndex() === 0}
              onClick={(event) => {
                event.stopPropagation()
                selectNeighbor(-1)
              }}
            >
              <ChevronLeft size={24} />
            </button>
            <button
              type="button"
              class="image-viewer-icon image-viewer-next"
              aria-label={t(msg("Next image"))}
              disabled={galleryIndex() === props.gallery.length - 1}
              onClick={(event) => {
                event.stopPropagation()
                selectNeighbor(1)
              }}
            >
              <ChevronRight size={24} />
            </button>
          </Show>

          <Show when={showZoomControls()}>
            <div
              class="media-viewer-controls"
              role="group"
              aria-label={t(msg("Image zoom"))}
            >
              <button
                ref={(element) => {
                  zoomOutRef = element
                }}
                type="button"
                class="media-control-button zoom-out"
                disabled={
                  !imageReady() || !imageSize().width || scale() <= fitScale()
                }
                onClick={(e) => {
                  e.stopPropagation()
                  handleZoomOut()
                }}
                title={t(msg("Zoom Out"))}
                aria-label={t(msg("Zoom out"))}
              >
                <ZoomOut size={18} />
              </button>
              <output
                class="media-zoom-level"
                aria-label={t(msg("Zoom level"))}
              >
                {imageReady() ? `${Math.round(scale() * 100)}%` : "—"}
              </output>
              <button
                ref={(element) => {
                  zoomInRef = element
                }}
                type="button"
                class="media-control-button zoom-in"
                disabled={!imageReady() || !imageSize().width || scale() >= 4}
                onClick={(e) => {
                  e.stopPropagation()
                  handleZoomIn()
                }}
                title={t(msg("Zoom In"))}
                aria-label={t(msg("Zoom in"))}
              >
                <ZoomIn size={18} />
              </button>
              <span class="image-viewer-control-divider" aria-hidden="true" />
              <button
                type="button"
                class="media-control-button media-view-mode"
                aria-pressed={imageReady() && fitMode() ? "true" : "false"}
                disabled={!imageReady()}
                onClick={(e) => {
                  e.stopPropagation()
                  handleReset()
                }}
                title={t(msg("Fit image (0)"))}
                aria-label={t(msg("Fit image"))}
              >
                {t(msg("Fit"))}
              </button>
              <button
                type="button"
                class="media-control-button media-view-mode"
                aria-pressed={
                  imageReady() && !fitMode() && scale() === 1 ? "true" : "false"
                }
                disabled={!imageReady()}
                title={t(msg("Actual size (1)"))}
                aria-label={t(msg("Actual size"))}
                onClick={(event) => {
                  event.stopPropagation()
                  handleActualSize()
                }}
              >
                100%
              </button>
            </div>
          </Show>
        </div>
        <Show when={canZoom() && hasGallery()}>
          <nav
            class="image-viewer-filmstrip"
            aria-label={t(msg("Images in this collection"))}
          >
            <For each={props.gallery}>
              {(item, index) => (
                <button
                  type="button"
                  class="image-viewer-thumbnail"
                  aria-label={
                    item.filename ||
                    t(msg("Image {{number}}"), { number: index() + 1 })
                  }
                  aria-current={galleryIndex() === index() ? "true" : undefined}
                  onClick={() => props.onSelect(item)}
                >
                  <img
                    src={item.thumbnailURL || item.url}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                </button>
              )}
            </For>
          </nav>
        </Show>
        <Show when={canZoom() && infoOpen()}>
          <aside
            class="image-viewer-info"
            id="image-viewer-information"
            aria-label={t(msg("Image information"))}
          >
            <div class="image-viewer-info-heading">
              <h3>{t(msg("Information"))}</h3>
              <button
                type="button"
                class="image-viewer-icon"
                aria-label={t(msg("Close information"))}
                onClick={closeInfo}
              >
                <X size={20} />
              </button>
            </div>
            <dl>
              <div>
                <dt>{t(msg("File name"))}</dt>
                <dd>{props.filename || t(msg("Image"))}</dd>
              </div>
              <Show when={props.artifact?.agentName}>
                <div>
                  <dt>{t(msg("Agent"))}</dt>
                  <dd>{props.artifact?.agentName}</dd>
                </div>
              </Show>
              <Show when={createdLabel()}>
                <div>
                  <dt>{t(msg("Created"))}</dt>
                  <dd>{createdLabel()}</dd>
                </div>
              </Show>
              <Show when={props.contentType}>
                <div>
                  <dt>{t(msg("Type"))}</dt>
                  <dd>{props.contentType?.split(";")[0]}</dd>
                </div>
              </Show>
              <Show when={imageSize().width}>
                <div>
                  <dt>{t(msg("Dimensions"))}</dt>
                  <dd>
                    {imageSize().width.toLocaleString()} ×{" "}
                    {imageSize().height.toLocaleString()} px
                  </dd>
                </div>
              </Show>
              <Show when={(props.sizeBytes ?? 0) > 0}>
                <div>
                  <dt>{t(msg("Size"))}</dt>
                  <dd>
                    {props.sizeBytes?.toLocaleString()} {t(msg("bytes"))}
                  </dd>
                </div>
              </Show>
            </dl>
          </aside>
        </Show>
      </div>
    </Modal>
  )
}
