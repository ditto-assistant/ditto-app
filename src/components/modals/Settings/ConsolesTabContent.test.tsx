/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import ConsolesTabContent from "./ConsolesTabContent"

const mocks = vi.hoisted(() => ({ requestSettings: vi.fn() }))
vi.mock("@/hooks/useHomeScreen", async (original) => ({
  ...(await original<object>()),
  requestSettings: mocks.requestSettings,
}))

afterEach(cleanup)

// DITTO-2128: personal MCP keys have one home, Settings > MCP servers &
// tools. The Developer console owns organization and endpoint keys, and this
// page says so instead of listing MCP keys under the console.
it("sends personal MCP keys to Settings and keeps the console's copy accurate", () => {
  render(() => <ConsolesTabContent />)
  const developer = screen.getByRole("link", {
    name: "Open the Developer console in a new tab",
  })
  expect(developer.closest(".settings-action-row, li, div")).toBeTruthy()
  expect(screen.getByText(/organization and endpoint keys/)).toBeInTheDocument()
  expect(screen.queryByText(/agents and MCP keys/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Manage your MCP keys" }))
  expect(mocks.requestSettings).toHaveBeenCalledWith("ditto-mcp")
})
