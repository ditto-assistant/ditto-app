export const CHAT_SIDEBAR_CONNECTOR_PROVIDERS: ReadonlySet<string> = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
  "googlemessages",
  "groupme",
])

export function normalizeChatSidebarProvider(
  provider: string | undefined
): string {
  return (provider ?? "").trim().toLowerCase().replace(/[ _-]/g, "")
}

export function isChatSidebarConnectorProvider(
  provider: string | undefined
): boolean {
  return CHAT_SIDEBAR_CONNECTOR_PROVIDERS.has(
    normalizeChatSidebarProvider(provider)
  )
}
