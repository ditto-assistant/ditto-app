import "@/test/webLocks"
import "@/test/nodeWebCrypto"
import "fake-indexeddb/auto"
/// <reference lib="dom" />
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
import SovereignMemoryPanel from "@/components/modals/Settings/SovereignMemoryPanel"
import { encodeConnectCode } from "@/lib/sovereign/agents"
import { randomBytes, toB64 } from "@/lib/sovereign/bytes"
import {
  generateKemKey,
  generateRecoveryCode,
  generateSigningKey,
} from "@/lib/sovereign/crypto"
import { deviceIdFromBytes } from "@/lib/sovereign/dse1"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import { restoreFromRecovery } from "@/lib/sovereign/vault"
import { setTestFeaturesAnswer, setTestFlags } from "@/test/featureFlags"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"

const uid = "spaces-user"
const server = vi.hoisted(() => ({
  relay: null as null | ReturnType<
    typeof import("@/test/sovereignRelay").createMemoryRelay
  >,
  spaces: [] as { appID: string; name: string; sovereign?: boolean }[],
  sent: [] as string[],
}))

vi.mock("@/lib/fetchDittoAPI", async () => {
  const { routeSovereignRequest: route } = await import("@/test/sovereignRelay")
  return {
    fetchDittoAPIOrThrow: async (
      url: string,
      schema: { parse: (v: unknown) => unknown },
      options?: { method?: string; body?: { name?: string } }
    ) => {
      server.sent.push(JSON.stringify(options?.body ?? null))
      if (url === "/api/v5/graphs")
        return schema.parse({ graphs: server.spaces })
      if (url === "/api/v5/graphs/sovereign") {
        const space = {
          appID: `space-${server.spaces.length}`,
          name: options?.body?.name ?? "",
          sovereign: true,
        }
        server.spaces = [...server.spaces, space]
        return schema.parse(space)
      }
      return route(server.relay!.transport, url, schema, options)
    },
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isLoading: () => false, user: () => ({ uid }) }),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (config: { onConfirm?: () => unknown }) =>
      void config.onConfirm?.(),
  }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
// PRF-capable authenticators (jsdom has no WebAuthn). Each new passkey is held
// by another one; `use` says which the person reaches for.
const passkeys = vi.hoisted(() => ({
  made: [] as { credentialId: string; prfOutput: Uint8Array }[],
  excluded: [] as (readonly string[])[],
  offered: [] as string[][],
  use: "" as string,
}))
vi.mock("@/lib/webauthn", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/webauthn")>()
  return {
    ...original,
    isWebAuthnSupported: () => true,
    createPrfPasskey: async (options: { exclude?: readonly string[] }) => {
      passkeys.excluded.push(options.exclude ?? [])
      const made = {
        credentialId: original.encodeBase64URL(randomBytes(16)),
        prfOutput: randomBytes(32),
      }
      passkeys.made.push(made)
      return {
        credentialId: made.credentialId,
        prfEnabled: true,
        prfFirst: made.prfOutput.slice(),
      }
    },
    evaluatePasskeyPrf: async (options: {
      passkeys: { credentialId: string }[]
    }) => {
      const offered = options.passkeys.map((p) => p.credentialId)
      passkeys.offered.push(offered)
      const used = passkeys.made[passkeys.use ? 1 : 0]!
      expect(offered).toContain(used.credentialId)
      return {
        credentialId: used.credentialId,
        prfOutput: used.prfOutput.slice(),
      }
    },
  }
})
vi.mock("@/components/modals/Settings/secrets/RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <p data-testid="mock-recovery-kit">{props.code}</p>
  ),
}))

beforeEach(() => {
  setTestFeaturesAnswer("current")
  setTestFlags({ sovereign_memory: true })
  server.relay = createMemoryRelay(uid)
  server.spaces = [{ appID: "ordinary", name: "An ordinary space" }]
  server.sent = []
  Object.assign(passkeys, { made: [], excluded: [], offered: [], use: "" })
})
afterEach(async () => {
  cleanup()
  await createBrowserDeviceStore().wipe(uid)
  localStorage.clear()
})

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <SovereignMemoryPanel />
    </QueryClientProvider>
  ))
}
const button = (name: string | RegExp) => screen.findByRole("button", { name })
const press = async (name: string | RegExp) => {
  const target = await button(name)
  await waitFor(() => expect(target).toBeEnabled())
  await fireEvent.click(target)
}
const type = async (label: string, value: string) =>
  fireEvent.input(await screen.findByLabelText(label), { target: { value } })

/** Through the screens: keys for spaces alone. Gives the recovery code. */
async function setUpKeys() {
  mount()
  await press("Set up sovereign spaces")
  await press("Unlock with a passkey")
  await screen.findByTestId("sovereign-passkey-ready")
  await press("Continue")
  const code = (await screen.findByTestId("mock-recovery-kit")).textContent!
  await fireEvent.click(screen.getByTestId("sovereign-kit-saved"))
  await press("Finish setup")
  await screen.findByTestId("sovereign-spaces")
  return code
}
async function createSpace(secret: string) {
  await press("New sovereign space")
  await type("Space name", "Cases")
  await type("Vault passphrase or recovery code", secret)
  await press("Create space")
}

