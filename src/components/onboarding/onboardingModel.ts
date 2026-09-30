import type { OnboardingCredits, OnboardingRole } from "@/api/onboardingProfile"

/**
 * The unified onboarding flow, as data.
 *
 * One flow serves every entry: a plain signup, a visitor who arrived from a
 * template landing page (`?template=` / `?journey=`), and an established
 * account that only has to accept a new Terms of Service version. The step
 * list is derived — never stored — from what the account is doing, so adding a
 * step or a template does not strand anyone mid-flow.
 */

export type OnboardingStepID =
  | "terms"
  | "role"
  | "handle"
  | "guide"
  | "apps"
  | "template"
  | "agent"
  | "notifications"
  | "done"

export type OnboardingMode = "full" | "terms-only"

export type OnboardingStepMeta = {
  id: OnboardingStepID
  /** Short label for the progress rail. */
  label: string
  /** Terms is the only step that cannot be skipped. */
  required: boolean
}

const STEP_META: Record<OnboardingStepID, Omit<OnboardingStepMeta, "id">> = {
  terms: { label: "Terms & privacy", required: true },
  role: { label: "About you", required: false },
  handle: { label: "Your @handle", required: false },
  guide: { label: "How Ditto works", required: false },
  apps: { label: "Connect apps", required: false },
  template: { label: "Your agent", required: false },
  agent: { label: "Coding agent", required: false },
  notifications: { label: "Notifications", required: false },
  done: { label: "Finish", required: false },
}

export function buildOnboardingSteps(input: {
  mode: OnboardingMode
  template: boolean
  codingAgent: boolean
  native: boolean
}): OnboardingStepMeta[] {
  const ids: OnboardingStepID[] =
    input.mode === "terms-only"
      ? ["terms"]
      : [
          "terms",
          "role",
          "handle",
          // The concept guide sits before anything gets created or connected.
          // A template visitor already knows the one agent they came for, so
          // their path stays as short as it was.
          ...(input.template ? [] : (["guide"] as const)),
          input.template ? "template" : "apps",
          ...(input.codingAgent ? (["agent"] as const) : []),
          ...(input.native ? (["notifications"] as const) : []),
          "done",
        ]
  return ids.map((id) => ({ id, ...STEP_META[id] }))
}

// ---------------------------------------------------------------------------
// Roles

export type RoleOption = {
  id: OnboardingRole
  label: string
  hint: string
}

export const ROLE_OPTIONS: RoleOption[] = [
  { id: "developer", label: "Developer", hint: "Code, agents, repos" },
  { id: "founder", label: "Founder or owner", hint: "Running the business" },
  { id: "product", label: "Product", hint: "Roadmaps and specs" },
  { id: "design", label: "Design", hint: "Research and craft" },
  { id: "marketing", label: "Marketing", hint: "Content and campaigns" },
  { id: "sales", label: "Sales", hint: "Pipeline and customers" },
  { id: "support", label: "Customer support", hint: "Tickets and answers" },
  { id: "operations", label: "Operations", hint: "Process and people" },
  { id: "finance", label: "Finance", hint: "Numbers and reporting" },
  { id: "research", label: "Research", hint: "Reading and synthesis" },
  { id: "student", label: "Student", hint: "Classes and projects" },
  { id: "creator", label: "Creator", hint: "Audience and community" },
  { id: "other", label: "Something else", hint: "Tell us in a few words" },
]

export function isKnownRole(value: string): value is OnboardingRole {
  return ROLE_OPTIONS.some((role) => role.id === value)
}

// ---------------------------------------------------------------------------
// Apps

/**
 * Every app the onboarding step can offer. `kind` says which existing flow
 * connects it — the step never re-implements a connection form:
 *
 * - `google`   → the Composio Google Workspace bundle (Settings → Apps)
 * - `github`   → native GitHub OAuth
 * - `chat`     → the chat-app connector dialog (Slack, Telegram, Discord…);
 *                only offered when the backend's connector catalog lists it,
 *                which is how feature flags like `telegram` reach this screen
 * - `composio` → a single Composio toolkit (Notion, Linear, HubSpot)
 */
export type OnboardingAppKind = "google" | "github" | "chat" | "composio"

export type OnboardingAppOption = {
  id: string
  name: string
  kind: OnboardingAppKind
  /** Composio toolkit slug or chat connector id. */
  ref: string
  blurb: string
  /** The credit-reward group the backend grants this app under. */
  rewardGroup: string
}

export const ONBOARDING_APPS: OnboardingAppOption[] = [
  {
    id: "google_workspace",
    name: "Google Workspace",
    kind: "google",
    ref: "google_workspace",
    blurb: "Gmail, Calendar, Drive, Docs and Sheets",
    rewardGroup: "google_workspace",
  },
  {
    id: "github",
    name: "GitHub",
    kind: "github",
    ref: "github",
    blurb: "Repos, issues and pull requests",
    rewardGroup: "github",
  },
  {
    id: "slack",
    name: "Slack",
    kind: "chat",
    ref: "slack",
    blurb: "Channels, DMs and /ditto in Slack",
    rewardGroup: "slack",
  },
  {
    id: "telegram",
    name: "Telegram",
    kind: "chat",
    ref: "telegram",
    blurb: "Your chats and groups",
    rewardGroup: "telegram",
  },
  {
    id: "discord",
    name: "Discord",
    kind: "chat",
    ref: "discord",
    blurb: "Servers, channels and /ditto",
    rewardGroup: "discord",
  },
  {
    id: "notion",
    name: "Notion",
    kind: "composio",
    ref: "notion",
    blurb: "Pages and databases",
    rewardGroup: "notion",
  },
  {
    id: "linear",
    name: "Linear",
    kind: "composio",
    ref: "linear",
    blurb: "Issues and projects",
    rewardGroup: "linear",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    kind: "composio",
    ref: "hubspot",
    blurb: "Contacts, deals and notes",
    rewardGroup: "hubspot",
  },
]

