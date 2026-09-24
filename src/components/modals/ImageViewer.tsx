import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  ZoomIn,
  ZoomOut,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import Modal from "@/components/modals/Modal"
import PdfPreview from "@/components/PdfPreview"
import TextAttachmentPreview from "@/components/TextAttachmentPreview"
import { Button } from "@/components/ui/button"
import { type MediaMetadata, useImageViewer } from "@/hooks/useImageViewer"
import { msg, useT } from "@/i18n"
import { useArtifactFileDownload } from "@/hooks/useArtifactFileDownload"
import { saveRemoteFile } from "@/lib/artifactFileDownload"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { formatMediaTime } from "@/lib/time"
import "./ImageViewer.css"
import { ModalId } from "@/hooks/useModal"

type MediaType = "image" | "pdf" | "audio" | "video" | "markdown" | "csv"

interface MediaViewerProps {
  url: string
  type: MediaType
  filename?: string
  /** The artifact behind the media, when known (see MediaMetadata). */
  artifact?: MediaMetadata["artifact"]
  galleryCount: number
  galleryIndex: number
  galleryError: boolean
  onGalleryMove: (delta: number) => void
  onGalleryRetry: () => void
}

export default function ImageViewer() {
  const viewer = useImageViewer()
  const { mediaUrl, mediaMetadata } = viewer

  // Determine media type from URL
  const getMediaType = (url: string): MediaType => {
    const mime = mediaMetadata().contentType
    if (mime === "text/markdown" || mime === "text/x-markdown")
      return "markdown"
    if (mime === "text/csv") return "csv"
    if (mime === "application/pdf") return "pdf"
    const pathname = url.split(/[?#]/)[0].toLowerCase()
    if (/[.](md|markdown|mdown)$/.test(pathname)) return "markdown"
    if (/[.]csv$/.test(pathname)) return "csv"
    if (url.toLowerCase().includes(".pdf")) return "pdf"
    if (url.toLowerCase().match(/\.(mp3|wav|ogg|flac|m4a)$/)) return "audio"
    if (url.toLowerCase().match(/\.(mp4|webm|avi)$/)) return "video"
    return "image"
  }

  const mediaType = createMemo(() => getMediaType(mediaUrl()))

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
    <MediaViewer
      url={mediaUrl()}
      type={mediaType()}
      filename={filename()}
      artifact={mediaMetadata().artifact}
      galleryCount={viewer.mediaGallery().length}
      galleryIndex={viewer.mediaGalleryIndex()}
      galleryError={!!viewer.mediaGallery()[viewer.mediaGalleryIndex()]?.error}
      onGalleryMove={viewer.moveMediaGallery}
      onGalleryRetry={viewer.retryMediaGalleryItem}
    />
  )
}

function MediaViewer(props: MediaViewerProps) {
  const t = useT()
  const [controlsVisible, setControlsVisible] = createSignal(true)
  const [scale, setScale] = createSignal(1)
  const [position, setPosition] = createSignal({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = createSignal(false)
  const [isPinching, setIsPinching] = createSignal(false)
  const [dragStart, setDragStart] = createSignal({ x: 0, y: 0 })
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)

  createEffect(() => {
    if (props.galleryCount < 2) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.key !== "ArrowLeft" && event.key !== "ArrowRight") ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.defaultPrevented
      )
        return
      event.preventDefault()
      props.onGalleryMove(event.key === "ArrowLeft" ? -1 : 1)
    }
    document.addEventListener("keydown", onKeyDown)
    onCleanup(() => document.removeEventListener("keydown", onKeyDown))
  })

  // Pinch zoom state (using refs to avoid reactivity overhead during gestures)
  let pinchStartDistance = 0
  let pinchStartScale = 1
  // The point in IMAGE coordinates that was under the pinch center at gesture start
  // This stays fixed as we zoom, making the zoom feel anchored to what you're looking at
  let pinchImagePoint = { x: 0, y: 0 }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let imageRef!: HTMLImageElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let audioRef!: HTMLAudioElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef!: HTMLDivElement

  // Audio event handlers
  createEffect(() => {
    const audio = audioRef
    if (!audio || props.type !== "audio") return

    const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
    const handleLoadedMetadata = () => setDuration(audio.duration)
    const handleEnded = () => setIsPlaying(false)

    audio.addEventListener("timeupdate", handleTimeUpdate)
    audio.addEventListener("loadedmetadata", handleLoadedMetadata)
    audio.addEventListener("ended", handleEnded)

    onCleanup(() => {
      audio.removeEventListener("timeupdate", handleTimeUpdate)
      audio.removeEventListener("loadedmetadata", handleLoadedMetadata)
      audio.removeEventListener("ended", handleEnded)
    })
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
    // URL-only media (chat images, screenshots): read the URL the viewer
    // itself renders from and save it.
    setSavingMedia(true)
    try {
      await saveRemoteFile(props.url, props.filename || "file")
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
    triggerHaptic(HapticPattern.Light)
    setScale((prevScale) => Math.min(prevScale * 1.5, 4)) // Max zoom 4x
  }

  const handleZoomOut = () => {
    triggerHaptic(HapticPattern.Light)
    setScale((prevScale) => Math.max(prevScale / 1.5, 1)) // Min zoom fit-to-screen (1x)
  }

  const handleReset = () => {
    triggerHaptic(HapticPattern.Medium)
    setScale(1)
    setPosition({ x: 0, y: 0 })
  }

  createEffect(() => {
    if (!props.url) return
    setScale(1)
    setPosition({ x: 0, y: 0 })
  })

  // Pinch zoom handling
  const handleWheel = (e: WheelEvent) => {
    // Only handle pinch zoom (ctrl + wheel) to be desktop-friendly
    if (e.ctrlKey) {
      e.preventDefault()
      const delta = e.deltaY * -0.01
      const newScale = Math.min(Math.max(scale() + delta, 1), 4) // Min fit-to-screen, max 4x
      setScale(newScale)
    }
  }

  // Unified touch event handling for pinch zoom
  createEffect(() => {
    const container = containerRef
    if (!container || props.type !== "image") return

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
      const newScale = Math.min(Math.max(pinchStartScale * scaleRatio, 1), 4)

      // Calculate position so the same IMAGE point stays under the current pinch center
      // This makes zoom feel anchored to what you're looking at, even after panning
      const newPosition = {
        x: pinchScreenX - pinchImagePoint.x * newScale,
        y: pinchScreenY - pinchImagePoint.y * newScale,
      }

      // If zooming back to 1x, reset position
      if (newScale <= 1) {
        setPosition({ x: 0, y: 0 })
      } else {
        setPosition(newPosition)
      }

      setScale(newScale)
    }

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        setIsPinching(false)
      }
    }

    container.addEventListener("touchstart", handleTouchStart, {
      passive: false,
    })
    container.addEventListener("touchmove", handleTouchMove, { passive: false })
    container.addEventListener("touchend", handleTouchEnd)
    container.addEventListener("touchcancel", handleTouchEnd)

    onCleanup(() => {
      container.removeEventListener("touchstart", handleTouchStart)
      container.removeEventListener("touchmove", handleTouchMove)
      container.removeEventListener("touchend", handleTouchEnd)
      container.removeEventListener("touchcancel", handleTouchEnd)
    })
  })

  // Dragging functionality
  const handleMouseDown = (e: MouseEvent) => {
    if (scale() > 1) {
      setIsDragging(true)
      setDragStart({ x: e.clientX - position().x, y: e.clientY - position().y })
    }
  }

  const handleTouchStartDrag = (e: TouchEvent) => {
    // Only start drag if single finger and not pinching and zoomed in
    if (scale() > 1 && e.touches.length === 1 && !isPinching()) {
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
      setPosition(newPosition)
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
      setPosition(newPosition)
    }
  }

  const handleDragEnd = () => {
    setIsDragging(false)
  }

  // Double-click to reset zoom
  const handleDoubleClick = () => {
    if (scale() !== 1) {
      handleReset()
    } else {
      handleZoomIn() // If already at default zoom, zoom in instead
    }
  }

  const renderMediaContent = () => {
    switch (props.type) {
      case "markdown":
      case "csv":
        return <TextAttachmentPreview url={props.url} kind={props.type} />
      case "pdf":
        return (
          <PdfPreview
            url={props.url}
            filename={props.filename ?? "PDF"}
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
          <>
            <Show
              when={props.url}
              fallback={
                <Show
                  when={props.galleryError}
                  fallback={
                    <span role="status" class="media-gallery-loading">
                      {t(msg("Loading attachment…"))}
                    </span>
                  }
                >
                  <button
                    type="button"
                    class="media-gallery-loading"
                    onClick={props.onGalleryRetry}
                  >
                    {t(msg("Attachment unavailable · Try again"))}
                  </button>
                </Show>
              }
            >
              <img
                ref={imageRef}
                src={props.url}
                alt={t(msg("Media preview"))}
                class="media-viewer-content image-viewer-img"
                style={{
                  transform: `scale(${scale()}) translate(${position().x / scale()}px, ${position().y / scale()}px)`,
                  transition:
                    isDragging() || isPinching()
                      ? "none"
                      : "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
                  "max-width": scale() <= 1 ? "100%" : "none",
                  "max-height": scale() <= 1 ? "100%" : "none",
                }}
              />
            </Show>
            <Show when={controlsVisible()}>
              <div class="media-viewer-controls">
                <button
                  class="media-control-button zoom-in"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic(HapticPattern.Light)
                    handleZoomIn()
                  }}
                  title={t(msg("Zoom In"))}
                  aria-label={t(msg("Zoom in"))}
                >
                  <ZoomIn size={18} />
                </button>
                <button
                  class="media-control-button zoom-out"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic(HapticPattern.Light)
                    handleZoomOut()
                  }}
                  title={t(msg("Zoom Out"))}
                  aria-label={t(msg("Zoom out"))}
                >
                  <ZoomOut size={18} />
                </button>
                <button
                  class="media-control-button reset"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic(HapticPattern.Medium)
                    handleReset()
                  }}
                  title={t(msg("Reset View"))}
                  aria-label={t(msg("Reset view"))}
                >
                  <RotateCcw size={18} />
                </button>
              </div>
            </Show>
          </>
        )
    }
  }

  const canZoom = () => props.type === "image"
  const showZoomControls = () => canZoom() && controlsVisible()

  return (
    <Modal
      id={ModalId.imageViewer}
      title={t(msg("{{type}} Preview"), {
        type: props.type.charAt(0).toUpperCase() + props.type.slice(1),
      })}
      headerRightContent={HeaderDownloadButton}
    >
      <div
        class={`media-viewer-container ${props.type} ${scale() > 1 ? "is-zoomed" : ""}`}
        ref={containerRef}
        // This viewer owns its own pinch (magnify the media). Without the
        // opt-out, pinching a photo would also resize every label in the app.
        data-native-pinch=""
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
              : scale() > 1
                ? "grab"
                : "default"
            : "default",
        }}
      >
        {renderMediaContent()}

        <Show when={props.type === "image" && props.galleryCount > 1}>
          <div
            class="media-gallery-navigation"
            role="group"
            aria-label={t(msg("Image gallery"))}
          >
            <button
              type="button"
              class="media-control-button"
              aria-label={t(msg("Previous image"))}
              aria-disabled={props.galleryIndex === 0}
              onClick={(event) => {
                event.stopPropagation()
                if (props.galleryIndex === 0) return
                props.onGalleryMove(-1)
              }}
            >
              <ChevronLeft size={20} />
            </button>
            <span aria-live="polite" class="media-gallery-count">
              {props.galleryIndex + 1} / {props.galleryCount}
            </span>
            <button
              type="button"
              class="media-control-button"
              aria-label={t(msg("Next image"))}
              aria-disabled={props.galleryIndex === props.galleryCount - 1}
              onClick={(event) => {
                event.stopPropagation()
                if (props.galleryIndex === props.galleryCount - 1) return
                props.onGalleryMove(1)
              }}
            >
              <ChevronRight size={20} />
            </button>
          </div>
        </Show>

        <Show when={showZoomControls()}>
          <div class="media-viewer-controls">
            <button
              class="media-control-button zoom-in"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Light)
                handleZoomIn()
              }}
              title="Zoom In"
              aria-label="Zoom in"
            >
              <ZoomIn size={18} />
            </button>
            <button
              class="media-control-button zoom-out"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Light)
                handleZoomOut()
              }}
              title="Zoom Out"
              aria-label="Zoom out"
            >
              <ZoomOut size={18} />
            </button>
            <button
              class="media-control-button reset"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Medium)
                handleReset()
              }}
              title="Reset View"
              aria-label="Reset view"
            >
              <RotateCcw size={18} />
            </button>
          </div>
        </Show>
      </div>
    </Modal>
  )
}
