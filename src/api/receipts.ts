import { z } from "zod"

// Mirrors pkg/api/v5/app_endpoints.go ReceiptsResponse: the signed-in user's
// receipts across billing legs, with the app that spent them when a
// third-party app did (under the user's credits:spend consent).

export const ReceiptSchema = z.object({
  id: z.number(),
  timestamp: z.string(),
  leg: z.string(),
  serviceName: z.string().optional(),
  appID: z.string().optional(),
  model: z.string().optional(),
  provider: z.string().optional(),
  billing: z.string().optional(),
  dittoTokens: z.number().default(0),
  estimatedTokens: z.number().default(0),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  totalTokens: z.number().default(0),
  cachedInputTokens: z.number().default(0),
})
export type Receipt = z.infer<typeof ReceiptSchema>

export const ReceiptSummaryLineSchema = z.object({
  leg: z.string(),
  appID: z.string().optional(),
  appName: z.string().optional(),
  calls: z.number().default(0),
  dittoTokens: z.number().default(0),
  estimatedTokens: z.number().default(0),
})
export type ReceiptSummaryLine = z.infer<typeof ReceiptSummaryLineSchema>

export const ReceiptsResponseSchema = z.object({
  since: z.string().optional(),
  receipts: z.array(ReceiptSchema).default([]),
  summary: z.array(ReceiptSummaryLineSchema).default([]),
  limit: z.number().optional(),
  offset: z.number().optional(),
})
export type ReceiptsResponse = z.infer<typeof ReceiptsResponseSchema>

export const RECEIPT_LEGS = ["", "ditto", "byok", "covered"] as const
export type ReceiptLeg = (typeof RECEIPT_LEGS)[number]

export function receiptsPath(args: {
  leg?: string
  app?: string
  days?: number
  limit?: number
  offset?: number
}): string {
  const params = new URLSearchParams()
  if (args.leg) params.set("leg", args.leg)
  if (args.app) params.set("app", args.app)
  params.set("days", String(args.days ?? 30))
  params.set("limit", String(args.limit ?? 100))
  if (args.offset) params.set("offset", String(args.offset))
  return `/api/v5/me/receipts?${params.toString()}`
}
