export type ModelPreferences = {
  mainModel: Model
  memory: MemoryPreferences
}

export type Model = string

export type Vendor =
  | "openai"
  | "anthropic"
  | "google"
  | "mistral"
  | "meta"
  | "cerebras"

export type MemoryPreferences = {
  shortTermMemoryCount: number
  longTermMemoryChain: number[]
}
