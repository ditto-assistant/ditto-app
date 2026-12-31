import { afterEach, expect, it, vi } from "vitest"
import { STOPPED_REPLY_MESSAGE } from "@/lib/chatSocketBridge"
import type { Memory } from "@/types/memory"
import {
  hasResendablePrompt,
  isStoppedReply,
  readWholePrompt,
} from "./stoppedReply"

const read = vi.hoisted(() => vi.fn())
vi.mock("@/api/conversationFeed", async (original) => ({
  ...(await original<typeof import("@/api/conversationFeed")>()),
  fetchFullPartText: read,
}))

afterEach(() => vi.clearAllMocks())

const text = (content: string) => ({ type: "text" as const, content })

it("knows a stopped reply from the saved flag or the live marker", () => {
  const stopped = { stopped: true } as Memory["tokenUsage"]
  expect(isStoppedReply({ tokenUsage: stopped, output: [text("Once")] })).toBe(
    true
  )
  expect(
    isStoppedReply({ output: [text("Once"), text(STOPPED_REPLY_MESSAGE)] })
  ).toBe(true)
  expect(isStoppedReply({ output: [text("Once")] })).toBe(false)
})

it("resends only prompts that are all text", () => {
  expect(hasResendablePrompt({ input: [text("Plan my week")] })).toBe(true)
  expect(hasResendablePrompt({ input: [text("  ")] })).toBe(false)
  expect(hasResendablePrompt({ input: [] })).toBe(false)
  expect(
    hasResendablePrompt({
      input: [text("What is this?"), { type: "image", content: "x.png" }],
    })
  ).toBe(false)
})

it("reads the rest of a prompt the feed sent cut", async () => {
  read.mockResolvedValue("The whole long prompt")
  const cut = {
    ...text("The whole"),
    index: 0,
    truncated: { shownBytes: 9, totalBytes: 21 },
  }
  const message = {
    id: "pair-1",
    input: [cut],
    feed: { graph: "main", session: "main", revision: "r1" },
  } as unknown as Memory
  await expect(readWholePrompt(message)).resolves.toBe("The whole long prompt")
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ pairId: "pair-1", revision: "r1" }),
    cut,
    "input"
  )
})

it("refuses a cut prompt it cannot read the rest of", async () => {
  const message = {
    id: "pair-1",
    input: [{ ...text("The whole"), index: 0, truncated: { shownBytes: 9 } }],
  } as unknown as Memory
  await expect(readWholePrompt(message)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
})
