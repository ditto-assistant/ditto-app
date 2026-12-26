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

const openDialog = (client: QueryClient, onClose: () => void) =>
  render(() => (
    <QueryClientProvider client={client}>
      <AgentProjectsDialog
        agentId="agent-1"
        agentName="Research"
        onClose={onClose}
      />
    </QueryClientProvider>
  ))

describe("AgentProjectsDialog", () => {
  it("shows the saved attachments when reopened within the cache freshness window", async () => {
    api.listAgentProjects.mockResolvedValue({
      agentId: "agent-1",
      kgId: "",
      projects: [project("p1", "backend")],
    })
    api.setAgentProjects.mockResolvedValue({
      agentId: "agent-1",
      kgId: "",
      projects: [project("p2", "ditto-app")],
    })
    const onClose = vi.fn()
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 5 * 60_000 } },
    })
    const dialog = openDialog(client, onClose)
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
    dialog.unmount()

    openDialog(client, onClose)
    const reopened = await screen.findAllByTestId("agent-project-option")
    expect(reopened[0]).toHaveAttribute("aria-checked", "false")
    expect(reopened[1]).toHaveAttribute("aria-checked", "true")
  })

  it("does not restore a cleared cache after a late save", async () => {
    const saved = { agentId: "agent-1", kgId: "", projects: [] }
    api.listAgentProjects.mockResolvedValue(saved)
    const pending = Promise.withResolvers<typeof saved>()
    api.setAgentProjects.mockReturnValueOnce(pending.promise)
    const client = new QueryClient()
    const onClose = vi.fn()
    const dialog = openDialog(client, onClose)
    await screen.findAllByTestId("agent-project-option")
    await fireEvent.click(screen.getByTestId("agent-projects-save"))
    dialog.unmount()
    client.clear()
    pending.resolve(saved)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(
      client.getQueryData(["agent-projects", "agent-1", ""])
    ).toBeUndefined()
  })
})
