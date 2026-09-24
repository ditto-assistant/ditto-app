import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2AgentsSurface from "./V2AgentsSurface"

vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => (
    <section aria-label="Agent integrations">Integrations</section>
  ),
}))

afterEach(cleanup)

describe("V2AgentsSurface", () => {
  it("keeps integrations without rendering the retired agent directory", async () => {
    render(() => <V2AgentsSurface />)

    expect(
      await screen.findByRole("region", { name: "Agent integrations" })
    ).toBeVisible()
    expect(screen.queryByText("Open chat")).toBeNull()
    expect(screen.queryByText("Configure")).toBeNull()
  })
})
