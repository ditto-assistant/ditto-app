/** Simulator mode constants */
export const SIMULATOR_USER_ID = "sim-user-001"
export const SIMULATOR_EMAIL = "maya@northstarlabs.ai"
export const SIMULATOR_DISPLAY_NAME = "Maya Rivera"
export const SIMULATOR_TOKEN = "simulator-fake-token"
export const SIMULATOR_SECOND_USER_ID = "sim-user-002"

let activeSimulatorUserID = SIMULATOR_USER_ID
export const getActiveSimulatorUserID = () => activeSimulatorUserID
export const setActiveSimulatorUserID = (uid: string) => {
  activeSimulatorUserID = uid
}

/**
 * When every simulator user's seeded workflows were last written. It lives
 * here, with no imports, because chat fixtures that cite it are loaded by the
 * Bun test harnesses, which cannot load the app modules mockRecipes pulls in.
 */
export const SIMULATOR_RECIPE_SEED_TIME = "2026-09-19T12:00:00.000Z"
