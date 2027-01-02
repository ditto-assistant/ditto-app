import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Project } from "@/api/projects"
import { notifyError } from "@/lib/errors"

const maya = { uid: "maya" }
const auth = vi.hoisted(() => ({
  user: (): { uid: string } | null => ({ uid: "maya" }),
}))
const api = vi.hoisted(() => ({
  listProjects: vi.fn(),
  listAgentProjects: vi.fn(),
  setAgentProjects: vi.fn(),
}))
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  listProjects: api.listProjects,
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
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => auth.user() }),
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
  beforeEach(() => {
    vi.clearAllMocks()
    auth.user = () => maya
    api.listProjects.mockResolvedValue({
      kgId: "",
      projects: [project("p1", "backend"), project("p2", "ditto-app")],
    })
    api.listAgentProjects.mockResolvedValue({
      agentId: "agent-1",
      kgId: "",
      projects: [],
    })
  })

  it("blocks held Enter on project checkboxes", async () => {
    openDialog(new QueryClient(), vi.fn())
    const [option] = await screen.findAllByTestId("agent-project-option")
    const allowed = (key: string, repeat: boolean) =>
      option.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          repeat,
          bubbles: true,
          cancelable: true,
        })
      )
    expect(allowed("Enter", false)).toBe(true)
    expect(allowed("Enter", true)).toBe(false)
    expect(allowed(" ", true)).toBe(true)
  })

  it("does not close Projects when held Enter reaches Cancel during retry", async () => {
    const pending = Promise.withResolvers<{
      agentId: string
      kgId: string
      projects: Project[]
    }>()
    api.listAgentProjects
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pending.promise)
    openDialog(new QueryClient(), vi.fn())
    const retry = await screen.findByText("Try again")
    retry.focus()
    await fireEvent.click(retry)
    await screen.findByText("Loading projects…")
    const cancel = screen.getByRole("button", { name: "Cancel" })
    cancel.focus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(cancel, held)).toBe(false)
    expect(fireEvent.keyDown(cancel, { ...held, isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(cancel, { ...held, keyCode: 229 })).toBe(true)
    expect(fireEvent.keyDown(cancel, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(cancel, { key: " " })).toBe(true)
    pending.resolve({ agentId: "agent-1", kgId: "", projects: [] })
    await screen.findAllByTestId("agent-project-option")
  })

  it("waits for a real empty catalog after attachments load", async () => {
    const empty = { kgId: "", projects: [] }
    const pending = Promise.withResolvers<typeof empty>()
    api.listProjects.mockReturnValueOnce(pending.promise)
    const client = new QueryClient()
    openDialog(client, vi.fn())
    await waitFor(() =>
      expect(
        client.getQueryState(["agent-projects", "agent-1", "", "maya"])?.status
      ).toBe("success")
    )
    expect(screen.getByText("Loading projects…")).toBeInTheDocument()
    expect(screen.queryByText(/No projects in this space/)).toBeNull()
    expect(screen.getByTestId("agent-projects-save")).toBeDisabled()
    pending.resolve(empty)
    expect(
      await screen.findByText(/No projects in this space/)
    ).toBeInTheDocument()
    expect(screen.getByTestId("agent-projects-save")).toBeEnabled()
  })

  it("lets the user retry a failed catalog without reloading attachments", async () => {
    api.listProjects.mockRejectedValueOnce(new Error("offline"))
    openDialog(new QueryClient(), vi.fn())
    expect(
      await screen.findByText("Couldn't load this agent's projects.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/No projects in this space/)).toBeNull()
    expect(screen.getByTestId("agent-projects-save")).toBeDisabled()
    await fireEvent.click(screen.getByText("Try again"))
    await screen.findAllByTestId("agent-project-option")
    expect(screen.getByTestId("agent-projects-save")).toBeEnabled()
    expect(api.listAgentProjects).toHaveBeenCalledTimes(1)
  })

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
        undefined,
        { user: maya }
      )
    )
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    dialog.unmount()

    openDialog(client, onClose)
    const reopened = await screen.findAllByTestId("agent-project-option")
    expect(reopened[0]).toHaveAttribute("aria-checked", "false")
    expect(reopened[1]).toHaveAttribute("aria-checked", "true")
  })

  it("freezes submitted selections and allows editing again after failure", async () => {
    const pending = Promise.withResolvers<never>()
    api.setAgentProjects.mockReturnValueOnce(pending.promise)
    const onClose = vi.fn()
    openDialog(new QueryClient(), onClose)
    const [first, second] = await screen.findAllByTestId("agent-project-option")
    const save = screen.getByTestId("agent-projects-save")
    await fireEvent.click(first)
    await fireEvent.click(save)
    await waitFor(() => expect(save).toBeDisabled())
    expect(first).toHaveAttribute("aria-disabled", "true")
    expect(second).toHaveAttribute("aria-disabled", "true")
    await fireEvent.click(second)
    expect(second).toHaveAttribute("aria-checked", "false")

    pending.reject(new TypeError("Failed to fetch"))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't update this agent's projects")
    expect(alert).toHaveTextContent("Check your connection and try again.")
    expect(notifyError).not.toHaveBeenCalled()
    await waitFor(() => expect(save).toBeEnabled())
    expect(onClose).not.toHaveBeenCalled()
    const options = () => screen.getAllByTestId("agent-project-option")
    expect(options()[0]).toHaveAttribute("aria-checked", "true")
    expect(options()[1]).not.toHaveAttribute("aria-disabled")
    await fireEvent.click(options()[1])
    await waitFor(() =>
      expect(options()[1]).toHaveAttribute("aria-checked", "true")
    )
  })

  it("waits for a pending save before seeding a reopened dialog", async () => {
    const saved = {
      agentId: "agent-1",
      kgId: "",
      projects: [project("p1", "backend")],
    }
    const pending = Promise.withResolvers<typeof saved>()
    api.setAgentProjects.mockReturnValueOnce(pending.promise)
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 30000 } },
    })
    const onClose = vi.fn()
    const dialog = openDialog(client, onClose)
    const [first] = await screen.findAllByTestId("agent-project-option")
    await fireEvent.click(first)
    await fireEvent.click(screen.getByTestId("agent-projects-save"))
    await waitFor(() => expect(api.setAgentProjects).toHaveBeenCalledTimes(1))
    dialog.unmount()
    openDialog(client, onClose)
    await screen.findByText("Loading projects…")
    expect(screen.getByTestId("agent-projects-save")).toBeDisabled()
    expect(screen.queryByTestId("agent-project-option")).toBeNull()

    pending.resolve(saved)
    const [reopened] = await screen.findAllByTestId("agent-project-option")
    expect(reopened).toHaveAttribute("aria-checked", "true")
    expect(reopened).not.toHaveAttribute("aria-disabled")
    expect(screen.getByTestId("agent-projects-save")).toBeEnabled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("caches a late save without closing a replacement dialog", async () => {
    const saved = {
      agentId: "agent-1",
      kgId: "",
      projects: [project("p1", "backend")],
    }
    const pending = Promise.withResolvers<typeof saved>()
    api.setAgentProjects.mockReturnValueOnce(pending.promise)
    const client = new QueryClient()
    const onClose = vi.fn()
    const dialog = openDialog(client, onClose)
    const [option] = await screen.findAllByTestId("agent-project-option")
    await fireEvent.click(option)
    await fireEvent.click(screen.getByTestId("agent-projects-save"))
    dialog.unmount()
    pending.resolve(saved)
    await waitFor(() =>
      expect(
        client.getQueryData(["agent-projects", "agent-1", "", "maya"])
      ).toEqual(saved)
    )
    expect(onClose).not.toHaveBeenCalled()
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
    const update = vi.spyOn(client, "setQueriesData")
    pending.resolve(saved)
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(onClose).not.toHaveBeenCalled()
    expect(
      client.getQueryData(["agent-projects", "agent-1", "", "maya"])
    ).toBeUndefined()
  })

  describe("with two accounts", () => {
    const noor = { uid: "noor" }
    const attachedTo = (...ids: string[]) => ({
      agentId: "agent-1",
      kgId: "",
      projects: ids.map((id) => project(id, id)),
    })
    const twoAccounts = () => {
      const [user, setUser] = createSignal<{ uid: string }>(maya)
      auth.user = user
      return (next: { uid: string }) => {
        setUser(next)
        flush()
      }
    }
    const checked = () =>
      screen
        .getAllByTestId("agent-project-option")
        .map((option) => option.getAttribute("aria-checked"))

    it("shows and saves each account's own projects", async () => {
      const switchTo = twoAccounts()
      api.listAgentProjects.mockImplementation(async (_agent, _kg, scope) =>
        scope.user.uid === "maya" ? attachedTo("p1") : attachedTo("p2")
      )
      api.setAgentProjects.mockResolvedValue(attachedTo("p2"))
      const client = new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000 } },
      })
      openDialog(client, vi.fn())
      await screen.findAllByTestId("agent-project-option")
      await waitFor(() => expect(checked()).toEqual(["true", "false"]))

      switchTo(noor)
      await waitFor(() => expect(checked()).toEqual(["false", "true"]))
      await fireEvent.click(screen.getByTestId("agent-projects-save"))
      await waitFor(() =>
        expect(api.setAgentProjects).toHaveBeenCalledWith(
          "agent-1",
          ["p2"],
          undefined,
          { user: noor }
        )
      )
    })

    it("keeps a slow answer with the account that asked", async () => {
      const switchTo = twoAccounts()
      const slow = Promise.withResolvers<ReturnType<typeof attachedTo>>()
      api.listAgentProjects.mockImplementation((_agent, _kg, scope) =>
        scope.user.uid === "maya"
          ? slow.promise
          : Promise.resolve(attachedTo("p2"))
      )
      const client = new QueryClient()
      openDialog(client, vi.fn())
      await waitFor(() => expect(api.listAgentProjects).toHaveBeenCalled())

      switchTo(noor)
      slow.resolve(attachedTo("p1"))
      await screen.findAllByTestId("agent-project-option")
      await waitFor(() => expect(checked()).toEqual(["false", "true"]))
      for (const query of client
        .getQueryCache()
        .findAll({ queryKey: ["agent-projects"] })) {
        const ids = (
          query.state.data as ReturnType<typeof attachedTo> | undefined
        )?.projects.map(({ id }) => id)
        expect(ids ?? []).not.toContain(
          query.queryKey.at(-1) === "maya" ? "p2" : "p1"
        )
      }
    })
  })
})
