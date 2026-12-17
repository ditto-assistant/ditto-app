import { createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"

type Conversation = { title?: string; create_time?: number; mapping: object }

// Bound actual inflated bytes, including entries with misleading ZIP headers.
async function conversations(file: File, signal: AbortSignal) {
  const { default: JSZip } = await import("jszip")
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const rows: Conversation[] = []
  let claude = false
  let remaining = 64 * 1024 * 1024
  for (const entry of zip.file(/(^|\/)conversations(-\d+)?\.json$/i)) {
    const text = await new Promise<string>((resolve, reject) => {
      // JSZip exposes this browser stream at runtime but omits it from JSZipObject.
      const stream = (
        entry as typeof entry & {
          internalStream(
            type: "uint8array"
          ): import("jszip").JSZipStreamHelper<Uint8Array>
        }
      ).internalStream("uint8array")
      const decoder = new TextDecoder("utf-8", { fatal: true })
      let body = ""
      stream
        .on("data", (chunk) => {
          remaining -= chunk.length
          try {
            if (remaining < 0 || signal.aborted)
              throw new Error("Preview stopped")
            body += decoder.decode(chunk, { stream: true })
          } catch (error) {
            stream.pause()
            reject(error)
          }
        })
        .on("error", reject)
        .on("end", () => {
          try {
            resolve(body + decoder.decode())
          } catch (error) {
            reject(error)
          }
        })
        .resume()
    })
    const part = JSON.parse(text)
    if (!Array.isArray(part)) throw new Error("Invalid conversations")
    for (const row of part) {
      if (
        !row?.mapping &&
        (Array.isArray(row?.chat_messages) || Array.isArray(row?.messages))
      ) {
        claude = true
        continue
      }
      if (!row?.mapping || typeof row.mapping !== "object")
        throw new Error("Invalid conversation")
      rows.push(row)
    }
  }
  if (claude && !rows.length) return "claude"
  if (claude || !rows.length) throw new Error("No conversations")
  return rows
}

type Choice = { rows: Conversation[]; finish: (rows?: Conversation[]) => void }

export function useChatGPTScope() {
  const [choice, setChoice] = createSignal<Choice>()
  let controller: AbortController | undefined
  function cancel() {
    controller?.abort()
    setChoice(undefined)
  }
  onCleanup(cancel)
  async function choose(file: File, vendor: string) {
    cancel()
    controller = new AbortController()
    const { signal } = controller
    const rows = await conversations(file, signal).catch((error) => {
      if (!signal.aborted) throw error
      return undefined
    })
    if (!rows || signal.aborted) return
    if (rows === "claude" && vendor === "claude") return file
    if (rows === "claude" || vendor !== "chatgpt")
      throw new Error("Source mismatch")
    const selected = await new Promise<Conversation[] | undefined>(
      (resolve) => {
        setChoice({ rows, finish: resolve })
        signal.addEventListener("abort", () => resolve(undefined), {
          once: true,
        })
      }
    )
    if (signal.aborted) return
    setChoice(undefined)
    if (!selected?.length) return
    const { default: JSZip } = await import("jszip")
    const zip = new JSZip()
    zip.file("conversations.json", JSON.stringify(selected))
    const bytes = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
    })
    if (!signal.aborted)
      return new File([bytes], "selected-chats.zip", {
        type: "application/zip",
      })
  }
  return { choice, choose, cancel }
}

export function ChatGPTScope(props: { choice: Choice }) {
  const t = useT()
  const [selected, setSelected] = createSignal(new Set<Conversation>())
  const [limit, setLimit] = createSignal(50)
  const count = () => selected().size
  const all = () => props.choice.rows
  return (
    <div class="space-y-3 text-sm">
      <p class="font-medium">
        <T>Choose ChatGPT conversations</T>
      </p>
      <p>
        <T>
          Nothing uploaded yet. Only checked conversations, including all their
          branches, go to Ditto for preview. Profile and attachment files stay
          on this device.
        </T>
      </p>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span aria-live="polite">
          {t(msg("{{count}} of {{total}} selected"), {
            count: count(),
            total: all().length,
          })}
        </span>
        <Button
          variant="outline"
          onClick={() => setSelected(new Set(count() ? [] : all()))}
        >
          {count()
            ? t(msg("Clear selection"))
            : t(msg("Select all {{total}}"), { total: all().length })}
        </Button>
      </div>
      <div class="max-h-60 divide-y overflow-auto rounded-lg border">
        <For each={all().slice(0, limit())}>
          {(row, index) => (
            <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
              <input
                type="checkbox"
                checked={selected().has(row)}
                onChange={(event) => {
                  const next = new Set(selected())
                  if (event.currentTarget.checked) next.add(row)
                  else next.delete(row)
                  setSelected(next)
                }}
              />
              <bdi class="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {(typeof row.title === "string" && row.title.trim()) ||
                  t(msg("Conversation {{number}}"), { number: index() + 1 })}
              </bdi>
              <Show when={typeof row.create_time === "number"}>
                <span class="text-xs text-muted-foreground">
                  {new Date(
                    Number(row.create_time) * 1000
                  ).toLocaleDateString()}
                </span>
              </Show>
            </label>
          )}
        </For>
        <Show when={limit() < all().length}>
          <Button variant="ghost" onClick={() => setLimit(limit() + 50)}>
            <T>Show more</T>
          </Button>
        </Show>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button
          disabled={!count()}
          onClick={() =>
            props.choice.finish(all().filter((row) => selected().has(row)))
          }
        >
          {t(msg("Upload {{count}} for preview"), { count: count() })}
        </Button>
        <Button variant="outline" onClick={() => props.choice.finish()}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  )
}
