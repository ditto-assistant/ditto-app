import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { updateUserPreferences } from "@/api/userPreferences"
import { toast } from "@/lib/toast"
import { useEnterKeyBehavior } from "./useEnterKeyBehavior"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "fixture" }) }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: true, isSuccess: false }),
}))
vi.mock("@/api/userPreferences", () => ({ updateUserPreferences: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const storageKey = "ditto-enter-key-behavior"
const client = new QueryClient({
  defaultOptions: { mutations: { retry: false } },
})
afterEach(() => {
  cleanup()
  client.clear()
  localStorage.removeItem(storageKey)
})

it("keeps the reload fallback when Solid Query rejects an Enter preference save", async () => {
  localStorage.setItem(storageKey, "send")
  // Keep useUserPreferences and its Solid Query mutation real. Only the
  // transport fails, so both onError and the caller must see the rejection.
  vi.mocked(updateUserPreferences).mockRejectedValueOnce(new Error("offline"))
  let behavior!: ReturnType<typeof useEnterKeyBehavior>
  function Harness() {
    behavior = useEnterKeyBehavior()
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  expect(await behavior.setEnterKeyBehavior("newline")).toBe(false)
  flush()
  expect(updateUserPreferences).toHaveBeenCalledWith({
    enterKeyBehavior: "newline",
  })
  expect(toast.error).toHaveBeenCalledWith("offline")
  expect(behavior.enterKeyBehavior()).toBe("send")
  expect(localStorage.getItem(storageKey)).toBe("send")
})
