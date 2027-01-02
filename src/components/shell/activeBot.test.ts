import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { distinctBotLabel } from "./activeBot"

const agent = (id: string, over: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: "Twin",
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...over,
})
const label = (agents: ChatAgent[]) =>
  distinctBotLabel("twin-000001", agents, "", "Ditto")

describe("distinctBotLabel", () => {
  it("adds the code while two current agents share a name", () => {
    expect(label([agent("twin-000001"), agent("twin-000002")])).toBe(
      "Twin · 000001"
    )
  })

  it.each(["archived", "deleted"])(
    "doesn't count a namesake that is %s",
    (status) => {
      expect(
        label([agent("twin-000001"), agent("twin-000002", { status })])
      ).toBeUndefined()
    }
  )

  it("tells an open archived agent from a current one", () => {
    expect(
      label([
        agent("twin-000001", { status: "archived" }),
        agent("twin-000002"),
      ])
    ).toBe("Twin · 000001")
  })
})
