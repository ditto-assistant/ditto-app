import { createEffect, onCleanup, Show } from "solid-js"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

interface VideoPreviewProps {
  cameraOn: boolean
  getVideoElement: () => HTMLVideoElement | null
}

export default function VideoPreview(props: VideoPreviewProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined

  createEffect(() => {
    if (!containerRef) return
    const el = props.getVideoElement()
    if (props.cameraOn && el) {
      el.className = "w-36 h-28 object-cover"
      el.style.transform = "scaleX(-1)"
      containerRef.prepend(el)
    }

    onCleanup(() => {
      if (el?.parentNode === containerRef) {
        containerRef?.removeChild(el)
      }
    })
  })

  return (
    <div
      class={cn(
        "absolute bottom-28 left-4 z-10 transition-all duration-300",
        props.cameraOn
          ? "opacity-100 scale-100"
          : "opacity-0 scale-95 pointer-events-none"
      )}
    >
      <div
        ref={containerRef}
        class="relative rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-black"
      >
        <Show when={props.cameraOn}>
          <div class="absolute top-1.5 right-1.5 flex items-center gap-1 bg-black/60 rounded-full px-1.5 py-0.5 z-10">
            <span class="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
            <span class="text-[9px] text-white/50">
              <T>LIVE</T>
            </span>
          </div>
        </Show>
      </div>
    </div>
  )
}
