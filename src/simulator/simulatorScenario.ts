/**
 * Simulator account scenarios.
 *
 * The simulator's default account (Maya) is a long-established user: populated
 * Main history, a claimed handle, a connected Google account, an installed
 * Slack workspace. That is the right default for every other surface, but it
 * makes the first-run experience unreachable — onboarding only activates on an
 * empty personal Main.
 *
 * `?scenario=new-user` swaps the mocked account for a genuinely fresh one so
 * the onboarding deck can be driven end to end (locally and in CI). The choice
 * is persisted in sessionStorage so reloads and OAuth-style redirects inside
 * the tab keep the scenario.
 */

export type SimulatorScenario = "default" | "new-user"

const STORAGE_KEY = "ditto.simulator.scenario"

function readScenario(): SimulatorScenario {
  if (typeof window === "undefined") return "default"

  const fromQuery = new URLSearchParams(window.location.search).get("scenario")
  if (fromQuery === "new-user" || fromQuery === "default") {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, fromQuery)
    } catch {
      // Private-mode storage failures must not break the scenario for this load.
    }
    return fromQuery
  }

  try {
    return window.sessionStorage.getItem(STORAGE_KEY) === "new-user"
      ? "new-user"
      : "default"
  } catch {
    return "default"
  }
}

let cached: SimulatorScenario | null = null

export function simulatorScenario(): SimulatorScenario {
  if (cached === null) cached = readScenario()
  return cached
}

export function isNewUserScenario(): boolean {
  return simulatorScenario() === "new-user"
}

/** Test-only: re-read the scenario after mutating location/sessionStorage. */
export function resetSimulatorScenarioCache(): void {
  cached = null
}
