import { z } from "zod"

export type ContentTypeV2 =
  | "text"
  | "image"
  | "application/pdf"
  | "audio/wav"
  | "audio/x-wav"
  | "audio/mp3"
  | "audio/mpeg"
  | "audio/mp4"
  | "audio/x-m4a"
  | "tool_call"
  | "tool_result"
  | "tool_result_image" // Tool result with image URL in Content field
  | "reasoning"
  | "seed_memories" // Seed memory IDs (pairIDs only) used as context

export interface ToolCallData {
  id: string
  name: string
  args: Record<string, unknown>
  rawArguments?: string // Raw streaming text before JSON parsing
}

export interface ToolCallResponse {
  id: string
  output: string // JSON string or plain text
}

// Zod schema for create_image tool result metadata
export const CreateImageResultSchema = z.object({
  title: z.string(),
})

export type CreateImageResult = z.infer<typeof CreateImageResultSchema>

export interface ContentV2 {
  type: ContentTypeV2
  content: string
  // optional fields present in some tool/file responses
  toolCall?: ToolCallData
  toolCallResponse?: ToolCallResponse
  annotations?: unknown
  id?: string
  originalFilename?: string
  // image-specific properties
  alt?: string
  // reasoning-specific properties
  isStreaming?: boolean
}

export interface Memory {
  id: string
  score: number
  timestamp: Date
  vector_distance: number
  depth: number
  similarity?: number // For KG pairs data
  children?: Memory[]
  // Content arrays - use getMemoryText() from @/lib/memory-utils to extract text
  input?: ContentV2[]
  output?: ContentV2[]
  seedMemories?: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }> // Seed memory IDs (pairIDs only) used as context
  // Image support fields
  hasImages?: boolean
  imageUrls?: string[]
}

export interface ParamsLongTermMemoriesV2 {
  pairID?: string
  nodeCounts: number[]
  nodeThresholds?: number[]
  vector?: number[]
  query?: string // Backend will embed this for you if vector is not provided
  deepSearch?: boolean
}

export interface ParamsShortTermMemoriesV2 {
  k: number
}

export interface GetMemoriesV2Request {
  userID: string
  longTerm?: ParamsLongTermMemoriesV2
  shortTerm?: ParamsShortTermMemoriesV2
  stripImages: boolean
  alreadyFoundPairIDs?: string[]
}

export interface MemoriesV2Response {
  longTerm?: Memory[]
  shortTerm?: Memory[]
}
