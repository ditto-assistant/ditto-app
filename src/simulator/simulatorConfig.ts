/** Simulator mode constants */
export const SIMULATOR_USER_ID = "sim-user-001"
// `?scenario=share-memory-friend` plays Maya's friend Sam, the other side of
// a shared Space (scenarios/shareMemory.ts). Read inline, like
// simulatorScenario.ts reads it, because this module has no imports.
const PLAYS_SHARE_MEMORY_FRIEND = (() => {
  if (typeof window === "undefined") return false
  try {
    const scenario =
      new URLSearchParams(window.location.search).get("scenario") ??
      window.sessionStorage.getItem("ditto.simulator.scenario")
    return scenario === "share-memory-friend"
  } catch {
    return false
  }
})()

export const SIMULATOR_EMAIL = PLAYS_SHARE_MEMORY_FRIEND
  ? "sam@example.com"
  : "maya@northstar.example"
export const SIMULATOR_DISPLAY_NAME = PLAYS_SHARE_MEMORY_FRIEND
  ? "Sam Patel"
  : "Maya Rivera"
export const SIMULATOR_TOKEN = "simulator-fake-token"

/**
 * When every simulator user's seeded workflows were last written. It lives
 * here, with no imports, because chat fixtures that cite it are loaded by the
 * Bun test harnesses, which cannot load the app modules mockRecipes pulls in.
 */
export const SIMULATOR_RECIPE_SEED_TIME = "2026-09-19T12:00:00.000Z"
