import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import AgentsSurface from "./AgentsSurface"

vi.mock("@/components/modals/Settings/AgentIntegrationsTabContent", () => ({
  default: () => <section aria-label="Agents">Integrations</section>,
}))

afterEach(cleanup)

describe("AgentsSurface", () => {
  it("keeps integrations without rendering the retired agent directory", async () => {
    render(() => <AgentsSurface />)

    expect(await screen.findByRole("region", { name: "Agents" })).toBeVisible()
    expect(screen.queryByText("Open chat")).toBeNull()
    expect(screen.queryByText("Configure")).toBeNull()
  })
})
