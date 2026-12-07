import { ChevronLeft, ChevronRight } from "@/components/shell/AppIcons"
import { Component, createSignal, For, onCleanup, onSettled } from "solid-js"
import { ContentV2 } from "@/api/getMemories"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  CHAT_ATTACHMENT_IMAGE_FRAME_STYLE,
  CHAT_IMAGE_OBJECT_CLASS,
} from "./chatImageLayout"

interface ImageCarouselProps {
  images: ContentV2[]
  keyPrefix: string
  /** Receives the part, not just its URL: an image backed by an artifact
   * opens the file previewer, a plain one opens the zoom lightbox. */
  onImageClick: (image: ContentV2) => void
}

export const ImageCarousel: Component<ImageCarouselProps> = (props) => {
  const t = useT()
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

  // When an image owns focus, arrows move focus as well as the slide.
  // Region/nav-button arrows keep their existing scroll-only behavior.
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
    e.preventDefault()
    const imageButton =
      e.target instanceof Element
        ? e.target.closest<HTMLButtonElement>("[data-carousel-image-index]")
        : null
    const from = imageButton
      ? Number(imageButton.dataset.carouselImageIndex)
      : currentIndex()
    const next = Math.max(
      0,
      Math.min(from + (e.key === "ArrowLeft" ? -1 : 1), props.images.length - 1)
    )
    scrollToIndex(next)
    if (imageButton) {
      containerRef
        ?.querySelectorAll<HTMLButtonElement>("[data-carousel-image-index]")
        [next]?.focus({ preventScroll: true })
    }
  }

  onSettled(() => {
    containerRef?.addEventListener("scroll", handleScroll, { passive: true })
  })

  onCleanup(() => {
    containerRef?.removeEventListener("scroll", handleScroll)
  })

  return (
    <div
      class="relative group w-72 max-w-full overflow-hidden sm:w-[28rem]"
      onKeyDown={handleKeyDown}
      tabindex={0}
      role="region"
      aria-label={t(msg("Image carousel with {{count}} images"), {
        count: props.images.length,
      })}
    >
      {/* Carousel Container */}
      <div
        ref={containerRef}
        data-chat-image-frame
        class={cn(
          "flex overflow-x-auto snap-x snap-mandatory scroll-smooth",
          "scrollbar-none", // Hide scrollbar
          "rounded-md border border-border bg-muted/30"
        )}
        style={{
          ...CHAT_ATTACHMENT_IMAGE_FRAME_STYLE,
          /* Hide scrollbar for all browsers */
          "scrollbar-width": "none" /* Firefox */,
          "-ms-overflow-style": "none" /* IE/Edge */,
        }}
      >
        <For each={props.images}>
          {(image, index) => (
            <button
              type="button"
              data-carousel-image-index={index()}
              tabindex={currentIndex() === index() ? 0 : -1}
              class="flex h-full w-full flex-shrink-0 snap-center items-center justify-center p-1 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
              aria-label={t(msg("Open image: {{name}}"), {
                name:
                  image.alt ||
                  t(msg("{{prefix}} image {{index}}"), {
                    prefix: props.keyPrefix,
                    index: index() + 1,
                  }),
              })}
              onClick={(e) => {
                e.stopPropagation()
                props.onImageClick(image)
              }}
            >
              <img
                src={image.content}
                alt={
                  image.alt ||
                  t(msg("{{prefix}} image {{index}}"), {
                    prefix: props.keyPrefix,
                    index: index() + 1,
                  })
                }
                loading="lazy"
                draggable={false}
                class={cn("rounded-sm", CHAT_IMAGE_OBJECT_CLASS)}
              />
            </button>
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
          "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity",
          "hover:bg-background disabled:opacity-30 disabled:cursor-not-allowed"
        )}
        onClick={() => scrollToIndex(currentIndex() - 1)}
        disabled={currentIndex() === 0}
        aria-label={t(msg("Previous image"))}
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
          "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity",
          "hover:bg-background disabled:opacity-30 disabled:cursor-not-allowed"
        )}
        onClick={() => scrollToIndex(currentIndex() + 1)}
        disabled={currentIndex() === props.images.length - 1}
        aria-label={t(msg("Next image"))}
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
