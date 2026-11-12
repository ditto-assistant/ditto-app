import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createMemo, createRoot, flush } from "solid-js"
import type { RemoteControlDeliveryMode, User } from "@/api/getUser"
import { UserSchema } from "@/api/getUser"
import { useRemoteControlDeliveryPreference } from "./useRemoteControlDeliveryPreference"

const mocks = vi.hoisted(() => ({
  status: "success",
  placeholder: false,
  uid: "user-a" as string | undefined,
  update: vi.fn(),
  toast: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : undefined) }),
}))
vi.mock("@/hooks/useUser", () => ({
  userQueryKey: (uid: string) => ["user", uid],
  useUser: () => ({
    get status() {
      return mocks.status
    },
    get isPlaceholderData() {
      return mocks.placeholder
    },
    get data() {
      throw new Error("must read the auth-scoped cache, never Suspense data")
    },
  }),
}))
vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: (...args: unknown[]) => mocks.update(...args),
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toast } }))

const profile = (value?: RemoteControlDeliveryMode): User =>
  ({ preferences: { remoteControlDeliveryMode: value }, balance: 123 }) as User

describe("Remote Control delivery preference (DITTO-2443)", () => {
  let client: QueryClient

  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    mocks.status = "success"
    mocks.placeholder = false
    mocks.uid = "user-a"
    mocks.update.mockReset()
    mocks.toast.mockReset()
  })
  afterEach(() => {
    cleanup()
    client.clear()
  })

  function mount(value?: RemoteControlDeliveryMode, seed = true) {
    if (seed) client.setQueryData(["user", "user-a"], profile(value))
    let preference!: ReturnType<typeof useRemoteControlDeliveryPreference>
    const Harness = () => {
      preference = useRemoteControlDeliveryPreference()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    return preference
  }

  it("keeps the normal send for accounts that never chose", () => {
    const preference = mount(undefined)
    expect(preference.ready()).toBe(true)
    expect(preference.mode()).toBe("queue")
  })

  it("reads queue until an authoritative profile says steer", () => {
    const preference = mount(undefined, false)
    expect(preference.ready()).toBe(false)
    expect(preference.mode()).toBe("queue")
    client.setQueryData(["user", "user-a"], profile("steer"))
    flush()
    expect(preference.mode()).toBe("steer")
  })

  it.each(["pending", "error"])("fails to queue for %s profiles", (status) => {
    mocks.status = status
    const preference = mount("steer")
    expect(preference.ready()).toBe(false)
    expect(preference.mode()).toBe("queue")
  })

  it("does not adopt a placeholder profile", () => {
    mocks.placeholder = true
    expect(mount("steer").mode()).toBe("queue")
  })

  it("parses an unknown stored mode as the normal send", () => {
    const parsed = UserSchema.shape.preferences.shape.remoteControlDeliveryMode
    expect(parsed.parse("interrupt")).toBe("queue")
    expect(parsed.parse("steer")).toBe("steer")
    expect(parsed.parse(undefined)).toBeUndefined()
  })

  it("saves optimistically for the signed-in account", async () => {
    let resolve!: (user: User) => void
    mocks.update.mockImplementation(
      () => new Promise<User>((done) => (resolve = done))
    )
    const preference = mount()
    const save = preference.setMode("steer")
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    expect(preference.mode()).toBe("steer")
    expect(mocks.update).toHaveBeenCalledWith(
      { remoteControlDeliveryMode: "steer" },
      undefined,
      { uid: "user-a" }
    )
    resolve(profile("steer"))
    await save
    expect(preference.mode()).toBe("steer")
  })

  it("keeps the optimistic choice across an in-flight profile refetch", async () => {
    let resolve!: (user: User) => void
    mocks.update.mockImplementation(
      () => new Promise<User>((done) => (resolve = done))
    )
    const preference = mount("queue")
    void client
      .fetchQuery({
        queryKey: ["user", "user-a"],
        queryFn: () => new Promise<User>(() => {}),
        staleTime: 0,
      })
      .catch(() => {})
    const save = preference.setMode("steer")
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    await new Promise((done) => setTimeout(done, 0))
    flush()
    expect(preference.mode()).toBe("steer")
    resolve(profile("steer"))
    await save
    expect(preference.mode()).toBe("steer")
  })

  it("ignores a second choice while the first is still saving", async () => {
    mocks.update.mockRejectedValue(new Error("network unavailable"))
    const preference = mount("queue")
    const first = preference.setMode("steer")
    const second = preference.setMode("queue")
    await second
    await expect(first).rejects.toThrow("network unavailable")
    flush()
    expect(mocks.update).toHaveBeenCalledTimes(1)
    expect(preference.mode()).toBe("queue")
    expect(
      client.getQueryData<User>(["user", "user-a"])?.preferences
        .remoteControlDeliveryMode
    ).toBe("queue")
  })

  it("unlocks a tracked isPending reader once the save settles", async () => {
    let resolve!: (user: User) => void
    mocks.update.mockImplementation(
      () => new Promise<User>((done) => (resolve = done))
    )
    const preference = mount("queue")
    const pending = createRoot(() => createMemo(() => preference.isPending()))
    flush()
    expect(pending()).toBe(false)
    const save = preference.setMode("steer")
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    flush()
    expect(pending()).toBe(true)
    resolve(profile("steer"))
    await save
    await waitFor(() => {
      flush()
      expect(pending()).toBe(false)
    })
  })

  it("adopts what an older backend answered instead of claiming steer", async () => {
    mocks.update.mockResolvedValue(profile(undefined))
    const preference = mount()
    await preference.setMode("steer")
    flush()
    expect(preference.mode()).toBe("queue")
  })

  it("rolls back after a failed save", async () => {
    mocks.update.mockRejectedValue(new Error("network unavailable"))
    const preference = mount("queue")
    await expect(preference.setMode("steer")).rejects.toThrow(
      "network unavailable"
    )
    flush()
    expect(preference.mode()).toBe("queue")
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    expect(client.getQueryData<User>(["user", "user-a"])?.balance).toBe(123)
  })
})
