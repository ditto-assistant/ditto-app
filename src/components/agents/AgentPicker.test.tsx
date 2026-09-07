/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createContext, type JSX, Show, splitProps, useContext } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"

const mocks = vi.hoisted(() => ({
  agents: [] as ChatAgent[],
  sessions: [] as Session[],
  onChange: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    Minus: Icon,
    Search: Icon,
  }
})

vi.mock("@/components/ui/dialog", () => ({
  modalPortalMount: () => undefined,
}))

// Kobalte's popover positions with floating-ui and animates via Presence; a
// reactive stand-in keeps the test on the picker's own behaviour (open state,
// grouping, selection) instead of the portal plumbing.
vi.mock("@/components/ui/popover", () => {
  type Ctx = { open: boolean; onOpenChange: (open: boolean) => void }
  const PopoverCtx = createContext<Ctx>()
  return {
    Popover: (props: Ctx & { children?: JSX.Element }) => (
      <PopoverCtx.Provider value={props}>
        <div data-popover-open={String(props.open)}>{props.children}</div>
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
    PopoverContent: (props: { children?: JSX.Element; class?: string }) => {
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
  useChatAgents: () => ({
    get isSuccess() {
      return true
    },
    get data() {
      return { agents: mocks.agents }
    },
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => mocks.sessions }),
}))

import { AgentPicker } from "@/components/agents/AgentPicker"
import {
  agentSourceApp,
  buildAgentPickerGroups,
  summarizeAgentSelection,
} from "@/components/agents/agentPickerGroups"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

const session = (id: string, overrides: Partial<Session> = {}): Session => ({
  id,
  type: "external",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-04-30T00:00:00.000Z",
  updatedAt: "2026-04-30T00:00:00.000Z",
  agentId: id,
  threadKind: "main",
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

const TELEGRAM_CHATS = [
  "Ditto Execs",
  "Ditto Board",
  "Jared <> Ditto",
  "Nomad <> Ditto",
  "Ditto Team",
  "Leadpoet <> Ditto",
  "Desearch <> Ditto",
  "Affine <> Ditto",
  "Stillcore <> Ditto",
  "omar peyton jared",
  "Peyton & Seby, Omar",
  "Ditto <> Nomad",
]

function fixture() {
  // Telegram chats: kind connector, source only on the main thread's metadata.
  const telegram = TELEGRAM_CHATS.map((title, index) =>
    agent(`tg-${index + 1}`, { kind: "connector", name: title })
  )
  const telegramSessions = telegram.map((a) =>
    session(a.id, {
      title: a.name,
      metadata: {
        source: "telegram",
        provider: "telegram",
        connector: "Telegram",
      },
    })
  )
  // Discord chats: source on the agent's own metadata.
  const discord = ["#mining", "#general", "#ops"].map((name, index) =>
    agent(`dc-${index + 1}`, {
      kind: "connector",
      name,
      metadata: { source: "discord" },
    })
  )
  const agents: ChatAgent[] = [
    agent("main", { kind: "main", name: "" }),
    agent("work", { name: "Work" }),
    agent("research", { name: "Research" }),
    agent("untitled", { name: "" }),
    agent("codex", {
      kind: "inference_endpoint",
      name: "Codex",
      connections: [endpointConnection("codex", "ep-codex")],
    }),
    agent("claude-code", {
      name: "Claude Code",
      connections: [endpointConnection("claude-code", "ep-cc")],
    }),
    agent("gone", { name: "Gone", status: "archived" }),
    ...discord,
    ...telegram,
  ]
  return { agents, sessions: telegramSessions, telegram, discord }
}

const telegramIds = () => fixture().telegram.map((a) => a.id)

function renderPicker(
  props: Partial<Parameters<typeof AgentPicker>[0]> & {
    mode: "single" | "multi"
    value: string | readonly string[]
  }
) {
  return render(() => (
    <AgentPicker
      {...(props as Parameters<typeof AgentPicker>[0])}
      onChange={mocks.onChange}
      aria-label="Applies to"
    />
  ))
}

const openPicker = () => {
  fireEvent.click(screen.getByRole("button", { name: /Applies to/ }))
  return screen.getByTestId("agent-picker-content")
}

describe("agentPickerGroups", () => {
  it("groups agents by main, endpoints, Ditto and one group per chat app (count desc)", () => {
    const { agents, sessions } = fixture()
    const groups = buildAgentPickerGroups(agents, sessions)
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([
      ["main", 1],
      ["endpoints", 2],
      ["ditto", 3],
      ["app:telegram", 12],
      ["app:discord", 3],
    ])
    expect(groups[3].label).toBe("Telegram")
    expect(groups[4].label).toBe("Discord")
    // Archived agents never show; untitled agents sink to the bottom.
    expect(groups[2].items.map((i) => i.name)).toEqual(["Research", "Work", ""])
  })

  it("derives the source app from agent metadata, then the main thread, then a connector connection", () => {
    expect(
      agentSourceApp(
        agent("a", { metadata: { platform: "WhatsApp" } }),
        undefined
      )
    ).toEqual({ source: "whatsapp", label: "WhatsApp" })
    expect(
      agentSourceApp(
        agent("b"),
        session("b", { metadata: { provider: "slack", connector: "Slack" } })
      )
    ).toEqual({ source: "slack", label: "Slack" })
    expect(
      agentSourceApp(
        agent("c", {
          kind: "connector",
          connections: [
            {
              ...endpointConnection("c", "x"),
              kind: "connector",
              name: "Signal",
            },
          ],
        }),
        undefined
      )
    ).toEqual({ source: "signal", label: "Signal" })
    expect(
      agentSourceApp(agent("d", { kind: "connector" }), undefined)
    ).toEqual({
      source: "connector",
      label: "Connector",
    })
    expect(agentSourceApp(agent("e"), undefined)).toBeNull()
    expect(agentSourceApp(agent("f", { kind: "mcp" }), undefined)).toBeNull()
  })

  it("honours exclude / includeMain / includeEndpoints and adds Main when absent", () => {
    const { agents, sessions } = fixture()
    const groups = buildAgentPickerGroups(agents, sessions, {
      exclude: ["work", "tg-1"],
      includeEndpoints: false,
    })
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([
      ["main", 1],
      ["ditto", 2],
      ["app:telegram", 11],
      ["app:discord", 3],
    ])
    const withoutMain = buildAgentPickerGroups([agent("x")], [], {
      includeMain: false,
    })
    expect(withoutMain.map((g) => g.key)).toEqual(["ditto"])
    const synthesizedMain = buildAgentPickerGroups([agent("x")], [])
    expect(synthesizedMain[0]).toMatchObject({
      key: "main",
      items: [{ id: "main", kind: "main" }],
    })
  })

  it("summarises a selection as main, one name, a whole group or a count", () => {
    const { agents, sessions } = fixture()
    const groups = buildAgentPickerGroups(agents, sessions)
    expect(summarizeAgentSelection(groups, ["main"])).toEqual({ kind: "main" })
    expect(summarizeAgentSelection(groups, ["work"])).toEqual({
      kind: "agent",
      name: "Work",
    })
    expect(summarizeAgentSelection(groups, telegramIds())).toMatchObject({
      kind: "group",
      count: 12,
      group: { key: "app:telegram" },
    })
    expect(
      summarizeAgentSelection(groups, ["work", "research", "gone"])
    ).toEqual({ kind: "count", count: 2 })
    expect(summarizeAgentSelection(groups, ["gone"])).toEqual({ kind: "none" })
  })
})

describe("AgentPicker", () => {
  beforeEach(() => {
    const { agents, sessions } = fixture()
    mocks.agents = agents
    mocks.sessions = sessions
    mocks.onChange.mockReset()
  })

  it("shows the selection on the trigger and starts with chat-app groups collapsed", () => {
    renderPicker({ mode: "multi", value: ["main"] })
    expect(
      screen.getByRole("button", { name: /Applies to/ })
    ).toHaveTextContent("Main agent")
    const content = openPicker()
    // Main renders as a plain row; the others are collapsible groups.
    expect(
      within(content).getByRole("checkbox", { name: "Main agent" })
    ).toBeInTheDocument()
    const telegram = within(content).getByRole("group", { name: "Telegram" })
    expect(
      within(telegram).getByRole("button", { name: /Telegram/ })
    ).toHaveAttribute("aria-expanded", "false")
    expect(within(telegram).getByText("12")).toBeInTheDocument()
    expect(within(content).queryByText("Ditto Board")).toBeNull()
    // Order: endpoints, Ditto agents, then apps by count.
    expect(
      within(content)
        .getAllByRole("group")
        .map((g) => g.getAttribute("aria-label"))
    ).toEqual(["Inference endpoints", "Ditto agents", "Telegram", "Discord"])
  })

  it("expands a group on click and collapses it again", () => {
    renderPicker({ mode: "single", value: "" })
    const content = openPicker()
    const toggle = within(content).getByRole("button", { name: /Telegram/ })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(
      within(content).getByRole("option", { name: "Ditto Board" })
    ).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(within(content).queryByText("Ditto Board")).toBeNull()
  })

  it("filters by name across groups and auto-expands the groups with matches", () => {
    renderPicker({ mode: "single", value: "" })
    const content = openPicker()
    fireEvent.input(within(content).getByLabelText("Search agents"), {
      target: { value: "ditto b" },
    })
    expect(
      within(content).getByRole("option", { name: "Ditto Board" })
    ).toBeInTheDocument()
    expect(within(content).queryByRole("group", { name: "Discord" })).toBeNull()
    expect(
      within(content).queryByRole("group", { name: "Inference endpoints" })
    ).toBeNull()
    // A group label match keeps every chat of that app.
    fireEvent.input(within(content).getByLabelText("Search agents"), {
      target: { value: "discord" },
    })
    expect(within(content).getAllByRole("option")).toHaveLength(3)
    fireEvent.input(within(content).getByLabelText("Search agents"), {
      target: { value: "zzz" },
    })
    expect(within(content).getByText("No agents match")).toBeInTheDocument()
  })

  it("multi: the group checkbox selects and deselects every chat of the app", () => {
    renderPicker({ mode: "multi", value: ["main"] })
    const content = openPicker()
    const all = within(content).getByRole("checkbox", {
      name: "All Telegram chats",
    })
    expect(all).toHaveAttribute("aria-checked", "false")
    fireEvent.click(all)
    expect(mocks.onChange).toHaveBeenCalledTimes(1)
    const next: string[] = mocks.onChange.mock.calls[0][0]
    expect(next[0]).toBe("main")
    expect(new Set(next)).toEqual(new Set(["main", ...telegramIds()]))
  })

  it("multi: a partially selected group reads mixed, a full one deselects", () => {
    const ids = telegramIds()
    const { unmount } = renderPicker({ mode: "multi", value: ids.slice(0, 3) })
    let content = openPicker()
    expect(
      within(content).getByRole("checkbox", { name: "All Telegram chats" })
    ).toHaveAttribute("aria-checked", "mixed")
    expect(
      screen.getByRole("button", { name: /Applies to/ })
    ).toHaveTextContent("3 agents")
    unmount()

    renderPicker({ mode: "multi", value: ids })
    expect(
      screen.getByRole("button", { name: /Applies to/ })
    ).toHaveTextContent("All Telegram chats (12)")
    content = openPicker()
    fireEvent.click(
      within(content).getByRole("checkbox", { name: "All Telegram chats" })
    )
    expect(mocks.onChange).toHaveBeenCalledWith([])
  })

  it("multi: toggling one expanded chat adds or removes just that id", () => {
    renderPicker({ mode: "multi", value: ["main", "tg-2"] })
    const content = openPicker()
    fireEvent.click(within(content).getByRole("button", { name: /Telegram/ }))
    fireEvent.click(
      within(content).getByRole("checkbox", { name: "Ditto Board" })
    )
    expect(mocks.onChange).toHaveBeenLastCalledWith(["main"])
    fireEvent.click(
      within(content).getByRole("checkbox", { name: "Ditto Execs" })
    )
    expect(mocks.onChange).toHaveBeenLastCalledWith(["main", "tg-2", "tg-1"])
  })

  it("single: picking an agent reports it and closes the popover", () => {
    const { container } = renderPicker({ mode: "single", value: "main" })
    const content = openPicker()
    expect(container.querySelector("[data-popover-open]")).toHaveAttribute(
      "data-popover-open",
      "true"
    )
    fireEvent.click(
      within(content).getByRole("button", { name: /Ditto agents/ })
    )
    fireEvent.click(within(content).getByRole("option", { name: "Research" }))
    expect(mocks.onChange).toHaveBeenCalledWith("research")
    expect(container.querySelector("[data-popover-open]")).toHaveAttribute(
      "data-popover-open",
      "false"
    )
  })

  it("single: shows the chosen agent's name and hides excluded agents", () => {
    renderPicker({
      mode: "single",
      value: "work",
      exclude: ["research", "tg-1"],
    })
    expect(
      screen.getByRole("button", { name: /Applies to/ })
    ).toHaveTextContent("Work")
    const content = openPicker()
    fireEvent.click(
      within(content).getByRole("button", { name: /Ditto agents/ })
    )
    expect(within(content).queryByText("Research")).toBeNull()
    const telegram = within(content).getByRole("group", { name: "Telegram" })
    expect(within(telegram).getByText("11")).toBeInTheDocument()
  })

  it("uses the agents prop instead of the query when given", () => {
    renderPicker({
      mode: "single",
      value: "",
      agents: [agent("only", { name: "Only" })],
      includeMain: false,
      placeholder: "Pick one",
    })
    expect(
      screen.getByRole("button", { name: /Applies to/ })
    ).toHaveTextContent("Pick one")
    const content = openPicker()
    // A short list opens every group.
    expect(
      within(content).getByRole("option", { name: "Only" })
    ).toBeInTheDocument()
    expect(within(content).queryByText("Main agent")).toBeNull()
  })

  it("moves focus through rows with the arrow keys and expands with ArrowRight", () => {
    renderPicker({ mode: "single", value: "" })
    const content = openPicker()
    const search = within(content).getByLabelText("Search agents")
    search.focus()
    fireEvent.keyDown(search, { key: "ArrowDown" })
    expect(document.activeElement).toHaveTextContent("Main agent")
    const active = () => document.activeElement as HTMLElement
    fireEvent.keyDown(active(), { key: "ArrowDown" })
    // The endpoints group is small, so it is open: next row is its header.
    const header = active()
    expect(header).toHaveAttribute("aria-expanded", "true")
    fireEvent.keyDown(header, { key: "ArrowLeft" })
    expect(header).toHaveAttribute("aria-expanded", "false")
    fireEvent.keyDown(header, { key: "ArrowRight" })
    expect(header).toHaveAttribute("aria-expanded", "true")
    fireEvent.keyDown(active(), { key: "ArrowUp" })
    fireEvent.keyDown(active(), { key: "ArrowUp" })
    expect(document.activeElement).toBe(search)
  })
})
