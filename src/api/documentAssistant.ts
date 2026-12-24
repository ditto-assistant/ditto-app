import type { User } from "firebase/auth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { AuthRequiredError, ResponseValidationError } from "@/types/errors"

export interface DocumentAssistantRequest {
  user: User
  systemPrompt: string
  prompt: string
  signal: AbortSignal
  /** Plain text Q&A only. Structured proposals must validate before display. */
  onText?: (text: string) => void
  model?: "gpt-4o" | "gpt-4.1"
}

const MAX_INPUT_BYTES = 200_000
const MAX_RESPONSE_BYTES = 512_000
const REQUEST_TIMEOUT_MS = 180_000

/**
 * The existing stateless endpoint has no tools, conversation writes, or document
 * writes. Do not fall back to the chat-agent endpoint: a model instruction is
 * not a substitute for a server-enforced absence of mutation capabilities.
 * Its supported model catalog is distinct from the user's chat model picker.
 */
export async function requestDocumentAssistant({
  user,
  systemPrompt,
  prompt,
  signal,
  onText,
  model = "gpt-4o",
}: DocumentAssistantRequest): Promise<string> {
  if (!user?.uid) throw new AuthRequiredError()
  signal.throwIfAborted()
  if (!systemPrompt.trim() || !prompt.trim()) {
    throw new ResponseValidationError("Add an instruction for this document.")
  }
  if (
    new TextEncoder().encode(systemPrompt + prompt).byteLength > MAX_INPUT_BYTES
  ) {
    throw new ResponseValidationError(
      "This document is too large for one edit. Select a smaller section."
    )
  }

  // Resolve both the principal and backend before awaiting token acquisition.
  const url = `${getAPIBaseURL()}/v1/prompt`
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  signal.addEventListener("abort", cancel, { once: true })
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("The document edit timed out.", "TimeoutError")
      ),
    REQUEST_TIMEOUT_MS
  )

  try {
    const response = await fetchWithDittoHeadersForUser(user, url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/plain" },
      body: JSON.stringify({
        userID: user.uid,
        model,
        userPrompt: prompt,
        systemPrompt,
      }),
      signal: controller.signal,
    })
    if (response.status === 401) throw new AuthRequiredError()

    if (!response.ok && !response.body)
      throw parseDittoErrorResponse(response, "")
    const reader = response.body?.getReader()
    if (!reader) {
      throw new ResponseValidationError(
        "Ditto returned an empty edit. Please try again."
      )
    }
    const decoder = new TextDecoder()
    let bytes = 0
    let output = ""
    try {
      while (true) {
        controller.signal.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > MAX_RESPONSE_BYTES) {
          controller.abort()
          if (!response.ok) throw parseDittoErrorResponse(response, output)
          throw new ResponseValidationError(
            "The edit was too large. Try editing a smaller section."
          )
        }
        output += decoder.decode(value, { stream: true })
        if (response.ok && !controller.signal.aborted) onText?.(output)
      }
      const tail = decoder.decode()
      output += tail
      if (tail && response.ok && !controller.signal.aborted) onText?.(output)
    } finally {
      reader.releaseLock()
    }
    controller.signal.throwIfAborted()
    if (!response.ok) throw parseDittoErrorResponse(response, output)
    if (!output.trim()) {
      throw new ResponseValidationError(
        "Ditto returned an empty edit. Please try again."
      )
    }
    // The controller validates the complete structured response. Never return
    // a partial stream as an edit if cancellation or a network failure occurs.
    return output
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener("abort", cancel)
  }
}
