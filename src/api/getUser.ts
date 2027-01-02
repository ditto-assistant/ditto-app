import { APPEARANCE_THEME_VALUES } from "@/lib/appearance"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"
import { Model } from "@/types/llm"

// Define the preferred models schema
const PreferredModelsSchema = z.object({
  mainModel: z.string() as z.ZodType<Model>,
  programmerModel: z.string() as z.ZodType<Model>,
  imageModel: z.string() as z.ZodType<Model>,
  imageModelSize: z.string(),
})

// Define the tools preferences schema
const ToolPreferencesSchema = z.object({
  imageGeneration: z.boolean(),
  googleSearch: z.boolean(),
  readLinks: z.boolean(),
  // Enables the official GitHub MCP server tools for the main chat agent.
  // Requires a connected GitHub account. ON by default once connected:
  // undefined means "never set" → treat as enabled (see useGitHubToolPreferences).
  githubTools: z.boolean().optional(),
  // Restricts GitHub tools to read-only operations when enabled. Optional with
  // no default so parsing is shape-preserving (doesn't inject phantom fields);
  // the effective default lives in useGitHubToolPreferences (?? false).
  githubReadOnly: z.boolean().optional(),
  // Forces the chat agent into Code Mode (the model writes JS that calls tools
  // as sandboxed bindings instead of receiving every tool's schema). Optional:
  // undefined means "never set" → the backend auto-switches above a tool-count
  // threshold; true forces it on, false pins direct tools. Default off in the UI.
  codeMode: z.boolean().optional(),
})

const EnterKeyBehaviorSchema = z.enum(["send", "newline"])
// Unknown future values read as the normal send, never as Send now.
const RemoteControlDeliveryModeSchema = z
  .enum(["queue", "steer"])
  .catch("queue")

const VoicePreferencesSchema = z.object({
  readAloudVoice: z.string().optional(),
  realtimeModel: z.enum(["fast", "smart"]).optional(),
})

// Ditto Code (agent execution) preferences: the OpenRouter model used for the
// user's Ditto Code runs and free-form custom instructions appended to the
// agent's system prompt. Empty strings mean "use the default model" / "no
// custom instructions".
const DittoCodePreferencesSchema = z.object({
  model: z.string().optional().default(""),
  customInstructions: z.string().optional().default(""),
  // Default execution harness for new agent jobs (#1962); "" = ditto-code.
  harness: z.string().optional(),
})

// Per-role chat typography (user bubbles vs agent messages): font family + style.
const ChatFontSchema = z.object({
  family: z.enum(["system", "serif", "mono"]).optional(),
  style: z.enum(["normal", "italic"]).optional(),
})

// Comprehensive appearance/styling preferences. `theme` is the merged scheme
// axis (light/dark/system + named presets); `accent` is a separate hue axis.
// All fields optional so partial backend payloads validate cleanly.
const AppearanceSchema = z.object({
  theme: z.enum(APPEARANCE_THEME_VALUES).catch("system").optional(),
  accent: z.object({ hue: z.number() }).nullable().optional(),
  fontFamily: z.enum(["system", "serif", "mono"]).optional(),
  fontSize: z.enum(["small", "medium", "large"]).optional(),
  textSpacing: z.enum(["tight", "normal", "relaxed"]).optional(),
  density: z.enum(["compact", "comfortable"]).optional(),
  radius: z.enum(["sharp", "default", "rounded"]).optional(),
  userChat: ChatFontSchema.optional(),
  agentChat: ChatFontSchema.optional(),
  customPalette: z.record(z.string(), z.string()).nullable().optional(),
})

const BYOKKeyStatusSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  keyHint: z.string().optional(),
})

const BillingProviderSchema = z
  .enum(["none", "stripe", "revenuecat"])
  .optional()
  .default("none")

export const ProfileLinkSchema = z.object({
  title: z.string(),
  url: z.string().url(),
})

// Chats-sidebar layout: how the rail groups rows and how it sorts them.
// Everything optional with `.catch()` so an older backend that omits the field
// parses fine, and a value from a newer build degrades to "no opinion" instead
// of failing the whole UserSchema (which would blank the account surface).
const SidebarPreferencesSchema = z.object({
  organize: z.enum(["by-agent", "one-list"]).catch("one-list").optional(),
  sort: z.enum(["priority", "updated", "manual"]).catch("updated").optional(),
})

export type SidebarPreferences = z.infer<typeof SidebarPreferencesSchema>

// Sidebar Apps tile grid layout: manual tile order and hidden app keys.
// Optional with `.catch([])` so older backends or malformed fields never
// prevent the user profile from parsing.
const ChatAppsPreferencesSchema = z.object({
  order: z.array(z.string()).catch([]).optional(),
  hiddenApps: z.array(z.string()).catch([]).optional(),
})

export type ChatAppsPreferences = z.infer<typeof ChatAppsPreferencesSchema>

// Opt-in Ditto-billed fallback for turns on the person's own API keys
// (backend pkg/services/byokfallback). Amounts are US cents; spentCents is
// this UTC month's fallback spend and is read-only.
export const BYOKFallbackPreferencesSchema = z.object({
  enabled: z.boolean().optional().default(false),
  targetKind: z.enum(["all", "provider", "model"]).optional().catch("all"),
  targetValue: z.string().optional(),
  monthlyLimitCents: z.number().int().optional(),
  spentCents: z.number().int().optional(),
})

