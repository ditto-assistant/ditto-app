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

// Everything between the click and the backend is real here. The packaged
// desktop app catches Ditto's callback in its main process, so this window gets
// no storage event; only the bridge's answer says the sign-in came back.

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  reconnect: vi.fn(),
  complete: vi.fn(),
  authorize: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/api/composio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/composio")>()),
  connectComposioApp: mocks.connect,
  reconnectComposioConnection: mocks.reconnect,
  completeComposioConnection: mocks.complete,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "desktop-user" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/lib/connectorOAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/connectorOAuth")>()),
  isBundledDesktopOrigin: () => true,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: vi.fn() },
}))

const account = {
  redirectUrl: "https://connect.composio.dev/link/lk_1",
  connectedAccountId: "ca-notion",
}
let client: QueryClient
let settle!: (result: unknown) => void

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.connect.mockResolvedValue({ ok: account })
  mocks.reconnect.mockResolvedValue({ ok: account })
  mocks.complete.mockResolvedValue({
    ok: {
      status: "pending",
      connectedAccountId: account.connectedAccountId,
      reused: false,
    },
  })
  mocks.authorize.mockReturnValue(
    new Promise((resolve) => {
      settle = resolve
    })
  )
  vi.stubGlobal("dittoDesktop", {
    platform: "electron",
    oauth: { authorize: mocks.authorize, cancel: vi.fn() },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllGlobals()
})

const signIn = async (reconnectId?: string) => {
  render(() => (
    <QueryClientProvider client={client}>
      <ChatComposioConnectButton
        slug="notion"
        name="Notion"
        reconnectId={reconnectId}
        connectionStatus={reconnectId ? "needs_attention" : undefined}
      />
    </QueryClientProvider>
  ))
  fireEvent.click(screen.getByRole("button", { name: /onnect Notion$/ }))
  await waitFor(() => expect(mocks.authorize).toHaveBeenCalledTimes(1))
}
// Longer than the 250 ms watch that releases an attempt once its window closed.
const windowCloseNoticed = () =>
  new Promise((resolve) => setTimeout(resolve, 400))

it.each([
  ["a reconnected account", "ca-notion"],
  ["a new account", undefined],
])("verifies %s after the desktop sign-in returns", async (_, reconnectId) => {
  await signIn(reconnectId)
  mocks.complete.mockClear()
  mocks.complete.mockResolvedValue({
    ok: {
      status: "active",
      connectedAccountId: account.connectedAccountId,
      reused: false,
    },
  })
  settle({
    ok: true,
    callbackUrl:
      "https://app.heyditto.ai/settings/apps?composio_connection=complete",
  })
  await waitFor(() =>
    expect(mocks.success).toHaveBeenCalledWith(
      "Notion connected.",
      expect.anything()
    )
  )
  expect(mocks.complete).toHaveBeenCalledWith(
    "desktop-user",
    "notion",
    "ca-notion",
    { threadId: "main", kgID: "" }
  )
})

it("does not verify a reconnect whose window was closed", async () => {
  await signIn("ca-notion")
  settle({ ok: false, code: "cancelled" })
  await windowCloseNoticed()
  expect(mocks.complete).not.toHaveBeenCalled()
  expect(mocks.success).not.toHaveBeenCalled()
})
