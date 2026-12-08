export type ChatAppRecallMode = "all" | "none" | "custom"

export interface ChatAppRecallPreference {
  mode: ChatAppRecallMode
  providers: string[]
}

export interface AgentMemorySettings {
  automaticRecall: boolean
  chatAppRecall: ChatAppRecallPreference
}

export const DEFAULT_AGENT_MEMORY_SETTINGS: AgentMemorySettings = {
  automaticRecall: true,
  chatAppRecall: { mode: "none", providers: [] },
}

export function normalizeAgentMemorySettings(
  input: Partial<AgentMemorySettings> | null | undefined
): AgentMemorySettings {
  const automaticRecall =
    typeof input?.automaticRecall === "boolean" ? input.automaticRecall : true
  const rawRecall = input?.chatAppRecall
  if (rawRecall?.mode === "all") {
    return {
      automaticRecall,
      chatAppRecall: { mode: "all", providers: [] },
    }
  }
  if (rawRecall?.mode === "custom" && Array.isArray(rawRecall.providers)) {
    const providers = [
      ...new Set(
        rawRecall.providers
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean)
      ),
    ].sort()
    if (providers.length > 0) {
      return {
        automaticRecall,
        chatAppRecall: { mode: "custom", providers },
      }
    }
  }
  return {
    automaticRecall,
    chatAppRecall: { mode: "none", providers: [] },
  }
}

export function hasServerAgentMemorySettings(
  metadata: Record<string, unknown> | null | undefined
): boolean {
  const raw = metadata?.memory
  return Boolean(raw && typeof raw === "object" && !Array.isArray(raw))
}

export function readAgentMemorySettings(
  metadata: Record<string, unknown> | null | undefined
): AgentMemorySettings {
  if (!hasServerAgentMemorySettings(metadata)) {
    return {
      automaticRecall: DEFAULT_AGENT_MEMORY_SETTINGS.automaticRecall,
      chatAppRecall: { mode: "none", providers: [] },
    }
  }
  return normalizeAgentMemorySettings(
    metadata?.memory as Partial<AgentMemorySettings>
  )
}

export function resolveAgentMemorySettings(
  metadata: Record<string, unknown> | null | undefined,
  legacyFallback?: Partial<AgentMemorySettings>
): AgentMemorySettings {
  if (hasServerAgentMemorySettings(metadata)) {
    return readAgentMemorySettings(metadata)
  }
  return normalizeAgentMemorySettings(legacyFallback)
}

export function agentMemorySettingsEqual(
  a: AgentMemorySettings,
  b: AgentMemorySettings
): boolean {
  const na = normalizeAgentMemorySettings(a)
  const nb = normalizeAgentMemorySettings(b)
  return (
    na.automaticRecall === nb.automaticRecall &&
    na.chatAppRecall.mode === nb.chatAppRecall.mode &&
    na.chatAppRecall.providers.length === nb.chatAppRecall.providers.length &&
    na.chatAppRecall.providers.every(
      (provider, index) => provider === nb.chatAppRecall.providers[index]
    )
  )
}

export const MEMORY_RECALL_STORAGE_KEY = "ditto-memory-recall"

export function readMemoryRecallPreference(): boolean {
  try {
    return localStorage.getItem(MEMORY_RECALL_STORAGE_KEY) !== "off"
  } catch {
    return true
  }
}

export function writeMemoryRecallPreference(enabled: boolean): void {
  try {
    localStorage.setItem(MEMORY_RECALL_STORAGE_KEY, enabled ? "on" : "off")
  } catch {
    // The current page can still honor the preference when storage is blocked.
  }
}

export const CHAT_APP_RECALL_STORAGE_KEY = "ditto-memory-chat-apps"

export function readChatAppRecallPreference(): ChatAppRecallPreference {
  try {
    const raw = localStorage.getItem(CHAT_APP_RECALL_STORAGE_KEY)
    if (!raw) return { mode: "none", providers: [] }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object") {
      return { mode: "none", providers: [] }
    }
    const value = parsed as { mode?: unknown; providers?: unknown }
    if (value.mode === "all" || value.mode === "none") {
      return { mode: value.mode, providers: [] }
    }
    if (value.mode === "custom" && Array.isArray(value.providers)) {
      return {
        mode: "custom",
        providers: [
          ...new Set(
            value.providers.filter((item) => typeof item === "string")
          ),
        ],
      }
    }
  } catch {
    // Storage is only a convenience. Keep the safe, useful default.
  }
  return { mode: "none", providers: [] }
}

export function writeChatAppRecallPreference(
  preference: ChatAppRecallPreference
): void {
  try {
    localStorage.setItem(
      CHAT_APP_RECALL_STORAGE_KEY,
      JSON.stringify(preference)
    )
  } catch {
    // The current page can still honor the preference when storage is blocked.
  }
}

export function selectedChatAppProviders(
  preference: ChatAppRecallPreference
): string[] {
  if (preference.mode === "all") return ["*"]
  if (preference.mode === "none") return []
  return preference.providers
}

export function chatAppProviderIsSelected(
  preference: ChatAppRecallPreference,
  provider: string
): boolean {
  return (
    preference.mode === "all" ||
    (preference.mode === "custom" && preference.providers.includes(provider))
  )
}

export function pruneChatAppRecallPreference(
  preference: ChatAppRecallPreference,
  availableProviders: string[]
): ChatAppRecallPreference {
  if (preference.mode !== "custom") return preference

  const available = new Set(availableProviders)
  const providers = [
    ...new Set(preference.providers.filter((item) => available.has(item))),
  ].sort()
  if (
    providers.length === preference.providers.length &&
    providers.every(
      (provider, index) => provider === preference.providers[index]
    )
  ) {
    return preference
  }
  if (providers.length === 0) return { mode: "none", providers: [] }
  return { mode: "custom", providers }
}

export function toggleChatAppProvider(
  preference: ChatAppRecallPreference,
  provider: string,
  enabled: boolean,
  availableProviders: string[]
): ChatAppRecallPreference {
  const available = new Set(availableProviders)
  const selected = new Set(
    preference.mode === "all"
      ? availableProviders
      : preference.mode === "custom"
        ? preference.providers.filter((item) => available.has(item))
        : []
  )
  if (enabled) selected.add(provider)
  else selected.delete(provider)
  if (selected.size === 0) return { mode: "none", providers: [] }
  if (
    availableProviders.length > 0 &&
    availableProviders.every((item) => selected.has(item))
  ) {
    return { mode: "all", providers: [] }
  }
  return { mode: "custom", providers: [...selected].sort() }
}
