export type ModelPreferences = {
  mainModel: Model
  memory: MemoryPreferences
  reasoningEffort: ReasoningEffort
}

export type ReasoningEffort =
  | ""
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"

export type Model = string

export type Vendor =
  | "openai"
  | "anthropic"
  | "google"
  | "google-ai"
  | "mistral"
  | "meta"
  | "cerebras"
  | "xai"
  | "moonshotai"
  | "qwen"
  | "deepseek"
  | "nvidia"
  | "bytedance"
  | "inception"
  | "zhipu"
  | "gm"
  | "chutes"
  | "engy"
  | "openrouter"

export type MemoryPreferences = {
  shortTermMemoryCount: number
}
