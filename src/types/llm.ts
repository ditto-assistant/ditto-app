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
  | "openrouter"
  | "chatgpt"

export type MemoryPreferences = {
  shortTermMemoryCount: number
}
