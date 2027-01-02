import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  mutate: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  openMainAgent: vi.fn(),
  activeThreadId: "agent-1" as string | null,
  sessions: [{ id: "agent-1", agentId: "agent-1" }] as Array<{
    id: string
    agentId?: string
  }>,
  graphs: [] as AccessibleKnowledgeGraph[],
}))

const [movePending, setMovePending] = createSignal(false)
const [graphError, setGraphError] = createSignal<"initial" | "refetch" | null>(
  null
)

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isPending: false,
    get isSuccess() {
      return !graphError()
    },
    get isError() {
      return !!graphError()
    },
    get isRefetchError() {
      return graphError() === "refetch"
    },
    refetch: mocks.refetch,
    data: { knowledgeGraphs: mocks.graphs },
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useMoveChatAgent: () => ({
    mutate: mocks.mutate,
    get isPending() {
      return movePending()
    },
  }),
}))

vi.mock("@/hooks/activeGraphParam", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/activeGraphParam")>()),
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sessions: () => mocks.sessions,
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
  }),
}))

import { MoveAgentDialog, MoveAgentModalHost } from "./MoveAgentDialog"
import {
  closeMoveAgentModal,
  moveAgentTarget,
  openMoveAgentModal,
} from "./moveAgentModalState"

const customAgent: ChatAgent = {
  id: "agent-1",
  kind: "chat",
  name: "Researcher",
  mainThreadId: "agent-1",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 2,
  lastActivityAt: null,
  metadata: {},
  connections: [],
}

const personalSpace: AccessibleKnowledgeGraph = {
  alias: "main",
  kgID: "user_memories_u1",
  isMain: true,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "Personal Space",
  owned: true,
}

const workSpace: AccessibleKnowledgeGraph = {
  alias: "work",
  kgID: "app_work_u1",
  isMain: false,
  isCompanyMain: false,
  appID: "work",
  graphSlug: "work",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "Work Space",
  owned: true,
}

const readOnlySpace: AccessibleKnowledgeGraph = {
  alias: "readonly",
  kgID: "app_ro_u2",
  isMain: false,
  isCompanyMain: false,
  appID: "ro",
  graphSlug: "ro",
  mode: "shared",
  role: "viewer",
  canRead: true,
  canWrite: false,
  name: "Read Only",
  owned: false,
}

const nestedCompanySpace: AccessibleKnowledgeGraph = {
  alias: "omniaura/ditto/subnet",
  kgID: "app_subnet-f9fe90_u1",
  isMain: false,
  isCompanyMain: false,
  appID: "subnet-f9fe90",
  graphSlug: "subnet",
  graphPath: "ditto/subnet",
  mode: "company",
  role: "admin",
  canRead: true,
  canWrite: true,
  name: "Subnet",
  owned: false,
  companyID: "company-omniaura",
  companySlug: "omniaura",
  companyName: "Omniaura",
}

