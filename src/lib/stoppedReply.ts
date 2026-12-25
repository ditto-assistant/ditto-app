import { feedAddress, fetchFullPartText } from "@/api/conversationFeed"
import { STOPPED_REPLY_MESSAGE } from "@/lib/chatSocketBridge"
import type { Memory } from "@/types/memory"

/**
 * Whether the person stopped this reply. A saved turn carries the flag; a
 * turn stopped in this session has only the marker until it is read back.
 */
export function isStoppedReply(
  message: Pick<Memory, "tokenUsage" | "output">
): boolean {
  return (
    !!message.tokenUsage?.stopped ||
    !!message.output?.some((part) => part.content === STOPPED_REPLY_MESSAGE)
  )
}

/**
 * Whether sending the prompt again as text repeats the whole message. One
 * with attachments does not: the resend would silently leave the files out.
 */
export function hasResendablePrompt(message: Pick<Memory, "input">): boolean {
  const parts = message.input ?? []
  return (
    parts.every((part) => part.type === "text") &&
    parts.some((part) => part.truncated || part.deferred || part.content.trim())
  )
}

/** The whole prompt, reading the rest of a long one the feed sent cut. */
export async function readWholePrompt(
  message: Pick<Memory, "id" | "input" | "feed">
): Promise<string> {
  const address = feedAddress(message)
  const texts = await Promise.all(
    (message.input ?? []).map((part) => {
      if (!part.truncated && !part.deferred) return part.content
      // Never send a cut prompt as if it were the whole one.
      if (!address) throw new Error("No feed address to read the prompt from")
      return fetchFullPartText(address, part, "input")
    })
  )
  return texts.join("\n").trim()
}
