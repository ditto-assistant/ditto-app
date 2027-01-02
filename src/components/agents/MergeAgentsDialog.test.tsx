/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"

const mocks = vi.hoisted(() => ({
  searchAgents: vi.fn(() => [] as ChatAgent[]),
  searchQuery: vi.fn(),
  refetch: vi.fn(),
  fetching: false,
  settled: undefined as string | undefined,
  pending: false,
  enabled: true,
  failed: false,
  more: false,
  mergePending: vi.fn(() => false),
  merge: vi.fn().mockResolvedValue(undefined),
  onOpenChange: vi.fn(),
  onMerged: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Check: Icon, GitMerge: Icon }
})

// Kobalte's dialog portals into #modal-root and locks the app root; plain
// wrappers keep the test on the dialog's copy and behaviour.
vi.mock("@/components/ui/dialog", () => {
  const Wrap = (props: { children?: JSX.Element }) => (
    <div>{props.children}</div>
  )
  return {
    Dialog: (props: { open: boolean; children?: JSX.Element }) =>
      props.open ? <div role="dialog">{props.children}</div> : null,
    DialogContent: Wrap,
    DialogHeader: Wrap,
    DialogFooter: Wrap,
    DialogPinnedActions: Wrap,
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
  }
})

vi.mock("@/hooks/useChatAgents", () => ({
  useMergeChatAgents: () => ({
    mutate: mocks.merge,
    get isPending() {
      return mocks.mergePending()
    },
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [] }),
  useThreadSearch: (query: () => string) => ({
    sessions: () => [],
    agents: () => {
      mocks.searchQuery(query())
      return mocks.searchAgents()
    },
    isFetching: () => mocks.fetching,
    refetch: () => mocks.refetch(query()),
    settledQuery: () => mocks.settled ?? query().trim().slice(0, 128),
    isPending: () => mocks.pending,
    isEnabled: () => mocks.enabled,
    isError: () => mocks.failed,
    hasNextPage: () => mocks.more,
    fetchNextPage: vi.fn(),
  }),
}))

import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"
import type { JSX } from "@solidjs/web"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 0,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

const endpointConnection = (
  agentId: string,
  refId: string
): ChatAgent["connections"][number] => ({
  id: `conn-${refId}`,
  agentId,
  kind: "inference_endpoint",
  refId,
  name: "",
  sessionCooldownSeconds: 600,
  createdAt: new Date(0),
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
})

const source = agent("research", {
  name: "Research",
  connections: [endpointConnection("research", "ep-research")],
})
const main = agent("main", { kind: "main", name: "" })
const work = agent("work", { name: "Work" })
const codex = agent("codex", {
  name: "Codex",
  kind: "inference_endpoint",
  connections: [endpointConnection("codex", "ep-codex")],
})

function renderDialog(currentKgID = "") {
  return render(() => (
    <MergeAgentsDialog
      agent={source}
      candidates={[main, work, codex]}
      currentKgID={currentKgID}
      open
      onOpenChange={mocks.onOpenChange}
      onMerged={mocks.onMerged}
    />
  ))
}

const list = () => screen.getByRole("radiogroup", { name: "Merge into" })
const names = () =>
  screen.getAllByRole("radio").map((radio) => radio.textContent)
const pick = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("radio", { name }))

