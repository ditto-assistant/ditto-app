import type { TokenUsage } from "@/api/LLM"
import type { ContentV2 } from "@/api/getMemories"

export function parseMessageTokenUsage(
  content: string
): TokenUsage | undefined {
  let usage: TokenUsage
  try {
    usage = JSON.parse(content)
  } catch {
    return undefined
  }
  if (
    typeof usage?.inputTokens !== "number" ||
    typeof usage?.outputTokens !== "number" ||
    typeof usage?.model !== "string" ||
    typeof usage?.agentTurns !== "number" ||
    typeof usage?.costCredits !== "number" ||
    typeof usage?.billed !== "boolean" ||
    typeof usage?.costAvailable !== "boolean"
  )
    return undefined
  return usage
}

export function messageTokenUsage(
  parts: readonly ContentV2[] | undefined
): TokenUsage | undefined {
  if (!parts) return undefined
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]!
    if (part.type !== "token_usage") continue
    const usage = parseMessageTokenUsage(part.content ?? "")
    if (usage) return usage
  }
  return undefined
}
