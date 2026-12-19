import { fetchDitto } from "@heyditto/console-core";

export type TemplateRequirement = {
  id: "google-docs" | "notion";
  label: string;
  kind: "app_connection";
  provider: "composio";
  toolkitSlug: "googledocs" | "notion";
  required: boolean;
};

export type OnboardingTemplate = {
  id: "google-docs-notion";
  version: number;
  name: string;
  description: string;
  agentName: string;
  instructions: string;
  requirements: TemplateRequirement[];
  firstPrompt: string;
};

export type OnboardingRequirement = TemplateRequirement & {
  status: "unresolved" | "connected" | "needs_attention";
  connectionId?: string;
  accounts: Array<{ id: string; label: string; status: string }>;
};

export type OnboardingJourney = {
  id: string;
  templateId: string;
  templateVersion: number;
  revision: number;
  stage: "setting_up" | "ready" | "completed";
  dismissed: boolean;
  agentId: string;
  requirements: OnboardingRequirement[];
  createdAt: string;
  updatedAt: string;
};

export const onboardingAPI = {
  async templates(): Promise<OnboardingTemplate[]> {
    return (
      (await fetchDitto<{ templates?: OnboardingTemplate[] }>("/api/v5/templates")).templates ?? []
    );
  },
  async journeys(): Promise<OnboardingJourney[]> {
    return (
      (await fetchDitto<{ journeys?: OnboardingJourney[] }>("/api/v5/onboarding/journeys"))
        .journeys ?? []
    );
  },
  create(templateId: "google-docs-notion", idempotencyKey: string) {
    return fetchDitto<OnboardingJourney>("/api/v5/onboarding/journeys", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: { templateId, acquisition: { template: templateId, intent: "docs-to-notion" } },
    });
  },
};

// ---------------------------------------------------------------------------
// Account onboarding profile (`/api/v5/onboarding/profile`)
//
// One record per account, shared with the Ditto app's `/onboarding` route: the
// role the person gave, first-touch acquisition, which setup steps they
// finished or skipped, whether setup is completed or dismissed, and the
// new-account credit offer. It is personal-workspace only: the backend answers
// 403 to a company-scoped call, so this client never sends a company.

/** The backend allowlist, in the order the app presents it. */
export const ONBOARDING_ROLES = [
  "developer",
  "founder",
  "product",
  "design",
  "marketing",
  "sales",
  "support",
  "operations",
  "finance",
  "research",
  "student",
  "creator",
  "other",
] as const;
export type OnboardingRole = (typeof ONBOARDING_ROLES)[number];

export type OnboardingStepResolution = "completed" | "skipped";

export type OnboardingCreditReward = { group: string; amount: number; grantedAt?: string };

export type OnboardingCredits = {
  signupGrant: number;
  cap: number;
  earned: number;
  eligible: boolean;
  eligibleUntil: string | null;
  rewards: OnboardingCreditReward[];
  catalog: Array<{ group: string; amount: number }>;
};

export type OnboardingProfile = {
  exists: boolean;
  /** "" until answered. May be a role this build does not know yet. */
  role: string;
  roleDetail: string;
  acquisition: Record<string, string>;
  steps: Record<string, OnboardingStepResolution>;
  startedAt: string | null;
  completedAt: string | null;
  dismissedAt: string | null;
  revision: number;
  credits: OnboardingCredits | null;
};

export type OnboardingProfilePatch = {
  role?: OnboardingRole;
  roleDetail?: string;
  acquisition?: Record<string, string>;
  steps?: Record<string, OnboardingStepResolution>;
  completed?: boolean;
  dismissed?: boolean;
  revision?: number;
};

type RawProfile = Partial<Omit<OnboardingProfile, "credits">> & {
  credits?: Partial<OnboardingCredits> | null;
};

function normalizeCredits(raw: Partial<OnboardingCredits> | null | undefined) {
  if (!raw) return null;
  return {
    signupGrant: raw.signupGrant ?? 0,
    cap: raw.cap ?? 0,
    earned: raw.earned ?? 0,
    eligible: raw.eligible ?? false,
    eligibleUntil: raw.eligibleUntil ?? null,
    rewards: (raw.rewards ?? []).map((r) => ({
      group: r.group ?? "",
      amount: r.amount ?? 0,
      grantedAt: r.grantedAt,
    })),
    catalog: (raw.catalog ?? []).map((c) => ({ group: c.group ?? "", amount: c.amount ?? 0 })),
  } satisfies OnboardingCredits;
}

/** Tolerant of missing fields; drops step values other than completed/skipped. */
export function normalizeOnboardingProfile(raw: RawProfile | null | undefined): OnboardingProfile {
  const steps: Record<string, OnboardingStepResolution> = {};
  for (const [id, value] of Object.entries(raw?.steps ?? {})) {
    if (value === "completed" || value === "skipped") steps[id] = value;
  }
  const acquisition: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw?.acquisition ?? {})) {
    if (typeof value === "string") acquisition[key] = value;
  }
  return {
    exists: raw?.exists ?? false,
    role: raw?.role ?? "",
    roleDetail: raw?.roleDetail ?? "",
    acquisition,
    steps,
    startedAt: raw?.startedAt ?? null,
    completedAt: raw?.completedAt ?? null,
    dismissedAt: raw?.dismissedAt ?? null,
    revision: raw?.revision ?? 0,
    credits: normalizeCredits(raw?.credits),
  };
}

export const ONBOARDING_PROFILE_PATH = "/api/v5/onboarding/profile";

export const onboardingProfileAPI = {
  async get(): Promise<OnboardingProfile> {
    return normalizeOnboardingProfile(
      await fetchDitto<RawProfile>(ONBOARDING_PROFILE_PATH, { cache: "no-store" }),
    );
  },
  async patch(patch: OnboardingProfilePatch): Promise<OnboardingProfile> {
    return normalizeOnboardingProfile(
      await fetchDitto<RawProfile>(ONBOARDING_PROFILE_PATH, { method: "PATCH", body: patch }),
    );
  },
};
