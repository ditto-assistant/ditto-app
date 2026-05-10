import type { LLMModel } from "@/api/services"
import { DEFAULT_PREFERENCES } from "@/constants"
import type { Model } from "@/types/llm"

export const DEFAULT_MAIN_MODEL_DETAILS: LLMModel = {
  name: DEFAULT_PREFERENCES.mainModel,
  displayName: "Gemini 3.1 Lite",
  description:
    "Gemini 3.1 Flash Lite is Google's high-efficiency model optimized for high-volume use cases at half the cost of Flash.",
  version: "1.0",
  provider: "google",
  modelFamily: "gemini-3",
  modelFamilyDisplayName: "Gemini 3.1",
  modelFlavor: "Lite",
  speedLevel: 10,
  intelligenceLevel: 7,
  creativityLevel: 7,
  staminaLevel: 10,
  characterClass: "Balanced",
  personality: "Helpful and friendly",
  specialAbility: "Fast responses",
  strengths: "High-volume everyday chat",
  weaknesses: "Less capable than Gemini 3.1 Pro on complex reasoning",
  avatarStyle: DEFAULT_PREFERENCES.mainModel,
  minimumTier: 0,
  supportsTools: true,
  isDateTagged: true,
  isDisabled: false,
  attachableImageCount: 20,
  costPerMillionInputTokens: 0.25,
  costPerMillionOutputTokens: 1.5,
  maxReasoningLevel: 5,
}

export function getBundledLLMModelDetails(modelName?: Model) {
  return modelName === DEFAULT_MAIN_MODEL_DETAILS.name
    ? DEFAULT_MAIN_MODEL_DETAILS
    : undefined
}
