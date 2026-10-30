import { cleanup, renderHook } from "@solidjs/testing-library"
import { type Accessor, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  AgentConnectionSchema,
  type ChatAgent,
  ChatAgentSchema,
} from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import type { MainSurface } from "@/hooks/useHomeScreen"
import { useV2ActiveChatContact } from "./useV2ActiveChatContact"

type ContactContext = { contactId: string; threadId: string } | null
const mocks = vi.hoisted(() => ({
  thread: (() => null) as Accessor<string | null>,
  sessions: (() => []) as Accessor<Session[]>,
  agents: (() => []) as Accessor<ChatAgent[]>,
  graph: (() => "") as Accessor<string | undefined>,
  surface: (() => "chat") as Accessor<MainSurface>,
  context: (() => null) as Accessor<ContactContext>,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.thread(),
    sessions: () => mocks.sessions(),
    sidebarAgents: () => mocks.agents(),
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.graph(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => mocks.surface(),
}))
vi.mock("./V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({ contactContext: () => mocks.context() }),
}))

const at = "2026-09-15T00:00:00.000Z"
const session = (id: string, value: Partial<Session> = {}): Session => ({
  id,
  title: id,
  type: "chat",
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: at,
  updatedAt: at,
  ...value,
})
const agent = (id: string, value: Partial<ChatAgent> = {}): ChatAgent =>
  ChatAgentSchema.parse({ id, name: id, mainThreadId: id, ...value })

function renderContact(
  options: {
    thread?: string | null
    sessions?: Session[]
    agents?: ChatAgent[]
    graph?: string
    surface?: MainSurface
    context?: ContactContext
  } = {}
) {
  const [thread, setThread] = createSignal<string | null>(
    options.thread ?? null
  )
  const [sessions, setSessions] = createSignal(options.sessions ?? [])
  const [agents, setAgents] = createSignal(options.agents ?? [])
  const [graph, setGraph] = createSignal<string | undefined>(
    options.graph ?? ""
  )
  const [surface, setSurface] = createSignal<MainSurface>(
    options.surface ?? "chat"
  )
  const [context, setContext] = createSignal<ContactContext>(
    options.context ?? null
  )
  Object.assign(mocks, { thread, sessions, agents, graph, surface, context })
  const { result } = renderHook(useV2ActiveChatContact)
  return {
    contact: result,
    setThread,
    setSessions,
    setAgents,
    setGraph,
    setSurface,
    setContext,
  }
}

afterEach(cleanup)

describe("useV2ActiveChatContact", () => {
  it("resolves Main Ditto with cold empty sidebar caches", () => {
    const { contact } = renderContact()
    expect(contact()).toMatchObject({
      id: "ditto:main",
      kind: "ditto",
      mainThreadId: "main",
    })
  })

  it.each(["new-chat", "temporary", "files", "settings"] as const)(
    "does not expose the previous contact on the %s surface",
    (surface) => {
      const { contact, setSurface } = renderContact()
      expect(contact()?.id).toBe("ditto:main")
      setSurface(surface)
      flush()
      expect(contact()).toBeUndefined()
      setSurface("chat")
      flush()
      expect(contact()?.id).toBe("ditto:main")
    }
  )

  it("resolves an agent's private child chat without needing a viewport gate", () => {
    const { contact, setThread } = renderContact({
      thread: "private-child",
      sessions: [session("private-child", { agentId: "research" })],
      agents: [
        agent("research", { name: "Research", mainThreadId: "research-main" }),
      ],
    })
    expect(contact()).toMatchObject({
      id: "agent:research",
      resourceAgentId: "research",
      name: "Research",
    })
    setThread("research-main")
    flush()
    expect(contact()?.id).toBe("agent:research")
  })

  it("resolves an external messaging chat to its connection", () => {
    const { contact } = renderContact({
      thread: "external:slack-channel",
      sessions: [
        session("external:slack-channel", {
          type: "external",
          metadata: { provider: "slack" },
        }),
      ],
    })
    expect(contact()).toMatchObject({
      id: "app:slack",
      kind: "app",
      provider: "slack",
    })
  })

  it("keeps an explicitly selected shared source instead of its owning agent", () => {
    const { contact, setContext, setThread } = renderContact({
      thread: "research-main",
      agents: [
        agent("research", {
          mainThreadId: "research-main",
          connections: [
            AgentConnectionSchema.parse({
              id: "shared-link",
              agentId: "research",
              kind: "mcp_key",
              refId: "shared-key",
              name: "Shared tools",
              isWriteOwner: true,
              createdAt: new Date(at),
            }),
          ],
        }),
      ],
      context: {
        contactId: "connection:mcp_key:shared-key",
        threadId: "research-main",
      },
    })
    expect(contact()).toMatchObject({
      id: "connection:mcp_key:shared-key",
      kind: "connection",
      name: "Shared tools",
    })
    setContext({
      contactId: "connection:mcp_key:shared-key",
      threadId: "another-chat",
    })
    flush()
    expect(contact()?.id).toBe("agent:research")
    setContext({ contactId: "connection:missing", threadId: "research-main" })
    flush()
    expect(contact()?.id).toBe("agent:research")
    setThread("main")
    flush()
    expect(contact()?.id).toBe("ditto:main")
  })

  it("reacts to graph changes using the new graph's main agent", () => {
    const { contact, setGraph, setThread, setSessions, setAgents } =
      renderContact({
        sessions: [session("main")],
      })
    const kgID = "app_design_owner"
    const mainID = `main:${kgID}`
    {
      setGraph(kgID)
      flush()
      setThread("design-child")
      flush()
      setSessions([session("design-child", { agentId: mainID, kgID })])
      flush()
      setAgents([
        agent(mainID, { kgId: kgID, name: "Design", mainThreadId: mainID }),
      ])
      flush()
    }
    flush()
    expect(contact()).toMatchObject({
      id: "ditto:main",
      agentId: mainID,
      resourceAgentId: mainID,
      name: "Design",
    })
  })

  it("does not invent an owner for a thread absent from loaded sidebar data", () => {
    const { contact, setSessions } = renderContact({ thread: "not-loaded" })
    expect(contact()).toBeUndefined()
    setSessions([session("not-loaded")])
    flush()
    expect(contact()?.id).toBe("ditto:main")
  })
})
