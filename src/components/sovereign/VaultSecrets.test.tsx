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
  useSecretsKeyring: () => ({
    isSuccess: true,
    data: { legacyPasswordAllowed: state.allowed },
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
