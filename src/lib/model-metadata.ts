import type { ImageModel, LLMModel } from "@/api/services"

export function hasReliableModelStats(model: LLMModel | ImageModel) {
  return model.characterClass !== "openrouter"
}
