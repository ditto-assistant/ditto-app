import { z } from "zod"
import type { Model } from "@/types/llm"

const PreferredModelsSchema = z.object({
  mainModel: z.string() as z.ZodType<Model>,
  programmerModel: z.string() as z.ZodType<Model>,
  imageModel: z.string() as z.ZodType<Model>,
  imageModelSize: z.string(),
})

const ToolPreferencesSchema = z.object({
  imageGeneration: z.boolean(),
  googleSearch: z.boolean(),
  readLinks: z.boolean(),
})

const MemoryPreferencesSchema = z.object({
  shortTermMemoryCount: z.number(),
  longTermMemoryChain: z.array(z.number()).optional(),
})

const EnterKeyBehaviorSchema = z.enum(["send", "newline"])

export const BillingSchema = z.object({
  mode: z.enum([
    "free",
    "prepaid_manual",
    "prepaid_auto",
    "legacy_subscription",
  ]),
  freeMessagesRemaining: z.number(),
  creditBalanceUsd: z.number(),
  hasPaymentMethod: z.boolean(),
  bonusGranted: z.boolean(),
  autoTopupEnabled: z.boolean(),
  autoTopupAmountCents: z.number(),
  autoTopupThresholdCents: z.number(),
  autoTopupMonthlyBudgetCents: z.number(),
  autoTopupMonthlySpentCents: z.number(),
  autoTopupBudgetPeriodStart: z.coerce.date().optional(),
  modelAccessTier: z.number(),
})

const UserPreferencesSchema = z.object({
  preferredModels: PreferredModelsSchema,
  theme: z.enum(["light", "dark", "system"]),
  tools: ToolPreferencesSchema,
  memory: MemoryPreferencesSchema,
  enterKeyBehavior: EnterKeyBehaviorSchema.optional(),
  reasoningEffort: z
    .enum(["", "minimal", "low", "medium", "high", "xhigh"])
    .optional()
    .default(""),
})

export const UserSchema = z.object({
  balance: z.number(),
  email: z.string().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  subscriptionStatus: z.enum([
    "free",
    "active",
    "incomplete",
    "incomplete_expired",
    "past_due",
    "canceled",
    "unpaid",
  ]),
  currentPeriodEnd: z.coerce.date().optional(),
  cancelAtPeriodEnd: z.boolean(),
  trialEnd: z.coerce.date().optional(),
  planTier: z.number(),
  stripeCustomerID: z.string().optional(),
  billing: BillingSchema,
  preferences: UserPreferencesSchema,
})

export type PreferredModels = z.infer<typeof PreferredModelsSchema>
export type ToolPreferences = z.infer<typeof ToolPreferencesSchema>
export type MemoryPreferences = z.infer<typeof MemoryPreferencesSchema>
export type EnterKeyBehavior = z.infer<typeof EnterKeyBehaviorSchema>
export type Billing = z.infer<typeof BillingSchema>
export type User = z.infer<typeof UserSchema>
