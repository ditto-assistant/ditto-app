import { Image as ImageIcon } from "@/components/shell/AppIcons"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import type { ContentV2 } from "@/api/getMemories"
import { msg, T, useT } from "@/i18n"
import {
  fetchRecoveredArtifactImage,
  recoverChatArtifactImage,
} from "@/lib/artifactImagePreviewRecovery"
import { cn } from "@/lib/utils"
import { CHAT_IMAGE_OBJECT_CLASS } from "./chatImageLayout"

export interface ChatImageSlotProps {
  image: ContentV2
  alt: string
  kgID?: string
  agentId?: string
  /** A carousel keeps only its visible slide in the tab order. */
  tabIndex?: number
  onImageClick: (image: ContentV2) => void
}

/**
 * Renders a chat image inside an already-sized frame with automatic expired-URL
 * recovery and a fixed-geometry unavailable fallback so broken images never
 * leave raw broken-image icons or shift the surrounding chat feed.
 */
const RECOVERY_TIMEOUT_MS = 10_000

export const ChatImageSlot: Component<ChatImageSlotProps> = (props) => {
  const t = useT()
  const [overrideSrc, setOverrideSrc] = createSignal("")
  const [status, setStatus] = createSignal<"ready" | "recovering" | "error">(
    "ready"
  )
  const activeSrc = createMemo(() => overrideSrc() || props.image.content)

  let recoveryStage: "none" | "refreshed-url" | "authenticated-blob" = "none"
  let requestSeq = 0
  let activeController: AbortController | undefined
  let recoveryTimeout: ReturnType<typeof setTimeout> | undefined
  let objectURL: string | undefined

  const revokeObjectURL = () => {
    if (objectURL) {
      URL.revokeObjectURL(objectURL)
      objectURL = undefined
    }
  }

  const clearRecoveryTimeout = () => {
    if (recoveryTimeout !== undefined) {
      clearTimeout(recoveryTimeout)
      recoveryTimeout = undefined
    }
  }

  const cancelPending = () => {
    requestSeq += 1
    clearRecoveryTimeout()
    activeController?.abort()
    activeController = undefined
  }

  onCleanup(() => {
    cancelPending()
    revokeObjectURL()
  })

  createEffect(
    () =>
      [
        props.image.content,
        props.image.artifactId,
        props.kgID,
        props.agentId,
      ] as const,
    ([content]) => {
      cancelPending()
      revokeObjectURL()
      recoveryStage = "none"
      setOverrideSrc("")
      setStatus(content ? "ready" : "error")
    }
  )

  const handleError = (failedSrc: string) => {
    if (status() === "recovering") return
    if (failedSrc !== activeSrc()) return
    const artifactId = props.image.artifactId
    const agentId = props.agentId?.trim()
    if (!artifactId || !agentId) {
      setStatus("error")
      return
    }
    if (recoveryStage === "authenticated-blob") {
      revokeObjectURL()
      setStatus("error")
      return
    }

    const request = ++requestSeq
    clearRecoveryTimeout()
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    const failedURL = activeSrc()
    const nextStage =
      recoveryStage === "none" ? "refreshed-url" : "authenticated-blob"
    recoveryStage = nextStage
    setStatus("recovering")
    recoveryTimeout = setTimeout(() => {
      if (request !== requestSeq) return
      controller.abort()
      if (activeController === controller) activeController = undefined
      recoveryTimeout = undefined
      setStatus("error")
    }, RECOVERY_TIMEOUT_MS)

    const run =
      nextStage === "refreshed-url"
        ? recoverChatArtifactImage({
            agentId,
            artifactId,
            kg: props.kgID,
            failedURL,
            signal: controller.signal,
          })
        : fetchRecoveredArtifactImage({
            agentId,
            artifactId,
            kg: props.kgID,
            signal: controller.signal,
          })

    void run
      .then((recovered) => {
        if (request !== requestSeq || controller.signal.aborted) {
          if (recovered.revoke) URL.revokeObjectURL(recovered.url)
          return
        }
        clearRecoveryTimeout()
        if (recovered.revoke) {
          revokeObjectURL()
          objectURL = recovered.url
          recoveryStage = "authenticated-blob"
        }
        setOverrideSrc(recovered.url)
        setStatus("ready")
      })
      .catch(() => {
        if (request !== requestSeq || controller.signal.aborted) return
        clearRecoveryTimeout()
        setStatus("error")
      })
  }

  return (
    <Show
      when={status() === "ready" ? activeSrc() : false}
      keyed
      fallback={
        <Show
          when={status() === "recovering"}
          fallback={
            <button
              type="button"
              tabindex={props.tabIndex}
              class="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-xs text-muted-foreground hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
              data-testid="chat-image-unavailable"
              aria-label={t(msg("Image preview unavailable"))}
              onClick={(event) => {
                event.stopPropagation()
                props.onImageClick(props.image)
              }}
            >
              <ImageIcon class="h-5 w-5 opacity-70" aria-hidden="true" />
              <span>
                <T>Image preview unavailable</T>
              </span>
            </button>
          }
        >
          <button
            type="button"
            tabindex={props.tabIndex}
            class="flex h-full w-full items-center justify-center px-3 text-center text-xs text-muted-foreground hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
            data-testid="chat-image-recovering"
            aria-label={t(msg("Recovering image preview..."))}
            onClick={(event) => {
              event.stopPropagation()
              props.onImageClick(props.image)
            }}
          >
            <span role="status">
              <T>Recovering image preview...</T>
            </span>
          </button>
        </Show>
      }
    >
      {(src) => (
        <button
          type="button"
          tabindex={props.tabIndex}
          class="block h-full w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={props.alt}
          onClick={(event) => {
            event.stopPropagation()
            props.onImageClick(
              src === props.image.content
                ? props.image
                : { ...props.image, content: src }
            )
          }}
        >
          <img
            src={src}
            alt={props.alt}
            loading="lazy"
            draggable={false}
            class={cn("rounded-sm", CHAT_IMAGE_OBJECT_CLASS)}
            onError={() => handleError(src)}
          />
        </button>
      )}
    </Show>
  )
}
