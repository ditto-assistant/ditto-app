import { ModelPreferences } from "@/types/llm"

export const MOBILE_CLICK_DEBOUNCE_MS = 50
export const DITTO_AVATAR = "/icons/round/ditto-avatar-192x192.png"
export const DEFAULT_USER_AVATAR = "/icons/round/user-avatar-192x192.png"

export const DEFAULT_PREFERENCES: ModelPreferences = {
  // Uses short name format (not openrouter format like "openai/gpt-oss-120b")
  // because the backend queries by the 'name' column, not 'openrouter_name'
  mainModel: "gpt-oss-120b",
  memory: {
    shortTermMemoryCount: 15,
    longTermMemoryChain: [4, 3],
  },
} as const

export const MEMORY_CONFIG = {
  shortTerm: {
    min: 0,
    max: 15,
    step: 1,
  },
  longTerm: {
    min: 0,
    max: 8,
    step: 1,
    maxChainLength: 2,
  },
} as const
