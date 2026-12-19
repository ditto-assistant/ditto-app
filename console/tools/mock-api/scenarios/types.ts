import type { MockState } from "../fixtures";

/** How the mock answers while a scenario (or the `X-Sim-Fail` header) asks for failures. */
export type FailMode = "off" | "data" | "all";

export type ConsoleName = "admin" | "developer";

/** What the QA harnesses drive for one scenario. */
export type ScenarioQA = {
  /** Seeded workspace selection per console before the app boots. */
  workspace: Record<ConsoleName, { kind: "personal" } | { kind: "company"; companyId: string }>;
  /** Routes worth rendering per console. `__first_endpoint__` is resolved at run time. */
  routes: Record<ConsoleName, string[]>;
  /** Dittos list per console for the row-actions interaction smoke (needs at least one Ditto). */
  dittosRoute?: Record<ConsoleName, string>;
  /** 5xx responses and rendered error states are expected, not findings. */
  expectsErrors?: boolean;
  /** Skeletons may still be visible after the settle timeout. */
  expectsSlow?: boolean;
  /** The login screen is the expected first render. */
  expectsLogin?: boolean;
  /**
   * Consoles that open on a full-screen gate instead of their shell (the
   * account Terms of Service): the harnesses assert the gate and skip shell
   * interactions there.
   */
  gate?: Partial<Record<ConsoleName, "terms">>;
};

export type Scenario = {
  /** URL-safe identifier used in `?scenario=`, headers and cookies. */
  name: string;
  label: string;
  description: string;
  /** Default artificial latency in milliseconds. */
  latencyMs?: number;
  /** Default failure mode. */
  fail?: FailMode;
  qa: ScenarioQA;
  /**
   * The world's "now" when a run starts (ISO). Default: mid-month
   * (`DEFAULT_CLOCK_AT`), far from a month boundary, so "this month" and
   * "last month" never flip while someone is looking. A boundary scenario
   * sets it next to midnight on purpose.
   */
  clockAt?: string;
  /** Derive this scenario's world from the base fixtures (mutating in place is fine). */
  build: (base: MockState) => MockState;
};

export type ScenarioSummary = Pick<
  Scenario,
  "name" | "label" | "description" | "latencyMs" | "fail"
>;
