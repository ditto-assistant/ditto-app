import { afterEach, describe, expect, it } from "vitest"
import {
  addSimulatorConversation,
  addSimulatorPartsConversation,
  createSimulatorSession,
  deleteSimulatorConversation,
  deleteSimulatorSession,
  hasSimulatorStoredExchange,
  listSimulatorConversations,
} from "./mockChatState"
import { resetSimulatorScenarioCache } from "./simulatorScenario"

const selectScenario = (scenario: string) => {
  history.replaceState(null, "", `/?scenario=${scenario}`)
  resetSimulatorScenarioCache()
}

afterEach(() => {
  sessionStorage.clear()
  selectScenario("default")
})

describe("structured simulator conversation history", () => {
  for (const scenario of ["new-user", "empty", "default"]) {
    it(`lists structured turns alongside plain turns in ${scenario}`, () => {
      selectScenario(scenario)
      const session = createSimulatorSession({ title: "Parts history" })
      const plain = addSimulatorConversation(
        session.id,
        [{ type: "text", content: "First prompt" }],
        "First response"
      )
      const input = [{ type: "text" as const, content: "Structured prompt" }]
      const output = [
        { type: "text" as const, content: "Before the tool" },
        {
          type: "tool_call" as const,
          content: "",
          toolCall: {
            id: "history-tool",
            name: "read_file",
            args: '{"path":"README.md"}',
          },
        },
        {
          type: "tool_result" as const,
          content: "",
          toolCallResponse: {
            id: "history-tool",
            output: "Fixture read result",
          },
        },
        { type: "text" as const, content: "After the tool" },
      ]
      const parts = addSimulatorPartsConversation(session.id, input, output)
      const first = listSimulatorConversations(
        session.id,
        new URLSearchParams({ limit: "1" })
      )
      expect(first.items).toEqual([parts])
      expect(first.items[0]?.input).toEqual(input)
      expect(first.items[0]?.output).toEqual(output)
      expect(first.nextCursor).toBe("1")
      expect(
        hasSimulatorStoredExchange("Structured prompt", "After the tool")
      ).toBe(true)
      expect(
        listSimulatorConversations(
          session.id,
          new URLSearchParams({ limit: "1", cursor: first.nextCursor })
        )
      ).toEqual({ items: [plain], nextCursor: "" })
      // A different thread cannot inherit a just-recorded structured pair.
      expect(
        listSimulatorConversations(`${session.id}-other`, new URLSearchParams())
          .items
      ).toEqual([])
      expect(deleteSimulatorConversation(parts.id)).toBe(true)
      expect(
        hasSimulatorStoredExchange("Structured prompt", "After the tool")
      ).toBe(false)
      expect(
        listSimulatorConversations(session.id, new URLSearchParams()).items
      ).toEqual([plain])
      expect(deleteSimulatorConversation(parts.id)).toBe(false)
      expect(deleteSimulatorSession(session.id)).toBe(true)
      expect(
        listSimulatorConversations(session.id, new URLSearchParams()).items
      ).toEqual([])
    })
  }

  it("clears stored turns after deleting a session in another scenario", () => {
    selectScenario("new-user")
    const session = createSimulatorSession({ title: "Scenario switch" })
    addSimulatorConversation(
      session.id,
      [{ type: "text", content: "Fresh prompt" }],
      "Fresh reply"
    )
    selectScenario("default")
    expect(deleteSimulatorSession(session.id)).toBe(true)
    selectScenario("new-user")
    expect(
      listSimulatorConversations(session.id, new URLSearchParams()).items
    ).toEqual([])
  })

  it.each([
    ["new-user", "default"],
    ["default", "new-user"],
  ])("deletes a turn made in %s while in %s", (origin, current) => {
    selectScenario(origin)
    const session = createSimulatorSession({ title: "Cross-scenario turn" })
    const turn = addSimulatorPartsConversation(
      session.id,
      [{ type: "text", content: "Prompt" }],
      [{ type: "text", content: "Reply" }]
    )
    selectScenario(current)
    expect(deleteSimulatorConversation(turn.id)).toBe(true)
    selectScenario(origin)
    expect(
      listSimulatorConversations(session.id, new URLSearchParams()).items
    ).not.toContainEqual(turn)
    expect(deleteSimulatorSession(session.id)).toBe(true)
  })

  it("keeps fresh-account structured turns out of established-account fixtures", () => {
    selectScenario("new-user")
    const session = createSimulatorSession({ title: "Fresh isolation" })
    const parts = addSimulatorPartsConversation(
      session.id,
      [{ type: "text", content: "Fresh prompt" }],
      [{ type: "text", content: "Fresh response" }]
    )
    expect(
      listSimulatorConversations(session.id, new URLSearchParams()).items
    ).toEqual([parts])
    selectScenario("default")
    expect(
      listSimulatorConversations(session.id, new URLSearchParams()).items
    ).toEqual([])
    selectScenario("new-user")
    expect(
      listSimulatorConversations(session.id, new URLSearchParams()).items
    ).toEqual([parts])
  })
})
