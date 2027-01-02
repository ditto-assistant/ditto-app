import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { isConnectionError } from "@/lib/errors"
import {
  collectArtifactImageCandidateURLs,
  fetchRecoveredArtifactImage,
} from "@/lib/artifactImagePreviewRecovery"

export interface RecoverableArtifactImagePreviewProps {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment
  kg?: string
  onOpenImage: (src: string) => void
}

/**
 * Full-pane artifact image preview with ordered URL fallback, authenticated
 * `/content` recovery for expired presigned URLs, and an explicit retryable
 * unavailable state instead of a broken image icon.
 */
export function RecoverableArtifactImagePreview(
  props: RecoverableArtifactImagePreviewProps
) {
  const t = useT()
  const candidates = createMemo(() =>
    collectArtifactImageCandidateURLs(props.artifact, props.attachment)
  )
  const [candidateIndex, setCandidateIndex] = createSignal(0)
  const [recoveredURL, setRecoveredURL] = createSignal("")
  const [status, setStatus] = createSignal<"ready" | "recovering" | "error">(
    "ready"
  )

  const [needsConnection, setNeedsConnection] = createSignal(false)

  let requestSeq = 0
  let activeController: AbortController | undefined
  let objectURL: string | undefined
  let triedAuthenticatedFetch = false

  const revokeObjectURL = () => {
    if (objectURL) {
      URL.revokeObjectURL(objectURL)
      objectURL = undefined
    }
  }

  const cancelPending = () => {
    requestSeq += 1
    activeController?.abort()
    activeController = undefined
  }

  onCleanup(() => {
    cancelPending()
    revokeObjectURL()
  })

  createEffect(
    () => {
      const list = candidates()
      return [
        props.artifact.agentId,
        props.artifact.id,
        props.kg,
        list.join("\0"),
        list.length > 0,
      ] as const
    },
    ([, , , , hasCandidates]) => {
      cancelPending()
      revokeObjectURL()
      triedAuthenticatedFetch = false
      setCandidateIndex(0)
      setRecoveredURL("")
      setStatus(hasCandidates ? "ready" : "error")
    }
  )

  const activeURL = createMemo(
    () => recoveredURL() || candidates()[candidateIndex()] || ""
  )

  const recoverViaContentEndpoint = () => {
    if (!props.artifact.id || !props.artifact.agentId) {
      setStatus("error")
      return
    }
    const request = ++requestSeq
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller
    triedAuthenticatedFetch = true
    setNeedsConnection(false)
    setStatus("recovering")

    void fetchRecoveredArtifactImage({
      agentId: props.artifact.agentId,
      artifactId: props.artifact.id,
      kg: props.kg,
      signal: controller.signal,
    })
      .then((recovered) => {
        if (request !== requestSeq || controller.signal.aborted) {
          if (recovered.revoke) URL.revokeObjectURL(recovered.url)
          return
        }
        revokeObjectURL()
        if (recovered.revoke) objectURL = recovered.url
        setRecoveredURL(recovered.url)
        setStatus("ready")
      })
      .catch((error: unknown) => {
        if (request !== requestSeq || controller.signal.aborted) return
        setNeedsConnection(isConnectionError(error))
        setStatus("error")
      })
  }

  const handleImageError = (failedSrc: string) => {
    if (status() === "recovering") return
    if (failedSrc !== activeURL()) return
    if (recoveredURL()) {
      revokeObjectURL()
      setStatus("error")
      return
    }
    const nextIndex = candidateIndex() + 1
    if (nextIndex < candidates().length) {
      setCandidateIndex(nextIndex)
      return
    }
    if (!triedAuthenticatedFetch) {
      recoverViaContentEndpoint()
      return
    }
    setStatus("error")
  }

  const handleRetry = () => {
    cancelPending()
    revokeObjectURL()
    setRecoveredURL("")
    if (props.artifact.id && props.artifact.agentId) {
      recoverViaContentEndpoint()
      return
    }
    triedAuthenticatedFetch = false
    setCandidateIndex(0)
    setStatus(candidates().length > 0 ? "ready" : "error")
  }

  return (
    <div class="media-preview">
      <Show
        when={status() === "ready" ? activeURL() : false}
        keyed
        fallback={
          <Show
            when={status() === "recovering"}
            fallback={
              <div
                class="flex flex-col items-center justify-center gap-3 p-6 text-center"
                role="status"
                data-testid="artifact-image-preview-unavailable"
              >
                <p class="text-sm font-medium text-foreground">
                  <T>Image preview unavailable</T>
                </p>
                <Show when={needsConnection()}>
                  <p class="text-sm text-muted-foreground">
                    <T>Check your connection and try again.</T>
                  </p>
                </Show>
                <Button size="sm" variant="outline" onClick={handleRetry}>
                  {t(msg("Retry preview"))}
                </Button>
              </div>
            }
          >
            <div
              class="flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
              role="status"
              data-testid="artifact-image-preview-recovering"
            >
              <T>Recovering image preview...</T>
            </div>
          </Show>
        }
      >
        {(src) => (
          <button
            type="button"
            aria-label={t(msg("Open image viewer"))}
            onClick={() => props.onOpenImage(src)}
          >
            <img
              src={src}
              alt={props.artifact.title || t(msg("File preview"))}
              onError={() => handleImageError(src)}
            />
          </button>
        )}
      </Show>
    </div>
  )
}
