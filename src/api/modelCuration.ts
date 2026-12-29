import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const DittoModelPickSchema = z.object({
  modelId: z.string(),
  rank: z.number(),
  label: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export const ModelCurationResponseSchema = z.object({
  dittoPicks: z.array(DittoModelPickSchema),
  starredModelIds: z.array(z.string()),
})

export const UserAcknowledgementSchema = z.object({
  acknowledgementKey: z.string(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
})

export const UserAcknowledgementsResponseSchema = z.object({
  acknowledgements: z.array(UserAcknowledgementSchema),
})

const StarModelResponseSchema = z.object({
  modelId: z.string(),
})

export const SaveAcknowledgementResponseSchema = UserAcknowledgementSchema

export type ModelCurationResponse = z.infer<typeof ModelCurationResponseSchema>
export type UserAcknowledgement = z.infer<typeof UserAcknowledgementSchema>
export type UserAcknowledgementsResponse = z.infer<
  typeof UserAcknowledgementsResponseSchema
>
export type StarModelResponse = z.infer<typeof StarModelResponseSchema>
export type SaveUserAcknowledgementInput = {
  acknowledgementKey: string
  metadata?: Record<string, unknown>
}

export async function starModel(modelId: string) {
  return await fetchDittoAPIOrThrow(
    "/api/v5/models/stars",
    StarModelResponseSchema,
    {
      method: "PUT",
      body: { modelId },
    }
  )
}

export async function unstarModel(modelId: string) {
  return await fetchDittoAPIOrThrow(
    `/api/v5/models/stars?modelId=${encodeURIComponent(modelId)}`,
    StarModelResponseSchema,
    {
      method: "DELETE",
    }
  )
}

export async function saveUserAcknowledgement(
  input: SaveUserAcknowledgementInput,
  user: User
) {
  return await fetchDittoAPIOrThrow(
    "/api/v5/user-acknowledgements",
    SaveAcknowledgementResponseSchema,
    {
      method: "PUT",
      body: input,
      user,
    }
  )
}
