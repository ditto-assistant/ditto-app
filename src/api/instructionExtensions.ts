import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

const ScopeSchema = z.object({
  userId: z.string(),
  agentId: z.string().optional(),
  kgId: z.string().optional(),
})
export const InstructionExtensionSchema = z.object({
  key: z.string(),
  title: z.string(),
  text: z.string(),
  syncQuery: z.string().optional(),
  syncKind: z.enum(["context", "preference"]).optional(),
  syncStatus: z.string().optional(),
  context: z
    .array(
      z.object({
        memoryId: z.string(),
        text: z.string(),
        observedAt: z.string(),
      })
    )
    .optional(),
  enabled: z.boolean(),
  origin: z.enum(["user", "inferred", "personality"]),
  updatedAt: z.string(),
  evidence: z
    .array(
      z.object({
        memoryId: z.string(),
        scope: ScopeSchema,
        observedAt: z.string(),
        directPreference: z.boolean(),
      })
    )
    .nullable(),
})
export const InstructionSettingsSchema = z.object({
  enabled: z.boolean(),
  syncEnabled: z.boolean(),
  cadence: z.enum(["daily", "weekly", "monthly"]),
  extensions: z.array(InstructionExtensionSchema),
})
export const InstructionViewSchema = z.object({
  scope: ScopeSchema,
  settings: InstructionSettingsSchema,
  revision: z.number(),
  eligible: z.boolean(),
  status: z.string(),
  nextSyncAt: z.string(),
  effective: z.array(InstructionExtensionSchema),
  effectivePrompt: z.string(),
})
export type InstructionView = z.infer<typeof InstructionViewSchema>
export type InstructionSettings = z.infer<typeof InstructionSettingsSchema>
export function instructionUrl(agentId = "", kgId = "") {
  return agentId
    ? "/api/v5/chat-agents/" +
        encodeURIComponent(agentId) +
        "/instruction-extensions?kg=" +
        encodeURIComponent(kgId)
    : "/api/v5/instruction-extensions"
}
export function saveInstructionExtensions(
  url: string,
  settings: InstructionSettings,
  revision: number,
  user: User
) {
  return fetchDittoAPI(url, InstructionViewSchema, {
    user,
    method: "PUT",
    body: { settings, revision },
  })
}
