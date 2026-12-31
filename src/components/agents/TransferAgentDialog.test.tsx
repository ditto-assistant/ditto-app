import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { DittoBackendError } from "@/types/errors"
import { TransferAgentDialog } from "./TransferAgentDialog"

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  status: vi.fn(() => "success"),
  refetch: vi.fn(),
  pending: vi.fn(() => false),
  sending: vi.fn(() => false),
  send: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/api/friends", () => ({ searchUsers: mocks.search }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "me" }),
    accountSessions: () => [{ uid: "other", displayName: "Other account" }],
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useAgentTransfer: () => ({
    data: mocks.pending()
      ? { targetUsername: "example", expiresAt: "2027-01-01" }
      : null,
    get isSuccess() {
      return mocks.status() === "success" || mocks.status() === "refetching"
    },
    get isFetching() {
      return mocks.status() === "refetching"
    },
    get isError() {
      return mocks.status() === "error"
    },
    refetch: mocks.refetch,
  }),
  useCreateAgentTransfer: () => ({
    mutate: mocks.send,
    get isPending() {
      return mocks.sending()
    },
  }),
  useCancelAgentTransfer: () => ({ mutate: vi.fn(), isPending: false }),
}))

const customAgent: ChatAgent = {
  id: "agent-1",
  kind: "chat",
  name: "Researcher",
  mainThreadId: "agent-1",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 2,
  lastActivityAt: null,
  metadata: {},
  connections: [],
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.status.mockReset()
  mocks.refetch.mockReset()
  mocks.pending.mockReset()
  mocks.search.mockReset()
  mocks.sending.mockReset()
  mocks.send.mockClear()
})

function renderDialog(displayName?: string) {
  render(() => (
    <TransferAgentDialog
      agent={customAgent}
      displayName={displayName}
      currentKgID=""
      open
      onOpenChange={vi.fn()}
    />
  ))
}
afterEach(() => {
  vi.useRealTimers()
})

it("waits for a successful transfer lookup before offering to send", () => {
  const [status, setStatus] = createSignal("pending")
  mocks.status.mockImplementation(status)
  renderDialog()
  const send = () => screen.queryByRole("button", { name: "Send transfer" })
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(send()).toBeNull()
  expect(screen.getByRole("status")).toHaveTextContent("Loading…")

  setStatus("error")
  flush()
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn't load this request."
  )
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(send()).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Retry" }))
  expect(mocks.refetch).toHaveBeenCalledOnce()
  expect(mocks.send).not.toHaveBeenCalled()

  setStatus("success")
  flush()
  const field = typeRecipient("@a")
  expect(send()).toBeEnabled()
  expect(screen.queryByRole("alert")).toBeNull()

  setStatus("refetching")
  flush()
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(send()).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

it("identifies the selected namesake in the transfer title", () => {
  renderDialog("Researcher · gent-1")
  expect(screen.getByRole("dialog")).toHaveAccessibleName(
    "Transfer Researcher · gent-1 to another account"
  )
})

function typeRecipient(value: string) {
  const field = screen.getByRole("textbox", { name: "Recipient" })
  fireEvent.input(field, { target: { value } })
  flush()
  return field
}

it("drops the previous recipient while the next search is pending", async () => {
  renderDialog()
  mocks.search
    .mockResolvedValueOnce([{ username: "jordanlee" }])
    .mockResolvedValueOnce([{ username: "sampatel" }])
  const field = typeRecipient("jo")
  await vi.advanceTimersByTimeAsync(300)
  flush()
  expect(screen.getByRole("option")).toHaveTextContent("@jordanlee")
  typeRecipient("sa")
  expect(screen.queryByRole("option")).toBeNull()
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(field).toHaveValue("sa")
  expect(mocks.send).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(300)
  flush()
  expect(screen.getByRole("option")).toHaveTextContent("@sampatel")
  fireEvent.keyDown(field, { key: "Enter", isComposing: true })
  flush()
  expect(field).toHaveValue("sa")
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(field).toHaveValue("@sampatel")
  expect(mocks.send).not.toHaveBeenCalled()
})

it("requires a fresh Enter to send after picking a recipient", async () => {
  renderDialog()
  mocks.search.mockResolvedValueOnce([{ username: "sampatel" }])
  const field = typeRecipient("sa")
  await vi.advanceTimersByTimeAsync(300)
  flush()
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(field).toHaveValue("@sampatel")
  expect(fireEvent.keyDown(field, { key: "Enter", repeat: true })).toBe(false)
  expect(mocks.send).not.toHaveBeenCalled()
  fireEvent.keyUp(field, { key: "Enter" })
  fireEvent.keyDown(field, { key: "Enter" })
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
    agentId: customAgent.id,
    input: { target: "@sampatel" },
    kg: undefined,
  })
})

