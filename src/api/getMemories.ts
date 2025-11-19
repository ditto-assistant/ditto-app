import { Result } from "@/types/common"
import { routes } from "@/firebaseConfig"
import { getToken } from "@/api/auth"
import { z } from "zod"

export type ContentTypeV2 =
  | "text"
  | "image"
  | "application/pdf"
  | "audio/wav"
  | "audio/mp3"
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
  prompt?: string
  response?: string
  timestamp: Date
  vector_distance: number
  depth: number
  similarity?: number // For KG pairs data
  children?: Memory[]
  // v2 fields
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

export async function getMemories(
  params: GetMemoriesV2Request,
  accept: "application/json"
): Promise<Result<MemoriesV2Response>>
export async function getMemories(
  params: GetMemoriesV2Request,
  accept: "text/plain"
): Promise<Result<string>>
export async function getMemories(
  params: GetMemoriesV2Request,
  accept: "application/json" | "text/plain"
): Promise<Result<MemoriesV2Response | string>> {
  if (!params.longTerm && !params.shortTerm) {
    return { err: "No memories requested" }
  }
  const tok = await getToken()
  if (tok.err) {
    console.error(tok.err)
    return { err: "Unable to get token" }
  }
  if (!tok.ok) {
    return { err: "No token" }
  }

  try {
    const response = await fetch(routes.memories, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tok.ok.token}`,
        Accept: accept,
      },
      body: JSON.stringify(params),
    })

    if (response.ok) {
      if (accept === "application/json") {
        const data = (await response.json()) as MemoriesV2Response
        return { ok: data }
      } else {
        return { ok: await response.text() }
      }
    } else {
      return {
        err: `Unable to retrieve memories. Error: ${response.status}`,
      }
    }
  } catch (error) {
    console.error(error)
    return { err: `Unable to retrieve memories. Error: ${error}` }
  }
}