export type BYOKFallbackPreferences = z.infer<
  typeof BYOKFallbackPreferencesSchema
>

// Define the preferences schema
const UserPreferencesSchema = z.object({
  preferredModels: PreferredModelsSchema,
  // Legacy top-level theme; kept for back-compat. New code reads `appearance`.
  theme: z.enum(["light", "dark", "system"]),
  appearance: AppearanceSchema.optional(),
  appearanceUpdatedAt: z.coerce.date().optional(),
  tools: ToolPreferencesSchema,
  enterKeyBehavior: EnterKeyBehaviorSchema.optional(),
  remoteControlDeliveryMode: RemoteControlDeliveryModeSchema.optional(),
  // Absence means enabled after this account's profile has loaded. Keep the
  // wire shape intact so an unresolved profile never becomes an opt-in.
  promptAutocomplete: z.boolean().optional(),
  // Restricts model selection and Auto routing strictly to confidential TEE
  // endpoints. Absence means off.
  teeOnly: z.boolean().optional(),
  // Opt-in Ditto-billed fallback when the person's own API key fails.
  // Absence (an older backend) means off.
  byokFallback: BYOKFallbackPreferencesSchema.optional().catch(undefined),
  voice: VoicePreferencesSchema.optional(),
  dittoCode: DittoCodePreferencesSchema.optional(),
  sidebar: SidebarPreferencesSchema.optional(),
  chatApps: ChatAppsPreferencesSchema.optional(),
  telegramAgentLabels: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .nullish()
    .catch(null),
  reasoningEffort: z
    .enum(["", "minimal", "low", "medium", "high", "xhigh"])
    .optional()
    .default(""),
  // Optional IANA timezone override (e.g., "America/New_York") used for
  // time-of-day greetings. Falls back to the browser timezone when absent.
  timezone: z.string().optional(),
})

// Define the user schema with the new preferences structure
export const UserSchema = z.object({
  balance: z.number(),
  email: z.string().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  username: z.string().optional().default(""),
  handle: z.string().optional().default(""),
  avatarURL: z.string().url().optional(),
  profileDescription: z.string().optional().default(""),
  profileLinks: z.array(ProfileLinkSchema).optional().default([]),
  subscriptionStatus: z.enum([
    "free",
    "active",
    "trialing",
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
  testBalance: z.number().optional().default(0),
  testSubscriptionStatus: z.string().optional().default("none"),
  testPlanTier: z.number().optional().default(0),
  testCurrentPeriodEnd: z.coerce.date().optional(),
  stripeCustomerID: z.string().optional(),
  billingProvider: BillingProviderSchema,
  openRouterKey: BYOKKeyStatusSchema.optional(),
  gmKey: BYOKKeyStatusSchema.optional(),
  openAIKey: BYOKKeyStatusSchema.optional(),
  claudeKey: BYOKKeyStatusSchema.optional(),
  chutesKey: BYOKKeyStatusSchema.optional(),
  engyKey: BYOKKeyStatusSchema.optional(),
  instantKey: BYOKKeyStatusSchema.optional(),
  googleAIKey: BYOKKeyStatusSchema.optional(),
  braveSearchKey: BYOKKeyStatusSchema.optional(),
  desearchKey: BYOKKeyStatusSchema.optional(),
  googleSearchKey: BYOKKeyStatusSchema.optional(),
  parallelKey: BYOKKeyStatusSchema.optional(),
  exaKey: BYOKKeyStatusSchema.optional(),
  perplexityKey: BYOKKeyStatusSchema.optional(),
  jinaKey: BYOKKeyStatusSchema.optional(),
  firecrawlKey: BYOKKeyStatusSchema.optional(),
  hippiusStorage: BYOKKeyStatusSchema.optional(),
  preferences: UserPreferencesSchema,
})

export type PreferredModels = z.infer<typeof PreferredModelsSchema>
export type ToolPreferences = z.infer<typeof ToolPreferencesSchema>
export type EnterKeyBehavior = z.infer<typeof EnterKeyBehaviorSchema>
export type RemoteControlDeliveryMode = z.infer<
  typeof RemoteControlDeliveryModeSchema
>
export type VoicePreferences = z.infer<typeof VoicePreferencesSchema>
export type DittoCodePreferences = z.infer<typeof DittoCodePreferencesSchema>
export type ProfileLink = z.infer<typeof ProfileLinkSchema>
export type User = z.infer<typeof UserSchema>

export function normalizeUserHandle(user: User): User {
  return {
    ...user,
    handle: user.handle?.trim() || user.username?.trim() || "",
  }
}

/** `expectedUserID` refuses an answer for anyone else. */
export function getUser(expectedUserID?: string): Promise<Result<User>> {
  const url = (userId: string) => `/api/v2/users/${userId}`
  return expectedUserID
    ? fetchDittoAPI(url, UserSchema, { expectedUserID })
    : fetchDittoAPI(url, UserSchema)
}
