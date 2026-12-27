import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import SecretsTabContent from "./SecretsTabContent"
import {
  secretFormRequest,
  setSecretFormRequest,
} from "@/lib/secretFormRequest"
import {
  clearSettingsAppRequest,
  pendingSettingsApp,
} from "@/lib/settingsAppRequest"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  checkVault: vi.fn(),
  deleteSecret: vi.fn(),
  destroyVault: vi.fn(),
  putSecret: vi.fn(),
  reissueRecoveryKit: vi.fn(),
  setupVault: vi.fn(),
  track: vi.fn(),
  keyringConfigured: undefined as (() => boolean) | undefined,
  state: {
    configured: true,
    unattendedAvailable: true,
    hasPassphrase: true as boolean | undefined,
    wallet: undefined as
      | {
          mode: "wallet_challenge" | "ed25519_hkdf"
          address: string
          publicKey: string
          cryptoType: "sr25519" | "ed25519"
        }
      | undefined,
    secrets: [] as Array<Record<string, unknown>>,
    logins: [] as Array<Record<string, unknown>>,
  },
}))

vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentProjects: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: [],
  }),
}))
vi.mock("@/components/shell/AppIcons", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    KeyRound: Icon,
    RefreshCw: Icon,
    Trash2: Icon,
    Pencil: Icon,
    Lock: Icon,
    ShieldCheck: Icon,
    Type: Icon,
    Plus: Icon,
    ChevronRight: Icon,
  }
})
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/api/vaultDestruction", () => ({
  vaultHasEncryptedMemories: mocks.checkVault,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "vault-owner" }) }),
}))

const idleMutation = (fn: ReturnType<typeof vi.fn>) => ({
  mutate: fn,
  isPending: false,
})

