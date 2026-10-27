import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { type ChatAgent, ChatAgentMoveResultSchema } from "@/api/chatAgents"

type QueryStatus = "pending" | "success" | "error"

const mocks = vi.hoisted(() => ({
  uid: () => "account-a" as string | undefined,
  graphs: () => [] as AccessibleKnowledgeGraph[],
  status: (): QueryStatus => "success",
  updated: () => 0,
  mutate: vi.fn(),
  refetch: vi.fn(),
  onOpenChange: vi.fn(),
  onMoved: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid() ? { uid: mocks.uid() } : null) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    get isPending() {
      return mocks.status() === "pending"
    },
    get isError() {
      return mocks.status() === "error"
    },
    get dataUpdatedAt() {
      return mocks.updated()
    },
    get data() {
      if (mocks.status() === "pending")
        throw new Error("pending query data read")
      return { knowledgeGraphs: mocks.graphs() }
    },
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useMoveChatAgent: () => ({ mutate: mocks.mutate, isPending: false }),
}))
vi.mock("@/components/ui/dialog", () => {
  const Wrap = (props: { children?: JSX.Element }) => (
    <div>{props.children}</div>
  )
  return {
    Dialog: (props: { open: boolean; children?: JSX.Element }) => (
      <Show when={props.open}>
        <div role="dialog">{props.children}</div>
      </Show>
    ),
    DialogContent: Wrap,
    DialogHeader: Wrap,
    DialogFooter: Wrap,
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
  }
})
import MoveAgentDialog from "./MoveAgentDialog"

const agent: ChatAgent = {
  id: "research",
  name: "Research",
  kind: "chat",
  mainThreadId: "main-thread",
  kgId: "app_source_owner",
  status: "active",
  pinned: false,
  threadCount: 3,
  lastActivityAt: null,
  metadata: {},
  connections: [],
}
const graph = (
  kgID: string,
  name: string,
  changes: Partial<AccessibleKnowledgeGraph> = {}
): AccessibleKnowledgeGraph => ({
  kgID,
  name,
  alias: kgID,
  isMain: false,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  owned: true,
  ...changes,
})
const source = graph("app_source_owner", "Source Space")
const destination = graph("app_target_owner", "Team Space", {
  mode: "company",
  role: "editor",
  companyID: "company",
  companyName: "Team",
  owned: false,
})
const personal = graph("personal-kg", "Main", { isMain: true, alias: "main" })
const viewer = graph("app_viewer_owner", "Read only", {
  canWrite: false,
  role: "viewer",
})
const moved = ChatAgentMoveResultSchema.parse({
  agent: { ...agent, kgId: destination.kgID },
  moved: { threads: 3 },
})
let setGraphs: (value: AccessibleKnowledgeGraph[]) => void
let setStatus: (value: QueryStatus) => void
let setUid: (value: string | undefined) => void
let setUpdated: (value: number) => void
beforeEach(() => {
  vi.clearAllMocks()
  ;[mocks.graphs, setGraphs] = createSignal([
    personal,
    source,
    destination,
    viewer,
  ])
  ;[mocks.status, setStatus] = createSignal<QueryStatus>("success")
  ;[mocks.uid, setUid] = createSignal<string | undefined>("account-a", {
    equals: false,
  })
  ;[mocks.updated, setUpdated] = createSignal(0)
})
afterEach(cleanup)
const renderDialog = (currentKgID = source.kgID) =>
  render(() => (
    <MoveAgentDialog
      agent={agent}
      currentKgID={currentKgID}
      open
      onOpenChange={mocks.onOpenChange}
      onMoved={mocks.onMoved}
    />
  ))
const selectTeam = () =>
  fireEvent.click(screen.getByRole("radio", { name: "Team Space" }))
const submit = () =>
  fireEvent.click(screen.getByRole("button", { name: "Move agent" }))

