import { createEffect, onCleanup, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface VideoPreviewProps {
  cameraOn: boolean
  videoElement: () => HTMLVideoElement | null
}

export default function VideoPreview(props: VideoPreviewProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined

  // props.videoElement() must be called here (inside the effect body, not
  // just destructured) so this effect re-runs reactively once the element
  // becomes available — it starts out null while getUserMedia()/play() are
  // still pending and only resolves to an element afterwards.
  createEffect(() => {
    const el = props.videoElement()
    if (!containerRef || !el) return

    // The hook keeps this element attached off-screen (via inline styles)
    // from the moment it's created so browsers actually decode frames before
    // the preview becomes visible — clear that inline style entirely before
    // applying the visible preview's own styling, otherwise the leftover
    // opacity:0/1px sizing would keep it invisible after this move.
    el.removeAttribute("style")
    el.className = "w-36 h-28 object-cover"
    el.style.transform = "scaleX(-1)"
    containerRef.prepend(el)

    onCleanup(() => {
      if (el.parentNode === containerRef) {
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
            <span class="text-[9px] text-white/50">LIVE</span>
          </div>
        </Show>
      </div>
    </div>
  )
}
