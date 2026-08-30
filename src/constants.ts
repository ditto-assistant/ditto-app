import { ModelPreferences } from "@/types/llm"

export const MOBILE_CLICK_DEBOUNCE_MS = 50
// The frozen resting-state variant: <img> rasterizers sample the animated
// source at t=0, where its entrance animation still hides every element.
export const DITTO_AVATAR = "/assets/v2-onboarding/ditto-glyph-static.svg"
export const DEFAULT_USER_AVATAR = "/assets/v2-onboarding/user-avatar.svg"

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
