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
/**
 * The legacy "Instruction keeper" agent. Learning is Main Ditto's workflow
 * now (DITTO-3245): the agent is never offered, though its history is kept.
 */
export const LEGACY_INSTRUCTION_KEEPER_ID = "ditto-instruction-sync"
/** A session that belongs to the legacy keeper: its main thread or any of its threads. */
export function isLegacyInstructionKeeperSession(session: {
  id: string
  agentId?: string | null
}): boolean {
  return (
    session.id === LEGACY_INSTRUCTION_KEEPER_ID ||
    session.agentId === LEGACY_INSTRUCTION_KEEPER_ID
  )
}
/**
 * The scheduled preference-learning workflow. Codes are strings, not enums,
 * so a newer backend's code falls back to generic copy instead of failing
 * the whole view. Older backends omit the field.
 */
export const InstructionLearningSchema = z.object({
  state: z.string(),
  pausedBy: z.string().optional(),
  nextCheckAt: z.string().nullable().optional(),
  lastRun: z
    .object({
      at: z.string().nullable().optional(),
      outcome: z.string(),
      reason: z.string().optional(),
    })
    .nullable()
    .optional(),
  sources: z.number().optional(),
})
export type InstructionLearning = z.infer<typeof InstructionLearningSchema>
export const InstructionViewSchema = z.object({
  scope: ScopeSchema,
  settings: InstructionSettingsSchema,
  revision: z.number(),
  eligible: z.boolean(),
  status: z.string(),
  nextSyncAt: z.string(),
  learning: InstructionLearningSchema.optional(),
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
