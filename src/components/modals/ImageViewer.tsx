import {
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
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { useImageViewer } from "@/hooks/useImageViewer"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import "./ImageViewer.css"

type MediaType = "image" | "pdf" | "audio" | "video"

interface MediaViewerProps {
  url: string
  type: MediaType
  filename?: string
}

export default function ImageViewer() {
  const { mediaUrl } = useImageViewer()

  // Determine media type from URL
  const getMediaType = (url: string): MediaType => {
    if (url.toLowerCase().includes(".pdf")) return "pdf"
    if (url.toLowerCase().match(/\.(mp3|wav|ogg|flac|m4a)$/)) return "audio"
    if (url.toLowerCase().match(/\.(mp4|webm|avi)$/)) return "video"
    return "image"
  }

  const mediaType = createMemo(() => getMediaType(mediaUrl()))

  const filename = createMemo(() => {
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
    <MediaViewer url={mediaUrl()} type={mediaType()} filename={filename()} />
  )
}

function MediaViewer(props: MediaViewerProps) {
  const [controlsVisible, setControlsVisible] = createSignal(true)
  const [scale, setScale] = createSignal(1)
  const [position, setPosition] = createSignal({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = createSignal(false)
  const [dragStart, setDragStart] = createSignal({ x: 0, y: 0 })
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)

  let imageRef!: HTMLImageElement
  let audioRef!: HTMLAudioElement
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

  const handleDownload = () => {
    triggerHaptic(HapticPattern.Medium)
    window.open(props.url, "_blank")
  }

  const toggleControls = (e: MouseEvent) => {
    if (isDragging()) return // Don't toggle controls if we're dragging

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

  const formatTime = (time: number) => {
    const minutes = Math.floor(time / 60)
    const seconds = Math.floor(time % 60)
    return `${minutes}:${seconds.toString().padStart(2, "0")}`
  }

  // Download button for the header
  const HeaderDownloadButton = (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleDownload}
      class="text-muted-foreground hover:text-foreground"
      aria-label="Download image"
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

  // Touch event handling for pinch zoom
  createEffect(() => {
    const container = containerRef
    if (!container) return

    let initialDistance = 0
    let initialScale = 1

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        initialDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        )
        initialScale = scale()
      }
    }

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault()

        // Calculate new distance between touch points
        const currentDistance = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        )

        // Calculate new scale based on distance change
        const pinchScale = currentDistance / initialDistance
        const newScale = Math.min(Math.max(initialScale * pinchScale, 1), 4) // Min fit-to-screen, max 4x

        setScale(newScale)
      }
    }

    container.addEventListener("touchstart", handleTouchStart)
    container.addEventListener("touchmove", handleTouchMove, { passive: false })

    onCleanup(() => {
      container.removeEventListener("touchstart", handleTouchStart)
      container.removeEventListener("touchmove", handleTouchMove)
    })
  })

  // Dragging functionality
  const handleMouseDown = (e: MouseEvent) => {
    if (scale() > 1) {
      setIsDragging(true)
      setDragStart({ x: e.clientX - position().x, y: e.clientY - position().y })
    }
  }

  const handleTouchStart = (e: TouchEvent) => {
    if (scale() > 1 && e.touches.length === 1) {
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

  const handleTouchMove = (e: TouchEvent) => {
    if (isDragging() && e.touches.length === 1) {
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
      case "pdf":
        return (
          <iframe
            src={props.url}
            class="media-viewer-content pdf-viewer"
            style={{
              width: "100%",
              height: "100%",
              border: "none",
            }}
            title="PDF Preview"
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
                title={isPlaying() ? "Pause" : "Play"}
                aria-label={isPlaying() ? "Pause" : "Play"}
              >
                <Show when={isPlaying()} fallback={<Play size={24} />}>
                  <Pause size={24} />
                </Show>
              </button>

              <div class="audio-progress-container">
                <span class="audio-time">{formatTime(currentTime())}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={duration() ? (currentTime() / duration()) * 100 : 0}
                  onInput={handleSeek}
                  class="audio-progress"
                  aria-label="Audio progress"
                />
                <span class="audio-time">{formatTime(duration())}</span>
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
            <img
              ref={imageRef}
              src={props.url}
              alt="Media preview"
              class="media-viewer-content image-viewer-img"
              style={{
                transform: `scale(${scale()}) translate(${position().x / scale()}px, ${position().y / scale()}px)`,
                transition: isDragging()
                  ? "none"
                  : "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
                "max-width": scale() <= 1 ? "100%" : "none",
                "max-height": scale() <= 1 ? "100%" : "none",
              }}
            />
            <Show when={controlsVisible()}>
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
          </>
        )
    }
  }

  const canZoom = () => props.type === "image"
  const showZoomControls = () => canZoom() && controlsVisible()

  return (
    <Modal
      id="imageViewer"
      title={`${props.type.charAt(0).toUpperCase() + props.type.slice(1)} Preview`}
      headerRightContent={HeaderDownloadButton}
    >
      <div
        class={`media-viewer-container ${props.type} ${scale() > 1 ? "is-zoomed" : ""}`}
        ref={containerRef}
        onWheel={canZoom() ? handleWheel : undefined}
        onMouseDown={canZoom() ? handleMouseDown : undefined}
        onMouseMove={canZoom() ? handleMouseMove : undefined}
        onMouseUp={canZoom() ? handleDragEnd : undefined}
        onMouseLeave={canZoom() ? handleDragEnd : undefined}
        onTouchStart={canZoom() ? handleTouchStart : undefined}
        onTouchMove={canZoom() ? handleTouchMove : undefined}
        onTouchEnd={canZoom() ? handleDragEnd : undefined}
        onClick={toggleControls}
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
