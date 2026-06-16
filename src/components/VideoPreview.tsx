import { createEffect, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface VideoPreviewProps {
  cameraOn: boolean
  stream: MediaStream | null
  facingBack: boolean
}

export default function VideoPreview(props: VideoPreviewProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let videoRef: HTMLVideoElement | undefined

  createEffect(() => {
    if (!videoRef) return
    const s = props.stream
    if (s) {
      videoRef.srcObject = s
      videoRef.play().catch(() => {})
    } else {
      videoRef.srcObject = null
    }
  })

  return (
    <div
      class={cn(
        "absolute bottom-28 right-4 z-10 transition-all duration-300",
        props.cameraOn && props.stream
          ? "opacity-100 scale-100"
          : "opacity-0 scale-95 pointer-events-none"
      )}
    >
      <div class="relative rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-black">
        <video
          ref={videoRef}
          autoplay
          playsinline
          muted
          class="w-36 h-28 object-cover"
          style={{
            transform: props.facingBack ? "none" : "scaleX(-1)",
          }}
        />
        <Show when={props.cameraOn && props.stream}>
          <div class="absolute top-1.5 right-1.5 flex items-center gap-1 bg-black/60 rounded-full px-1.5 py-0.5 z-10">
            <span class="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
            <span class="text-[9px] text-white/50">LIVE</span>
          </div>
        </Show>
      </div>
    </div>
  )
}
