import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { getLines, getMessages } from "@/lib/fetch-event-source/parse"

export interface PromptSuggestionRequest {
  mode: "followup" | "autocomplete"
  agentId: string
  kgId?: string
  prefix: string
  suffix?: string
  skipMemories?: boolean
  memorySourceProviders?: string[]
  /** A typed draft under this parent agent; never reuse an existing thread's history. */
  newThread?: boolean
}

/** Suggestions are best effort and never retried: typing again is a new request. */
export async function streamPromptSuggestion(
  user: User,
  request: PromptSuggestionRequest,
  signal: AbortSignal,
  onDelta: (text: string) => void
): Promise<boolean> {
  const response = await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}/api/v5/prompt-suggestions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(request),
      signal,
    }
  )
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    return false

  let completed = false
  let failed = false
  let characters = 0
  const parse = getLines(
    getMessages(
      () => {},
      () => {},
      (event) => {
        if (signal.aborted || completed || failed) return
        if (event.event === "error") {
          failed = true
          return
        }
        if (event.event === "done") {
          completed = true
          return
        }
        if (event.event !== "delta") return
        try {
          const delta: unknown = JSON.parse(event.data)
          if (
            !delta ||
            typeof delta !== "object" ||
            !("text" in delta) ||
            typeof delta.text !== "string"
          ) {
            failed = true
            return
          }
          characters += delta.text.length
          if (characters > 1600) {
            failed = true
            return
          }
          onDelta(delta.text)
        } catch {
          failed = true
        }
      }
    )
  )
  const reader = response.body.getReader()
  const cancel = () => void reader.cancel().catch(() => {})
  signal.addEventListener("abort", cancel, { once: true })
  try {
    while (!signal.aborted && !completed && !failed) {
      const chunk = await reader.read()
      if (chunk.done) break
      parse(chunk.value)
    }
    return completed && !failed && !signal.aborted
  } finally {
    signal.removeEventListener("abort", cancel)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
