import { createSignal, onCleanup, Show } from "solid-js"
import {
  agentArtifactContentPath,
  createAgentArtifact,
} from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useCommentTodo } from "@/hooks/useTodos"
import { msg, T, useT } from "@/i18n"
import { fileToBase64 } from "@/lib/artifactDrop"
import { notifyError } from "@/lib/errors"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"

const marker = "ditto-screenshot:"
const maxBytes = 10 * 1024 * 1024
const extensions = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
])

// Comments are untrusted. Accept only a local file identifier, never a URL,
// filename, graph selector or user-controlled agent.
export function parseScreenshot(body?: string) {
  if (!body?.startsWith(marker)) return
  const id = body.slice(marker.length)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id
  )
    ? id
    : undefined
}

export function ScreenshotUpload(props: { graph: string; todoId: string }) {
  const t = useT()
  const { user } = useAuth()
  const comment = useCommentTodo()
  const [pending, setPending] = createSignal(false)
  const [saved, setSaved] = createSignal<{ id: string; uid: string }>()
  const [problem, setProblem] = createSignal(false)
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const save = async (file?: File) => {
    const actor = user()
    if (!actor || pending() || !props.graph.startsWith("app_")) return
    const current = () =>
      !controller.signal.aborted && user()?.uid === actor.uid
    setPending(true)
    setProblem(false)
    try {
      let uploaded = saved()
      if (file) {
        const ext = extensions.get(file.type)
        if (!file.size || file.size > maxBytes || !ext) {
          setProblem(true)
          return
        }
        const contentBase64 = await fileToBase64(file, controller.signal)
        if (!current()) return
        const name = `screenshot-${crypto.randomUUID()}.${ext}`
        const artifact = await createAgentArtifact(
          {
            kg: props.graph,
            agentId: "main",
            path: name,
            title: name,
            originalFilename: name,
            artifactType: "image",
            fileType: ext,
            contentType: file.type,
            contentBase64,
          },
          { user: actor }
        )
        if (!current()) return
        if (
          artifact.kgId !== props.graph ||
          !extensions.has(artifact.contentType) ||
          !parseScreenshot(marker + artifact.id)
        )
          throw new Error("Invalid screenshot receipt")
        uploaded = { uid: actor.uid, id: artifact.id }
        setSaved(uploaded)
      }
      if (!uploaded || uploaded.uid !== actor.uid || !current()) return
      // Keep the returned ID on failure so retrying never uploads a second file.
      try {
        await comment.mutate({
          id: props.todoId,
          body: marker + uploaded.id,
          expectedUserID: actor.uid,
        })
        if (current()) setSaved(undefined)
      } catch {
        // The mutation displays its own error.
      }
    } catch (error) {
      if (current())
        notifyError(error, t, {
          operation: t(msg("Couldn’t upload the screenshot")),
        })
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <details class="my-2">
      <summary class="cursor-pointer py-2 font-medium">
        <T>Attach screenshot</T>
      </summary>
      <p class="mb-2 text-muted-foreground">
        <T>
          Choosing an image saves it in Space Files. Everyone with access to
          those files can see it, even if this issue is deleted.
        </T>
      </p>
      <Show
        when={!saved()}
        fallback={
          <Button
            size="sm"
            disabled={pending() || user()?.uid !== saved()?.uid}
            onClick={() => void save()}
          >
            <T>Retry linking saved screenshot</T>
          </Button>
        }
      >
        <input
          type="file"
          class="w-full py-2"
          disabled={pending()}
          accept="image/png,image/jpeg,image/webp"
          aria-label={t(msg("Upload screenshot"))}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ""
            if (file) void save(file)
          }}
        />
      </Show>
      <Show when={problem()}>
        <p role="alert">
          <T>Choose a PNG, JPEG or WebP image up to 10 MB.</T>
        </p>
      </Show>
    </details>
  )
}

export function ScreenshotPreview(props: {
  graph: string
  artifactId: string
}) {
  const t = useT()
  const { user } = useAuth()
  const [pending, setPending] = createSignal(false)
  const [preview, setPreview] = createSignal<{ uid: string; url: string }>()
  const controller = new AbortController()
  const clear = () => {
    const current = preview()
    if (current) URL.revokeObjectURL(current.url)
    setPreview(undefined)
  }
  onCleanup(() => {
    controller.abort()
    clear()
  })
  const view = async () => {
    const actor = user()
    if (!actor || pending() || !props.graph.startsWith("app_")) return
    clear()
    setPending(true)
    const current = () =>
      !controller.signal.aborted && user()?.uid === actor.uid
    try {
      const endpoint = agentArtifactContentPath(
        "main",
        props.artifactId,
        props.graph
      )
      const response = await fetchWithDittoHeadersForUser(
        actor,
        () => endpoint,
        {
          method: "GET",
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        }
      )
      const type = response.headers.get("Content-Type")?.split(";")[0] ?? ""
      if (!extensions.has(type)) throw new Error("Screenshot unavailable")
      const blob = await boundedAttachment(response, maxBytes, type)
      if (current())
        setPreview({ uid: actor.uid, url: URL.createObjectURL(blob) })
    } catch (error) {
      if (current())
        notifyError(error, t, {
          operation: t(msg("Couldn’t open the screenshot")),
        })
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <Show
      when={preview()?.uid === user()?.uid && preview()?.url}
      fallback={
        <Button
          size="sm"
          variant="outline"
          disabled={pending()}
          onClick={() => void view()}
        >
          <T>View screenshot</T>
        </Button>
      }
    >
      {(url) => (
        <button
          type="button"
          aria-label={t(msg("Close screenshot"))}
          onClick={clear}
        >
          <img
            src={url()}
            class="w-full rounded-md"
            alt={t(msg("Attached screenshot"))}
          />
        </button>
      )}
    </Show>
  )
}

export async function boundedAttachment(
  response: Response,
  limit: number,
  type = response.headers.get("Content-Type") ?? ""
) {
  if (!response.ok || Number(response.headers.get("Content-Length")) > limit)
    throw new Error("Attachment unavailable")
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Missing attachment")
  const chunks: BlobPart[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel()
        throw new Error("Invalid attachment size")
      }
      if (value.byteLength) chunks.push(value.slice())
    }
  } finally {
    reader.releaseLock()
  }
  const blob = new Blob(chunks, { type })
  if (blob.size > limit || !blob.size)
    throw new Error("Invalid attachment size")
  return blob
}
