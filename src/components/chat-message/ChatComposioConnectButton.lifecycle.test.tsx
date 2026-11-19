import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatComposioConnectButton } from "./ChatComposioConnectButton"

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  complete: vi.fn(),
  open: vi.fn(),
}))
vi.mock("@/api/composio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/composio")>()),
  connectComposioApp: mocks.connect,
  completeComposioConnection: mocks.complete,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "chat-lifecycle-user" }) }),
}))
vi.mock("@/lib/composioConnectFlow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/composioConnectFlow")>()),
  openComposioConnectPopup: mocks.open,
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}))

const key = "apps:pending-composio:chat-lifecycle-user"
let client: QueryClient
let popup: {
  closed: boolean
  location: { href: string }
  close: ReturnType<typeof vi.fn>
}
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  localStorage.clear()
  vi.clearAllMocks()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  popup = { closed: false, location: { href: "" }, close: vi.fn() }
  mocks.open.mockReturnValue(popup)
  mocks.complete.mockResolvedValue({
    ok: {
      status: "pending",
      connectedAccountId: "ca-lifecycle",
      reused: false,
    },
  })
})
afterEach(async () => {
  cleanup()
  popup.closed = true
  // The deliberately independent popup observer must be allowed to settle.
  await vi.advanceTimersByTimeAsync(300)
  vi.useRealTimers()
  client.clear()
})
it("redirects and releases a real TanStack mutation after its observer unmounts", async () => {
  let finish!: (value: unknown) => void
  mocks.connect.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const { unmount } = render(() => (
    <QueryClientProvider client={client}>
      <ChatComposioConnectButton slug="outlook" name="Outlook" />
    </QueryClientProvider>
  ))
  fireEvent.click(screen.getByRole("button", { name: "Connect Outlook" }))
  await waitFor(() =>
    expect(mocks.connect).toHaveBeenCalledWith(
      "chat-lifecycle-user",
      "outlook",
      {}
    )
  )
  unmount()
  finish({
    ok: {
      redirectUrl: "https://login.microsoftonline.com/authorize",
      connectedAccountId: "ca-lifecycle",
    },
  })
  await waitFor(() =>
    expect(popup.location.href).toBe(
      "https://login.microsoftonline.com/authorize"
    )
  )
  expect(JSON.parse(localStorage.getItem(key)!)[0]).toMatchObject({
    id: "ca-lifecycle",
    authorizing: true,
  })
  popup.closed = true
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(key)!)[0]).toMatchObject({
      id: "ca-lifecycle",
      authorizing: false,
    })
  )
  expect(popup.close).not.toHaveBeenCalled()
})