describe("MergeAgentsDialog", () => {
  beforeEach(() => {
    mocks.searchAgents.mockReturnValue([])
    mocks.searchQuery.mockClear()
    mocks.refetch.mockClear()
    mocks.fetching = false
    mocks.settled = undefined
    mocks.enabled = true
    mocks.pending = false
    mocks.failed = false
    mocks.more = false
    mocks.mergePending.mockReset()
    mocks.merge.mockReset().mockResolvedValue(undefined)
    mocks.onOpenChange.mockReset()
    mocks.onMerged.mockReset()
  })

  it.each(["pending", "error"] as const)(
    "distinguishes a %s directory from an empty Space",
    async (state) => {
      const retry = vi.fn()
      render(() => (
        <MergeAgentsDialog
          agent={source}
          candidates={[]}
          currentKgID=""
          open
          onOpenChange={mocks.onOpenChange}
          directoryState={state}
          onRetryDirectory={retry}
        />
      ))
      expect(screen.queryByText(/no other agent/)).toBeNull()
      expect(
        screen.getByRole("button", { name: "Merge agents" })
      ).toBeDisabled()
      if (state === "error") {
        expect(screen.getByText("Couldn’t load your agents.")).toBeVisible()
        await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
        expect(retry).toHaveBeenCalledOnce()
      } else {
        expect(screen.getByText("Loading agents…")).toBeVisible()
      }
      await fireEvent.input(screen.getByLabelText("Search agents"), {
        target: { value: "missing" },
      })
      expect(screen.getByText("No matching agents")).toBeVisible()
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    }
  )

  it("explains when this Space has no other agent to merge into", async () => {
    render(() => (
      <MergeAgentsDialog
        agent={source}
        candidates={[]}
        currentKgID="app_acme_u9"
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))

    expect(
      screen.getByText("There is no other agent in this Space to merge into.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Merge agents" })).toBeDisabled()
  })

  it("distinguishes no matches from an empty Space and restores candidates on clear", async () => {
    renderDialog()
    const field = screen.getByLabelText("Search agents")
    await fireEvent.input(field, { target: { value: "missing" } })
    expect(screen.getByText("No matching agents")).toBeVisible()
    expect(screen.queryByText(/no other agent/)).toBeNull()
    expect(screen.getByRole("button", { name: "Merge agents" })).toBeDisabled()
    await fireEvent.input(field, { target: { value: "" } })
    expect(list()).toBeVisible()
  })

  it("hides stale candidates and pagination during debounce", async () => {
    mocks.settled = "Work"
    mocks.searchAgents.mockReturnValue([work])
    mocks.more = true
    renderDialog()
    const field = screen.getByLabelText("Search agents")
    await fireEvent.input(field, { target: { value: "Work" } })
    expect(screen.getByText("Load more")).toBeVisible()
    await fireEvent.input(field, { target: { value: "new" } })
    expect(screen.getByText("Searching…")).toBeVisible()
    expect(screen.queryByText("Load more")).toBeNull()
    expect(screen.queryByRole("radiogroup")).toBeNull()
  })

  it.each([
    [true, "Searching…"],
    [false, "Could not search this Space. Try again."],
  ] as const)(
    "reports %s pending state without claiming there are no matches",
    async (pending, message) => {
      mocks.pending = pending
      mocks.failed = !pending
      renderDialog()
      await fireEvent.input(screen.getByLabelText("Search agents"), {
        target: { value: "Work" },
      })
      expect(screen.getByText(message)).toBeVisible()
      expect(screen.queryByText(/no other agent/)).toBeNull()
    }
  )

  it("retries a failed search once without changing the query or selected agent", async () => {
    mocks.failed = true
    renderDialog()
    await pick("Work")
    const field = screen.getByLabelText("Search agents")
    await fireEvent.input(field, { target: { value: "Research" } })
    const retry = screen.getByRole("button", { name: "Try again" })
    await fireEvent.click(retry)
    mocks.fetching = true
    await fireEvent.click(retry)
    expect(mocks.refetch).toHaveBeenCalledOnce()
    expect(mocks.refetch).toHaveBeenCalledWith("Research")
    expect(field).toHaveValue("Research")
    expect(screen.getByRole("radio", { name: "Work" })).toBeChecked()
    expect(mocks.merge).not.toHaveBeenCalled()
  })

  it("keeps the supplied agents selectable while search is unavailable", async () => {
    mocks.enabled = false
    mocks.pending = true
    renderDialog()
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "Work" },
    })
    expect(screen.queryByText("Searching…")).toBeNull()
    expect(names()).toContain("Work")
  })

  it("chooses nothing and keeps Merge agents off until an agent is picked", async () => {
    renderDialog()
    expect(names()).toEqual(["Ditto", "Work", "Codex"])
    for (const radio of screen.getAllByRole("radio"))
      expect(radio).not.toBeChecked()
    const confirm = screen.getByRole("button", { name: "Merge agents" })
    expect(confirm).toBeDisabled()
    await fireEvent.click(confirm)
    expect(mocks.merge).not.toHaveBeenCalled()

    await pick("Ditto")
    expect(screen.getByRole("radio", { name: "Ditto" })).toBeChecked()
    expect(screen.getByText(/join Ditto/)).toBeInTheDocument()
    expect(screen.queryByText(/Both agents are inference endpoints/)).toBeNull()
    expect(confirm).toBeEnabled()
  })

  it("says that the merge is permanent", () => {
    renderDialog()
    expect(
      screen.getByText(/removed for good\. This can't be undone\./)
    ).toBeVisible()
  })

  it.each([
    ["Main Agent", "Ditto"],
    ["Main Ditto", "Ditto"],
    ["Charles", "Charles"],
  ])("shows a main agent stored as %s as %s", (name, shown) => {
    render(() => (
      <MergeAgentsDialog
        agent={source}
        candidates={[{ ...main, name }]}
        currentKgID=""
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))
    expect(names()).toEqual([shown])
  })

  it("shows search matches in place", async () => {
    mocks.searchAgents.mockReturnValue([work])
    renderDialog()
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "Wo" },
    })
    expect(names()).toEqual(["Work"])
  })

  it("moves through the agents with the arrow keys", async () => {
    renderDialog()
    const [first] = screen.getAllByRole("radio")
    first.focus()
    await fireEvent.keyDown(first, { key: "ArrowDown" })
    const second = screen.getByRole("radio", { name: "Work" })
    expect(second).toHaveFocus()
    expect(second).toBeChecked()
  })

  it("forgets the choice when it opens for another agent", async () => {
    const [current, setCurrent] = createSignal(source)
    render(() => (
      <MergeAgentsDialog
        agent={current()}
        candidates={[main, work, codex]}
        currentKgID=""
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))
    await pick("Work")
    setCurrent(agent("other", { name: "Other" }))
    await vi.waitFor(() =>
      expect(screen.getByRole("radio", { name: "Work" })).not.toBeChecked()
    )
    expect(screen.getByRole("button", { name: "Merge agents" })).toBeDisabled()
  })

  it("wraps long destination names with their identifying suffixes", async () => {
    const name = "Research · " + "M".repeat(96)
    const first = agent("agent-a123456", { name })
    const second = agent("agent-b123456", { name })
    render(() => (
      <MergeAgentsDialog
        agent={source}
        candidates={[first, second]}
        currentKgID=""
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))
    for (const suffix of ["a123456", "b123456"]) {
      const label = screen.getByText(`${name} · ${suffix}`)
      expect(label).not.toHaveClass("truncate")
      expect(label).toHaveClass("[overflow-wrap:anywhere]")
    }
    await pick(`${name} · b123456`)
    expect(screen.getByText(/jobs join/)).toHaveTextContent(`${name} · b123456`)
  })

  it("distinguishes matching names and suffixes even when search hides a candidate", async () => {
    const first = agent("agent-a123456", { name: "Research" })
    const second = agent("agent-b123456", { name: "Research" })
    mocks.searchAgents.mockReturnValue([second])
    render(() => (
      <MergeAgentsDialog
        agent={source}
        candidates={[first, second, work]}
        currentKgID=""
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))
    expect(screen.getByRole("heading")).toHaveTextContent(
      /Research.*search.*into another agent/
    )
    const labels = names()
    expect(labels[0]).toContain("a123456")
    expect(labels[1]).toContain("b123456")
    expect(labels[2]).toBe("Work")
    await pick(labels[1]!)
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "second" },
    })
    expect(names()[0]).toBe(labels[1])
    expect(screen.getByText(/jobs join/)).toHaveTextContent(labels[1]!)
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge.mock.calls[0][0].targetAgentId).toBe(second.id)
  })

  it("finds a namesake by the full label shown in the list", async () => {
    const first = agent("agent-a123456", { name: "Field notes" })
    const second = agent("agent-b123456", { name: "Field notes" })
    render(() => (
      <MergeAgentsDialog
        agent={source}
        candidates={[first, second]}
        currentKgID=""
        open
        onOpenChange={mocks.onOpenChange}
      />
    ))
    const labels = names()
    const search = screen.getByLabelText("Search agents")
    await fireEvent.input(search, { target: { value: labels[1] } })
    expect(names()).toEqual([labels[1]])
    await fireEvent.input(search, { target: { value: "field notes" } })
    expect(names()).toEqual(labels)
  })

  it("finds the main agent by the name shown in the list", async () => {
    const computer = agent("computer", { name: "Ditto Computer" })
    // The server knows the main agent as "Main Agent", so it misses it here.
    mocks.searchAgents.mockReturnValue([computer])
    renderDialog()
    const search = screen.getByLabelText("Search agents")
    await fireEvent.input(search, { target: { value: "ditto" } })
    expect(names()).toEqual(["Ditto", "Ditto Computer"])

    mocks.searchAgents.mockReturnValue([main])
    await fireEvent.input(search, { target: { value: "main" } })
    expect(names()).toEqual(["Ditto"])
  })

  it("never offers a Router endpoint or an app's inbox in search results", async () => {
    mocks.searchAgents.mockReturnValue([
      agent("external:inference-abcdef012345", {
        name: "inference:ditto-code",
      }),
      agent("inbox", {
        name: "Other apps",
        metadata: { mcpAutoCreated: true, mcpInbox: true },
      }),
      work,
    ])
    renderDialog()
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "r" },
    })
    expect(names()).toEqual(["Work"])
  })

  it("explains the endpoint merge when both agents front an endpoint", async () => {
    renderDialog()
    await pick("Codex")
    expect(
      screen.getByText(/Both agents are inference endpoints/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Research.*endpoint is deleted/)
    ).toBeInTheDocument()
  })

  it("merges the source into the chosen target scoped to the current graph", async () => {
    renderDialog("app_acme_u9")
    await pick("Work")
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge).toHaveBeenCalledTimes(1)
    expect(mocks.merge.mock.calls[0][0]).toEqual({
      targetAgentId: "work",
      input: { sourceAgentIds: ["research"] },
      kg: "app_acme_u9",
    })
  })

  it("finds an unloaded old agent through metadata search and preserves the selection", async () => {
    mocks.searchAgents.mockReturnValue([
      agent("old", { name: "Old colleague" }),
    ])
    renderDialog()
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "Old" },
    })
    expect(mocks.searchQuery).toHaveBeenCalledWith("Old")
    await pick("Old colleague")
    await fireEvent.input(screen.getByLabelText("Search agents"), {
      target: { value: "" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge.mock.calls[0][0].targetAgentId).toBe("old")
  })

  it("omits the kg scope for personal main and can be cancelled", async () => {
    renderDialog("")
    await pick("Ditto")
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge.mock.calls[0][0]).toMatchObject({
      targetAgentId: "main",
      kg: undefined,
    })
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mocks.onOpenChange).toHaveBeenCalledWith(false)
  })

  it("keeps the submitted destination until a failed merge settles", async () => {
    const [pending, setPending] = createSignal(false)
    mocks.mergePending.mockImplementation(pending)
    const request = Promise.withResolvers<void>()
    mocks.merge.mockImplementationOnce(() => {
      setPending(true)
      return request.promise.finally(() => setPending(false))
    })
    renderDialog()
    await pick("Work")
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge.mock.calls[0][0].targetAgentId).toBe("work")
    const search = screen.getByLabelText("Search agents")
    expect(search).toBeDisabled()
    for (const radio of screen.getAllByRole("radio"))
      expect(radio).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled()
    await pick("Codex")
    expect(screen.getByRole("radio", { name: "Work" })).toBeChecked()
    expect(screen.getByText(/join Work/)).toBeVisible()

    request.reject(new Error("merge failed"))
    await vi.waitFor(() => expect(search).toBeEnabled())
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Failed to merge agents"
      )
    )
    await pick("Codex")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByRole("radio", { name: "Codex" })).toBeChecked()
    expect(mocks.merge).toHaveBeenCalledTimes(1)
  })

  it("blocks held Enter from retrying a failed merge", async () => {
    renderDialog()
    await pick("Ditto")
    mocks.merge.mockRejectedValueOnce(new Error("merge failed"))
    const button = screen.getByRole("button", { name: "Merge agents" })
    const enter = { key: "Enter" }
    const held = { ...enter, repeat: true }
    expect(await fireEvent.keyDown(button, enter)).toBe(true)
    await fireEvent.click(button)
    await Promise.resolve()
    await Promise.resolve()
    expect(await fireEvent.keyDown(button, held)).toBe(false)
    expect(await fireEvent.keyDown(button, { ...held, keyCode: 229 })).toBe(
      true
    )
    expect(mocks.merge).toHaveBeenCalledTimes(1)
    await fireEvent.keyUp(button, enter)
    expect(await fireEvent.keyDown(button, enter)).toBe(true)
    await fireEvent.click(button)
    expect(mocks.merge).toHaveBeenCalledTimes(2)
  })

  it("reports a finished merge before closing, and not a failed one", async () => {
    const order: string[] = []
    mocks.onMerged.mockImplementation(() => order.push("merged"))
    mocks.onOpenChange.mockImplementation((open: boolean) =>
      order.push(`open:${open}`)
    )
    renderDialog("")
    await pick("Ditto")
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    await vi.waitFor(() => expect(order).toEqual(["merged", "open:false"]))

    order.length = 0
    mocks.merge.mockRejectedValueOnce(new Error("merge failed"))
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.merge).toHaveBeenCalledTimes(2)
    expect(order).toEqual([])
  })

  it("ignores a merge that finishes after the dialog was dismissed", async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    mocks.merge.mockReturnValueOnce(pending)
    const { unmount } = renderDialog("")
    await pick("Ditto")
    await fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge).toHaveBeenCalledTimes(1)
    unmount()

    finish()
    // The dialog's handler was attached first, so it has run by now.
    await pending
    expect(mocks.onMerged).not.toHaveBeenCalled()
    expect(mocks.onOpenChange).not.toHaveBeenCalled()
  })
})
