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
  send: vi.fn(),
  cancel: vi.fn(),
  notifyError: vi.fn(),
  accounts: [] as Array<{
    uid: string
    displayName: string | null
    email: string | null
  }>,
}))

vi.mock("@/lib/errors", async (original) => ({
  ...(await original<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))

vi.mock("@/api/friends", () => ({ searchUsers: mocks.search }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "me" }),
    accountSessions: () => mocks.accounts,
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useAgentTransfer: () => ({
    data: mocks.pending()
      ? { targetUsername: "W".repeat(20), expiresAt: "2027-01-01" }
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
  useCancelAgentTransfer: () => ({ mutate: mocks.cancel, isPending: false }),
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
  mocks.send.mockReset().mockResolvedValue({ targetUsername: "example" })
  mocks.cancel.mockReset().mockResolvedValue(undefined)
  mocks.notifyError.mockReset()
  mocks.accounts = [
    { uid: "other", displayName: "Other account", email: "other@example.com" },
  ]
})

function renderDialog(displayName?: string) {
  return render(() => (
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

it("wraps a full-length handle beside the recipient name", async () => {
  const username = "W".repeat(20)
  mocks.search.mockResolvedValueOnce([
    { username, firstName: "Jordan", lastName: "Lee" },
  ])
  renderDialog()
  const field = typeRecipient("WWW")
  await vi.advanceTimersByTimeAsync(300)
  flush()
  const handle = screen.getByText("@" + username)
  expect(handle.parentElement).toHaveClass("flex-wrap")
  expect(handle).toHaveClass("min-w-0", "[overflow-wrap:anywhere]")
  expect(screen.getByText("Jordan Lee")).toHaveClass(
    "min-w-0",
    "[overflow-wrap:anywhere]"
  )
  fireEvent.click(handle)
  flush()
  expect(field).toHaveValue("@" + username)
  expect(mocks.send).not.toHaveBeenCalled()
})

it("wraps the full-length handle in a pending transfer", () => {
  mocks.pending.mockReturnValue(true)
  renderDialog()
  expect(screen.getByText(/Waiting for/)).toHaveClass(
    "[overflow-wrap:anywhere]"
  )
  expect(screen.getByRole("status")).toHaveTextContent("@" + "W".repeat(20))
})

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
  const account = screen.getByRole("button", {
    name: "Other account (other@example.com)",
  })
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
  expect(field).toHaveValue("Other account (other@example.com)")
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
  expect(screen.getByRole("status")).toBeEmptyDOMElement()
})

const settle = async () => {
  await vi.advanceTimersByTimeAsync(300)
  flush()
}

it("says that nobody was found but still sends to a full handle", async () => {
  renderDialog()
  mocks.search.mockResolvedValueOnce([])
  typeRecipient("zzqqnobody")
  expect(screen.getByRole("status")).toBeEmptyDOMElement()
  await settle()
  expect(screen.getByRole("status")).toHaveTextContent("No one found.")
  fireEvent.click(screen.getByRole("button", { name: "Send transfer" }))
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ input: { target: "@zzqqnobody" } })
  )
})

it("says when the search itself failed", async () => {
  renderDialog()
  mocks.search.mockRejectedValueOnce(new Error("offline"))
  typeRecipient("jo")
  await settle()
  expect(screen.getByRole("status")).toHaveTextContent(
    "Couldn't search for people."
  )
  expect(screen.getByRole("button", { name: "Send transfer" })).toBeEnabled()
})

it("tells accounts with the same name apart, also once picked", async () => {
  mocks.accounts = [
    { uid: "work", displayName: "Maya", email: "maya@work.example" },
    { uid: "home", displayName: "Maya", email: "maya@home.example" },
    { uid: "bare", displayName: null, email: "solo@example.com" },
  ]
  renderDialog()
  expect(
    screen.getByRole("button", { name: "solo@example.com" })
  ).toBeInTheDocument()
  fireEvent.click(
    screen.getByRole("button", { name: "Maya (maya@home.example)" })
  )
  await settle()
  expect(screen.getByRole("textbox", { name: "Recipient" })).toHaveValue(
    "Maya (maya@home.example)"
  )
  expect(mocks.search).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Send transfer" }))
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ input: { target: "uid:home" } })
  )
})

it("shows a failed transfer in the window until the recipient changes", async () => {
  renderDialog()
  mocks.send.mockRejectedValueOnce(new Error("offline"))
  typeRecipient("@example")
  fireEvent.click(screen.getByRole("button", { name: "Send transfer" }))
  await settle()
  expect(screen.getByRole("alert")).toHaveTextContent("Failed to send transfer")
  expect(mocks.notifyError).not.toHaveBeenCalled()
  typeRecipient("@examples")
  expect(screen.queryByRole("alert")).toBeNull()
})

it("shows a failed cancel in the window", async () => {
  mocks.pending.mockReturnValue(true)
  mocks.cancel.mockRejectedValueOnce(new Error("offline"))
  renderDialog()
  fireEvent.click(screen.getByRole("button", { name: "Cancel transfer" }))
  await settle()
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Failed to cancel transfer"
  )
})

it("sends a notification when the window closed before the transfer failed", async () => {
  const request = Promise.withResolvers<void>()
  mocks.send.mockReturnValueOnce(request.promise)
  const { unmount } = renderDialog()
  typeRecipient("@example")
  fireEvent.click(screen.getByRole("button", { name: "Send transfer" }))
  unmount()
  request.reject(new Error("offline"))
  await settle()
  expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
    expect.any(Error),
    expect.any(Function),
    { operation: "Failed to send transfer" }
  )
})
