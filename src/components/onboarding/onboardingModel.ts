import type { CrossToolIntent } from "@/api/crossTool"
import type { OnboardingCredits, OnboardingRole } from "@/api/onboardingProfile"
import { HANDLE_MAX_LENGTH, HANDLE_MIN_LENGTH } from "@/api/handle"
import {
  type CrossToolStepID,
  crossToolStepIDs,
} from "@/components/onboarding/crossToolModel"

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
  | "apps"
  | "template"
  | "agent"
  | "notifications"
  | CrossToolStepID
  | "done"

export type OnboardingMode = "full" | "terms-only"

export type OnboardingStepMeta = {
  id: OnboardingStepID
  /** Short label for the progress rail. */
  label: string
  /** Terms is the only step that cannot be skipped. */
  required: boolean
  /**
   * Whether "Step N of M" counts it. A step that an answer inside the flow
   * adds or removes (the coding-agent step follows the role) is shown as an
   * extra instead, so the total never moves under someone mid-flow.
   */
  counted: boolean
}

const STEP_META: Record<OnboardingStepID, Omit<OnboardingStepMeta, "id">> = {
  terms: { label: "Terms & privacy", required: true, counted: true },
  role: { label: "About you", required: false, counted: true },
  handle: { label: "Your @handle", required: false, counted: true },
  apps: { label: "Connect apps", required: false, counted: true },
  template: { label: "Your agent", required: false, counted: true },
  agent: { label: "Coding agent", required: false, counted: false },
  notifications: { label: "Notifications", required: false, counted: true },
  "ct-tools": { label: "Your AI tools", required: false, counted: true },
  "ct-brief": { label: "Project brief", required: false, counted: true },
  "ct-connect": { label: "Connect", required: false, counted: true },
  "ct-verify": { label: "Try it", required: false, counted: true },
  done: { label: "Finish", required: false, counted: false },
}

export function buildOnboardingSteps(input: {
  mode: OnboardingMode
  template: boolean
  codingAgent: boolean
  native: boolean
  /** False under chat-first onboarding, which no longer asks for a role. */
  askRole?: boolean
  /**
   * A paid-ad visitor's promise (DITTO-2748): after the Terms they walk that
   * ad's cross-tool setup instead of the general steps.
   */
  crossTool?: CrossToolIntent | null
}): OnboardingStepMeta[] {
  const ids: OnboardingStepID[] =
    input.mode === "terms-only"
      ? ["terms"]
      : input.crossTool && !input.template
        ? ["terms", ...crossToolStepIDs(input.crossTool), "done"]
        : [
            "terms",
            ...(input.askRole === false ? [] : (["role"] as const)),
            "handle",
            input.template ? "template" : "apps",
            ...(input.codingAgent ? (["agent"] as const) : []),
            ...(input.native ? (["notifications"] as const) : []),
            "done",
          ]
  return ids.map((id) => ({ id, ...STEP_META[id] }))
}

/**
 * Where `current` sits in the numbered steps. Only steps decided before the
 * flow starts are numbered (DITTO-1767): the coding-agent step follows the role
 * answer, and counting it made "Step 3 of 5" turn into "3 of 4" as someone
 * changed their answer. An extra step reports the numbered step before it, so
 * the progress dots hold still while it is open.
 */
export function stepProgress(
  steps: OnboardingStepMeta[],
  current: OnboardingStepID | null
): { index: number; total: number; extra: boolean } {
  const total = steps.filter((step) => step.counted).length
  const at = steps.findIndex((step) => step.id === current)
  const reached = steps.slice(0, at + 1).filter((step) => step.counted).length
  return {
    index: Math.max(0, Math.min(total - 1, reached - 1)),
    total,
    extra: at >= 0 && !steps[at].counted,
  }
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

// ---------------------------------------------------------------------------
// Handle

/** A starting suggestion from the sign-in email: `peyton.s@x.com` → `peyton_s`. */
export function suggestHandle(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0] ?? ""
  const cleaned = local
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, HANDLE_MAX_LENGTH)
  return cleaned.length >= HANDLE_MIN_LENGTH ? cleaned : ""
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