describe("MoveAgentDialog & MoveAgentModalHost", () => {
  beforeEach(() => {
    setGraphError(null)
    setMovePending(false)
    mocks.refetch.mockReset()
    mocks.graphs = [personalSpace, workSpace, readOnlySpace]
    mocks.mutate.mockReset()
    mocks.mutate.mockResolvedValue({
      agent: { ...customAgent, kgId: workSpace.kgID },
      moved: {
        agents: 1,
        threads: 2,
        pairs: 4,
        artifacts: 0,
        jobs: 0,
        subjectsMoved: 0,
        subjectsCloned: 0,
        endpoints: 0,
        keys: 0,
      },
    })
    mocks.setActiveGraphAlias.mockReset()
    mocks.openMainAgent.mockReset()
    mocks.activeThreadId = "agent-1"
    mocks.sessions = [{ id: "agent-1", agentId: "agent-1" }]
    closeMoveAgentModal()
  })

  afterEach(() => {
    closeMoveAgentModal()
  })

  it("keeps the sidebar label in the move heading without renaming the agent", () => {
    render(() => <MoveAgentModalHost />)
    openMoveAgentModal(customAgent, "", { displayName: "Researcher · gent-1" })
    flush()
    expect(
      screen.getByRole("heading", {
        name: "Move Researcher · gent-1 to another Space",
      })
    ).toBeVisible()
    expect(moveAgentTarget()?.agent).toBe(customAgent)
    expect(customAgent.name).toBe("Researcher")
  })

  it.each(["Retry", "destination", "Cancel"])(
    "ignores held Enter on %s after retrying the Space list",
    async (outcome) => {
      setGraphError("initial")
      if (outcome === "Cancel") mocks.graphs = [personalSpace]
      mocks.refetch.mockImplementation(async () => {
        if (outcome !== "Retry") setGraphError(null)
      })
      const onOpenChange = vi.fn()
      render(() => (
        <MoveAgentDialog
          agent={customAgent}
          currentKgID=""
          open
          onOpenChange={onOpenChange}
        />
      ))
      const retry = screen.getByRole("button", { name: "Retry" })
      retry.focus()
      fireEvent.click(retry)
      flush()
      const target =
        outcome === "destination"
          ? await screen.findByTestId("move-agent-destination-work")
          : await screen.findByRole("button", { name: outcome })
      await waitFor(() => expect(target).toHaveFocus())
      const held = { key: "Enter", repeat: true }
      expect(fireEvent.keyDown(target, held)).toBe(false)
      expect(fireEvent.keyDown(target, { ...held, isComposing: true })).toBe(
        true
      )
      expect(fireEvent.keyDown(target, { key: "Enter" })).toBe(true)
      expect(mocks.refetch).toHaveBeenCalledOnce()
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(screen.getByTestId("move-agent-confirm")).toBeDisabled()
    }
  )

  it("offers retry instead of access advice when Spaces fail to load", async () => {
    setGraphError("initial")
    mocks.refetch.mockImplementation(async () => setGraphError(null))
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={vi.fn()}
      />
    ))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load your Spaces."
    )
    expect(screen.queryByText(/There is no other Space/)).toBeNull()
    expect(screen.getByTestId("move-agent-confirm")).toBeDisabled()
    const retry = screen.getByRole("button", { name: "Retry" })
    retry.focus()
    fireEvent.click(retry)
    flush()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    const work = await screen.findByTestId("move-agent-destination-work")
    await waitFor(() => expect(work).toHaveFocus())
    expect(work).not.toBeChecked()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("keeps cached destinations on a failed refresh", () => {
    setGraphError("refetch")
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={vi.fn()}
      />
    ))
    expect(screen.getByTestId("move-agent-destination-work")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("shows access advice after a successful empty result", () => {
    mocks.graphs = [personalSpace, readOnlySpace]
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={vi.fn()}
      />
    ))
    expect(screen.getByText(/There is no other Space/)).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("navigates across destination groups with one tab stop and cancels without moving", () => {
    mocks.graphs = [personalSpace, workSpace, nestedCompanySpace, readOnlySpace]
    const onOpenChange = vi.fn()
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={onOpenChange}
      />
    ))
    const work = screen.getByTestId("move-agent-destination-work")
    const company = screen.getByTestId(
      "move-agent-destination-omniaura/ditto/subnet"
    )
    const confirm = screen.getByTestId("move-agent-confirm")
    expect(work).not.toBeChecked()
    expect(company).not.toBeChecked()
    expect(confirm).toBeDisabled()
    expect.soft(work.tabIndex).toBe(0)
    expect.soft(company.tabIndex).toBe(-1)
    work.focus()
    fireEvent.keyDown(work, { key: "ArrowDown", keyCode: 229 })
    flush()
    expect(work).toHaveFocus()
    expect(company).not.toBeChecked()
    expect(confirm).toBeDisabled()

    for (const [key, from, to] of [
      ["ArrowDown", work, company],
      ["ArrowRight", company, work],
      ["ArrowUp", work, company],
      ["ArrowLeft", company, work],
    ] as const) {
      fireEvent.keyDown(from, { key })
      flush()
      expect.soft(to).toHaveFocus()
      expect.soft(to).toBeChecked()
      expect.soft(to.tabIndex).toBe(0)
      expect.soft(from).not.toBeChecked()
      expect.soft(from.tabIndex).toBe(-1)
    }
    expect.soft(confirm).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("keeps the submitted Space selected while moving and unlocks after failure", async () => {
    mocks.graphs = [personalSpace, workSpace, nestedCompanySpace]
    const pending = Promise.withResolvers<void>()
    mocks.mutate.mockImplementationOnce(() => {
      setMovePending(true)
      return pending.promise.finally(() => setMovePending(false))
    })
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={vi.fn()}
      />
    ))
    const work = screen.getByTestId("move-agent-destination-work")
    const company = screen.getByTestId(
      "move-agent-destination-omniaura/ditto/subnet"
    )
    fireEvent.click(work)
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()
    expect(mocks.mutate).toHaveBeenCalledOnce()
    expect(work).toHaveAttribute("aria-busy", "true")
    expect(company).toHaveAttribute("aria-disabled", "true")
    work.focus()
    fireEvent.keyDown(work, { key: "ArrowDown" })
    flush()
    expect(work).toHaveFocus()
    expect(work).toBeChecked()
    fireEvent.click(company)
    flush()
    expect(work).toBeChecked()
    expect(company).not.toBeChecked()

    pending.reject(new Error("Move failed"))
    await waitFor(() => {
      flush()
      expect(company).not.toHaveAttribute("aria-disabled")
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to move agent"
      )
    })
    fireEvent.click(company)
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(company).toBeChecked()
    expect(screen.getByTestId("move-agent-confirm")).toBeEnabled()
  })

  it("blocks held Enter from retrying a failed move", async () => {
    mocks.mutate.mockRejectedValueOnce(new Error("Move failed"))
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={vi.fn()}
      />
    ))
    fireEvent.click(screen.getByTestId("move-agent-destination-work"))
    flush()
    const button = screen.getByTestId("move-agent-confirm")
    const enter = { key: "Enter" }
    const held = { ...enter, repeat: true }
    expect(fireEvent.keyDown(button, enter)).toBe(true)
    fireEvent.click(button)
    await Promise.resolve()
    await Promise.resolve()
    expect(button).toBeEnabled()
    expect(fireEvent.keyDown(button, held)).toBe(false)
    expect(fireEvent.keyDown(button, { ...held, keyCode: 229 })).toBe(true)
    expect(mocks.mutate).toHaveBeenCalledOnce()
    fireEvent.keyUp(button, enter)
    expect(fireEvent.keyDown(button, enter)).toBe(true)
    fireEvent.click(button)
    expect(mocks.mutate).toHaveBeenCalledTimes(2)
  })

  it("lists only writable non-current Spaces and moves the agent on confirm", async () => {
    const onOpenChange = vi.fn()
    const onMoved = vi.fn()
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={onOpenChange}
        onMoved={onMoved}
      />
    ))

    expect(
      screen.getByTestId("move-agent-destination-work")
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("move-agent-destination-main")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId("move-agent-destination-readonly")
    ).not.toBeInTheDocument()

    const confirm = screen.getByTestId("move-agent-confirm")
    expect(confirm).toBeDisabled()

    fireEvent.click(screen.getByTestId("move-agent-destination-work"))
    flush()
    expect(confirm).not.toBeDisabled()

    fireEvent.click(confirm)
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce())
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        input: { targetKg: "app_work_u1" },
        kg: undefined,
        destinationLabel: "Work Space",
      })
    )
    expect(onMoved).toHaveBeenCalledWith(workSpace)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("finishes the move when the model query refreshes the Space before the mutation settles", async () => {
    const [kg, setKg] = createSignal("")
    const pending = Promise.withResolvers<void>()
    mocks.mutate.mockReturnValueOnce(pending.promise)
    const onMoved = vi.fn()
    const onOpenChange = vi.fn()
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID={kg()}
        open
        onMoved={onMoved}
        onOpenChange={onOpenChange}
      />
    ))
    fireEvent.click(screen.getByTestId("move-agent-destination-work"))
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()
    expect(mocks.mutate).toHaveBeenCalledOnce()

    // AgentModelField can observe the destination while other refetches run.
    setKg(workSpace.kgID)
    flush()
    expect(screen.queryByTestId("move-agent-destination-work")).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
    pending.resolve()
    await pending.promise
    flush()
    expect.soft(onMoved).toHaveBeenCalledExactlyOnceWith(workSpace)
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("closes the dialog even if onMoved throws after the move succeeds", async () => {
    const onOpenChange = vi.fn()
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={onOpenChange}
        onMoved={() => {
          throw new Error("boom")
        }}
      />
    ))

    fireEvent.click(screen.getByTestId("move-agent-destination-work"))
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(errorSpy).toHaveBeenCalledWith(
      "onMoved handler failed",
      expect.any(Error)
    )
    errorSpy.mockRestore()
  })

  it("resets the selected destination when a mounted controlled dialog reopens", () => {
    const [open, setOpen] = createSignal(true)
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open={open()}
        onOpenChange={setOpen}
      />
    ))

    const confirm = screen.getByTestId("move-agent-confirm")
    expect(confirm).toBeDisabled()
    fireEvent.click(screen.getByTestId("move-agent-destination-work"))
    flush()
    expect(confirm).not.toBeDisabled()

    setOpen(false)
    flush()
    setOpen(true)
    flush()
    expect(screen.getByTestId("move-agent-confirm")).toBeDisabled()
  })

  it.each([
    { id: "agent-2", cancel: true },
    { id: "agent-1", cancel: true },
    { id: "agent-1", cancel: false },
  ])(
    "ignores a late move after opening $id (cancel: $cancel)",
    async ({ id, cancel }) => {
      const pending = Promise.withResolvers<void>()
      mocks.mutate.mockReturnValueOnce(pending.promise)
      const original = vi.fn()
      const replacement = vi.fn()
      render(() => <MoveAgentModalHost />)
      openMoveAgentModal(customAgent, "", { onMoved: original })
      flush()
      fireEvent.click(screen.getByTestId("move-agent-destination-work"))
      flush()
      fireEvent.click(screen.getByTestId("move-agent-confirm"))
      flush()
      expect(mocks.mutate).toHaveBeenCalledOnce()
      if (cancel) {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        flush()
        expect(moveAgentTarget()).toBeNull()
      }

      openMoveAgentModal({ ...customAgent, id, mainThreadId: id }, "", {
        onMoved: replacement,
      })
      flush()
      const next = moveAgentTarget()
      expect(next?.agent.id).toBe(id)
      pending.resolve()
      await pending.promise
      flush()

      expect(moveAgentTarget()).toBe(next)
      expect(screen.getByTestId("move-agent-confirm")).toBeDisabled()
      expect(original).not.toHaveBeenCalled()
      expect(replacement).not.toHaveBeenCalled()
      expect(mocks.openMainAgent).not.toHaveBeenCalled()
    }
  )

  it("navigates back to Main Agent, invokes caller onMoved, and closes when MoveAgentModalHost moves the active chat's agent", async () => {
    const onMoved = vi.fn()
    render(() => <MoveAgentModalHost />)
    openMoveAgentModal(customAgent, "", { onMoved })
    flush()

    const dest = await screen.findByTestId("move-agent-destination-work")
    fireEvent.click(dest)
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()

    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(onMoved).toHaveBeenCalledWith(workSpace)
    expect(moveAgentTarget()).toBeNull()
  })

  it("still navigates back to Main Agent when a moved secondary child chat has already been removed from sessions() before onMoved runs", async () => {
    mocks.activeThreadId = "child-chat-99"
    mocks.sessions = [
      { id: "agent-1", agentId: "agent-1" },
      { id: "child-chat-99", agentId: "agent-1" },
    ]
    mocks.mutate.mockImplementationOnce(async () => {
      // Simulate the move mutation's cache refetch pruning moved child chats before onMoved executes.
      mocks.sessions = []
      return {
        agent: { ...customAgent, kgId: workSpace.kgID },
        moved: {
          agents: 1,
          threads: 2,
          pairs: 4,
          artifacts: 0,
          jobs: 0,
          subjectsMoved: 0,
          subjectsCloned: 0,
          endpoints: 0,
          keys: 0,
        },
      }
    })

    render(() => <MoveAgentModalHost />)
    openMoveAgentModal(customAgent, "")
    flush()

    fireEvent.click(await screen.findByTestId("move-agent-destination-work"))
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()

    await waitFor(() => expect(mocks.openMainAgent).toHaveBeenCalledOnce())
    expect(moveAgentTarget()).toBeNull()
  })

  it("moves a custom agent from Personal Space into a nested company Space like omniaura/ditto/subnet", async () => {
    mocks.graphs = [personalSpace, workSpace, nestedCompanySpace, readOnlySpace]
    const onOpenChange = vi.fn()
    const onMoved = vi.fn()
    render(() => (
      <MoveAgentDialog
        agent={customAgent}
        currentKgID=""
        open
        onOpenChange={onOpenChange}
        onMoved={onMoved}
      />
    ))

    const companyOption = screen.getByTestId(
      "move-agent-destination-omniaura/ditto/subnet"
    )
    expect(companyOption).toBeInTheDocument()
    expect(companyOption.textContent).toContain("Subnet")
    expect(companyOption.textContent).toContain("Inside ditto")

    fireEvent.click(companyOption)
    flush()
    fireEvent.click(screen.getByTestId("move-agent-confirm"))
    flush()

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledOnce())
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        input: { targetKg: "app_subnet-f9fe90_u1" },
        kg: undefined,
        destinationLabel: "Subnet",
      })
    )
    expect(onMoved).toHaveBeenCalledWith(nestedCompanySpace)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
