import { describe, expect, it } from "vitest";
import { normalizeOnboardingProfile, type OnboardingProfile } from "@heyditto/api-client";
import {
  acquisitionFromSearch,
  creditMeter,
  type DeveloperSignals,
  finishSteps,
  firstTouchPatch,
  formatTokens,
  homeDecision,
  nextOpenStep,
  rewardFor,
  skipSteps,
  stepState,
  unrecordedCompletions,
} from "./developerOnboarding";

const profile = (patch: Partial<OnboardingProfile> = {}): OnboardingProfile => ({
  ...normalizeOnboardingProfile({ exists: false }),
  ...patch,
});
const signals = (patch: Partial<DeveloperSignals> = {}): DeveloperSignals => ({
  endpoints: 0,
  requests: 0,
  agentConnected: false,
  githubConnected: false,
  ...patch,
});
const credits = {
  signupGrant: 1_000_000_000,
  cap: 5_000_000_000,
  earned: 0,
  eligible: true,
  eligibleUntil: null,
  rewards: [],
  catalog: [
    { group: "github", amount: 2_000_000_000 },
    { group: "default", amount: 1_000_000_000 },
  ],
};

describe("first touch", () => {
  it("keeps only what the backend accepts and never a referrer from the URL", () => {
    expect(
      acquisitionFromSearch(
        "?utm_source=hn&utm_campaign=Launch%20week&scenario=x&referrer=evil.com&intent=mcp&landing=router&email=a%40b.c",
      ),
    ).toEqual({ utm_source: "hn", utm_campaign: "Launch week", intent: "mcp", landing: "router" });
  });

  it("drops a value or utm key the backend would reject, so the rest still lands", () => {
    // One invalid field fails the whole PATCH server-side.
    expect(
      acquisitionFromSearch(
        "?landing=%2Frouter&utm_id=42&utm_term=%3Cscript%3E&audience=Devs&utm_medium=email",
      ),
    ).toEqual({ utm_medium: "email" });
  });

  it("records the developer referrer and defaults the role on a blank profile", () => {
    expect(firstTouchPatch(profile(), "?utm_source=hn")).toEqual({
      acquisition: {
        audience: "developers",
        utm_source: "hn",
        referrer: "developer.heyditto.ai",
      },
      role: "developer",
    });
  });

  it("lets an explicit audience win but always reports this site as the referrer", () => {
    expect(firstTouchPatch(profile(), "?audience=app-builders")?.acquisition).toEqual({
      audience: "app-builders",
      referrer: "developer.heyditto.ai",
    });
  });

  it("leaves an earlier first touch and an answered role alone", () => {
    expect(
      firstTouchPatch(
        profile({ role: "design", acquisition: { template: "google-docs-notion" } }),
        "",
      ),
    ).toBeNull();
    expect(firstTouchPatch(profile({ acquisition: { referrer: "x.com" } }), "")).toEqual({
      role: "developer",
    });
  });
});

describe("steps", () => {
  it("derives completion from real data before anything is recorded", () => {
    const p = profile();
    const s = signals({ endpoints: 1, agentConnected: true });
    expect(stepState("router", p, s)).toBe("done");
    expect(stepState("first-request", p, s)).toBe("open");
    expect(unrecordedCompletions(p, s)).toEqual({
      router: "completed",
      agent: "completed",
      "coding-agent": "completed",
    });
    expect(nextOpenStep(p, s)).toBe("first-request");
  });

  it("answers the app's and the reminder's ids for the same step", () => {
    expect(unrecordedCompletions(profile(), signals({ githubConnected: true }))).toEqual({
      github: "completed",
      apps: "completed",
      "connect-apps": "completed",
    });
    expect(skipSteps("agent")).toEqual({ agent: "skipped", "coding-agent": "skipped" });
    expect(skipSteps("router")).toEqual({ router: "skipped" });
  });

  it("does not re-record steps already completed", () => {
    const p = profile({ steps: { router: "completed" } });
    expect(unrecordedCompletions(p, signals({ endpoints: 2 }))).toBeNull();
  });

  it("treats skipped as resolved and records the role on finish", () => {
    const p = profile({
      role: "developer",
      steps: { "first-request": "skipped", agent: "skipped", github: "skipped" },
    });
    const s = signals({ endpoints: 1 });
    expect(stepState("agent", p, s)).toBe("skipped");
    expect(nextOpenStep(p, s)).toBeUndefined();
    expect(finishSteps(p, s)).toEqual({ router: "completed", role: "completed" });
  });
});

describe("home decision", () => {
  const base = {
    personal: true,
    profile: profile(),
    profileFailed: false,
    endpoints: 0,
    endpointsFailed: false,
  };
  it("shows setup only to a new personal account with unfinished setup", () => {
    expect(homeDecision(base)).toBe("get-started");
    expect(homeDecision({ ...base, personal: false })).toBe("overview");
    expect(homeDecision({ ...base, endpoints: 1 })).toBe("overview");
    expect(
      homeDecision({ ...base, profile: profile({ dismissedAt: "2026-09-27T00:00:00Z" }) }),
    ).toBe("overview");
    expect(
      homeDecision({ ...base, profile: profile({ completedAt: "2026-09-27T00:00:00Z" }) }),
    ).toBe("overview");
  });
  it("waits for both answers, but never lets a failure block the overview", () => {
    expect(homeDecision({ ...base, profile: undefined })).toBe("wait");
    expect(homeDecision({ ...base, endpoints: undefined })).toBe("wait");
    expect(homeDecision({ ...base, profile: undefined, profileFailed: true })).toBe("overview");
    expect(homeDecision({ ...base, endpoints: undefined, endpointsFailed: true })).toBe("overview");
    expect(homeDecision({ ...base, profile: undefined, endpoints: 3 })).toBe("overview");
  });
});

describe("credits", () => {
  it("reads rewards from the server catalog, capped by the remaining headroom", () => {
    expect(rewardFor(credits, "github")).toBe(2_000_000_000);
    expect(rewardFor(credits, "notion")).toBe(1_000_000_000);
    expect(rewardFor({ ...credits, earned: 3_500_000_000 }, "github")).toBe(500_000_000);
    expect(rewardFor({ ...credits, eligible: false }, "github")).toBe(0);
    expect(
      rewardFor({ ...credits, rewards: [{ group: "github", amount: 2_000_000_000 }] }, "github"),
    ).toBe(0);
  });
  it("falls back to the backend's own amounts when no catalog is sent", () => {
    expect(rewardFor({ ...credits, catalog: [] }, "github")).toBe(2_000_000_000);
    expect(rewardFor({ ...credits, catalog: [] }, "linear")).toBe(1_000_000_000);
  });
  it("meters the signup grant plus earned against the cap", () => {
    expect(creditMeter({ ...credits, earned: 2_000_000_000 })).toEqual({
      have: 3_000_000_000,
      cap: 5_000_000_000,
      fraction: 0.6,
    });
    expect(formatTokens(1_000_000_000)).toBe("1B");
    expect(formatTokens(2_500_000_000)).toBe("2.5B");
    expect(formatTokens(750_000_000)).toBe("750M");
  });
});
