/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createContext, type JSX, Show, splitProps, useContext } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"

const mocks = vi.hoisted(() => ({
  merge: vi.fn(),
  onOpenChange: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    GitMerge: Icon,
    Minus: Icon,
    Search: Icon,
  }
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
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
    modalPortalMount: () => undefined,
  }
})

// The agent picker's popover, as a reactive stand-in (see AgentPicker.test).
vi.mock("@/components/ui/popover", () => {
  type Ctx = { open: boolean; onOpenChange: (open: boolean) => void }
  const PopoverCtx = createContext<Ctx>()
  return {
    Popover: (props: Ctx & { children?: JSX.Element }) => (
      <PopoverCtx.Provider value={props}>
        <div>{props.children}</div>
      </PopoverCtx.Provider>
    ),
    PopoverTrigger: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
      const ctx = useContext(PopoverCtx)!
      const [, rest] = splitProps(props, ["children"])
      return (
        <button
          type="button"
          {...rest}
          onClick={() => ctx.onOpenChange(!ctx.open)}
        >
          {props.children}
        </button>
      )
    },
    PopoverPortal: (props: { children?: JSX.Element }) => <>{props.children}</>,
    PopoverContent: (props: { children?: JSX.Element }) => {
      const ctx = useContext(PopoverCtx)!
      return (
        <Show when={ctx.open}>
          <div data-testid="agent-picker-content">{props.children}</div>
        </Show>
      )
    },
  }
})

vi.mock("@/hooks/useChatAgents", () => ({
  useMergeChatAgents: () => ({ mutate: mocks.merge, isPending: false }),
  // The dialog hands the picker its candidates, so the query stays disabled.
  useChatAgents: () => ({ isSuccess: false, data: undefined }),
}))

import MergeAgentsDialog from "@/components/agents/MergeAgentsDialog"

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
const telegram = ["Ditto Execs", "Ditto Board", "Ditto Team"].map(
  (name, index) =>
    agent(`tg-${index + 1}`, {
      kind: "connector",
      name,
      metadata: { source: "telegram" },
    })
)

function renderDialog(
  currentKgID = "",
  candidates: ChatAgent[] = [main, work, codex]
) {
  return render(() => (
    <MergeAgentsDialog
      agent={source}
      candidates={candidates}
      currentKgID={currentKgID}
      open
      onOpenChange={mocks.onOpenChange}
    />
  ))
}

const trigger = () => screen.getByRole("button", { name: "Merge into" })
const openPicker = () => {
  fireEvent.click(trigger())
  return screen.getByTestId("agent-picker-content")
}
const pick = (name: string) => {
  const content = openPicker()
  fireEvent.click(within(content).getByRole("option", { name }))
}

describe("MergeAgentsDialog", () => {
  beforeEach(() => {
    mocks.merge.mockReset()
    mocks.onOpenChange.mockReset()
  })

  it("defaults to the first candidate and lists the rest grouped", () => {
    renderDialog()
    expect(trigger()).toHaveTextContent("Main agent")
    expect(screen.getByText(/join Main agent/)).toBeInTheDocument()
    expect(screen.queryByText(/Both agents are inference endpoints/)).toBeNull()
    const content = openPicker()
    expect(
      within(content)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["Main agent", "Codex", "Work"])
    expect(
      within(content)
        .getAllByRole("group")
        .map((g) => g.getAttribute("aria-label"))
    ).toEqual(["Inference endpoints", "Ditto agents"])
  })

  it("collapses a chat app's agents into one group", () => {
    renderDialog("", [
      main,
      work,
      codex,
      ...telegram,
      ...telegram.map((a) => ({ ...a, id: `${a.id}-b`, name: `${a.name} B` })),
    ])
    const content = openPicker()
    const group = within(content).getByRole("group", { name: "Telegram" })
    expect(within(group).getByText("6")).toBeInTheDocument()
    expect(within(content).queryByText("Ditto Board")).toBeNull()
    fireEvent.click(within(group).getByRole("button", { name: /Telegram/ }))
    fireEvent.click(
      within(content).getByRole("option", { name: "Ditto Board" })
    )
    expect(trigger()).toHaveTextContent("Ditto Board")
    expect(screen.getByText(/join Ditto Board/)).toBeInTheDocument()
  })

  it("explains the endpoint merge when both agents front an endpoint", () => {
    renderDialog()
    pick("Codex")
    expect(
      screen.getByText(/Both agents are inference endpoints/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Research.*endpoint is deleted/)
    ).toBeInTheDocument()
  })

  it("merges the source into the chosen target scoped to the current graph", () => {
    renderDialog("app_acme_u9")
    pick("Work")
    fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge).toHaveBeenCalledTimes(1)
    expect(mocks.merge.mock.calls[0][0]).toEqual({
      targetAgentId: "work",
      input: { sourceAgentIds: ["research"] },
      kg: "app_acme_u9",
    })
  })

  it("omits the kg scope for personal main and can be cancelled", () => {
    renderDialog("")
    fireEvent.click(screen.getByRole("button", { name: "Merge agents" }))
    expect(mocks.merge.mock.calls[0][0]).toMatchObject({
      targetAgentId: "main",
      kg: undefined,
    })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mocks.onOpenChange).toHaveBeenCalledWith(false)
  })
})
