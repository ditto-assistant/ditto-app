import { simulatorScenario } from "./simulatorScenario"
import { simulatorFlagOverrides } from "./simulatorFlags"

/** Deterministic streamed fixture for composer interaction/geometry QA.
 * ?scenario=prompt-autocomplete enables the flag only in this QA scenario.
 * ?suggestion=none|multiline|long exercises abstention and wrapping.
 */
export function mockPromptSuggestions(options: RequestInit): Response {
  if (
    simulatorScenario() !== "prompt-autocomplete" &&
    simulatorFlagOverrides().prompt_autocomplete !== true
  )
    return new Response(null, { status: 404 })
  const body = typeof options.body === "string" ? JSON.parse(options.body) : {}
  const variant = new URLSearchParams(window.location.search).get("suggestion")
  // A bulleted draft gets its next item, as the server would answer.
  const inList = /\n[ \t]*[-*+] \S[^\n]*$/.test(String(body.prefix))
  const candidate = inList
    ? "\n- charge the phone"
    : variant === "none" || String(body.prefix).includes("[no-suggestion]")
      ? ""
      : variant === "multiline"
        ? "Turn those decisions into a checklist.\nInclude owners and next steps."
        : variant === "long"
          ? "Turn those decisions into a short checklist with named owners, the next step for each person, the questions that still need an answer, and a practical order for the work we can start this week."
          : body.mode === "followup"
            ? "Turn those decisions into a short checklist with owners and next steps."
            : " with the decisions, open questions, and the next step for each owner."
  const chunks = candidate.match(/[\s\S]{1,12}/g) ?? []
  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = () => {
        if (closed) return
        if (options.signal?.aborted) {
          closed = true
          controller.close()
          return
        }
        const text = chunks.shift()
        if (text) {
          controller.enqueue(
            encoder.encode(
              `event: delta\ndata: ${JSON.stringify({ text })}\n\n`
            )
          )
          timer = setTimeout(emit, 55)
        } else {
          controller.enqueue(
            encoder.encode(
              'event: done\ndata: {"reason":"complete","model":"simulator"}\n\n'
            )
          )
          closed = true
          controller.close()
        }
      }
      timer = setTimeout(emit, 55)
    },
    cancel() {
      closed = true
      clearTimeout(timer)
    },
  })
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
  })
}