it("sets up keys for spaces alone, and keeps memories only this device can read", async () => {
  const code = await setUpKeys()
  // The account itself did not change.
  expect(screen.queryByTestId("sovereign-main-memory")).toBeNull()
  expect(await server.relay!.transport.status()).toMatchObject({
    enrolled: false,
    spacesOnly: true,
  })
  expect(screen.queryByText("An ordinary space")).toBeNull()

  await createSpace(code)
  await type("Add a memory", "The hearing is on Tuesday.")
  await press("Save")
  const list = await screen.findByTestId("sovereign-space-memories")
  expect(list).toHaveTextContent("The hearing is on Tuesday.")

  await press("Edit")
  await type("Edit memory", "The hearing is on Friday.")
  await fireEvent.click(within(list).getByRole("button", { name: "Save" }))
  await waitFor(() =>
    expect(list).toHaveTextContent("The hearing is on Friday.")
  )
  await press("Delete")
  await screen.findByText("Nothing in this space yet.")

  expect(server.sent.join()).not.toMatch(/hearing/)
  expect(document.body.textContent).not.toMatch(
    /end[\s-]*to[\s-]*end|\bE2EE?\b/i
  )
})

it("creates nothing for a wrong code, and finishes a space left without keys", async () => {
  const code = await setUpKeys()
  await createSpace(generateRecoveryCode())
  await screen.findByText(/doesn't open your vault/)
  expect(server.spaces).toHaveLength(1)

  // The space was made, but its keys never reached the relay.
  const { transport } = server.relay!
  const addNamespace = vi
    .spyOn(transport, "addNamespace")
    .mockRejectedValueOnce(new Error("offline"))
  await type("Vault passphrase or recovery code", code)
  await press("Create space")
  await press("Cases")
  await screen.findByTestId("sovereign-space-unfinished")
  addNamespace.mockRestore()
  await type("Vault passphrase or recovery code", code)
  await press("Finish setup")
  await screen.findByText("Nothing in this space yet.")
  expect(server.spaces).toHaveLength(2)
})

it("approves an agent by its connect code and removes it", async () => {
  const code = await setUpKeys()
  await createSpace(code)
  await type("Connect code", "dac1_half")
  await press("Approve agent")
  await screen.findByText(/isn't a complete connect code/)

  const agent = {
    agentId: deviceIdFromBytes(randomBytes(16)),
    signPub: toB64((await generateSigningKey()).publicKey),
    kemPub: toB64((await generateKemKey()).publicKey),
  }
  await type("Connect code", await encodeConnectCode(agent))
  await press("Approve agent")
  expect(await screen.findByTestId("sovereign-check-code")).toHaveTextContent(
    /heyditto sovereign confirm ([0-9A-Z]{4}-){3}[0-9A-Z]{4}/
  )
  await waitFor(() =>
    expect(screen.getByTestId("sovereign-space-agents")).toHaveTextContent(
      `Agent ${agent.agentId.slice(4, 12)}`
    )
  )
  await press("Remove")
  await waitFor(() =>
    expect(screen.getByTestId("sovereign-space-agents").children).toHaveLength(
      0
    )
  )
  expect(screen.queryByTestId("sovereign-check-code")).toBeNull()

  // The recovery code still opens the space on a new device.
  const store = createMemoryDeviceStore()
  await restoreFromRecovery({
    uid,
    code,
    transport: server.relay!.transport,
    store,
    platform: "desktop",
  })
  expect(Object.keys((await store.loadState(uid)).namespaces)).toContain(
    `app_space-1_${uid}`
  )
})

it("adds a second passkey, and removes the first", async () => {
  await setUpKeys()
  const section = within(await screen.findByTestId("vault-passkeys"))
  await section.findByText("Passkey from setup")

  await press("Add a passkey")
  await type("Passkey name", "Blue key")
  await press("Create the passkey")
  // Nothing changes until a passkey that already works confirms it.
  await section.findByText(/The new passkey is ready/)
  expect(server.relay!.state.passkeys).toBeNull()
  // A wrong code must not spoil the new passkey for the next try.
  await type("Vault passphrase or recovery code", `ditto_rec_${"0".repeat(64)}`)
  await press("Add passkey")
  await section.findByText(/doesn't open your vault/)
  await press("Continue with a passkey")
  await section.findByText("Blue key")
  expect(passkeys.excluded.at(-1)).toHaveLength(1)
  expect(passkeys.offered.at(-1)).toHaveLength(1)

  // From now on either one opens the vault. Remove the first with the second.
  await press("Remove Passkey from setup")
  passkeys.use = "Blue key"
  await press("Continue with a passkey")
  await waitFor(() =>
    expect(section.queryByText("Passkey from setup")).toBeNull()
  )
  expect(passkeys.offered.at(-1)).toHaveLength(2)
  expect((await server.relay!.transport.keybag()).wrappedPasskeyPrf).toBe(
    undefined
  )

  await press("New sovereign space")
  await type("Space name", "Cases")
  await press("Continue with a passkey")
  await screen.findByTestId("sovereign-space")

  await press("Remove Blue key")
  await section.findByText(/This is your only passkey/)
})

it("trusts no passkey list that the root key didn't sign", async () => {
  const code = await setUpKeys()
  await press("Add a passkey")
  await type("Passkey name", "Blue key")
  await press("Create the passkey")
  await type("Vault passphrase or recovery code", code)
  await press("Add passkey")
  await screen.findByText("Blue key")
  cleanup()

  server.relay!.state.passkeys!.passkeys.pop()
  mount()
  await screen.findByText("Couldn't check your vault's passkeys.")
  expect(screen.queryByText("Passkey from setup")).toBeNull()
})
