export type ModelPreferences = {
  mainModel: Model
  memory: MemoryPreferences
  reasoningEffort: ReasoningEffort
}

export type ReasoningEffort = "" | "low" | "medium" | "high"

export type Model = string

export type Vendor =
  | "openai"
  | "anthropic"
  | "google"
  | "mistral"
  | "meta"
  | "cerebras"
  | "xai"
  | "moonshotai"

export type MemoryPreferences = {
  shortTermMemoryCount: number
}
