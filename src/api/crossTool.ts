import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The cross-tool setup for people who arrive from a paid ad (DITTO-2748): the
 * AI tools they chose, the project brief they saved (an ordinary Ditto
 * memory), which connected tools have read it, and whether the ad's promise is
 * verified. The backend observes connections and retrievals itself
 * (pkg/services/onboarding/crosstool.go); the app only reports what it alone
 * can see through `recordCrossToolEvent`.
 */

/** Intents the landing page sends, one per ad (landing-astro paid-campaign.json). */
export const CROSS_TOOL_INTENTS = [
  "one-memory",
  "switch-ai",
  "tell-once",
] as const
export type CrossToolIntent = (typeof CROSS_TOOL_INTENTS)[number]

export function isCrossToolIntent(value: unknown): value is CrossToolIntent {
  return CROSS_TOOL_INTENTS.includes(value as CrossToolIntent)
}

/** AI tools with a verified OAuth setup; ids match the backend's SetupTools. */
export const SETUP_TOOLS = [
  "claude",
  "chatgpt",
  "cursor",
  "claude-code",
  "codex",
] as const
export type SetupTool = (typeof SETUP_TOOLS)[number]

/** Tools someone may say they are leaving (never connected). */
export const LEAVING_TOOLS = [
  "chatgpt",
  "claude",
  "gemini",
  "cursor",
  "claude-code",
  "codex",
  "copilot",
  "other",
] as const
export type LeavingTool = (typeof LEAVING_TOOLS)[number]

export const BriefSchema = z.object({
  project: z.string().default(""),
  decision: z.string().default(""),
  nextStep: z.string().default(""),
  handoff: z.string().default(""),
})
export type Brief = z.infer<typeof BriefSchema>

const SavedBriefSchema = BriefSchema.extend({
  /** The memory's text when it was edited elsewhere and no longer reads as a brief. */
  text: z.string().optional(),
  memoryId: z.string(),
  revision: z.number().int(),
  savedAt: z.string(),
})
export type SavedBrief = z.infer<typeof SavedBriefSchema>

const ToolConnectionSchema = z.object({
  tool: z.string(),
  name: z.string().default(""),
  connectedAt: z.string().nullable().default(null),
  lastUsedAt: z.string().nullable().default(null),
  retrievedAt: z.string().nullable().default(null),
})
export type ToolConnection = z.infer<typeof ToolConnectionSchema>

export const CrossToolSchema = z.object({
  intent: z.string().default(""),
  campaign: z.string().default(""),
  creative: z.string().default(""),
  plan: z
    .object({
      tools: z.array(z.string()).nullable().default([]),
      leaving: z.string().default(""),
    })
    .default({ tools: [], leaving: "" })
    .transform((plan) => ({ tools: plan.tools ?? [], leaving: plan.leaving })),
  brief: SavedBriefSchema.nullable().default(null),
  connections: z
    .array(ToolConnectionSchema)
    .nullable()
    .default([])
    .transform((list) => list ?? []),
  outcome: z
    .object({
      completed: z.boolean().default(false),
      at: z.string().nullable().default(null),
      tools: z.array(z.string()).nullable().default([]),
    })
    .default({ completed: false, at: null, tools: [] })
    .transform((outcome) => ({ ...outcome, tools: outcome.tools ?? [] })),
  required: z.number().int().default(1),
  sampleViewed: z.boolean().default(false),
})
export type CrossTool = z.infer<typeof CrossToolSchema>

export const CROSS_TOOL_PATH = "/api/v5/onboarding/cross-tool"

export const getCrossTool = () =>
  fetchDittoAPIOrThrow(CROSS_TOOL_PATH, CrossToolSchema, { cache: "no-store" })

export const putCrossToolPlan = (plan: {
  tools: SetupTool[]
  leaving?: LeavingTool | ""
}) =>
  fetchDittoAPIOrThrow(`${CROSS_TOOL_PATH}/plan`, CrossToolSchema, {
    method: "PUT",
    body: { tools: plan.tools, leaving: plan.leaving ?? "" },
  })

/** Called only from the person's explicit Save. */
export const putCrossToolBrief = (brief: Brief) =>
  fetchDittoAPIOrThrow(`${CROSS_TOOL_PATH}/brief`, CrossToolSchema, {
    method: "PUT",
    body: brief,
  })

export const deleteCrossToolBrief = () =>
  fetchDittoAPIOrThrow(`${CROSS_TOOL_PATH}/brief`, CrossToolSchema, {
    method: "DELETE",
  })

/** Events only the app can see. Props carry ids and codes, never brief text. */
export type CrossToolClientEvent =
  | { event: "setup_started"; props?: { step?: string } }
  | { event: "connection_attempted"; props: { tool: SetupTool } }
  | {
      event: "connection_failed"
      props: { tool: SetupTool; reason: ConnectionFailureReason }
    }
  | { event: "connection_skipped"; props?: { tool?: SetupTool } }
  | { event: "sample_viewed" }

export const CONNECTION_FAILURE_REASONS = [
  "no_option",
  "plan",
  "sign_in",
  "no_response",
  "other",
] as const
export type ConnectionFailureReason =
  (typeof CONNECTION_FAILURE_REASONS)[number]

export const recordCrossToolEvent = (event: CrossToolClientEvent) =>
  fetchDittoAPIOrThrow("/api/v5/onboarding/events", z.unknown(), {
    method: "POST",
    body: {
      event: event.event,
      props: "props" in event ? (event.props ?? {}) : {},
    },
  })
