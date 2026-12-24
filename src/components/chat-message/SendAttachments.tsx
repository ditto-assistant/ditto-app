import { ChevronUp, Eye } from "lucide-solid"
import {
  createMemo,
  createSignal,
  For,
  lazy,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import type { SendPresentation } from "@/api/sendPresentation"
import { msg, T, useT } from "@/i18n"
import { downloadBlob } from "@/lib/artifactDownloads"
import { formatAttachmentSize } from "@/lib/connectorChat"

const PdfPreview = lazy(() => import("@/components/PdfPreview"))

type Target = { agent: string; id: string; revision: number; name: string }

export function SendAttachments(props: {
  approvalId: string
  presentation?: SendPresentation
  artifacts?: unknown
}) {
  const t = useT()
  const rows = createMemo(() => {
    const files = props.presentation?.attachmentFiles ?? []
    const refs = props.artifacts
    return files.map((file, index) => {
      const name =
        file?.name || t(msg("Attachment {{number}}"), { number: index + 1 })
      const ref = Array.isArray(refs) ? refs[index] : undefined
      // Only use the stored call to recover the agent namespace. Never use an
      // envelope, a provider URL or an unverified revision as a preview source.
      const target =
        file?.resolved &&
        file.artifactId &&
        file.revision &&
        (!ref ||
          (ref.artifact_id === file.artifactId &&
            ref.revision === file.revision))
          ? {
              agent: typeof ref?.agent_id === "string" ? ref.agent_id : "main",
              id: file.artifactId,
              revision: file.revision,
              name,
            }
          : undefined
      return {
        name,
        target,
        size: formatAttachmentSize(file?.sizeBytes),
        key: JSON.stringify([props.approvalId, index, target]),
      }
    })
  })
  return (
    <>
      <For each={rows()} keyed={(row) => row.key}>
        {(row) => {
          const [open, setOpen] = createSignal(false)
          return (
            <div class="mt-2 min-w-0 rounded-lg border text-sm">
              <button
                type="button"
                disabled={!row().target}
                aria-expanded={open() ? "true" : "false"}
                class="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen(!open())}
              >
                <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {row().name}
                </span>
                <span class="text-xs text-muted-foreground">{row().size}</span>
                <Show
                  when={row().target}
                  fallback={
                    <span class="text-xs text-muted-foreground">
                      <T>Preview unavailable</T>
                    </span>
                  }
                >
                  <Show
                    when={open()}
                    fallback={<Eye size={16} aria-hidden="true" />}
                  >
                    <ChevronUp size={16} aria-hidden="true" />
                  </Show>
                  <span class="sr-only">
                    <T>Preview</T>
                  </span>
                </Show>
              </button>
              <Show when={open() && row().target}>
                {(target) => <Preview target={target()} />}
              </Show>
            </div>
          )
        }}
      </For>
      <Show when={(props.presentation?.attachments ?? 0) > rows().length}>
        <p class="mt-1 text-xs text-muted-foreground">
          <T>Some attachment previews are unavailable.</T>
        </p>
      </Show>
    </>
  )
}

function Preview(props: { target: Target }) {
  const controller = new AbortController()
  const [error, setError] = createSignal<"changed" | "failed">()
  const [preview, setPreview] = createSignal<{
    url: string
    type: string
    text?: string
    truncated: boolean
    blob: Blob
  }>()
  let url = ""
  onCleanup(() => {
    controller.abort()
    if (url) URL.revokeObjectURL(url)
  })
  const load = async ({ agent, id, revision }: Target) => {
    const response = await fetchAgentArtifactContent(agent, id, {
      signal: controller.signal,
    })
    if (response.headers.get("X-Artifact-Revision") !== String(revision)) {
      void response.body?.cancel()
      setError("changed")
      return
    }
    const blob = await response.blob()
    const type = blob.type.split(";")[0]
    const text =
      type.startsWith("text/") || type === "application/json"
        ? await blob.slice(0, 65536).text()
        : undefined
    if (controller.signal.aborted) return
    if (/^(image|video|audio)\//.test(type) || type === "application/pdf")
      url = URL.createObjectURL(blob)
    setPreview({
      url,
      type,
      text,
      blob,
      truncated: text !== undefined && blob.size > 65536,
    })
  }
  void load(untrack(() => props.target)).catch(() => {
    if (!controller.signal.aborted) setError("failed")
  })
  return (
    <div class="px-3 pb-3" aria-live="polite">
      <Switch fallback={<T>Loading preview…</T>}>
        <Match when={error() === "changed"}>
          <T>This file has changed. Ask for a new draft.</T>
        </Match>
        <Match when={error()}>
          <T>Preview unavailable. Close and reopen to retry.</T>
        </Match>
        <Match when={preview()}>
          {(item) => (
            <>
              <Switch fallback={<T>Download to inspect this file.</T>}>
                <Match when={item().type.startsWith("image/")}>
                  <img
                    class="mx-auto max-h-[45vh] rounded bg-muted object-contain"
                    alt={props.target.name}
                    src={item().url}
                  />
                </Match>
                <Match when={item().type.startsWith("video/")}>
                  <video
                    class="max-h-[45vh] w-full"
                    controls
                    playsinline
                    src={item().url}
                  />
                </Match>
                <Match when={item().type.startsWith("audio/")}>
                  <audio controls class="w-full" src={item().url} />
                </Match>
                <Match when={item().type === "application/pdf"}>
                  <div class="max-h-[45vh] overflow-auto">
                    <PdfPreview url={item().url} filename={props.target.name} />
                  </div>
                </Match>
                <Match when={item().text !== undefined}>
                  <pre class="max-h-[45vh] overflow-auto whitespace-pre-wrap break-words text-xs">
                    {item().text}
                  </pre>
                  <Show when={item().truncated}>
                    <T>Download for the full text.</T>
                  </Show>
                </Match>
              </Switch>
              <button
                type="button"
                class="mt-1 min-h-11 underline"
                onClick={() =>
                  downloadBlob(
                    item().blob.slice(
                      0,
                      item().blob.size,
                      "application/octet-stream"
                    ),
                    props.target.name
                  )
                }
              >
                <T>Download</T>
              </button>
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}
