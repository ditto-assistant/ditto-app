import { cleanup, renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ record: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "decision-user" }) }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/api/recipes", async (original) => ({
  ...(await original<typeof import("@/api/recipes")>()),
  setChatCardStatus: mocks.record,
}))
import { useRecordChatCardDecision } from "./useRecipes"
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("keeps a recorded decision when an older status response arrives late", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const key = ["chat-card-status", "decision-user", "call-1"]
  let respond!: (value: { status: string }) => void
  const held = new Promise<{ status: string }>((resolve) => {
    respond = resolve
  })
  const staleRead = client
    .fetchQuery({ queryKey: key, queryFn: () => held })
    .catch(() => undefined)
  const { result: recordDecision } = renderHook(
    () => useRecordChatCardDecision(),
    {
      wrapper: (props) => (
        <QueryClientProvider client={client}>
          {props.children}
        </QueryClientProvider>
      ),
    }
  )
  mocks.record.mockResolvedValue({ ok: { status: "dismissed" } })
  // renderHook returns the hook value directly in the installed Solid library.
  await recordDecision("call-1", { status: "dismissed" }, true)
  expect(mocks.record).toHaveBeenCalledExactlyOnceWith(
    "decision-user",
    "call-1",
    { status: "dismissed", appendOnly: true }
  )
  respond({ status: "pending" })
  await staleRead
  await held
  expect(client.getQueryData(key)).toEqual({ status: "dismissed" })
  client.clear()
})