describe("MoveAgentDialog", () => {
  it("names the recorded source and only offers other writable destinations", () => {
    renderDialog()
    expect(screen.getByText("From Source Space")).toBeVisible()
    expect(screen.getByRole("radio", { name: /Personal Space/ })).toBeVisible()
    expect(screen.getByRole("radio", { name: "Team Space" })).toBeVisible()
    expect(screen.queryByRole("radio", { name: "Source Space" })).toBeNull()
    expect(screen.queryByRole("radio", { name: "Read only" })).toBeNull()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(screen.queryByRole("searchbox", { name: "Find a Space" })).toBeNull()
  })
  it("searches long destination lists and requires clearing or replacing a hidden selection", () => {
    setGraphs([
      personal,
      source,
      destination,
      viewer,
      ...["Operations", "Development", "Research", "Finance"].map((name) =>
        graph(`app_${name}_owner`, name)
      ),
    ])
    renderDialog()
    const search = screen.getByRole("searchbox", { name: "Find a Space" })
    fireEvent.input(search, { target: { value: "  TEAM  " } })
    expect(screen.getByRole("radio", { name: "Team Space" })).toBeVisible()
    expect(screen.queryByRole("radio", { name: /Personal Space/ })).toBeNull()
    selectTeam()
    fireEvent.input(search, { target: { value: "missing space" } })
    expect(screen.getByText("From Source Space")).toBeVisible()
    expect(screen.getByText("No Spaces match this search.")).toBeVisible()
    expect(screen.getByText(/Selected destination:/)).toHaveTextContent(
      "Team Space"
    )
    expect(
      screen.getByText(/People with access to Team Space may gain access/)
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    submit()
    expect(mocks.mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    submit()
    expect(mocks.mutate.mock.calls[0][0].input.targetKg).toBe(destination.kgID)
  })
  it("retains search and focus during a same-account refresh, then clears revoked selection", () => {
    setGraphs([
      personal,
      source,
      destination,
      ...["Operations", "Development", "Research", "Finance"].map((name) =>
        graph(`app_${name}_owner`, name)
      ),
    ])
    renderDialog()
    const search = screen.getByRole("searchbox", { name: "Find a Space" })
    fireEvent.input(search, { target: { value: "Team" } })
    selectTeam()
    search.focus()
    setUid("account-a")
    setStatus("pending")
    expect(screen.getByRole("searchbox", { name: "Find a Space" })).toBe(search)
    expect(search).toHaveFocus()
    expect(search).toHaveValue("Team")
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    setGraphs([personal, source, { ...destination, canWrite: false }])
    setUpdated(1)
    setStatus("success")
    expect(search).toHaveFocus()
    expect(screen.queryByText(/Selected destination:/)).toBeNull()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    setGraphs([personal, source, destination])
    setUpdated(2)
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "false"
    )
    setUid("account-b")
    expect(screen.queryByRole("searchbox", { name: "Find a Space" })).toBeNull()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })
  it("uses explicit source kg and reports the server result only after success", () => {
    renderDialog()
    selectTeam()
    expect(
      screen.getByText(/People with access to Team Space may gain access/)
    ).toBeVisible()
    expect(screen.getByText(/Connected endpoints become managed/)).toBeVisible()
    submit()
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      agentId: "research",
      input: { targetKg: destination.kgID },
      kg: source.kgID,
    })
    expect(mocks.onMoved).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Moving…" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    mocks.mutate.mock.calls[0][1].onSuccess(moved)
    expect(mocks.onMoved).toHaveBeenCalledExactlyOnceWith(moved, destination)
    expect(mocks.onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })
  it("keeps an empty source personal rather than adopting a viewed graph", () => {
    renderDialog("")
    expect(screen.getByText("From Personal Space")).toBeVisible()
    selectTeam()
    submit()
    expect(mocks.mutate.mock.calls[0][0].kg).toBeUndefined()
  })
  it("discloses Personal Space MCP key scope and grants are not restored by moving back", () => {
    renderDialog()
    fireEvent.click(screen.getByRole("radio", { name: /Personal Space/ }))
    expect(
      screen.getByText(
        /Moving to Personal Space can expand an existing MCP key/
      )
    ).toBeVisible()
    expect(
      screen.getByText(/Moving back requires permission/)
    ).toBeInTheDocument()
  })
  it.each([
    "You cannot administer this agent",
    "Agent has a turn in progress; try again when it finishes",
  ])("preserves a failed move and allows retry: %s", (message) => {
    renderDialog()
    selectTeam()
    submit()
    mocks.mutate.mock.calls[0][1].onError(new Error(message))
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    expect(mocks.onMoved).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeEnabled()
  })
  it("distinguishes failed and pending directory reads from an empty list", () => {
    setStatus("pending")
    renderDialog()
    expect(screen.getByRole("status")).toHaveTextContent("Loading your Spaces")
    setStatus("error")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to load your Spaces"
    )
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
    setStatus("success")
    setGraphs([source])
    setUpdated(1)
    expect(screen.getByText(/There is no other Space/)).toBeVisible()
  })
  it("fails closed when source or destination write access is revoked", () => {
    renderDialog()
    selectTeam()
    setGraphs([personal, source, { ...destination, canWrite: false }])
    setUpdated(1)
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    setGraphs([personal, { ...source, canWrite: false }, destination])
    setUpdated(2)
    expect(
      screen.getByText(/This agent cannot be moved from this Space/)
    ).toBeVisible()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })
  it("preserves selection, in-flight state and errors on a same-account token refresh", () => {
    renderDialog()
    selectTeam()
    setUid("account-a")
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    submit()
    setUid("account-a")
    expect(screen.getByRole("button", { name: "Moving…" })).toBeDisabled()
    mocks.mutate.mock.calls[0][1].onError(
      new Error("Try when the agent is idle")
    )
    setUid("account-a")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Try when the agent is idle"
    )
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
  })
  it("keeps the reviewed destination through pending refresh but obeys fresh revocation", () => {
    renderDialog()
    selectTeam()
    setStatus("pending")
    expect(
      screen.getByText(/People with access to Team Space may gain access/)
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    setStatus("success")
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    setGraphs([personal, source])
    setUpdated(1)
    expect(
      screen.queryByText(/People with access to Team Space may gain access/)
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    setGraphs([personal, source, destination])
    setUpdated(2)
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "false"
    )
  })
  it("does not close a different source or report an old completion after source changes", () => {
    const [kg, setKg] = createSignal(source.kgID)
    render(() => (
      <MoveAgentDialog
        agent={agent}
        currentKgID={kg()}
        open
        onOpenChange={mocks.onOpenChange}
        onMoved={mocks.onMoved}
      />
    ))
    selectTeam()
    submit()
    setKg("")
    mocks.mutate.mock.calls[0][1].onSuccess(moved)
    expect(mocks.onMoved).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("radio", { name: "Team Space" })).toHaveAttribute(
      "aria-checked",
      "false"
    )
  })
  it("blocks confirmation and ignores completion after the account changes", () => {
    renderDialog()
    selectTeam()
    submit()
    setUid("account-b")
    mocks.mutate.mock.calls[0][1].onSuccess(moved)
    selectTeam()
    expect(screen.getByRole("button", { name: "Move agent" })).toBeDisabled()
    expect(mocks.onMoved).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
  })
  it("ignores a completion after disposal and cancel never mutates", () => {
    const view = renderDialog()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mocks.onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.mutate).not.toHaveBeenCalled()
    mocks.onOpenChange.mockClear()
    selectTeam()
    submit()
    view.unmount()
    mocks.mutate.mock.calls[0][1].onSuccess(moved)
    expect(mocks.onMoved).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
  })
})
