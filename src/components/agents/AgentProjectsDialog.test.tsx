import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { Project } from "@/api/projects"

const api = vi.hoisted(() => ({
  listAgentProjects: vi.fn(),
  setAgentProjects: vi.fn(),
}))
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  listAgentProjects: api.listAgentProjects,
  setAgentProjects: api.setAgentProjects,
}))

const project = (id: string, name: string): Project => ({
  id,
  kgId: "",
  name,
  description: "",
  repos: [{ url: `https://github.com/o/${name}`, fullName: `o/${name}`, name }],
  resources: [],
  agents: [],
  taskCount: 0,
})
vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({
    projects: () => [project("p1", "backend"), project("p2", "ditto-app")],
    available: () => true,
    byId: () => new Map(),
    applyProject: () => {},
    refetch: () => {},
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

const { AgentProjectsDialog } = await import("./AgentProjectsDialog")

describe("AgentProjectsDialog", () => {
  it("shows the attached projects checked and saves the new set", async () => {
    api.listAgentProjects.mockResolvedValue({
      agentId: "agent-1",
      kgId: "",
      projects: [project("p1", "backend")],
    })
    api.setAgentProjects.mockResolvedValue({
      agentId: "agent-1",
      kgId: "",
      projects: [],
    })
    const onClose = vi.fn()
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <AgentProjectsDialog
          agentId="agent-1"
          agentName="Research"
          onClose={onClose}
        />
      </QueryClientProvider>
    ))
    const options = await screen.findAllByTestId("agent-project-option")
    await waitFor(() =>
      expect(options[0]).toHaveAttribute("aria-checked", "true")
    )
    expect(options[1]).toHaveAttribute("aria-checked", "false")

    await fireEvent.click(options[0])
    await fireEvent.click(options[1])
    await fireEvent.click(screen.getByTestId("agent-projects-save"))
    await waitFor(() =>
      expect(api.setAgentProjects).toHaveBeenCalledWith(
        "agent-1",
        ["p2"],
        undefined
      )
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})
