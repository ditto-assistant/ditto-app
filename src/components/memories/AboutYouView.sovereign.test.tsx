import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import "fake-indexeddb/auto"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
  routeSovereignRequest,
} from "@/test/memoryRelay"
import { setTestFlags } from "@/test/featureFlags"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { generateRecoveryCode } from "@heyditto/sovereign-memory/crypto"
import { randomBytes, toB64u } from "@heyditto/sovereign-memory/bytes"
import {
  enrollSovereignVault,
  pullAndMerge,
  revokeDeviceAndRotate,
} from "@heyditto/sovereign-memory/vault"
import { vaultRpId } from "@heyditto/sovereign-memory/passkey"
import SovereignRestoreForm from "@/components/sovereign/SovereignRestoreForm"
import AboutYouView from "./AboutYouView"

const uid = "test-about-you"
let relay: ReturnType<typeof createMemoryRelay>
const legacy = vi.fn()
const get = vi.fn()
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid }), isLoading: () => false }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({ useMemoryViewer: () => ({}) }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => legacy(...args),
  fetchDittoAPIOrThrow: (
    url: string,
    schema: { parse: (v: unknown) => unknown },
    opts?: { method?: string; body?: unknown }
  ) =>
    url.includes("memory-facts")
      ? legacy(url)
      : routeSovereignRequest(relay.transport, url, schema, opts),
}))
const mount = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <AboutYouView />
    </QueryClientProvider>
  ))
  return client
}
const passkeyButton = () =>
  screen.findByRole("button", { name: "Unlock with a passkey" })
const credential = (prf: Uint8Array) => ({
  getClientExtensionResults: () => ({
    prf: { results: { first: prf.buffer } },
  }),
})
const original = Object.getOwnPropertyDescriptor(navigator, "credentials")
beforeEach(() => {
  relay = createMemoryRelay(uid)
  setTestFlags({ memory_facts: true, sovereign_memory: true })
  vi.stubGlobal("PublicKeyCredential", class {})
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: { get, create: vi.fn() },
  })
  legacy.mockReset()
  get.mockReset()
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  if (original) Object.defineProperty(navigator, "credentials", original)
  else Reflect.deleteProperty(navigator, "credentials")
  await createBrowserDeviceStore().wipe(uid)
})
it("uses the enrolled passkey on a fresh device, saves from the ordinary form and locks without caching plaintext", async () => {
  const store = createMemoryDeviceStore()
  const prfOutput = randomBytes(32)
  const salt = randomBytes(32)
  const rawId = randomBytes(16)
  const rpId = vaultRpId(location.hostname)
  const recoveryCode = generateRecoveryCode()
  const ctx = { uid, store, transport: relay.transport }
  await enrollSovereignVault({
    ...ctx,
    kgId: "user_memories_" + uid,
    platform: "desktop",
    recoveryCode,
    passkey: { salt, credentialId: toB64u(rawId), rpId, prfOutput },
  })
  get
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(credential(randomBytes(32)))
    .mockResolvedValue(credential(prfOutput))
  const client = mount()
  await fireEvent.click(await passkeyButton())
  expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled/)
  await fireEvent.click(await passkeyButton())
  await screen.findByRole("alert")
  expect(relay.state.roster).toHaveLength(1)
  expect(await createBrowserDeviceStore().loadDevice(uid)).toBeNull()
  await fireEvent.click(await passkeyButton())
  await fireEvent.click(await screen.findByRole("button", { name: "Add" }))
  expect(get).toHaveBeenCalledWith({
    publicKey: expect.objectContaining({
      rpId,
      userVerification: "required",
      allowCredentials: [{ type: "public-key", id: rawId }],
      extensions: { prf: { eval: { first: salt } } },
    }),
  })
  const form = screen.getByRole("form", { name: "Add something about you" })
  const value = "Synthetic paper lighthouse"
  await fireEvent.input(within(form).getByLabelText("What Ditto should know"), {
    target: { value },
  })
  await fireEvent.submit(form)
  await screen.findByRole("button", { name: "Correct: " + value })
  expect(legacy).not.toHaveBeenCalled()
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data)
    )
  ).not.toContain(value)
  expect(relay.state.wire.join("")).not.toContain(value)
  await pullAndMerge(ctx)
  expect((await store.readMemories(uid))[0]?.value?.value).toBe(value)
  await fireEvent.click(screen.getByRole("button", { name: "Lock" }))
  expect(screen.queryByText(value)).toBeNull()
  const field = await screen.findByLabelText(
    /Vault passphrase or recovery code/
  )
  await fireEvent.input(field, {
    target: { value: " " + recoveryCode.toUpperCase() + " " },
  })
  await fireEvent.click(screen.getByRole("button", { name: "Unlock" }))
  await screen.findByRole("button", { name: "Correct: " + value })
  expect(relay.state.roster).toHaveLength(2)
  setTestFlags({ memory_facts: false, sovereign_memory: true })
  await waitFor(() => expect(screen.queryByText(value)).toBeNull())
  setTestFlags({ memory_facts: true, sovereign_memory: true })
  await fireEvent.click(await passkeyButton())
  await screen.findByRole("button", { name: "Correct: " + value })
  const browser = await createBrowserDeviceStore().loadDevice(uid)
  await revokeDeviceAndRotate({ ...ctx, targetDeviceId: browser!.deviceId })
  await fireEvent.click(screen.getByRole("button", { name: "Sync" }))
  await passkeyButton()
  expect(screen.queryByText(value)).toBeNull()
  expect(legacy).not.toHaveBeenCalled()
})
it("keeps the standard list on its existing API for an unenrolled account", async () => {
  legacy.mockResolvedValue({ topics: [], facts: [], past: [] })
  mount()
  await waitFor(() =>
    expect(legacy).toHaveBeenCalledWith(expect.stringContaining("memory-facts"))
  )
  expect(get).not.toHaveBeenCalled()
})

