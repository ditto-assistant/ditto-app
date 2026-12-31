import { ApprovalRequired, DesktopPaused } from "@/lib/sovereign/pairedRecall"
import { LocalModelUnavailableError } from "@/lib/sovereign/privateSession"
import { createSignal, flush } from "solid-js"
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
import { DittoBackendError } from "@/types/errors"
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
    refresh: vi.fn(async () => ({ copied: 2, removedFromCloud: ["x", "y"] })),
    forget: vi.fn(async (_ids: string[]) => {}),
    serverOrder: vi.fn(async (allow?: boolean) => allow === true),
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
it("says what the copy leaves out before and after turning it on", async () => {
  for (const on of [false, true]) {
    render(() => (
      <PrivateRecall session={{ ...fixture(), read: async () => on }} />
    ))
    flush()
    const text = (await screen.findByTestId("private-copy-leaves-out"))
      .textContent
    for (const part of ["dates", "files", "images", "Ditto's servers"])
      expect(text).toContain(part)
    cleanup()
  }
})
it("leaves server ordering off until the owner turns it on", async () => {
  const session = fixture()
  render(() => <PrivateRecall session={session} />)
  flush()
  const control = await screen.findByRole("switch", {
    name: "Better matches with Ditto's server",
  })
  expect(control).not.toBeChecked()
  await waitFor(() => expect(control).toBeEnabled())
  expect(session.serverOrder.mock.calls).toEqual([[]])
  fireEvent.click(control)
  await waitFor(() => expect(control).toBeChecked())
  expect(session.serverOrder).toHaveBeenLastCalledWith(true)
})
it("checks for changes and deletes device copies only when asked", async () => {
  const session = fixture()
  render(() => <PrivateRecall session={session} />)
  flush()
  fireEvent.click(await screen.findByText("Check for changed memories"))
  await screen.findByText(/Memories copied to your devices/)
  expect(session.forget).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByText("Delete them from my devices too"))
  await waitFor(() => expect(session.forget).toHaveBeenCalledWith(["x", "y"]))
  await waitFor(() =>
    expect(screen.queryByText("Delete them from my devices too")).toBeNull()
  )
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
  session.ask.mockRejectedValueOnce(new DesktopPaused())
  submit()
  await screen.findByText(/desktop received this message/)
  expect(screen.queryByText(/Chat paused/)).toBeNull()
  expect(input.value).toBe("What state?")
  session.ask.mockRejectedValueOnce(new ApprovalRequired("Austin TX"))
  submit()
  await waitFor(() => expect(session.ask).toHaveBeenCalledTimes(3))
  await screen.findByText("Austin TX")
  expect(session.ask).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByText("Share once"))
  await screen.findByText("Texas")
  expect(screen.getByText("Austin")).toBeTruthy()
  expect(input.value).toBe("")
  expect(session.ask).toHaveBeenLastCalledWith(
    "What state?",
    "main",
    "Austin TX",
    expect.any(Function),
    expect.any(Function)
  )
})
it("shows the answer before it is saved, and keeps it if saving fails", async () => {
  const session = fixture()
  let fail = (_error: Error) => {}
  session.ask.mockImplementationOnce(((
    _question: string,
    _thread: string,
    _approved: string | undefined,
    _active: () => boolean,
    onAnswer: (answer: string) => void
  ) => {
    onAnswer("Texas")
    return new Promise((_, reject) => {
      fail = reject
    })
  }) as unknown as typeof session.ask)
  render(() => <SovereignConversation session={session} lock={vi.fn()} />)
  flush()
  await screen.findByText("Austin")
  const input = screen.getByTestId("chat-composer-textarea")
  const paste = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(paste, "clipboardData", {
    value: {
      files: [],
      getData: (type: string) => (type === "text/plain" ? "What state?" : ""),
    },
  })
  input.dispatchEvent(paste)
  flush()
  fireEvent.click(screen.getByText("Send"))
  await screen.findByText("Texas")
  expect(screen.queryByText("Thinking…")).toBeNull()
  fail(new Error("Unavailable"))
  await screen.findByText(/Chat paused/)
  expect(screen.getByText("Texas")).toBeTruthy()
})
it.each(["private_answer_unavailable", "sovereign_model_not_zdr"])(
  "says when no provider can answer (%s), without blaming the device",
  async (code) => {
    const session = fixture()
    const [current, setCurrent] = createSignal(session)
    const refuse = (value: string) =>
      session.ask.mockRejectedValueOnce(
        new DittoBackendError({ status: 503, message: value, code: value })
      )
    render(() => <SovereignConversation session={current()} lock={vi.fn()} />)
    flush()
    await screen.findByText("Austin")
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", {
      value: {
        files: [],
        getData: (type: string) => (type === "text/plain" ? "What state?" : ""),
      },
    })
    screen.getByTestId("chat-composer-textarea").dispatchEvent(paste)
    flush()
    refuse(code)
    fireEvent.click(screen.getByText("Send"))
    await screen.findByText(/Private chat can’t answer right now/)
    expect(screen.queryByText(/Chat paused/)).toBeNull()
    // Another failure is the device's again.
    refuse("internal")
    fireEvent.click(screen.getByText("Send"))
    await screen.findByText(/Chat paused/)
    expect(screen.queryByText(/Private chat can’t answer right now/)).toBeNull()
    // The provider fails, answers, and then the history cannot be read.
    refuse(code)
    fireEvent.click(screen.getByText("Send"))
    await screen.findByText(/Private chat can’t answer right now/)
    fireEvent.click(screen.getByText("Send"))
    await screen.findByText("Texas")
    expect(screen.queryByRole("alert")).toBeNull()
    const broken = fixture()
    broken.history.mockRejectedValue(new Error("offline"))
    setCurrent(broken)
    flush()
    await screen.findByText(/Chat paused/)
    expect(screen.queryByText(/Private chat can’t answer right now/)).toBeNull()
  }
)

it("distinguishes LocalModelUnavailableError codes with tailored guidance", async () => {
  const cases: Array<[string, RegExp]> = [
    [
      "sovereign_local_runtime_unavailable",
      /local model runtime is not running/i,
    ],
    [
      "sovereign_local_desktop_required",
      /require a compatible Ditto Desktop app/i,
    ],
    [
      "sovereign_local_context_exceeded",
      /exceeded your local model’s context limit/i,
    ],
    [
      "sovereign_local_model_failed",
      /local model returned an error while answering/i,
    ],
    ["sovereign_local_empty_answer", /local model returned an empty reply/i],
  ]
  for (const [code, expected] of cases) {
    const session = fixture()
    session.ask.mockRejectedValueOnce(new LocalModelUnavailableError(code))
    render(() => <SovereignConversation session={session} lock={vi.fn()} />)
    flush()
    await screen.findByText("Austin")
    const paste = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(paste, "clipboardData", {
      value: {
        files: [],
        getData: (type: string) =>
          type === "text/plain" ? "Check local?" : "",
      },
    })
    screen.getByTestId("chat-composer-textarea").dispatchEvent(paste)
    flush()
    fireEvent.click(screen.getByText("Send"))
    await screen.findByText(expected)
    cleanup()
  }
})
