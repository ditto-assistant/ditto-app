import { ApprovalRequired } from "@/lib/sovereign/pairedRecall"
import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { PrivateRecall } from "./PrivateRecall"
import { SovereignConversation } from "./PrivateChat"
vi.mock("@/hooks/useSovereignMemory", () => ({
  sovereignPlatform: () => "desktop",
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryFacts", () => ({ useMemoryFacts: vi.fn() }))
vi.mock("./SovereignFactsUnlock", () => ({ SovereignFactsUnlock: () => null }))
afterEach(cleanup)
function fixture() {
  const first = { id: "one", question: "What city?", answer: "Austin" }
  return {
    read: async () => true,
    migrate: vi.fn(),
    history: vi.fn(async () => [first]),
    ask: vi.fn(async (question: string) => [
      first,
      { id: "two", question, answer: "Texas" },
    ]),
  }
}
it("shows activation status without a separate question form", async () => {
  render(() => <PrivateRecall session={fixture()} />)
  flush()
  await screen.findByText(/Message Ditto as usual/)
  expect(screen.queryByRole("textbox")).toBeNull()
})
it("keeps earlier messages and sends follow-ups directly, retaining the draft on failure", async () => {
  const session = fixture()
  render(() => <SovereignConversation session={session} lock={vi.fn()} />)
  flush()
  await screen.findByText("Austin")
  const input = screen.getByTestId(
    "chat-composer-textarea"
  ) as import("@/lib/chat/composerField").ComposerTextElement
  const paste = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(paste, "clipboardData", {
    value: {
      files: [],
      getData: (type: string) => (type === "text/plain" ? "What state?" : ""),
    },
  })
  input.dispatchEvent(paste)
  flush()
  const submit = () => {
    flush()
    fireEvent.click(screen.getByText("Send"))
  }
  session.ask.mockRejectedValueOnce(new Error("Unavailable"))
  fireEvent.keyDown(input, { key: "Enter", code: "Enter", cancelable: true })
  await screen.findByRole("alert")
  expect(input.value).toBe("What state?")
  session.ask.mockRejectedValueOnce(new ApprovalRequired("Austin TX"))
  submit()
  await waitFor(() => expect(session.ask).toHaveBeenCalledTimes(2))
  await screen.findByText("Austin TX")
  expect(session.ask).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText("Share once"))
  await screen.findByText("Texas")
  expect(screen.getByText("Austin")).toBeTruthy()
  expect(input.value).toBe("")
  expect(session.ask).toHaveBeenLastCalledWith(
    "What state?",
    "main",
    "Austin TX",
    expect.any(Function)
  )
})
