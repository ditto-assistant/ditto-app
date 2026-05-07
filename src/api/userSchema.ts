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

const BillingSchema = z.object({
  mode: z.enum([
    "free",
    "prepaid_manual",
    "prepaid_auto",
    "legacy_subscription",
  ]),
  creditBalanceUsd: z.number(),
  hasPaymentMethod: z.boolean(),
  hasDodoPaymentMethod: z.boolean().optional().default(false),
  hasPayAsYouGoSetup: z.boolean().optional().default(false),
  dodoSubscriptionId: z.string().optional().default(""),
  autoTopupEnabled: z.boolean(),
  autoTopupSupported: z.boolean().optional().default(false),
  autoTopupAmountCents: z.number(),
  autoTopupThresholdCents: z.number(),
  autoTopupMonthlyBudgetCents: z.number(),
  autoTopupMonthlySpentCents: z.number(),
  autoTopupBudgetPeriodStart: z.coerce.date().optional(),
  autoTopupPending: z.boolean().optional().default(false),
  autoTopupPendingAmountCents: z.number().optional().default(0),
  autoTopupPendingStartedAt: z.coerce.date().optional(),
  modelAccessTier: z.number(),
  dailyMessagesUsed: z.number().optional().default(0),
  dailyMessageLimit: z.number().optional().default(0),
  dailyWindowResetAt: z.coerce.date().optional(),
  freeMessagesUsed: z.number().optional().default(0),
  freeMessageLimit: z.number().optional().default(30),
  freeMessagesRemaining: z.number().optional().default(30),
  billingProvider: z
    .enum(["none", "dodo", "stripe"])
    .optional()
    .default("none"),
  billingPortalProvider: z
    .enum(["none", "dodo", "stripe"])
    .optional()
    .default("none"),
  checkoutProvider: z
    .enum(["none", "dodo", "stripe"])
    .optional()
    .default("dodo"),
  paymentFailedAt: z.coerce.date().optional(),
  planCode: z.enum(["", "flex", "plus", "pro", "usage"]).optional().default(""),
  planName: z.string().optional().default("No plan"),
  monthlyCreditCents: z.number().optional().default(0),
  overageEnabled: z.boolean().optional().default(true),
  overageLimitCents: z.number().optional().default(0),
  overageUsedCents: z.number().optional().default(0),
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
  onboardingDismissed: z.boolean().optional().default(false),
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
export type User = z.infer<typeof UserSchema>
