import { type GitHubAccess, gitHubAccessMissing } from "../review/githubAccess";
import type {
  OnboardingCredits,
  OnboardingProfile,
  OnboardingProfilePatch,
  OnboardingRole,
  OnboardingStepResolution,
} from "@heyditto/api-client";

/**
 * The developer console's first-run setup, as data.
 *
 * It reads and writes the same account onboarding profile as the Ditto app's
 * `/onboarding` route, so one account has one setup state across surfaces. The
 * app offers its coding-agent step to anyone whose first touch was this site,
 * and never re-onboards a profile that is completed or dismissed.
 */

/** The first-touch referrer the app recognises as the developer site. */
export const DEVELOPER_REFERRER = "developer.heyditto.ai";
export const DEVELOPER_AUDIENCE = "developers";

export type RoleOption = { id: OnboardingRole; label: string };

/** Same ids and labels as the app's "What do you do?" step. */
export const ROLE_OPTIONS: readonly RoleOption[] = [
  { id: "developer", label: "Developer" },
  { id: "founder", label: "Founder or owner" },
  { id: "product", label: "Product" },
  { id: "design", label: "Design" },
  { id: "marketing", label: "Marketing" },
  { id: "sales", label: "Sales" },
  { id: "support", label: "Customer support" },
  { id: "operations", label: "Operations" },
  { id: "finance", label: "Finance" },
  { id: "research", label: "Research" },
  { id: "student", label: "Student" },
  { id: "creator", label: "Creator" },
  { id: "other", label: "Something else" },
];

export function roleLabel(role: string) {
  return ROLE_OPTIONS.find((option) => option.id === role)?.label ?? "";
}

// ---------------------------------------------------------------------------
// First touch

/**
 * The backend's acquisition allowlist and value patterns
 * (`pkg/onboarding.ValidateProfileAcquisition`). One invalid field rejects the
 * whole PATCH, so anything that would not validate is dropped here instead.
 */
const IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ATTRIBUTION = /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,119}$/;
const ACQUISITION_KEYS: Record<string, RegExp> = {
  template: IDENTIFIER,
  intent: IDENTIFIER,
  audience: IDENTIFIER,
  landing: IDENTIFIER,
  utm_source: ATTRIBUTION,
  utm_medium: ATTRIBUTION,
  utm_campaign: ATTRIBUTION,
  utm_content: ATTRIBUTION,
  utm_term: ATTRIBUTION,
};

/**
 * The acquisition fields present in a query string that the backend accepts:
 * `template`, `intent`, `audience`, `landing` and the five standard `utm_*`.
 * `referrer` is never taken from the URL; the console always reports itself.
 */
export function acquisitionFromSearch(search: string): Record<string, string> {
  const params = new URLSearchParams(search);
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of params) {
    const key = rawKey.trim().toLowerCase();
    const pattern = ACQUISITION_KEYS[key];
    const value = rawValue.trim();
    if (pattern && pattern.test(value) && !(key in out)) out[key] = value;
  }
  return out;
}

/**
 * What the console writes the first time it shows setup: first-touch
 * acquisition (the backend keeps the first write, so this is only sent while
 * the profile has none) and `role = developer` when no role was given.
 * Returns null when there is nothing to record.
 */
export function firstTouchPatch(
  profile: OnboardingProfile,
  search: string,
): OnboardingProfilePatch | null {
  const patch: OnboardingProfilePatch = {};
  if (Object.keys(profile.acquisition).length === 0) {
    patch.acquisition = {
      audience: DEVELOPER_AUDIENCE,
      ...acquisitionFromSearch(search),
      referrer: DEVELOPER_REFERRER,
    };
  }
  if (!profile.role) patch.role = "developer";
  return Object.keys(patch).length ? patch : null;
}

// ---------------------------------------------------------------------------
// Steps

/**
 * Step ids recorded on the shared profile. `agent` is the app's own id for the
 * coding-agent step, so connecting one here also answers it there; the others
 * are console steps the app ignores.
 */
export type DeveloperStepID = "router" | "first-request" | "agent" | "github";

export const DEVELOPER_STEPS: ReadonlyArray<{
  id: DeveloperStepID;
  title: string;
  optional: boolean;
}> = [
  { id: "router", title: "Create a Router endpoint", optional: false },
  { id: "first-request", title: "Make your first request", optional: false },
  { id: "agent", title: "Connect Claude Code or Codex", optional: false },
  { id: "github", title: "Connect GitHub and install Ditto Code", optional: true },
];

/** What the console can see for itself, independent of what was recorded. */
export type DeveloperSignals = {
  /** Personal Router endpoints the account owns. */
  endpoints: number;
  /** Requests through personal endpoints in the overview window. */
  requests: number;
  /** A non-revoked claimed agent account, or an MCP key that has been used. */
  agentConnected: boolean;
  /**
   * GitHub connected and Ditto Code installed with a readable repository,
   * from a successful check. A reward for connecting is not enough: it says
   * nothing about the installation, and a failed check completes nothing.
   */
  githubConnected: boolean;
  /** Where the account stands on GitHub, when known (see `gitHubAccess`). */
  githubAccess?: GitHubAccess;
};

export type StepState = "done" | "skipped" | "open";

export function stepDone(id: DeveloperStepID, signals: DeveloperSignals) {
  switch (id) {
    case "router":
      return signals.endpoints > 0;
    case "first-request":
      return signals.requests > 0;
    case "agent":
      return signals.agentConnected;
    case "github":
      return signals.githubConnected;
  }
}

