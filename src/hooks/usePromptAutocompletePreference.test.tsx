import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { flush } from "solid-js"
import type { User } from "@/api/getUser"
import {
  useInlineCompletion,
  usePromptAutocomplete,
  usePromptAutocompletePreference,
} from "./usePromptAutocompletePreference"

const mocks = vi.hoisted(() => ({
  status: "success",
  placeholder: false,
  uid: "user-a" as string | undefined,
  flag: true,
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
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag,
}))
vi.mock("@/api/userPreferences", () => ({
  updateUserPreferences: (...args: unknown[]) => mocks.update(...args),
}))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toast } }))

const profile = (value?: boolean, teeOnly?: boolean): User =>
  ({
    preferences: { promptAutocomplete: value, teeOnly },
    balance: 123,
  }) as User

describe("prompt autocomplete preference", () => {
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
    mocks.flag = true
    mocks.update.mockReset()
    mocks.toast.mockReset()
  })
  afterEach(() => {
    cleanup()
    client.clear()
  })

  function mount(value?: boolean, seed = true) {
    if (seed) client.setQueryData(["user", "user-a"], profile(value))
    let preference!: ReturnType<typeof usePromptAutocompletePreference>
    let access!: ReturnType<typeof usePromptAutocomplete>
    const Harness = () => {
      preference = usePromptAutocompletePreference()
      access = usePromptAutocomplete()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    return { preference, access }
  }

  it("defaults typed completion on and remembers opt-outs per account", () => {
    let first!: ReturnType<typeof useInlineCompletion>
    let second!: ReturnType<typeof useInlineCompletion>
    render(() => {
      first = useInlineCompletion()
      second = useInlineCompletion()
      return null
    })
    expect(first.enabled()).toBe(true)
    first.setEnabled(false)
    flush()
    expect(second.enabled()).toBe(false)
    mocks.uid = "user-b"
    window.dispatchEvent(new StorageEvent("storage"))
    flush()
    expect(second.enabled()).toBe(true)
    mocks.uid = "user-a"
    window.dispatchEvent(new StorageEvent("storage"))
    flush()
    expect(first.enabled()).toBe(false)
    first.setEnabled(true)
    flush()
    expect(second.enabled()).toBe(true)
  })

  it("defaults on only after an authoritative profile exists", () => {
    const { preference } = mount(undefined, false)
    expect(preference.ready()).toBe(false)
    expect(preference.enabled()).toBe(false)
    client.setQueryData(["user", "user-a"], profile())
    flush()
    expect(preference.ready()).toBe(true)
    expect(preference.enabled()).toBe(true)
  })

  it.each(["pending", "error"])(
    "fails closed for %s profile authority",
    (status) => {
      mocks.status = status
      const { preference, access } = mount()
      expect(preference.ready()).toBe(false)
      expect(access()).toBe(false)
    }
  )

  it("does not inherit a placeholder profile or another account's choice", () => {
    mocks.placeholder = true
    const { preference } = mount()
    expect(preference.ready()).toBe(false)
  })

  it("honors explicit opt-out and the feature flag", () => {
    const { preference, access } = mount(false)
    expect(preference.enabled()).toBe(false)
    client.setQueryData(["user", "user-a"], profile(true))
    flush()
    expect(access()).toBe(true)
    mocks.flag = false
    client.setQueryData(["user", "user-a"], profile(false))
    flush()
    expect(access()).toBe(false)
  })

  it("asks for nothing in TEE-only mode and keeps the saved choice", () => {
    const { preference, access } = mount(true)
    expect(access()).toBe(true)
    client.setQueryData(["user", "user-a"], profile(true, true))
    flush()
    expect(preference.teeOnly()).toBe(true)
    expect(preference.enabled()).toBe(true)
    expect(access()).toBe(false)
  })

  it("keeps a saved opt-in inactive while the rollout flag is off", () => {
    mocks.flag = false
    const { preference, access } = mount(true)
    expect(preference.enabled()).toBe(true)
    expect(access()).toBe(false)
  })

  it("turns off all consumers before saving, binds the principal and keeps the saved value", async () => {
    let resolve!: (user: User) => void
    mocks.update.mockImplementation(
      () => new Promise<User>((done) => (resolve = done))
    )
    const { preference, access } = mount()
    const save = preference.setEnabled(false)
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    expect(access()).toBe(false)
    expect(mocks.update).toHaveBeenCalledWith(
      { promptAutocomplete: false },
      undefined,
      { uid: "user-a" }
    )
    resolve(profile(false))
    await save
    expect(
      client.getQueryData<User>(["user", "user-a"])?.preferences
        .promptAutocomplete
    ).toBe(false)
  })

  it("rolls back only its preference after a failed save", async () => {
    mocks.update.mockRejectedValue(new Error("network unavailable"))
    const { preference } = mount(true)
    await expect(preference.setEnabled(false)).rejects.toThrow(
      "network unavailable"
    )
    flush()
    expect(preference.enabled()).toBe(true)
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    expect(client.getQueryData<User>(["user", "user-a"])?.balance).toBe(123)
  })

  it("does not repopulate an old account's cache after switching accounts during a save", async () => {
    let resolve!: (user: User) => void
    mocks.update.mockImplementation(
      () => new Promise<User>((done) => (resolve = done))
    )
    const { preference } = mount()
    const save = preference.setEnabled(false)
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    mocks.uid = "user-b"
    client.removeQueries({ queryKey: ["user", "user-a"] })
    resolve(profile(false))
    await save
    expect(client.getQueryData(["user", "user-a"])).toBeUndefined()
    expect(client.getQueryData(["user", "user-b"])).toBeUndefined()
  })
})
