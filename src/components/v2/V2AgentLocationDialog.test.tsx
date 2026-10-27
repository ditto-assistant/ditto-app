import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { ChatAgentSchema } from "@/api/chatAgents"
import type { ComponentProps } from "solid-js"
import type { MoveAgentDialog } from "@/components/agents/MoveAgentDialog"
import { ChatSidebarListSchema } from "@/api/chatSidebar"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(),
  revision: (): number => 0,
  uid: "user-a",
  alias: "main",
  kg: "" as string | undefined,
  pending: false,
  error: false,
  graphs: [] as AccessibleKnowledgeGraph[],
  moveProps: undefined as ComponentProps<typeof MoveAgentDialog> | undefined,
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => state.navigate,
  useLocation: () => ({ search: "?graph=old&shell=v2&artifact=old-file" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (state.revision(), { uid: state.uid }) }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => (state.revision(), state.alias),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => (state.revision(), state.kg),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  findKnowledgeGraphByAlias: (
    graphs: AccessibleKnowledgeGraph[],
    alias: string
  ) => graphs.find((graph) => graph.alias === alias),
  useAccessibleKnowledgeGraphs: () => ({
    get isPending() {
      state.revision()
      return state.pending
    },
    get isError() {
      state.revision()
      return state.error
    },
    get dataUpdatedAt() {
      return state.revision()
    },
    get data() {
      if (state.pending) throw new Error("Pending data must not be read")
      return { knowledgeGraphs: state.graphs }
    },
    refetch: state.refresh,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => state.fetch(...args),
}))
vi.mock("@/components/agents/MoveAgentDialog", () => ({
  MoveAgentDialog: (props: ComponentProps<typeof MoveAgentDialog>) => {
    state.moveProps = props
    return (
      <button onClick={() => props.onOpenChange(false)}>
        Cancel reviewed move
      </button>
    )
  },
}))

import V2AgentLocationDialog, {
  V2AgentSpaceContext,
} from "./V2AgentLocationDialog"

const space = (extra = {}) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias: "main",
    kgID: "",
    isMain: true,
    mode: "personal",
    role: "owner",
    canRead: true,
    canWrite: true,
    ...extra,
  })
const team = () =>
  space({
    alias: "team/research",
    kgID: "kg-team",
    name: "Team Research",
    isMain: false,
    mode: "company",
    companyName: "Example Company",
    role: "viewer",
    canWrite: false,
  })
let refresh: () => void
let removeGuard: (() => void) | undefined
beforeEach(() => {
  vi.clearAllMocks()
  state.fetch.mockReset()
  const [revision, setRevision] = createSignal(0)
  state.revision = revision
  refresh = () => setRevision((value) => value + 1)
  state.pending = false
  state.error = false
  state.uid = "user-a"
  state.alias = "main"
  state.kg = ""
  state.graphs = [space(), team()]
  state.moveProps = undefined
})
afterEach(() => {
  cleanup()
  removeGuard?.()
  removeGuard = undefined
})

