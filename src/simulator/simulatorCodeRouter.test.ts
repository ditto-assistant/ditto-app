import { afterEach, expect, it, vi } from "vitest"
import {
  addSimulatorConversation,
  addSimulatorPartsConversation,
  createSimulatorSession,
  deleteSimulatorConversation,
  setSimulatorCardFields,
  listSimulatorConversations,
} from "./mockChatState"
import { simulatorCodeRouterFeatures } from "./simulatorCodeRouter"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, "", "/")
  sessionStorage.clear()
})

it("honors explicit Router and follow-up flags when storage is blocked", () => {
  history.replaceState(null, "", "/?simCodeRouter=1&simCodeFollowups=1")
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  expect(simulatorCodeRouterFeatures()).toEqual({
    code_router_tasks: true,
    code_task_repo_urls: true,
    code_task_followups: true,
  })
})

it("honors an explicit disabled flag even if the stored flag cannot be removed", () => {
  sessionStorage.setItem("ditto-sim-code-router", "1")
  history.replaceState(null, "", "/?simCodeRouter=0")
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("blocked")
  })
  expect(simulatorCodeRouterFeatures()).toEqual({})
})

it("records unique chat pairs without randomUUID even at the same millisecond", () => {
  const session = createSimulatorSession({ title: "Insecure origin control" })
  vi.stubGlobal("crypto", { ...globalThis.crypto, randomUUID: undefined })
  vi.spyOn(Date, "now").mockReturnValue(1234)
  const one = addSimulatorConversation(
    session.id,
    [{ type: "text", content: "One" }],
    "First"
  )
  const two = addSimulatorConversation(
    session.id,
    [{ type: "text", content: "Two" }],
    "Second"
  )
  const parts = addSimulatorPartsConversation(
    session.id,
    [{ type: "text", content: "Three" }],
    [{ type: "text", content: "Third" }]
  )
  expect(new Set([one.id, two.id, parts.id]).size).toBe(3)
  expect(
    listSimulatorConversations(session.id, new URLSearchParams()).items.some(
      (row) => row.id === one.id
    )
  ).toBe(true)
  expect(
    listSimulatorConversations(session.id, new URLSearchParams()).items.some(
      (row) => row.id === two.id
    )
  ).toBe(true)
})

it("lists structured turns in the new-user scenario", () => {
  history.replaceState(null, "", "/?scenario=new-user")
  const session = createSimulatorSession({ title: "New user parts" })
  const parts = addSimulatorPartsConversation(
    session.id,
    [{ type: "text", content: "Hello" }],
    [{ type: "text", content: "Reply" }]
  )
  expect(
    listSimulatorConversations(session.id, new URLSearchParams()).items
  ).toEqual([parts])
})

it("updates and deletes structured new-user turns", () => {
  history.replaceState(null, "", "/?scenario=new-user")
  const session = createSimulatorSession({ title: "New user card" })
  const card = addSimulatorPartsConversation(
    session.id,
    [],
    [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "new-user-card",
          output: JSON.stringify({
            kind: "feedback_followup_proposal",
            status: "pending_approval",
          }),
        },
      },
    ]
  )
  setSimulatorCardFields("new-user-card", { status: "applied" })
  const items = listSimulatorConversations(
    session.id,
    new URLSearchParams()
  ).items
  expect(JSON.parse(items[0].output![0].toolCallResponse!.output!).status).toBe(
    "applied"
  )
  expect(deleteSimulatorConversation(card.id)).toBe(true)
  expect(
    listSimulatorConversations(session.id, new URLSearchParams()).items
  ).toEqual([])
})