const DEFAULT_SUGGESTIONS = ["google_workspace", "slack", "github", "notion"]

const ROLE_SUGGESTIONS: Record<OnboardingRole, string[]> = {
  developer: ["github", "slack", "linear", "notion"],
  founder: ["google_workspace", "slack", "notion", "hubspot"],
  product: ["google_workspace", "linear", "notion", "slack"],
  design: ["google_workspace", "notion", "slack", "linear"],
  marketing: ["google_workspace", "notion", "slack", "hubspot"],
  sales: ["google_workspace", "hubspot", "slack", "notion"],
  support: ["google_workspace", "slack", "hubspot", "notion"],
  operations: ["google_workspace", "slack", "notion", "linear"],
  finance: ["google_workspace", "slack", "notion", "hubspot"],
  research: ["google_workspace", "notion", "github", "slack"],
  student: ["google_workspace", "notion", "discord", "github"],
  creator: ["google_workspace", "notion", "discord", "telegram"],
  other: DEFAULT_SUGGESTIONS,
}

/**
 * Suggested apps first (in role order), then everything else. Apps the account
 * cannot connect (a flag-gated chat app missing from the catalog) are dropped
 * before ordering so the top row is always actionable.
 */
export function orderAppsForRole(
  role: string,
  available: (app: OnboardingAppOption) => boolean
): { suggested: OnboardingAppOption[]; more: OnboardingAppOption[] } {
  const usable = ONBOARDING_APPS.filter(available)
  const order = isKnownRole(role) ? ROLE_SUGGESTIONS[role] : DEFAULT_SUGGESTIONS
  const suggested = order
    .map((id) => usable.find((app) => app.id === id))
    .filter((app): app is OnboardingAppOption => Boolean(app))
    .slice(0, 4)
  const more = usable.filter((app) => !suggested.includes(app))
  return { suggested, more }
}

// ---------------------------------------------------------------------------
// Intent

const DEVELOPER_AUDIENCES = new Set([
  "developers",
  "developer",
  "engineers",
  "app-builders",
])
const DEVELOPER_REFERRERS = new Set([
  "developer.heyditto.ai",
  "platform.heyditto.ai",
])

/**
 * Whether this account should meet the coding-agent step. The role answer is
 * the strongest signal; before it is given, the landing context (audience,
 * intent, or arriving from the developer site) decides.
 */
export function wantsCodingAgentStep(
  role: string,
  acquisition: Record<string, string>
): boolean {
  if (role === "developer") return true
  if (role) return false
  const audience = (acquisition.audience ?? "").toLowerCase()
  const intent = (acquisition.intent ?? "").toLowerCase()
  const referrer = (acquisition.referrer ?? "").toLowerCase()
  return (
    DEVELOPER_AUDIENCES.has(audience) ||
    DEVELOPER_REFERRERS.has(referrer) ||
    /(^|-)(mcp|code|coding|claude-code|codex|cursor|agent)(-|$)/.test(intent)
  )
}

// ---------------------------------------------------------------------------
// Credits

const FALLBACK_REWARDS: Record<string, number> = {
  github: 2_000_000_000,
  google_workspace: 2_000_000_000,
  default: 1_000_000_000,
}

export function rewardFor(
  credits: OnboardingCredits | null | undefined,
  group: string
): number {
  if (!credits?.eligible) return 0
  const catalog = credits.catalog.length
    ? Object.fromEntries(credits.catalog.map((c) => [c.group, c.amount]))
    : FALLBACK_REWARDS
  const amount = catalog[group] ?? catalog.default ?? 0
  const earnedHere = credits.rewards.some((reward) => reward.group === group)
  if (earnedHere) return 0
  const headroom = Math.max(
    0,
    credits.cap - credits.signupGrant - credits.earned
  )
  return Math.min(amount, headroom)
}

/** 1_000_000_000 → "1B", 2_500_000_000 → "2.5B", 750_000_000 → "750M". */
export function formatTokens(amount: number): string {
  if (amount >= 1_000_000_000) {
    const value = amount / 1_000_000_000
    return `${Number.isInteger(value) ? value : value.toFixed(1)}B`
  }
  if (amount >= 1_000_000) {
    const value = amount / 1_000_000
    return `${Number.isInteger(value) ? value : value.toFixed(1)}M`
  }
  return amount.toLocaleString()
}

// ---------------------------------------------------------------------------
// Handle

/** A starting suggestion from the sign-in email: `peyton.s@x.com` → `peyton_s`. */
export function suggestHandle(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0] ?? ""
  const cleaned = local
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20)
  return cleaned.length >= 3 ? cleaned : ""
}

// ---------------------------------------------------------------------------
// Return paths

/** Only app-internal paths, never back into onboarding or auth itself. */
export function safeReturnPath(value: string | null | undefined): string {
  const path = (value ?? "").trim()
  if (!path.startsWith("/") || path.startsWith("//")) return "/"
  if (
    path.startsWith("/onboarding") ||
    path.startsWith("/login") ||
    path.startsWith("/signup")
  ) {
    return "/"
  }
  return path.slice(0, 512)
}
