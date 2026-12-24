import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import ScreenFixtures from "./ScreenFixtures"
vi.mock("@/simulator/routes/router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createRouter: () => () => ({
    status: 404,
    body: { error: "missing automation" },
  }),
}))
afterEach(cleanup)
it("renders a safe workflow-run fallback when the active seed lacks its automation", () => {
  render(() => <ScreenFixtures id="workflow-run" />)
  expect(screen.getByText("Run fixture unavailable")).toBeVisible()
})
