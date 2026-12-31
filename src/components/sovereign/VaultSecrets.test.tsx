import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { VaultSecrets } from "./VaultSecrets"
const state = vi.hoisted(() => ({
  allowed: false as boolean | undefined,
  enabled: true,
  configured: true,
  close: vi.fn(),
  open: vi.fn(),
  legacy: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "fake" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeaturesAnswer: () => () => "current",
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsList: () => ({
    isSuccess: true,
    data: { secrets: [{ name: "SAMPLE", scope: "team" }] },
  }),
  useSecretsKeyring: () => ({
    isSuccess: true,
    data: {
      legacyPasswordAllowed: state.allowed,
      configured: state.configured,
    },
  }),
}))
vi.mock("@/hooks/useSovereignMemory", () => ({
  useSovereignMemoryEnabled: () => () => state.enabled,
  useSovereignStatus: () => ({
    isSuccess: true,
    data: { enrolled: state.allowed === false },
  }),
}))
vi.mock("@/lib/sovereign/secrets", () => ({ openSecretSession: state.open }))
vi.mock("@/lib/sovereign/passkey", () => ({
  passkeyVaultAvailable: () => false,
}))
function Legacy() {
  state.legacy()
  return <p>Legacy setup</p>
}
const mount = () =>
  render(() => (
    <VaultSecrets onSecurity={() => {}}>
      <Legacy />
    </VaultSecrets>
  ))
afterEach(() => {
  cleanup()
  state.allowed = false
  state.enabled = true
  state.configured = true
  vi.clearAllMocks()
})
it("keeps the old form only for explicitly eligible accounts", () => {
  state.allowed = true
  mount()
  expect(screen.getByText("Legacy setup")).toBeTruthy()
})
it("never loads the old form with a missing policy", () => {
  state.allowed = undefined
  mount()
  expect(screen.getByText("Check vault access")).toBeTruthy()
  expect(state.legacy).not.toHaveBeenCalled()
})
it("never falls back to cloud setup after the flag turns off", () => {
  state.enabled = false
  mount()
  expect(state.legacy).not.toHaveBeenCalled()
  expect(screen.queryByText("Unlock your vault")).toBeNull()
})
it("unlocks locally and clears revealed values on lock", async () => {
  state.open.mockResolvedValue({
    list: async () => [{ name: "Synthetic", id: "x" }],
    reveal: async () => "Synthetic value",
    close: state.close,
  })
  mount()
  expect(state.legacy).not.toHaveBeenCalled()
  const input = screen.getByLabelText(/Vault passphrase or recovery code/)
  fireEvent.input(input, { target: { value: "synthetic vault password" } })
  flush()
  fireEvent.submit(input.closest("form")!)
  await waitFor(() => expect(state.open).toHaveBeenCalledOnce())
  flush()
  await waitFor(() => expect(screen.getByText("Synthetic")).toBeTruthy())
  expect(state.open.mock.calls[0][1]).toEqual({
    kind: "passphrase",
    passphrase: "synthetic vault password",
  })
  fireEvent.click(screen.getByText("Reveal"))
  await waitFor(() => expect(screen.getByText("Synthetic value")).toBeTruthy())
  fireEvent.click(screen.getByText("Lock now"))
  await waitFor(() => expect(screen.queryByText("Synthetic value")).toBeNull())
  expect(state.close).toHaveBeenCalledOnce()
})

it("re-enters a scoped item and checks it before marking it saved", async () => {
  const source = JSON.stringify(["team", "SAMPLE"])
  const save = vi.fn().mockResolvedValue("x")
  const reveal = vi.fn().mockResolvedValue("synthetic item")
  state.open.mockResolvedValue({
    save,
    reveal,
    list: async () =>
      save.mock.calls.length ? [{ name: "SAMPLE", id: "x", source }] : [],
    close: state.close,
  })
  mount()
  const input = screen.getByLabelText(/Vault passphrase or recovery code/)
  fireEvent.input(input, { target: { value: "synthetic password" } })
  flush()
  fireEvent.submit(input.closest("form")!)
  await waitFor(() => expect(screen.getByText("Re-enter value")).toBeTruthy())
  fireEvent.click(screen.getByText("Re-enter value"))
  flush()
  const field = screen.getByLabelText(/Secret value/)
  fireEvent.input(field, { target: { value: "synthetic item" } })
  flush()
  fireEvent.submit(field.closest("form")!)
  await waitFor(() => expect(screen.getByText("Saved in vault")).toBeTruthy())
  expect(save).toHaveBeenCalledWith(
    "SAMPLE",
    "synthetic item",
    undefined,
    source
  )
  expect(reveal).toHaveBeenCalledWith("x")
  expect(state.legacy).not.toHaveBeenCalled()
})

