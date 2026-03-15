import { ChevronLeft, ChevronRight } from "lucide-solid"
import { Component, createSignal, For, onCleanup, onMount } from "solid-js"
import { ContentV2 } from "@/api/getMemories"
import { cn } from "@/lib/utils"

interface ImageCarouselProps {
  images: ContentV2[]
  keyPrefix: string
  onImageClick: (url: string) => void
}

export const ImageCarousel: Component<ImageCarouselProps> = (props) => {
  const [currentIndex, setCurrentIndex] = createSignal(0)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined

  // Update current index based on scroll position
  const handleScroll = () => {
    if (!containerRef) return

    const scrollLeft = containerRef.scrollLeft
    const itemWidth = containerRef.offsetWidth
    const newIndex = Math.round(scrollLeft / itemWidth)

    if (
      newIndex !== currentIndex() &&
      newIndex >= 0 &&
      newIndex < props.images.length
    ) {
      setCurrentIndex(newIndex)
    }
  }

  // Scroll to specific index
  const scrollToIndex = (index: number) => {
    if (!containerRef) return
    const targetIndex = Math.max(0, Math.min(index, props.images.length - 1))
    const itemWidth = containerRef.offsetWidth
    containerRef.scrollTo({
      left: targetIndex * itemWidth,
      behavior: "smooth",
    })
  }

  // Keyboard navigation
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      scrollToIndex(currentIndex() - 1)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      scrollToIndex(currentIndex() + 1)
    }
  }

  onMount(() => {
    containerRef?.addEventListener("scroll", handleScroll, { passive: true })
  })

  onCleanup(() => {
    containerRef?.removeEventListener("scroll", handleScroll)
  })

  return (
    <div
      class="relative group overflow-hidden max-w-full"
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="region"
      aria-label={`Image carousel with ${props.images.length} images`}
    >
      {/* Carousel Container */}
      <div
        ref={containerRef}
        class={cn(
          "flex overflow-x-auto snap-x snap-mandatory scroll-smooth",
          "scrollbar-none", // Hide scrollbar
          "rounded-md"
        )}
        style={{
          /* Hide scrollbar for all browsers */
          "scrollbar-width": "none" /* Firefox */,
          "-ms-overflow-style": "none" /* IE/Edge */,
        }}
      >
        <For each={props.images}>
          {(image, index) => (
            <div
              class="flex-shrink-0 w-full snap-center flex items-center justify-center p-1"
              style={{ "aspect-ratio": "4 / 3" }}
              aria-label={`Image ${index() + 1} of ${props.images.length}`}
            >
              <img
                src={image.content}
                alt={image.alt || `${props.keyPrefix} image ${index() + 1}`}
                loading="lazy"
                draggable={false}
                class={cn(
                  "rounded-md border border-border",
                  "max-h-full max-w-full w-auto h-auto",
                  "object-contain cursor-pointer",
                  "hover:opacity-90 transition-opacity"
                )}
                onClick={(e) => {
                  e.stopPropagation()
                  props.onImageClick(image.content)
                }}
              />
            </div>
          )}
        </For>
      </div>

      {/* Navigation Arrows (desktop only, visible on hover) */}
      <button
        type="button"
        class={cn(
          "absolute left-1 top-1/2 -translate-y-1/2",
          "hidden md:flex items-center justify-center",
          "w-8 h-8 rounded-full",
          "bg-background/80 backdrop-blur-sm border border-border",
          "opacity-0 group-hover:opacity-100 transition-opacity",
          "hover:bg-background disabled:opacity-30 disabled:cursor-not-allowed"
        )}
        onClick={() => scrollToIndex(currentIndex() - 1)}
        disabled={currentIndex() === 0}
        aria-label="Previous image"
      >
        <ChevronLeft class="w-4 h-4" />
      </button>

      <button
        type="button"
        class={cn(
          "absolute right-1 top-1/2 -translate-y-1/2",
          "hidden md:flex items-center justify-center",
          "w-8 h-8 rounded-full",
          "bg-background/80 backdrop-blur-sm border border-border",
          "opacity-0 group-hover:opacity-100 transition-opacity",
          "hover:bg-background disabled:opacity-30 disabled:cursor-not-allowed"
        )}
        onClick={() => scrollToIndex(currentIndex() + 1)}
        disabled={currentIndex() === props.images.length - 1}
        aria-label="Next image"
      >
        <ChevronRight class="w-4 h-4" />
      </button>

      {/* Pagination Indicator */}
      <div class="flex justify-center mt-2">
        <span class="text-xs text-muted-foreground tabular-nums">
          {currentIndex() + 1} / {props.images.length}
        </span>
      </div>

      {/* CSS to hide scrollbar in WebKit browsers */}
      <style>{`
        .scrollbar-none::-webkit-scrollbar {
          display: none;
        }
      `}</style>
    </div>
  )
}
