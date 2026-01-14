import { z } from "zod"

// Re-export shared types for backwards compatibility
export type {
  ContentTypeV2,
  ContentV2,
  Memory,
  ToolCallData,
  ToolCallResponse,
} from "@/types/memory"

// Import Memory type for use in internal interfaces
import type { Memory } from "@/types/memory"

// Zod schema for create_image tool result metadata
export const CreateImageResultSchema = z.object({
  title: z.string(),
})

export type CreateImageResult = z.infer<typeof CreateImageResultSchema>

interface ParamsLongTermMemoriesV2 {
  pairID?: string
  nodeCounts: number[]
  nodeThresholds?: number[]
  vector?: number[]
  query?: string // Backend will embed this for you if vector is not provided
  deepSearch?: boolean
}

interface ParamsShortTermMemoriesV2 {
  k: number
}

interface GetMemoriesV2Request {
  userID: string
  longTerm?: ParamsLongTermMemoriesV2
  shortTerm?: ParamsShortTermMemoriesV2
  stripImages: boolean
  alreadyFoundPairIDs?: string[]
}

interface MemoriesV2Response {
  longTerm?: Memory[]
  shortTerm?: Memory[]
}
