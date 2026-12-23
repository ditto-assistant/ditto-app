import { FLAG_DISCORD } from "@/api/features"

// WhatsApp, Slack and Telegram (and the chat_connectors surface) are retired
// rollout flags: always on. Discord still rolls out behind its own flag.
const REQUIRED_FLAGS_BY_APP: Partial<Record<string, readonly string[]>> = {
  discord: [FLAG_DISCORD],
}

export function isNativeAppVisible(
  slug: string,
  features: Record<string, boolean>
): boolean {
  return (REQUIRED_FLAGS_BY_APP[slug] ?? []).every(
    (flag) => features[flag] === true
  )
}
