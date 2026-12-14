import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { DITTO_CODE_SYSTEM_KIND } from "@/lib/codeThreads"
import type { Session } from "@/api/sessions"
import {
  dittoCodeAgentIds,
  isDittoCodeAgent,
  isRouterEndpointAgent,
  isRouterThread,
  routerEndpointName,
  withoutDittoCode,
} from "./dittoCodeFilter"

// DITTO-2489: Router endpoints are known by the endpoint the directory
// projects from their main thread, never by an "inference:" title.
describe("Router endpoint agents", () => {
  const parse = (values: Record<string, unknown>) =>
    ChatAgentSchema.parse({ id: "a", ...values })
  it("recognizes an endpoint by its projected endpoint id, legacy kind, or inference: id, never a connection alone", () => {
    expect(
      isRouterEndpointAgent(
        parse({ metadata: { inference: { endpointId: "ep-1", slug: "work" } } })
      )
    ).toBe(true)
    expect(isRouterEndpointAgent(parse({ kind: "inference_endpoint" }))).toBe(
      true
    )
    expect(
      isRouterEndpointAgent(parse({ id: "inference:laptop", name: "laptop" }))
    ).toBe(true)
    expect(
      isRouterEndpointAgent(
        parse({ id: "external:inference-0b16c0000000", name: "work" })
      )
    ).toBe(true)
    expect(
      isRouterEndpointAgent(
        parse({ mainThreadId: "inference:work", name: "Work" })
      )
    ).toBe(true)
    expect(
      isRouterEndpointAgent(
        parse({
          connections: [
            {
              id: "conn-1",
              agentId: "a",
              kind: "inference_endpoint",
              refId: "ep-1",
              name: "Laptop",
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
        })
      )
    ).toBe(false)
    expect(
      isRouterEndpointAgent(
        parse({
          name: "inference:dev",
          metadata: {
            sidebarApp: {
              placement: "apps",
              category: "ai",
              slug: "inference:dev",
            },
          },
        })
      )
    ).toBe(true)
  })
  it.each([
    { name: "inference:work" },
    { id: "external:inference-nothex", name: "Ordinary" },
    { id: "external:inference-1234", name: "Short hex" },
    { metadata: { inference: { slug: "work" } } },
    { metadata: { inference: { endpointId: "  " } } },
    { metadata: { source: "inference:work" } },
  ])("never treats a person's agent as one: %j", (values) => {
    expect(isRouterEndpointAgent(parse(values))).toBe(false)
  })
  it("names an endpoint without the storage prefix", () => {
    expect(routerEndpointName(parse({ name: "Laptop router" }))).toBe(
      "Laptop router"
    )
    expect(routerEndpointName(parse({ name: "inference:work" }))).toBe("work")
    expect(
      routerEndpointName(
        parse({ name: "", metadata: { inference: { slug: "ci" } } })
      )
    ).toBe("ci")
    expect(
      routerEndpointName(parse({ id: "inference:staging", name: "" }))
    ).toBe("staging")
    expect(
      routerEndpointName(
        parse({ id: "external:inference-0b16c0000000", name: "" })
      )
    ).toBe("0b16c0000000")
  })
  it("identifies Router threads while excluding Ditto Code jobs and plain chats", () => {
    const routerAgent = parse({
      id: "inference:work",
      name: "inference:work",
    })
    const routerSession = {
      id: "router-run-1",
      agentId: "inference:work",
      title: "Fix build",
      metadata: {
        kind: "inference_endpoint",
        inference: { endpointId: "ep-1", slug: "work", session: "s1" },
      },
    } as Session
    const codeTaskSession = {
      id: "code-task-1",
      agentId: "code-ep",
      title: "Code task",
      metadata: {
        codeTask: { jobId: "job-1" },
        inference: {
          endpointId: "ep-code",
          systemKind: DITTO_CODE_SYSTEM_KIND,
        },
      },
    } as Session
    const plainChat = {
      id: "chat-1",
      agentId: "ordinary",
      title: "Hello",
      metadata: {},
    } as Session
    expect(isRouterThread(routerSession.id, routerSession, [routerAgent])).toBe(
      true
    )
    expect(isRouterThread("inference:work", undefined, [routerAgent])).toBe(
      true
    )
    expect(
      isRouterThread(
        "child-by-owner",
        {
          id: "child-by-owner",
          agentId: "inference:work",
          metadata: {},
        } as Session,
        [routerAgent]
      )
    ).toBe(true)
    expect(
      isRouterThread(codeTaskSession.id, codeTaskSession, [routerAgent])
    ).toBe(false)
    expect(isRouterThread(plainChat.id, plainChat, [routerAgent])).toBe(false)
  })
  it("tells the Ditto Code endpoint from one the person made", () => {
    const code = parse({
      metadata: {
        inference: {
          endpointId: "ep-code",
          systemKind: DITTO_CODE_SYSTEM_KIND,
        },
      },
    })
    const mine = parse({
      metadata: { inference: { endpointId: "ep-work", systemKind: "" } },
    })
    expect(isDittoCodeAgent(code, new Set())).toBe(true)
    expect(isDittoCodeAgent(mine, new Set())).toBe(false)
  })
  it("knows a legacy Ditto Code endpoint by the Code session it owns", () => {
    // No system-kind marker: only its Code task vouches for it, so the
    // router list (which feeds the launcher's Code group) must not repeat
    // the Ditto Code cell.
    const legacy = parse({
      id: "legacy-code",
      metadata: { inference: { endpointId: "ep-legacy" } },
    })
    const task = {
      id: "task-thread",
      agentId: "legacy-code",
      metadata: { codeTask: { jobId: "job" } },
    } as Session
    const chat = {
      id: "chat-thread",
      agentId: "ordinary",
      metadata: {},
    } as Session
    const ids = dittoCodeAgentIds([task, chat])
    expect([...ids]).toEqual(["legacy-code"])
    expect(isRouterEndpointAgent(legacy)).toBe(true)
    expect(isDittoCodeAgent(legacy, ids)).toBe(true)
    expect(isDittoCodeAgent(legacy, new Set())).toBe(false)
  })
})

describe("Ditto Code agent identity", () => {
  it("hides a bound PR conversation and its directory agent without hiding unrelated chats", () => {
    const pr = {
      id: "pr-thread",
      agentId: "owner",
      metadata: { personalPR: true },
    } as Session
    const ordinary = {
      id: "ordinary",
      agentId: "owner",
      metadata: {},
    } as Session
    const agent = ChatAgentSchema.parse({
      id: "owner",
      metadata: { personalPR: true },
    })
    const result = withoutDittoCode([pr, ordinary], [agent])
    expect(result.sessions).toEqual([ordinary])
    expect(result.agents).toEqual([])
  })
  it.each([
    { name: "inference:ditto-code" },
    { name: "Ordinary", metadata: { source: "ditto-code" } },
  ])("preserves an unrelated agent sharing reserved text: %j", (values) => {
    const agent = ChatAgentSchema.parse({ id: "ordinary", ...values })
    expect(withoutDittoCode([], [agent]).agents).toEqual([agent])
  })
  it.each(["ditto-code", "inference:ditto-code"])(
    "preserves an unrelated session sharing source %s",
    (source) => {
      const session = {
        id: "ordinary-thread",
        agentId: "ordinary-agent",
        metadata: { source },
      } as Session
      expect(withoutDittoCode([session]).sessions).toEqual([session])
    }
  )
  it("preserves a user endpoint with the reserved Code slug", () => {
    const session = {
      id: "user-endpoint-thread",
      metadata: {
        kind: "inference_endpoint",
        inference: { slug: "ditto-code", systemKind: "" },
      },
    } as Session
    expect(withoutDittoCode([session]).sessions).toEqual([session])
  })
  it("recognizes a legacy child through the same marked endpoint ID", () => {
    const parent = {
      id: "marked-endpoint",
      metadata: {
        inference: { endpointId: "code-ep", systemKind: "ditto-code" },
      },
    } as Session
    const child = {
      id: "legacy-child",
      metadata: {
        inference: { endpointId: "code-ep", slug: "old-custom-slug" },
      },
    } as Session
    expect(withoutDittoCode([parent, child]).sessions).toEqual([])
  })
  it("uses known Code identities outside displayed search rows without adding those rows", () => {
    const known = {
      id: "known-task",
      agentId: "code-agent",
      metadata: {
        codeTask: { jobId: "job" },
        inference: { endpointId: "code-ep" },
      },
    } as Session
    const childByAgent = {
      id: "legacy-agent-child",
      agentId: "code-agent",
      metadata: {},
    } as Session
    const childByEndpoint = {
      id: "legacy-endpoint-child",
      metadata: { inference: { endpointId: "code-ep" } },
    } as Session
    const ordinary = {
      id: "ordinary",
      agentId: "ordinary-agent",
      metadata: {
        source: "ditto-code",
        inference: { endpointId: "ordinary-ep" },
      },
    } as Session
    expect(
      withoutDittoCode([childByAgent, childByEndpoint, ordinary], [], [known])
        .sessions
    ).toEqual([ordinary])
  })
  it("recognizes an endpoint's system marker and known agent ID", () => {
    const marked = ChatAgentSchema.parse({
      id: "marked",
      metadata: { inference: { systemKind: DITTO_CODE_SYSTEM_KIND } },
    })
    const known = ChatAgentSchema.parse({ id: "known" })
    expect(withoutDittoCode([], [marked]).agents).toEqual([])
    expect(isDittoCodeAgent(known, new Set(["known"]))).toBe(true)
  })
})
