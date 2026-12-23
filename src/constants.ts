import { ModelPreferences } from "@/types/llm"

export const MOBILE_CLICK_DEBOUNCE_MS = 50
// The frozen resting-state variant: <img> rasterizers sample the animated
// source at t=0, where its entrance animation still hides every element.
export const DITTO_AVATAR = "/assets/brand-kit/svg/ditto-face.svg"
export const DITTO_APP_ICON =
  "/assets/brand-kit/svg/ditto-app-icon-tide-dark.svg"
export const DEFAULT_USER_AVATAR = "/assets/v2-onboarding/user-avatar.svg"

export const DEFAULT_MANUAL_MODEL: ModelPreferences["mainModel"] =
  "openai/gpt-6-luna"
export const DEFAULT_MANUAL_REASONING: ModelPreferences["reasoningEffort"] =
  "medium"

export const DEFAULT_PREFERENCES: ModelPreferences = {
  mainModel: "ditto/auto-balanced",
  reasoningEffort: "",
  teeOnly: false,
} as const