// The add-secret dialog reads the discord flag; these tests have no query
// client, and none of them is about the Discord bot type.
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))
vi.mock("@/lib/bittensorVault", async () => {
  const actual = await vi.importActual<typeof import("@/lib/bittensorVault")>(
    "@/lib/bittensorVault"
  )
  return {
    ...actual,
    connectMatchingBrowserWallet: vi.fn().mockResolvedValue({
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      name: "Crucible",
      source: "crucible-wallet",
      cryptoType: "sr25519",
    }),
    signVaultUnlockWithBrowserWallet: vi.fn().mockResolvedValue({
      challengeId: "ch-wallet-secrets-1",
      signature: `0x${"aa".repeat(64)}`,
    }),
  }
})
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsKeyring: () => ({
    get data() {
      return {
        configured: mocks.keyringConfigured?.() ?? mocks.state.configured,
        unattendedAvailable: mocks.state.unattendedAvailable,
        hasPassphrase: mocks.state.hasPassphrase,
        wallet: mocks.state.wallet,
      }
    },
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
  useSecretsList: () => ({
    data: { secrets: mocks.state.secrets },
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
  useSecretGrants: () => ({
    data: { grants: [] },
    isPending: false,
    isSuccess: true,
  }),
  useSecretsAccessLog: () => ({
    data: { entries: [] },
    isPending: false,
    isSuccess: true,
  }),
  useBrowserLogins: () => ({
    get data() {
      return { logins: mocks.state.logins }
    },
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
  useSecretsVocabulary: () => ({
    data: {
      surfaces: ["chat", "code_mode"],
      tiers: ["standard", "sealed"],
      accessModes: ["ask", "session", "always"],
    },
    isPending: false,
    isSuccess: true,
  }),
  useDeleteSecret: () => idleMutation(mocks.deleteSecret),
  useDestroyVault: () => idleMutation(mocks.destroyVault),
  useSetupVault: () => idleMutation(mocks.setupVault),
  useRotatePassphrase: () => idleMutation(vi.fn()),
  useRecoverPassphrase: () => idleMutation(vi.fn()),
  useReissueRecoveryKit: () => idleMutation(mocks.reissueRecoveryKit),
  usePutSecret: () => idleMutation(mocks.putSecret),
  usePatchSecret: () => idleMutation(vi.fn()),
  useUnlockSecrets: () => idleMutation(vi.fn()),
  useRevokeGrant: () => idleMutation(vi.fn()),
  usePutBrowserLogin: () => idleMutation(vi.fn()),
  useBindAutomationSecrets: () => idleMutation(vi.fn()),
}))

const secret = (over: Record<string, unknown> = {}) => ({
  scope: "",
  name: "STRIPE_KEY",
  description: "",
  valueHint: "sk_l…9f2c",
  tier: "standard",
  kind: "opaque",
  accessMode: "ask",
  allowedHosts: [],
  allowedSurfaces: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
  ...over,
})

const login = (over: Record<string, unknown> = {}) => ({
  name: "GITHUB_COM_LOGIN",
  scope: "",
  usernameHint: "oc***@example.test",
  accessMode: "ask",
  tier: "standard",
  domains: ["github.com", "www.github.com"],
  hasTotp: false,
  ...over,
})

const showOthers = () => {
  fireEvent.click(
    screen.getByRole("button", { name: /^Show \d+ saved secret/ })
  )
  flush()
}

const openAdvanced = () => {
  fireEvent.click(screen.getByRole("button", { name: /^Advanced/ }))
  flush()
}

describe("SecretsTabContent", () => {
  it("opens a blank secure form for the current owner's chat request", () => {
    setSecretFormRequest({ userId: "vault-owner" })
    render(() => <SecretsTabContent />)
    flush()
    expect(screen.getByLabelText("Value")).toHaveValue("")
    expect(screen.getByLabelText("Vault passphrase")).toHaveValue("")
    expect(secretFormRequest()).toBeUndefined()
  })

  it("goes back to the setup that asked for the form when it closes", () => {
    clearSettingsAppRequest()
    setSecretFormRequest({
      userId: "vault-owner",
      provider: "discord",
      returnTo: { appId: "discord", section: "own-bot" },
    })
    render(() => <SecretsTabContent />)
    flush()
    expect(pendingSettingsApp()).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(pendingSettingsApp()).toEqual({
      appId: "discord",
      section: "own-bot",
    })
    clearSettingsAppRequest()
  })

  it("discards another account's chat form request", () => {
    setSecretFormRequest({ userId: "other-owner" })
    render(() => <SecretsTabContent />)
    flush()
    expect(screen.queryByLabelText("Value")).toBeNull()
    expect(secretFormRequest()).toBeUndefined()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.setupVault
      .mockReset()
      .mockResolvedValue({ recoveryCode: `ditto_rec_${"a".repeat(64)}` })
    mocks.deleteSecret.mockReset().mockResolvedValue(undefined)
    mocks.destroyVault.mockReset().mockResolvedValue(undefined)
    mocks.reissueRecoveryKit.mockReset().mockResolvedValue({
      recoveryCode: `ditto_rec_${"b".repeat(64)}`,
      issuedAt: "2026-11-26T00:00:00Z",
    })
    mocks.checkVault.mockResolvedValue({ ok: false })
    mocks.state.configured = true
    mocks.state.unattendedAvailable = true
    mocks.state.secrets = []
    mocks.state.logins = []
    mocks.keyringConfigured = undefined
  })

  it("shows setup instead of an empty list when there is no vault", () => {
    // A user with no vault cannot be shown a list, an unlock, or a rotate
    // button, because none of them mean anything yet.
    mocks.state.configured = false
    render(() => <SecretsTabContent />)
    expect(screen.queryByText("Create your vault")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Set up Secrets" }))
    flush()
    expect(screen.getByText("Create your vault")).toBeInTheDocument()
    expect(screen.queryByText("Active unlocks")).not.toBeInTheDocument()
  })

  it("retains the one-time kit when vault setup refreshes the configured query", async () => {
    const [configured, setConfigured] = createSignal(false)
    mocks.keyringConfigured = configured
    mocks.setupVault.mockImplementation(async () => {
      // The real mutation invalidates/refetches before its promise resolves.
      setConfigured(true)
      flush()
      return { recoveryCode: `ditto_rec_${"a".repeat(64)}` }
    })
    render(() => <SecretsTabContent />)
    fireEvent.click(screen.getByRole("button", { name: "Set up Secrets" }))
    flush()
    fireEvent.input(screen.getByLabelText("Choose a passphrase"), {
      target: { value: "Synthetic handoff passphrase" },
    })
    flush()
    fireEvent.input(screen.getByLabelText("Confirm passphrase"), {
      target: { value: "Synthetic handoff passphrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Create vault" }))
    flush()
    await screen.findByText("Save your recovery kit")
    expect(screen.getByTestId("secrets-recovery-code").textContent).toBe(
      `ditto_rec_${"a".repeat(64)}`
    )
    expect(screen.queryByText("Active unlocks")).not.toBeInTheDocument()
    const next = screen.getByRole("button", { name: "Continue" })
    expect(next).toBeDisabled()
    fireEvent.click(screen.getByTestId("secrets-recovery-ack"))
    flush()
    fireEvent.click(screen.getByTestId("secrets-recovery-loss-ack"))
    flush()
    fireEvent.click(next)
    flush()
    await waitFor(() =>
      expect(
        screen.queryByText("Save your recovery kit")
      ).not.toBeInTheDocument()
    )
  })

  it("never renders a secret's value, only its hint", () => {
    mocks.state.secrets = [secret()]
    render(() => <SecretsTabContent />)
    showOthers()
    expect(screen.getByText("STRIPE_KEY")).toBeInTheDocument()
    expect(screen.getByText(/sk_l…9f2c/)).toBeInTheDocument()
  })

  it("keeps browser logins out of the opaque secrets list", () => {
    // They have their own section; an Edit here would offer policy changes the
    // backend refuses for a login.
    mocks.state.secrets = [
      secret(),
      secret({ name: "GITHUB_LOGIN", kind: "browser_login" }),
    ]
    render(() => <SecretsTabContent />)
    showOthers()
    const rows = screen.getAllByText(/STRIPE_KEY|GITHUB_LOGIN/)
    expect(rows.some((el) => el.textContent === "STRIPE_KEY")).toBe(true)
    // GITHUB_LOGIN appears only in the logins section, which is empty here.
    expect(screen.queryByLabelText("Edit access for GITHUB_LOGIN")).toBeNull()
  })

  it("says the vault is sealed when unattended access is unavailable", () => {
    // The distinction matters: a sealed vault silently cannot run at 3am, and
    // the user needs to know that before they schedule something.
    mocks.state.unattendedAvailable = false
    mocks.state.secrets = [secret({ tier: "sealed" })]
    render(() => <SecretsTabContent />)
    expect(screen.getByText(/Your vault is sealed/)).toBeInTheDocument()
  })

  it("asks for the passphrase before deleting a secret", async () => {
    // Deletion is irreversible: the ciphertext is gone. The backend gates it on
    // the passphrase, and the UI must not imply otherwise.
    mocks.state.secrets = [secret()]
    render(() => <SecretsTabContent />)
    showOthers()
    fireEvent.click(screen.getByLabelText("Delete STRIPE_KEY"))
    flush()
    await waitFor(() =>
      expect(screen.getByText("Delete this secret?")).toBeInTheDocument()
    )
    expect(mocks.deleteSecret).not.toHaveBeenCalled()
  })

  it("keeps the delete target stable when its query-backed row becomes unavailable", async () => {
    let unavailable = false
    mocks.state.secrets = [
      new Proxy(secret(), {
        get(target, key, receiver) {
          if (unavailable && (key === "name" || key === "scope"))
            throw new Error("row suspended during refresh")
          return Reflect.get(target, key, receiver)
        },
      }),
    ]
    render(() => <SecretsTabContent />)
    showOthers()
    fireEvent.click(screen.getByLabelText("Delete STRIPE_KEY"))
    flush()
    await screen.findByText("Delete this secret?")
    unavailable = true
    fireEvent.input(screen.getByLabelText("Secrets passphrase"), {
      target: { value: "synthetic-passphrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }))
    flush()
    expect(mocks.deleteSecret).toHaveBeenCalledWith({
      name: "STRIPE_KEY",
      scope: "",
      passphrase: "synthetic-passphrase",
    })
  })

  it("confirms before opening the destroy-vault passphrase prompt", async () => {
    render(() => <SecretsTabContent />)
    openAdvanced()
    fireEvent.click(screen.getByRole("button", { name: "Destroy" }))
    flush()
    await screen.findByText("Destroy the vault?")
    const dialog = screen.getByTestId("vault-destruction-dialog")
    fireEvent.click(
      await within(dialog).findByRole("button", {
        name: "Destroy",
      })
    )
    flush()
    await screen.findByText("Destroy your vault?")
    // The passphrase prompt only opens after the confirmation is accepted.
    expect(mocks.destroyVault).not.toHaveBeenCalled()
  })

  it("blocks destruction before asking for a passphrase when memories need the vault", async () => {
    mocks.checkVault.mockResolvedValue({ ok: true })
    render(() => <SecretsTabContent />)
    openAdvanced()
    fireEvent.click(screen.getByRole("button", { name: "Destroy" }))
    flush()
    await screen.findByText("You can't destroy this vault")
    expect(screen.queryByText("Destroy your vault?")).toBeNull()
    expect(mocks.destroyVault).not.toHaveBeenCalled()
    fireEvent.click(
      within(screen.getByTestId("vault-destruction-dialog")).getByRole(
        "button",
        { name: "Change passphrase" }
      )
    )
    flush()
    await screen.findByText("Change your passphrase")
  })

  it.each(["vault_has_encrypted_graphs", "vault_has_retained_traffic"])(
    "explains a %s server refusal after a clear preflight",
    async (code) => {
      mocks.destroyVault.mockRejectedValueOnce(
        new DittoBackendError({
          status: 409,
          code,
          message: "private server detail",
        })
      )
      render(() => <SecretsTabContent />)
      openAdvanced()
      fireEvent.click(screen.getByRole("button", { name: "Destroy" }))
      flush()
      const dialog = await screen.findByTestId("vault-destruction-dialog")
      fireEvent.click(
        await within(dialog).findByRole("button", {
          name: "Destroy",
        })
      )
      flush()
      fireEvent.input(await screen.findByLabelText("Secrets passphrase"), {
        target: { value: "synthetic passphrase" },
      })
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Destroy everything" })
      )
      flush()
      await screen.findByText("You can't destroy this vault")
      await waitFor(() =>
        expect(screen.queryByLabelText("Secrets passphrase")).toBeNull()
      )
      expect(screen.queryByText("private server detail")).toBeNull()
      expect(
        within(screen.getByTestId("vault-destruction-dialog")).queryByRole(
          "button",
          { name: "Destroy" }
        )
      ).toBeNull()
      expect(mocks.destroyVault).toHaveBeenCalledOnce()
    }
  )

  it("offers a discrete Replace recovery kit action in the Vault section", async () => {
    mocks.state.hasPassphrase = true
    mocks.state.wallet = undefined
    render(() => <SecretsTabContent />)
    openAdvanced()
    fireEvent.click(screen.getByRole("button", { name: "Replace" }))
    flush()
    const dialog = await screen.findByTestId("replace-recovery-kit-dialog")
    fireEvent.input(within(dialog).getByLabelText("Vault passphrase"), {
      target: { value: "synthetic vault passphrase" },
    })
    flush()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Replace recovery kit" })
    )
    flush()
    expect(mocks.reissueRecoveryKit).toHaveBeenCalledExactlyOnceWith(
      "synthetic vault passphrase"
    )
    await within(dialog).findByText("Save your new recovery kit")
    expect(
      within(dialog).getByTestId("reissued-recovery-code").textContent
    ).toBe(`ditto_rec_${"b".repeat(64)}`)
  })

  it("supports managing a wallet-only vault via wallet proof for delete, destroy, recovery-kit reissue, and passphrase setup", async () => {
    mocks.state.hasPassphrase = false
    mocks.state.wallet = {
      mode: "wallet_challenge",
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      publicKey: `0x${"11".repeat(32)}`,
      cryptoType: "sr25519",
    }
    mocks.state.secrets = [secret()]
    mocks.checkVault.mockResolvedValue({ ok: false })
    mocks.putSecret
      .mockReset()
      .mockResolvedValue(secret({ name: "TAO_API_KEY" }))
    mocks.deleteSecret.mockResolvedValue({ status: "deleted" })
    mocks.destroyVault.mockResolvedValue({ status: "destroyed" })
    render(() => <SecretsTabContent />)

    // 0. Website logins hides "Add a login" on a wallet-only vault and links to setting a passphrase,
    // and Rename is hidden. Add a secret validates before invoking wallet signing, then sends { walletProof, ... }.
    expect(screen.queryByRole("button", { name: "Add a login" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Set a passphrase" })
    ).toBeTruthy()
    showOthers()
    expect(screen.queryByLabelText("Rename STRIPE_KEY")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Add a secret" }))
    flush()
    // Clicking sign before filling Name/Value shows validation without invoking wallet sign.
    fireEvent.click(await screen.findByTestId("secret-form-wallet-sign"))
    flush()
    expect(screen.getByTestId("secret-save-error").textContent).toContain(
      "Give the secret a name"
    )
    expect(mocks.putSecret).not.toHaveBeenCalled()
    fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "TAO_API_KEY" },
    })
    fireEvent.input(screen.getByLabelText("Value"), {
      target: { value: "tao_secret_value_123" },
    })
    flush()
    fireEvent.click(screen.getByTestId("secret-form-wallet-sign"))
    await waitFor(() =>
      expect(mocks.putSecret).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "TAO_API_KEY",
          value: "tao_secret_value_123",
          walletProof: {
            challengeId: "ch-wallet-secrets-1",
            signature: `0x${"aa".repeat(64)}`,
          },
        })
      )
    )
    await waitFor(() => expect(screen.queryByLabelText("Value")).toBeNull())

    // 1. Wallet-only vaults relabel Change passphrase -> Set a passphrase with your recovery kit.
    openAdvanced()
    expect(
      screen.getByText("Set a passphrase with your recovery kit")
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Set passphrase" })).toBeTruthy()

    // 2. Replace recovery kit uses WalletUnlockPrompt and sends { walletProof }.
    fireEvent.click(screen.getByRole("button", { name: "Replace" }))
    flush()
    const kitDialog = await screen.findByTestId("replace-recovery-kit-dialog")
    fireEvent.click(within(kitDialog).getByTestId("replace-kit-wallet-sign"))
    await waitFor(() =>
      expect(mocks.reissueRecoveryKit).toHaveBeenCalledWith({
        walletProof: {
          challengeId: "ch-wallet-secrets-1",
          signature: `0x${"aa".repeat(64)}`,
        },
      })
    )
    fireEvent.click(within(kitDialog).getByTestId("reissued-recovery-ack"))
    flush()
    fireEvent.click(within(kitDialog).getByRole("button", { name: "Done" }))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("replace-recovery-kit-dialog")).toBeNull()
    )

    // 3. Delete secret uses WalletUnlockPrompt and sends { name, scope, walletProof }.
    fireEvent.click(screen.getByLabelText("Delete STRIPE_KEY"))
    flush()
    fireEvent.click(await screen.findByTestId("passphrase-dialog-wallet-sign"))
    await waitFor(() =>
      expect(mocks.deleteSecret).toHaveBeenCalledWith({
        name: "STRIPE_KEY",
        scope: "",
        walletProof: {
          challengeId: "ch-wallet-secrets-1",
          signature: `0x${"aa".repeat(64)}`,
        },
      })
    )
    await waitFor(() =>
      expect(screen.queryByText("Delete this secret?")).toBeNull()
    )

    // 4. Destroy vault uses WalletUnlockPrompt and sends { walletProof }.
    fireEvent.click(screen.getByRole("button", { name: "Destroy" }))
    flush()
    const confirmDialog = await screen.findByTestId("vault-destruction-dialog")
    fireEvent.click(
      await within(confirmDialog).findByRole("button", { name: "Destroy" })
    )
    flush()
    fireEvent.click(await screen.findByTestId("passphrase-dialog-wallet-sign"))
    await waitFor(() =>
      expect(mocks.destroyVault).toHaveBeenCalledWith({
        walletProof: {
          challengeId: "ch-wallet-secrets-1",
          signature: `0x${"aa".repeat(64)}`,
        },
      })
    )

    // Restore defaults for any subsequent test.
    mocks.state.hasPassphrase = true
    mocks.state.wallet = undefined
    mocks.state.secrets = []
  })

  it("leads with website logins and an Add a login action", () => {
    render(() => <SecretsTabContent />)
    const headings = screen.getAllByRole("heading").map((h) => h.textContent)
    expect(headings.indexOf("Website logins")).toBeLessThan(
      headings.indexOf("Other secrets")
    )
    expect(screen.getByText("No logins yet")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Add a login" })
    ).toBeInTheDocument()
  })

  it("keeps unlocks, activity and vault actions behind Advanced", () => {
    render(() => <SecretsTabContent />)
    expect(screen.queryByText("Active unlocks")).toBeNull()
    expect(screen.queryByRole("button", { name: "Destroy" })).toBeNull()
    const toggle = screen.getByRole("button", { name: /^Advanced/ })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    openAdvanced()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Destroy" })).toBeInTheDocument()
  })

  it("lists a saved login by site and never shows a password", () => {
    mocks.state.logins = [login({ description: "Work", hasTotp: true })]
    render(() => <SecretsTabContent />)
    const list = screen.getByTestId("browser-logins")
    expect(within(list).getByText("github.com")).toBeInTheDocument()
    expect(within(list).getByText(/oc\*\*\*@example\.test/)).toBeInTheDocument()
    expect(within(list).getByText(/Work/)).toBeInTheDocument()
    expect(within(list).getByText("2FA")).toBeInTheDocument()
  })

  it("asks for the passphrase, then removes a login by its vault name", async () => {
    mocks.state.logins = [login()]
    render(() => <SecretsTabContent />)
    fireEvent.click(screen.getByLabelText("Remove login for github.com"))
    flush()
    await screen.findByText("Remove this login?")
    expect(mocks.deleteSecret).not.toHaveBeenCalled()
    fireEvent.input(screen.getByLabelText("Secrets passphrase"), {
      target: { value: "synthetic-passphrase" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Remove$/ }))
    flush()
    expect(mocks.deleteSecret).toHaveBeenCalledWith({
      name: "GITHUB_COM_LOGIN",
      scope: "",
      passphrase: "synthetic-passphrase",
    })
  })

  it("folds other secrets behind a count until asked", () => {
    mocks.state.secrets = [secret(), secret({ name: "OPENAI_KEY" })]
    render(() => <SecretsTabContent />)
    expect(screen.queryByText("STRIPE_KEY")).toBeNull()
    showOthers()
    expect(screen.getByText("STRIPE_KEY")).toBeInTheDocument()
    expect(screen.getByText("OPENAI_KEY")).toBeInTheDocument()
  })
})
