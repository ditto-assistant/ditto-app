import { expect, it, vi } from "vitest"
import { listDecidableToolApprovals } from "./toolApprovals"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (
    path: unknown,
    schema: { parse: (value: unknown) => unknown }
  ) => schema.parse(await mocks.fetch(path)),
}))

it("reads the chat of a held call only when it names one", async () => {
  const call = (chat?: unknown) => ({
    id: "a",
    status: "pending",
    toolName: "create_note",
    chat,
  })
  mocks.fetch.mockResolvedValue({
    approvals: [
      call({ graphId: "", sessionId: "chat-1" }),
      call({ graphId: "space", sessionId: "  " }),
      call({ graphId: "space" }),
      call(),
    ],
  })
  const chats = (await listDecidableToolApprovals()).map((row) => row.chat)
  expect(chats).toEqual([
    { graphId: "", sessionId: "chat-1" },
    undefined,
    undefined,
    undefined,
  ])
})
