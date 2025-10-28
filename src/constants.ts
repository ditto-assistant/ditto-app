import { ModelPreferences } from "@/types/llm"

export const MOBILE_CLICK_DEBOUNCE_MS = 50
export const IMAGE_PLACEHOLDER_IMAGE = "/placeholders/image-loading-192.png"
export const DITTO_LOGO = "/icons/round/android-chrome-192x192.png"
export const BRAND_TEXT = "Hey Ditto"
export const DITTO_AVATAR = "/icons/round/ditto-avatar-192x192.png"
export const DEFAULT_USER_AVATAR = "/icons/round/user-avatar-192x192.png"
export const NOT_FOUND_IMAGE = "/placeholders/not-found-192.png"

export const DEFAULT_PREFERENCES: ModelPreferences = {
  mainModel: "meta/llama-3.3-70b-instruct-maas",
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