it("adds a new device from the restore form with a passkey and never replaces the device", async () => {
  const prfOutput = randomBytes(32)
  await enrollSovereignVault({
    uid,
    transport: relay.transport,
    store: createMemoryDeviceStore(),
    kgId: "user_memories_" + uid,
    platform: "desktop",
    recoveryCode: generateRecoveryCode(),
    passkey: {
      salt: randomBytes(32),
      credentialId: toB64u(randomBytes(16)),
      rpId: vaultRpId(location.hostname),
      prfOutput,
    },
  })
  get.mockResolvedValue(credential(prfOutput))
  const client = new QueryClient()
  const join = async () => {
    render(() => (
      <QueryClientProvider client={client}>
        <SovereignRestoreForm />
      </QueryClientProvider>
    ))
    await fireEvent.click(
      await screen.findByRole("button", {
        name: "Add this device with a passkey",
      })
    )
  }
  relay.state.failBefore.appendRoster = new Error("offline")
  await join()
  await screen.findByTestId("sovereign-restore-error")
  const pending = await createBrowserDeviceStore().loadDevice(uid)
  expect(pending).toBeTruthy()
  await fireEvent.click(
    screen.getByRole("button", { name: "Add this device with a passkey" })
  )
  await screen.findByTestId("sovereign-restore-done")
  expect((await createBrowserDeviceStore().loadDevice(uid))?.deviceId).toBe(
    pending?.deviceId
  )
  const store = createBrowserDeviceStore()
  const id = (await store.loadDevice(uid))?.deviceId
  expect(id).toBeTruthy()
  cleanup()
  await join()
  await screen.findByTestId("sovereign-restore-error")
  expect((await store.loadDevice(uid))?.deviceId).toBe(id)
  expect(relay.state.roster).toHaveLength(2)
})

it("does not contact the legacy facts API when enrollment status fails", async () => {
  relay.state.failBefore.status = new Error("offline")
  mount()
  await screen.findByText("Couldn't load what Ditto knows about you")
  expect(legacy).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull()
})
