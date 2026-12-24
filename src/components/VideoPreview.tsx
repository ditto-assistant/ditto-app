import { Camera, CameraOff, Loader2, SwitchCamera } from "lucide-solid"
import { createEffect, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { type LiveModeCameraDevice } from "@/hooks/useLiveModeCamera"
import { msg, T, useT } from "@/i18n"
import { isDesktopApp } from "@/lib/platform"

interface VideoPreviewProps {
  cameraOn: boolean
  cameraBusy: boolean
  cameraAvailable: boolean
  cameras: LiveModeCameraDevice[]
  selectedCameraId: string
  getVideoElement: () => HTMLVideoElement | null
  selectCamera: (deviceId: string) => void
  flipCamera: () => void
}

export default function VideoPreview(props: VideoPreviewProps) {
  const t = useT()
  // The conditional preview can mount after the stream is already ready.
  // Ref assignment must retrigger attachment as well as stream replacement.
  const [container, setContainer] = createSignal<HTMLDivElement>()

  createEffect(
    () => [props.getVideoElement(), container(), props.cameraOn] as const,
    ([el, target, cameraOn]) => {
      if (!target || !cameraOn || !el) return
      // Neither crop nor mirror: this is the same complete image sent to Ditto.
      el.className = "block h-full w-full object-contain"
      el.style.transform = "none"
      target.append(el)
      return () => {
        if (el.parentNode === target) target.removeChild(el)
      }
    }
  )

  return (
    <Show when={props.cameraOn}>
      <section
        aria-label={t(msg("Live camera preview"))}
        class="w-full shrink-0 px-4 pb-3"
      >
        <div class="mx-auto w-full max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div class="flex min-h-11 items-center justify-between gap-2 px-3">
            <p class="flex items-center gap-2 text-xs font-medium text-foreground">
              <span
                class="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                aria-hidden="true"
              />
              <span>
                <T>What Ditto sees</T>
                <Show when={!props.cameraAvailable && !props.cameraBusy}>
                  <span
                    class="block pt-0.5 text-[11px] font-normal text-muted-foreground"
                    role="status"
                  >
                    <T>Sharing paused while reconnecting</T>
                  </span>
                </Show>
              </span>
            </p>
            <Show when={props.cameras.length > 1}>
              <Button
                variant="ghost"
                size="icon"
                class="h-11 w-11 shrink-0 sm:hidden"
                onClick={props.flipCamera}
                disabled={props.cameraBusy || !props.cameraAvailable}
                aria-label={t(msg("Flip camera"))}
              >
                <SwitchCamera class="h-5 w-5" aria-hidden="true" />
              </Button>
              <label class="hidden min-w-0 max-w-[60%] sm:block">
                <span class="sr-only">
                  <T>Camera</T>
                </span>
                <select
                  class="min-h-11 w-full rounded-md bg-transparent px-2 text-xs text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                  value={props.selectedCameraId}
                  onChange={(event) =>
                    props.selectCamera(event.currentTarget.value)
                  }
                  disabled={props.cameraBusy || !props.cameraAvailable}
                >
                  <For each={props.cameras}>
                    {(camera, index) => (
                      <option
                        value={camera.deviceId}
                        selected={props.selectedCameraId === camera.deviceId}
                      >
                        {camera.label || `${t(msg("Camera"))} ${index() + 1}`}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
          </div>
          <div class="relative flex h-[min(22vh,10rem)] w-full items-center justify-center bg-black sm:h-[min(25vh,13rem)]">
            {/* Keep the manually attached video outside the overlay's managed children. */}
            <div ref={setContainer} class="h-full w-full" />
            <Show when={props.cameraBusy}>
              <div
                class="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-black/70 px-3 text-xs text-white"
                role="status"
              >
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                <T>Starting camera…</T>
              </div>
            </Show>
          </div>
        </div>
      </section>
    </Show>
  )
}

export function LiveCameraPreview() {
  const live = useLiveMode()

  return (
    <VideoPreview
      cameraOn={live.cameraOn()}
      cameraBusy={live.cameraBusy()}
      cameraAvailable={live.cameraAvailable()}
      cameras={live.cameras()}
      selectedCameraId={live.selectedCameraId()}
      getVideoElement={live.getVideoElement}
      selectCamera={live.selectCamera}
      flipCamera={live.flipCamera}
    />
  )
}

export function LiveCameraToggle(props: { class: string }) {
  const live = useLiveMode()
  const t = useT()

  // Desktop only grants microphone access, so the camera can never start there.
  return (
    <Show when={!isDesktopApp()}>
      <button
        type="button"
        class={props.class}
        onClick={live.toggleCamera}
        disabled={!live.cameraOn() && !live.cameraAvailable()}
        data-active={live.cameraOn() ? "" : undefined}
        aria-pressed={live.cameraOn() ? "true" : "false"}
        aria-busy={live.cameraBusy() ? "true" : "false"}
        aria-label={
          live.cameraOn() ? t(msg("Turn off camera")) : t(msg("Turn on camera"))
        }
      >
        <Show
          when={live.cameraOn()}
          fallback={<CameraOff class="h-5 w-5" aria-hidden="true" />}
        >
          <Camera class="h-5 w-5" aria-hidden="true" />
        </Show>
      </button>
    </Show>
  )
}