describe("V2AgentLocationDialog", () => {
  it("reviews a move using the result's source Space and refreshes without automatic navigation", async () => {
    const agent = ChatAgentSchema.parse({
      id: "ops",
      name: "Ops",
      kgId: "",
      mainThreadId: "ops-main",
    })
    state.kg = "kg-team"
    state.alias = "team/research"
    state.graphs = [
      space(),
      space({
        alias: "team/research",
        kgID: "kg-team",
        isMain: false,
        name: "Team Research",
      }),
    ]
    state.fetch.mockImplementation(async (url: string) =>
      ChatSidebarListSchema.parse({
        agents: new URL(url, "https://example.test").searchParams.get("kg")
          ? []
          : [agent],
      })
    )
    render(() => <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Move Ops to another Space" })
    )
    expect(state.moveProps?.currentKgID).toBe("")
    expect(state.moveProps?.agent.id).toBe("ops")
    expect(state.navigate).not.toHaveBeenCalled()
    const fetchCount = state.fetch.mock.calls.length
    state.moveProps?.onMoved?.(
      {
        agent: { ...agent, kgId: "kg-team" },
        moved: {
          threads: 1,
          pairs: 0,
          artifacts: 0,
          jobs: 0,
          subjectsMoved: 0,
          subjectsCloned: 0,
          endpoints: 0,
          keys: 0,
          agents: 1,
        },
      },
      state.graphs[1]!
    )
    expect(screen.queryByText("Cancel reviewed move")).toBeNull()
    await waitFor(() =>
      expect(state.fetch.mock.calls.length).toBeGreaterThan(fetchCount)
    )
    expect(state.navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Open agent" }))
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith(
      "/chat/ops-main?graph=team%2Fresearch&shell=v2"
    )
  })

  it("removes move review when source access is revoked", async () => {
    state.fetch.mockResolvedValue(
      ChatSidebarListSchema.parse({
        agents: [ChatAgentSchema.parse({ id: "ops", name: "Ops", kgId: "" })],
      })
    )
    state.graphs = [space()]
    render(() => <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Move Ops to another Space" })
    )
    expect(screen.getByText("Cancel reviewed move")).toBeTruthy()
    state.graphs = [space({ role: "viewer", canWrite: false })]
    refresh()
    expect(screen.queryByText("Cancel reviewed move")).toBeNull()
    expect(state.navigate).not.toHaveBeenCalled()
  })

  it("keeps the same move review through a pending refresh and adopts revoked access", async () => {
    state.fetch.mockResolvedValue(
      ChatSidebarListSchema.parse({
        agents: [ChatAgentSchema.parse({ id: "ops", name: "Ops", kgId: "" })],
      })
    )
    state.graphs = [space()]
    render(() => (
      <Suspense fallback={<p>Shell replaced</p>}>
        <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />
      </Suspense>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Move Ops to another Space" })
    )
    const review = screen.getByText("Cancel reviewed move")
    const requests = state.fetch.mock.calls.length
    // Also replaces the User object with the same UID on every revision.
    state.pending = true
    state.kg = undefined
    refresh()
    expect(screen.getByText("Cancel reviewed move")).toBe(review)
    expect(screen.getByText("Current Space: Personal Space")).toBeTruthy()
    expect(screen.queryByText("Shell replaced")).toBeNull()
    state.pending = false
    state.kg = ""
    state.graphs = [space()]
    refresh()
    expect(screen.getByText("Cancel reviewed move")).toBe(review)
    expect(state.fetch).toHaveBeenCalledTimes(requests)
    state.graphs = []
    refresh()
    expect(screen.queryByText("Cancel reviewed move")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Move Ops to another Space" })
    ).toBeNull()
    state.pending = true
    refresh()
    expect(screen.queryByText("Current Space: Personal Space")).toBeNull()
    expect(state.navigate).not.toHaveBeenCalled()
  })

  it.each(["account", "Space"])(
    "clears move review on a real %s change during refresh",
    async (scope) => {
      state.fetch.mockResolvedValue(
        ChatSidebarListSchema.parse({
          agents: [ChatAgentSchema.parse({ id: "ops", name: "Ops", kgId: "" })],
        })
      )
      state.graphs = [space()]
      render(() => <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />)
      fireEvent.click(screen.getByRole("button", { name: "Find" }))
      fireEvent.click(
        await screen.findByRole("button", { name: "Move Ops to another Space" })
      )
      state.pending = true
      if (scope === "account") state.uid = "user-b"
      else state.alias = "other"
      refresh()
      expect(screen.queryByText("Cancel reviewed move")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Move Ops to another Space" })
      ).toBeNull()
      expect(screen.queryByText("Current Space: Personal Space")).toBeNull()
      state.pending = false
      state.graphs = [space()]
      refresh()
      expect(
        screen.queryByRole("button", { name: "Move Ops to another Space" })
      ).toBeNull()
      expect(state.navigate).not.toHaveBeenCalled()
    }
  )

  it("keeps Main and read-only agent results browseable without a move action", async () => {
    state.graphs = [space({ role: "viewer", canWrite: false })]
    state.fetch.mockResolvedValue(
      ChatSidebarListSchema.parse({
        agents: [
          ChatAgentSchema.parse({ id: "ops", name: "Ops", kgId: "" }),
          ChatAgentSchema.parse({
            id: "main",
            kind: "main",
            name: "Main",
            kgId: "",
          }),
        ],
      })
    )
    render(() => <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    await screen.findByRole("button", { name: /Ops.*Open Space/ })
    expect(
      screen.queryByRole("button", { name: /Move .* to another Space/ })
    ).toBeNull()
  })
  it.each(["closed", "revoked"])(
    "does not replay navigation after the finder is %s while a draft guard waits",
    async (reason) => {
      state.fetch.mockResolvedValue(
        ChatSidebarListSchema.parse({
          agents: [
            ChatAgentSchema.parse({
              id: "ops",
              name: "Ops",
              kgId: "",
              mainThreadId: "ops-main",
            }),
          ],
        })
      )
      state.graphs = [space()]
      let allow!: (allowed: boolean) => void
      removeGuard = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () =>
          new Promise((resolve) => {
            allow = resolve
          }),
      })
      const [open, setOpen] = createSignal(true)
      render(() => (
        <Show when={open()}>
          <V2AgentLocationDialog
            agentName="Ops"
            onClose={() => setOpen(false)}
          />
        </Show>
      ))
      fireEvent.click(screen.getByRole("button", { name: "Find" }))
      fireEvent.click(
        await screen.findByRole("button", {
          name: /Ops.*Open in Personal Space/,
        })
      )
      expect(state.navigate).not.toHaveBeenCalled()
      if (reason === "closed") setOpen(false)
      else {
        state.graphs = []
        refresh()
      }
      allow(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(state.navigate).not.toHaveBeenCalled()
    }
  )

  it("shows truthful Space context and guards pending directory reads", () => {
    const onFind = vi.fn()
    state.pending = true
    render(() => (
      <Suspense fallback={<p>Shell replaced</p>}>
        <V2AgentSpaceContext onFind={onFind} />
      </Suspense>
    ))
    expect(screen.getByText("Loading Space…")).toBeTruthy()
    expect(screen.queryByText("Shell replaced")).toBeNull()
    state.pending = false
    refresh()
    expect(screen.getByText("Agents in Personal Space")).toBeTruthy()
    state.kg = "kg-team"
    state.alias = "team/research"
    refresh()
    expect(screen.getByText("Agents in Team Research")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Find an agent" }))
    expect(onFind).toHaveBeenCalledOnce()
    state.graphs = [space()]
    refresh()
    expect(screen.getByText("Space unavailable")).toBeTruthy()
  })

  it("retains search and focus through same-Space refresh and pending transitions", async () => {
    render(() => (
      <Suspense fallback={<p>Shell replaced</p>}>
        <V2AgentLocationDialog
          agentId="ops"
          agentName="Ops"
          onClose={() => {}}
        />
      </Suspense>
    ))
    const input = screen.getByRole("searchbox", {
      name: "Agent name",
    }) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(input))
    fireEvent.input(input, { target: { value: "Operations" } })
    state.graphs = [space(), team()]
    refresh()
    expect(input.value).toBe("Operations")
    expect(document.activeElement).toBe(input)
    state.pending = true
    refresh()
    expect(screen.queryByText("Shell replaced")).toBeNull()
    expect(screen.getByRole("searchbox", { name: "Agent name" })).toBe(input)
    expect(document.activeElement).toBe(input)
    state.pending = false
    refresh()
    expect(input.value).toBe("Operations")
    expect(state.fetch).not.toHaveBeenCalled()
  })

  it("shows Company/role metadata and explicitly opens the returned conversation in its Space", async () => {
    state.fetch.mockImplementation(async (url: string) =>
      ChatSidebarListSchema.parse({
        agents:
          new URL(url, "https://example.test").searchParams.get("kg") ===
          "kg-team"
            ? [
                ChatAgentSchema.parse({
                  id: "ops",
                  name: "Ops",
                  kgId: "kg-team",
                  mainThreadId: "ops/main",
                  threadCount: 37,
                }),
              ]
            : [],
      })
    )
    const onClose = vi.fn()
    const onNavigate = vi.fn()
    render(() => (
      <V2AgentLocationDialog
        agentId="ops"
        agentName="Ops"
        onClose={onClose}
        onNavigate={onNavigate}
      />
    ))
    expect(screen.getByText("Viewing Ops in Personal Space")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    const result = await screen.findByRole("button", {
      name: /Ops.*37 threads.*Open in Team Research/,
    })
    expect(
      screen.getByText("Company Space · Example Company · Viewer · Read only")
    ).toBeTruthy()
    expect(state.navigate).not.toHaveBeenCalled()
    fireEvent.click(result)
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith(
      "/chat/ops%2Fmain?graph=team%2Fresearch&shell=v2"
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(
      state.fetch.mock.calls.every(
        ([, , options]) => options.method === undefined
      )
    ).toBe(true)
  })

  it("keeps failed Spaces visible with retry and removes results when access is revoked", async () => {
    state.fetch.mockRejectedValue(new Error("Offline"))
    render(() => <V2AgentLocationDialog agentName="Ops" onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2)
    )
    expect(screen.queryByText(/No matching agents/)).toBeNull()
    state.graphs = [space()]
    refresh()
    expect(screen.queryByText("Team Research")).toBeNull()
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "Ops")
    expect(state.navigate).not.toHaveBeenCalled()
  })
})