it("keeps the submitted recipient until a failed transfer settles", async () => {
  const [sending, setSending] = createSignal(false)
  mocks.sending.mockImplementation(sending)
  const request = Promise.withResolvers<void>()
  mocks.send.mockImplementationOnce(() => {
    setSending(true)
    return request.promise.finally(() => setSending(false))
  })
  mocks.search.mockResolvedValueOnce([{ username: "jordanlee" }])
  renderDialog()
  const field = typeRecipient("@jordan")
  await vi.advanceTimersByTimeAsync(300)
  flush()
  const result = screen.getByRole("button", { name: "@jordanlee" })
  const account = screen.getByRole("button", { name: "Other account" })
  fireEvent.click(screen.getByRole("button", { name: "Send transfer" }))
  flush()
  expect(field).toHaveAttribute("readonly")
  expect(screen.getByRole("button", { name: "Close" })).toBeEnabled()
  for (const button of [result, account]) {
    expect(button).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(button)
  }
  fireEvent.keyDown(field, { key: "Enter" })
  flush()
  expect(field).toHaveValue("@jordan")
  expect(mocks.send).toHaveBeenCalledTimes(1)

  request.reject(new Error("Transfer failed"))
  await vi.advanceTimersByTimeAsync(0)
  flush()
  expect(field).not.toHaveAttribute("readonly")
  fireEvent.click(result)
  flush()
  expect(field).toHaveValue("@jordanlee")
  fireEvent.click(account)
  flush()
  expect(field).toHaveValue("Other account")
})

it("blocks held Enter on Send transfer after a failed request", async () => {
  renderDialog()
  mocks.send.mockRejectedValueOnce(new Error("Transfer failed"))
  typeRecipient("@example")
  const button = screen.getByRole("button", { name: "Send transfer" })
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  fireEvent.click(button)
  await vi.advanceTimersByTimeAsync(0)
  const held = { key: "Enter", repeat: true }
  expect(fireEvent.keyDown(button, held)).toBe(false)
  expect(fireEvent.keyDown(button, { ...held, isComposing: true })).toBe(true)
  expect(mocks.send).toHaveBeenCalledTimes(1)
  fireEvent.keyUp(button, { key: "Enter" })
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  fireEvent.click(button)
  expect(mocks.send).toHaveBeenCalledTimes(2)
})

it("blocks held Enter on Cancel transfer but allows a fresh press", () => {
  mocks.pending.mockReturnValue(true)
  renderDialog()
  const button = screen.getByRole("button", { name: "Cancel transfer" })
  const held = { key: "Enter", repeat: true }
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(button, held)).toBe(false)
  expect(fireEvent.keyDown(button, { ...held, isComposing: true })).toBe(true)
  fireEvent.keyUp(button, { key: "Enter" })
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
})

it("waits for lookup and composition to finish before sending a typed handle", async () => {
  renderDialog()
  mocks.search.mockResolvedValueOnce([])
  const field = typeRecipient("@example")
  fireEvent.keyDown(field, { key: "Enter" })
  expect(mocks.send).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(300)
  flush()
  fireEvent.keyDown(field, { key: "Enter", repeat: true })
  expect(mocks.send).not.toHaveBeenCalled()
  fireEvent.keyUp(field, { key: "Enter" })
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229 })
  expect(mocks.send).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: "Enter" })
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
    agentId: customAgent.id,
    input: { target: "@example" },
    kg: undefined,
  })
})

it("says when the search limit is reached, until the text changes", async () => {
  renderDialog()
  mocks.search.mockRejectedValueOnce(
    new DittoBackendError({
      status: 429,
      code: "people_search_daily_limit",
      message: "internal text",
    })
  )
  typeRecipient("jo")
  await vi.advanceTimersByTimeAsync(300)
  flush()
  expect(screen.getByRole("status")).toHaveTextContent(
    "You've reached today's limit for finding people."
  )
  typeRecipient("j")
  expect(screen.queryByRole("status")).toBeNull()
})
