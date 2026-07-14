import { ModelPreferences } from "@/types/llm"

export const MOBILE_CLICK_DEBOUNCE_MS = 50
export const DITTO_AVATAR = "/assets/originals/paperditto.svg"
export const DEFAULT_USER_AVATAR = "/assets/originals/user-avatar.png"

export const DEFAULT_PREFERENCES: ModelPreferences = {
  mainModel: "openai/gpt-5.6-luna",
  memory: {
    shortTermMemoryCount: 15,
  },
  reasoningEffort: "medium",
} as const

export const MEMORY_CONFIG = {
  shortTerm: {
    min: 0,
    max: 15,
    step: 1,
  },
} as const