it("discards an outstanding reveal across lock and unlock", async () => {
  let finish!: (value: string) => void
  const delayed = new Promise<string>((resolve) => {
    finish = resolve
  })
  const reveal = vi.fn(() => delayed)
  state.open.mockResolvedValue({
    list: async () => [{ name: "Fixture", id: "x" }],
    reveal,
    close: state.close,
  })
  mount()
  const unlock = async () => {
    const field = screen.getByLabelText(/Vault passphrase or recovery code/)
    fireEvent.input(field, { target: { value: "synthetic password" } })
    flush()
    fireEvent.submit(field.closest("form")!)
    await waitFor(() => expect(screen.getByText("Fixture")).toBeTruthy())
  }
  await unlock()
  fireEvent.click(screen.getByText("Reveal"))
  await waitFor(() => expect(reveal).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByText("Lock now"))
  flush()
  finish("stale plaintext")
  await delayed
  await unlock()
  expect(screen.queryByText("stale plaintext")).toBeNull()
})

it("routes a new eligible account to one device-only vault", () => {
  state.allowed = true
  state.configured = false
  mount()
  expect(screen.getByRole("heading", { name: "Vault secrets" })).toBeTruthy()
  expect(screen.getByText(/set up Sovereign Memory first/)).toBeTruthy()
  expect(screen.getByText("Set up your vault in Memory privacy")).toBeTruthy()
  expect(state.legacy).not.toHaveBeenCalled()
})
it("retains setup for accounts outside Sovereign", () => {
  state.allowed = true
  state.enabled = false
  state.configured = false
  mount()
  expect(screen.getByText("Legacy setup")).toBeTruthy()
})

it("creates a private address, reopens it and clears the editor on lock", async () => {
  let raw = ""
  let source = ""
  const save = vi.fn(
    async (_name: string, value: string, _id: unknown, tag: string) => {
      raw = value
      source = tag
      return "address"
    }
  )
  state.open.mockResolvedValue({
    save,
    reveal: async () => raw,
    list: async () => (raw ? [{ id: "address", name: "Home", source }] : []),
    close: state.close,
  })
  mount()
  const input = screen.getByLabelText(/Vault passphrase or recovery code/)
  fireEvent.input(input, { target: { value: "synthetic password" } })
  flush()
  fireEvent.submit(input.closest("form")!)
  fireEvent.click(await screen.findByText("Address"))
  flush()
  fireEvent.input(screen.getByLabelText("Item name"), {
    target: { value: "Home" },
  })
  fireEvent.input(screen.getByLabelText("City"), {
    target: { value: "Portland" },
  })
  flush()
  fireEvent.click(screen.getByText("Save item"))
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(JSON.parse(raw)).toEqual({
    fields: [{ label: "City", value: "Portland" }],
    agents: [],
  })
  fireEvent.click(await screen.findByText(/Manage/))
  await screen.findByDisplayValue("Portland")
  fireEvent.click(screen.getByText("Lock now"))
  flush()
  expect(screen.queryByDisplayValue("Portland")).toBeNull()
})
it("leaves the vault unlocked when a paired client saved an unsupported profile", async () => {
  state.open.mockResolvedValue({
    list: async () => [
      { name: "Future", source: "profile:v1:Address:test", id: "future" },
    ],
    reveal: async () => JSON.stringify({ future: true }),
    close: state.close,
  })
  mount()
  const input = screen.getByLabelText(/Vault passphrase or recovery code/)
  fireEvent.input(input, { target: { value: "synthetic password" } })
  flush()
  fireEvent.submit(input.closest("form")!)
  fireEvent.click(await screen.findByText(/Manage/))
  await screen.findByText("This item cannot be edited on this device.")
  expect(screen.getByText("Delete")).toBeTruthy()
  expect(state.close).not.toHaveBeenCalled()
})
