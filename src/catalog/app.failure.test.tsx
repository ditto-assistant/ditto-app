import { afterEach, expect, it, vi } from "vitest"
vi.mock("@/lib/firebase", () => ({}))
vi.mock("@/App", () => {
  throw new Error("QA module fetch failed")
})
afterEach(() => {
  vi.unstubAllEnvs()
  document.body.replaceChildren()
  history.replaceState(null, "", "/")
})
it("renders a terminal catalog error when the enabled app import fails", async () => {
  vi.resetModules()
  vi.stubEnv("VITE_SIMULATOR", "true")
  document.body.innerHTML = '<div id="root"></div>'
  await expect(import("./app")).resolves.toBeDefined()
  expect(document.querySelector("[data-catalog-error]")?.textContent).toBe(
    "Failed to load app"
  )
})
it("does not attempt the failing app import when simulator is disabled", async () => {
  vi.resetModules()
  vi.stubEnv("VITE_SIMULATOR", "false")
  document.body.innerHTML = '<div id="root"></div>'
  await expect(import("./app")).resolves.toBeDefined()
  expect(document.getElementById("root")?.textContent).toBe(
    "Catalog simulator required"
  )
  expect(document.querySelector("[data-catalog-error]")?.textContent).toBe(
    "Catalog simulator required"
  )
})
it("uses the app root when a preview route points to another origin", async () => {
  vi.resetModules()
  vi.stubEnv("VITE_SIMULATOR", "false")
  history.replaceState(
    null,
    "",
    "/catalog-app.html?route=https%3A%2F%2Fexample.com%2Fforeign"
  )
  document.body.innerHTML = '<div id="root"></div>'
  await import("./app")
  expect(location.pathname).toBe("/")
  expect(new URL(location.href).searchParams.get("snapshotTheme")).toBe("dark")
})