/** Real data wins; a recorded "completed" also counts, then "skipped". */
export function stepState(
  id: DeveloperStepID,
  profile: OnboardingProfile,
  signals: DeveloperSignals,
): StepState {
  if (stepDone(id, signals)) return "done";
  // A recorded "completed" from before the install step existed meant only a
  // connection. When GitHub says something is still missing, that wins; while
  // GitHub has not answered yet, the step stays open rather than showing
  // "done" and then flipping.
  if (profile.steps[id] === "completed") {
    if (id !== "github" || !signals.githubAccess) return "done";
    if (
      gitHubAccessMissing(signals.githubAccess) ||
      signals.githubAccess === "loading" ||
      signals.githubAccess === "error"
    )
      return "open";
    return "done";
  }
  if (profile.steps[id] === "skipped") return "skipped";
  return "open";
}

/**
 * Other step ids a console step answers. The app records `agent` and `apps`;
 * the backend's setup reminder reads `coding-agent` and `connect-apps`. Both
 * are written so neither surface asks for something already done here.
 */
const ALSO_ANSWERS: Partial<Record<DeveloperStepID, string[]>> = {
  agent: ["coding-agent"],
  github: ["apps", "connect-apps"],
};

/** Steps the console has observed done but the profile has not recorded yet. */
export function unrecordedCompletions(
  profile: OnboardingProfile,
  signals: DeveloperSignals,
): Record<string, OnboardingStepResolution> | null {
  const steps: Record<string, OnboardingStepResolution> = {};
  for (const step of DEVELOPER_STEPS) {
    if (!stepDone(step.id, signals)) continue;
    for (const id of [step.id, ...(ALSO_ANSWERS[step.id] ?? [])])
      if (profile.steps[id] !== "completed") steps[id] = "completed";
  }
  return Object.keys(steps).length ? steps : null;
}

/** A skip recorded under every id the step answers. */
export function skipSteps(id: DeveloperStepID): Record<string, OnboardingStepResolution> {
  return Object.fromEntries([id, ...(ALSO_ANSWERS[id] ?? [])].map((step) => [step, "skipped"]));
}

/** The first step that is neither done nor skipped, if any. */
export function nextOpenStep(profile: OnboardingProfile, signals: DeveloperSignals) {
  return DEVELOPER_STEPS.find((step) => stepState(step.id, profile, signals) === "open")?.id;
}

/**
 * The steps to record when setup finishes. The role was shown (defaulted or
 * chosen) on the page, so it counts as answered.
 */
export function finishSteps(
  profile: OnboardingProfile,
  signals: DeveloperSignals,
): Record<string, OnboardingStepResolution> {
  const steps: Record<string, OnboardingStepResolution> = {
    ...unrecordedCompletions(profile, signals),
  };
  if (profile.role && profile.steps.role !== "completed") steps.role = "completed";
  return steps;
}

export function isSetupFinished(profile: OnboardingProfile) {
  return Boolean(profile.completedAt || profile.dismissedAt);
}

// ---------------------------------------------------------------------------
// Home: overview or setup

export type HomeDecision = "wait" | "get-started" | "overview";

/**
 * Whether the developer home shows setup instead of the overview. Only a
 * personal workspace that looks new (no personal Router endpoint yet) and has
 * not completed or dismissed setup gets it; an unknown profile (older backend,
 * outage) never blocks the overview.
 */
export function homeDecision(input: {
  personal: boolean;
  profile: OnboardingProfile | undefined;
  profileFailed: boolean;
  endpoints: number | undefined;
  endpointsFailed: boolean;
}): HomeDecision {
  if (!input.personal || input.profileFailed || input.endpointsFailed) return "overview";
  if (input.profile && isSetupFinished(input.profile)) return "overview";
  if (input.endpoints !== undefined && input.endpoints > 0) return "overview";
  if (!input.profile || input.endpoints === undefined) return "wait";
  return "get-started";
}

// ---------------------------------------------------------------------------
// Credits

/** Used only when the server sends no catalog; identical to the backend's. */
export const FALLBACK_REWARDS: Record<string, number> = {
  github: 2_000_000_000,
  google_workspace: 2_000_000_000,
  default: 1_000_000_000,
};

/** What connecting `group` would still add, capped by the offer's headroom. */
export function rewardFor(credits: OnboardingCredits | null | undefined, group: string): number {
  if (!credits?.eligible) return 0;
  if (credits.rewards.some((reward) => reward.group === group)) return 0;
  const catalog = credits.catalog.length
    ? Object.fromEntries(credits.catalog.map((c) => [c.group, c.amount]))
    : FALLBACK_REWARDS;
  const amount = catalog[group] ?? catalog.default ?? 0;
  const headroom = Math.max(0, credits.cap - credits.signupGrant - credits.earned);
  return Math.min(amount, headroom);
}

/** The signup grant plus everything earned, against the cap. */
export function creditMeter(credits: OnboardingCredits) {
  const have = Math.min(credits.cap, credits.signupGrant + credits.earned);
  return {
    have,
    cap: credits.cap,
    fraction: credits.cap > 0 ? have / credits.cap : 0,
  };
}

/** 1_000_000_000 → "1B", 2_500_000_000 → "2.5B", 750_000_000 → "750M". */
export function formatTokens(amount: number): string {
  if (amount >= 1_000_000_000) {
    const value = amount / 1_000_000_000;
    return `${Number.isInteger(value) ? value : value.toFixed(1)}B`;
  }
  if (amount >= 1_000_000) {
    const value = amount / 1_000_000;
    return `${Number.isInteger(value) ? value : value.toFixed(1)}M`;
  }
  return amount.toLocaleString("en-US");
}
