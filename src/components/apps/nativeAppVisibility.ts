import {
  FLAG_CHAT_CONNECTORS,
  FLAG_DISCORD,
  FLAG_SLACK,
  FLAG_TELEGRAM,
  FLAG_WHATSAPP,
} from "@/api/features"

const REQUIRED_FLAGS_BY_APP: Partial<Record<string, readonly string[]>> = {
  whatsapp: [FLAG_CHAT_CONNECTORS, FLAG_WHATSAPP],
  slack: [FLAG_CHAT_CONNECTORS, FLAG_SLACK],
  discord: [FLAG_CHAT_CONNECTORS, FLAG_DISCORD],
  telegram: [FLAG_CHAT_CONNECTORS, FLAG_TELEGRAM],
}

export function isNativeAppVisible(
  slug: string,
  features: Record<string, boolean>
): boolean {
  return (REQUIRED_FLAGS_BY_APP[slug] ?? []).every(
    (flag) => features[flag] === true
  )
}
