import { emptyOrg } from "./empty-org";
import { errorAPI } from "./error-api";
import { freshSignup } from "./fresh-signup";
import { monthBoundary } from "./month-boundary";
import { newDeveloper } from "./new-developer";
import { orgMember } from "./org-member";
import { orgOwner } from "./org-owner";
import { reviewSkipRules } from "./review-skip-rules";
import { privateRouterPilot } from "./private-router-pilot";
import { personal } from "./personal";
import { signedOut } from "./signed-out";
import { slowAPI } from "./slow-api";
import { toolCatalog, toolCatalogSlow, toolCatalogMember } from "./tool-catalog";
import type { Scenario, ScenarioSummary } from "./types";

export type { ConsoleName, FailMode, Scenario, ScenarioQA, ScenarioSummary } from "./types";

/** Every scenario, in the order the shared panel and harnesses present them. */
export const scenarios: readonly Scenario[] = [
  orgOwner,
  reviewSkipRules,
  personal,
  privateRouterPilot,
  orgMember,
  emptyOrg,
  newDeveloper,
  freshSignup,
  signedOut,
  slowAPI,
  errorAPI,
  toolCatalog,
  toolCatalogSlow,
  toolCatalogMember,
  monthBoundary,
];

export const DEFAULT_SCENARIO = orgOwner.name;

const byName = new Map(scenarios.map((scenario) => [scenario.name, scenario]));
/** Short names people type: `?scenario=empty` is the empty organization. */
byName.set("empty", emptyOrg);

/** Unknown names fall back to the default so a typo never breaks the mock. */
export function resolveScenario(name: string | null | undefined): Scenario {
  return byName.get((name ?? "").trim()) ?? byName.get(DEFAULT_SCENARIO)!;
}

export function scenarioList(): ScenarioSummary[] {
  return scenarios.map(({ name, label, description, latencyMs, fail }) => ({
    name,
    label,
    description,
    latencyMs,
    fail,
  }));
}
