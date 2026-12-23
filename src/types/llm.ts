export type ModelPreferences = {
  mainModel: Model
  reasoningEffort: ReasoningEffort
  teeOnly?: boolean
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
  | "qwencloud"
  | "deepseek"
  | "nvidia"
  | "bytedance"
  | "inception"
  | "zhipu"
  | "gm"
  | "chutes"
  | "engy"
  | "instant"
  | "openrouter"
