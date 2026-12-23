import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { ProblemDetailError } from "@/types/errors"
import { setTestFlags } from "@/test/featureFlags"
import {
  claimSetupSteps,
  publishSetupSteps,
  setConversationalOnboarding,
} from "./conversationalOnboardingState"
import EncryptionSetupCard from "./EncryptionSetupCard"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
const authState = vi.hoisted(() => ({
  getUid: (() => "u1") as () => string | undefined,
  setUid: ((_uid: string | undefined) => {}) as (
    uid: string | undefined
  ) => void,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = authState.getUid()
      return uid ? { uid } : null
    },
  }),
}))
const walletIdState = vi.hoisted(() => ({
  identities: [] as Array<{
    id: string
    address: string
    publicKey: string
    cryptoType: string
    kind: string
    createdAt: string
  }>,
  isError: false,
  refetch: vi.fn(),
}))
vi.mock("@/hooks/useBittensorSignIn", () => ({
  useBittensorSignInIdentities: () => ({
    identities: () => walletIdState.identities,
    isPending: () => false,
    isError: () => walletIdState.isError,
    refetch: walletIdState.refetch,
  }),
  useInjectedBittensorWallets: () => () => [],
}))

const setup = vi.hoisted(() => ({
  publish: (_steps: Record<string, "completed" | "skipped">) => {},
  steps: {} as Record<string, "completed" | "skipped">,
}))
const patch = vi.hoisted(() => ({
  mutate: vi.fn(async (body: { steps?: Record<string, string> }) => {
    setup.publish({
      ...setup.steps,
      ...(body.steps as Record<string, "completed" | "skipped">),
    })
    return {}
  }),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  usePatchOnboardingProfile: () => patch,
}))

const encState = vi.hoisted(() => ({
  data: undefined as GraphEncryption | undefined,
  isSuccess: true,
  isPending: false,
  isError: false,
  refetch: vi.fn(),
  enableMutate: vi.fn(
    async (_args: { kgID: string; passphrase: string }) => ({})
  ),
  enablePending: false,
  invalidate: vi.fn(),
}))
vi.mock("@/hooks/useMemoryEncryption", () => ({
  useGraphEncryption: () => ({
    get data() {
      return encState.data
    },
    get isSuccess() {
      return encState.isSuccess
    },
    get isPending() {
      return encState.isPending
    },
    get isError() {
      return encState.isError
    },
    refetch: encState.refetch,
  }),
  useEnableGraphEncryption: () => ({
    mutate: encState.enableMutate,
    get isPending() {
      return encState.enablePending
    },
  }),
  useInvalidateGraphEncryption: () => encState.invalidate,
}))

const vaultProps = vi.hoisted(() => ({
  latest: null as null | {
    onSetupStarted?: () => void
    onRecoveryCodeShown?: () => void
    onCreated?: () => void
    onCreatedWithPassphrase?: (pass: string) => void
  },
}))
vi.mock("@/components/modals/Settings/secrets/VaultSetupCard", () => ({
  default: (props: {
    onSetupStarted?: () => void
    onRecoveryCodeShown?: () => void
    onCreated?: () => void
    onCreatedWithPassphrase?: (pass: string) => void
  }) => {
    vaultProps.latest = props
    return (
      <div data-testid="mock-vault-setup">
        <button
          type="button"
          onClick={() => {
            props.onSetupStarted?.()
            props.onRecoveryCodeShown?.()
          }}
        >
          Show recovery kit
        </button>
        <button
          type="button"
          onClick={() => {
            props.onCreatedWithPassphrase?.("my-secret-passphrase-123")
            props.onCreated?.()
          }}
        >
          Finish vault
        </button>
      </div>
    )
  },
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/components/sovereign/SovereignVaultSetupCard", () => ({
  default: (props: {
    onComplete?: (result: null) => void
    onSkip?: () => void
    onHoldChange?: (holding: boolean) => void
  }) => (
    <div data-testid="mock-sovereign-setup">
      <button type="button" onClick={() => props.onHoldChange?.(true)}>
        Show sovereign kit
      </button>
      <button type="button" onClick={() => props.onComplete?.(null)}>
        Finish sovereign
      </button>
      <button type="button" onClick={() => props.onSkip?.()}>
        Skip sovereign
      </button>
    </div>
  ),
}))

function baseEncryption(
  overrides: Partial<GraphEncryption> = {}
): GraphEncryption {
  return {
    kgId: "user_memories_u1",
    enrolled: false,
    tier: "standard",
    subjectTextMode: "plaintext",
    embeddingMode: "plaintext",
    backfillState: "",
    backfillError: "",
    exhaustiveRescoreCap: 10_000,
    memoryCount: 0,
    unencryptedMemories: 0,
    vaultConfigured: false,
    canEnrol: false,
    unifiedEncryptionAvailable: true,
    canEnableEncryption: false,
    enableBlockedReason: "vault_not_configured",
    enrolBlockedReason: "vault_not_configured",
    canManage: true,
    sealedTierAvailable: false,
    lexicalSearchDisabled: false,
    ...overrides,
  }
}

function inSetup(steps: Record<string, "completed" | "skipped"> = {}) {
  setConversationalOnboarding({ uid: "u1", stage: "connect" })
  const owner = claimSetupSteps()
  setup.publish = (next) => {
    setup.steps = next
    publishSetupSteps(owner, { uid: "u1", steps: next })
  }
  setup.publish({ terms: "completed", inbox: "completed", ...steps })
}

describe("EncryptionSetupCard (DITTO-2779)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const [uid, setUid] = createSignal<string | undefined>("u1")
    authState.getUid = uid
    authState.setUid = setUid
    setTestFlags({ inbox_first_setup: true })
    encState.data = baseEncryption()
    encState.isSuccess = true
    encState.isPending = false
    encState.isError = false
    encState.enablePending = false
    walletIdState.identities = []
    walletIdState.isError = false
    walletIdState.refetch.mockReset()
    encState.enableMutate.mockResolvedValue({})
    patch.mutate.mockImplementation(async (body) => {
      setup.publish({
        ...setup.steps,
        ...(body.steps as Record<string, "completed" | "skipped">),
      })
      return {}
    })
  })

  afterEach(() => {
    setConversationalOnboarding(null, { teardown: true })
  })

  it("offers Set up encryption and Skip for now, and skips cleanly", async () => {
    inSetup()
    render(() => <EncryptionSetupCard />)
    expect(screen.getByTestId("encryption-setup-card")).toBeInTheDocument()
    expect(screen.getByTestId("setup-encryption-start")).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("setup-encryption-skip"))
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "skipped" },
      })
    )
    expect(screen.queryByTestId("encryption-setup-card")).toBeNull()
  })

  it("runs VaultSetupCard, holds while recovery kit is visible, then enables encryption and completes step", async () => {
    inSetup()
    render(() => <EncryptionSetupCard />)
    await fireEvent.click(screen.getByTestId("setup-encryption-start"))
    expect(screen.getByTestId("mock-vault-setup")).toBeInTheDocument()

    // While the recovery kit is shown, even if onboarding ends elsewhere,
    // the card stays mounted so the one-time recovery kit is never discarded.
    await fireEvent.click(
      screen.getByRole("button", { name: "Show recovery kit" })
    )
    setConversationalOnboarding(null, { teardown: true })
    expect(screen.getByTestId("encryption-setup-card")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Finish vault" }))
    await waitFor(() =>
      expect(encState.enableMutate).toHaveBeenCalledExactlyOnceWith({
        kgID: "user_memories_u1",
        passphrase: "my-secret-passphrase-123",
      })
    )
    expect(encState.invalidate).toHaveBeenCalledWith("user_memories_u1")
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "completed" },
      })
    )
  })

  it("auto-settles as completed when memories are already encrypted", async () => {
    encState.data = baseEncryption({
      enrolled: true,
      tier: "standard",
      subjectTextMode: "encrypted",
      embeddingMode: "encrypted",
      backfillState: "done",
      unencryptedMemories: 0,
    })
    inSetup()
    render(() => <EncryptionSetupCard />)
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "completed" },
      })
    )
  })

  it("auto-settles as skipped when unified encryption is unavailable", async () => {
    encState.data = baseEncryption({
      unifiedEncryptionAvailable: false,
      canEnableEncryption: false,
      enableBlockedReason: undefined,
    })
    inSetup()
    render(() => <EncryptionSetupCard />)
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "skipped" },
      })
    )
  })

  it("lets the user skip when the encryption status check errors", async () => {
    const [, setTick] = createSignal(0)
    encState.data = undefined
    encState.isSuccess = false
    encState.isError = true
    inSetup()
    render(() => <EncryptionSetupCard />)
    setTick(1)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't check encryption status."
    )
    expect(screen.queryByTestId("setup-encryption-start")).toBeNull()
    await fireEvent.click(screen.getByTestId("setup-encryption-skip"))
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "skipped" },
      })
    )
  })

  it("shows contract-mapped feedback and preserves the entered passphrase when enabling encryption fails, then succeeds on retry", async () => {
    encState.data = baseEncryption({
      vaultConfigured: true,
      canEnableEncryption: true,
      enableBlockedReason: undefined,
    })
    encState.enableMutate.mockRejectedValueOnce(
      new ProblemDetailError({
        type: "about:blank",
        status: 400,
        code: "bad_passphrase",
        title: "Bad passphrase",
        detail: "passphrase mismatch",
      })
    )
    inSetup()
    render(() => <EncryptionSetupCard />)
    await fireEvent.click(screen.getByTestId("setup-encryption-start"))
    const input = screen.getByPlaceholderText(
      "Enter your passphrase"
    ) as HTMLInputElement
    await fireEvent.input(input, { target: { value: "my-secret-passphrase" } })
    await fireEvent.click(
      screen.getByRole("button", { name: "Encrypt my memories" })
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("setup-encryption-enable-error")
      ).toHaveTextContent("That isn't your passphrase. Check it and try again.")
    )
    expect(input.value).toBe("my-secret-passphrase")

    // Retrying with the preserved passphrase succeeds, invalidates encryption
    // status, and records completed.
    encState.enableMutate.mockResolvedValueOnce({})
    await fireEvent.click(
      screen.getByRole("button", { name: "Encrypt my memories" })
    )
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "completed" },
      })
    )
    expect(encState.invalidate).toHaveBeenCalledWith("user_memories_u1")
  })

  it("hides raw non-problem error messages and keeps the vault-created passphrase pre-filled for retry", async () => {
    encState.enableMutate.mockRejectedValueOnce(
      new Error("HTTP 500: internal sql connection detail")
    )
    inSetup()
    render(() => <EncryptionSetupCard />)
    await fireEvent.click(screen.getByTestId("setup-encryption-start"))
    await fireEvent.click(screen.getByRole("button", { name: "Finish vault" }))
    await waitFor(() =>
      expect(
        screen.getByTestId("setup-encryption-enable-error")
      ).toHaveTextContent(
        "Ditto couldn't change this Memory's encryption. Try again in a moment."
      )
    )
    expect(
      screen.getByTestId("setup-encryption-enable-error")
    ).not.toHaveTextContent("internal sql connection detail")
    const input = screen.getByPlaceholderText(
      "Enter your passphrase"
    ) as HTMLInputElement
    expect(input.value).toBe("my-secret-passphrase-123")
  })

  it("serializes a manual skip after an in-flight auto-settle so the explicit skip wins", async () => {
    let resolveAuto!: () => void
    patch.mutate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAuto = () => resolve({})
        })
    )
    encState.data = baseEncryption({
      enrolled: true,
      tier: "standard",
      subjectTextMode: "encrypted",
      embeddingMode: "encrypted",
      backfillState: "done",
      unencryptedMemories: 0,
    })
    inSetup()
    render(() => <EncryptionSetupCard />)
    await waitFor(() =>
      expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
        steps: { encryption: "completed" },
      })
    )
    // User clicks Skip while the auto-settle write is still in flight.
    await fireEvent.click(screen.getByTestId("setup-encryption-skip"))
    expect(patch.mutate).toHaveBeenCalledTimes(1)

    resolveAuto()
    await waitFor(() => expect(patch.mutate).toHaveBeenCalledTimes(2))
    expect(patch.mutate.mock.calls.map(([body]) => body)).toEqual([
      { steps: { encryption: "completed" } },
      { steps: { encryption: "skipped" } },
    ])
    expect(setup.steps.encryption).toBe("skipped")
  })

  it("deduplicates rapid double-clicks on Skip while a write is in flight", async () => {
    let release!: () => void
    patch.mutate.mockImplementationOnce(
      (body) =>
        new Promise((resolve) => {
          release = () => {
            setup.publish({
              ...setup.steps,
              ...(body.steps as Record<string, "completed" | "skipped">),
            })
            resolve({})
          }
        })
    )
    inSetup()
    render(() => <EncryptionSetupCard />)
    const skip = screen.getByTestId("setup-encryption-skip")
    await fireEvent.click(skip)
    await fireEvent.click(skip)
    expect(patch.mutate).toHaveBeenCalledOnce()
    release()
    await waitFor(() =>
      expect(screen.queryByTestId("encryption-setup-card")).toBeNull()
    )
  })

  it("shows visible feedback instead of silently returning when enable prerequisites are missing", async () => {
    encState.data = baseEncryption({
      vaultConfigured: true,
      canEnableEncryption: true,
      enableBlockedReason: undefined,
    })
    inSetup()
    render(() => <EncryptionSetupCard />)
    await fireEvent.click(screen.getByTestId("setup-encryption-start"))
    const form = screen
      .getByPlaceholderText("Enter your passphrase")
      .closest("form")!
    await fireEvent.submit(form)
    expect(encState.enableMutate).not.toHaveBeenCalled()
    expect(
      screen.getByTestId("setup-encryption-enable-error")
    ).toHaveTextContent(
      "Couldn't enable memory encryption right now. Please try again."
    )
  })

  it("shows a retry alert when checking linked TAO wallets fails", async () => {
    walletIdState.isError = true
    inSetup()
    render(() => <EncryptionSetupCard />)
    await fireEvent.click(screen.getByTestId("setup-encryption-start"))
    const alert = screen.getByTestId("setup-encryption-wallet-load-error")
    expect(alert.textContent).toContain(
      "Couldn't check your linked TAO wallets."
    )
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(walletIdState.refetch).toHaveBeenCalledOnce()
  })

  describe("with sovereign_memory on (DITTO-3566)", () => {
    beforeEach(() => {
      setTestFlags({ inbox_first_setup: true, sovereign_memory: true })
    })

    it("offers Sovereign Memory instead of Standard setup and skips cleanly", async () => {
      inSetup()
      render(() => <EncryptionSetupCard />)
      expect(screen.getByTestId("mock-sovereign-setup")).toBeInTheDocument()
      expect(screen.queryByTestId("setup-encryption-start")).toBeNull()
      await fireEvent.click(
        screen.getByRole("button", { name: "Skip sovereign" })
      )
      await waitFor(() =>
        expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
          steps: { encryption: "skipped" },
        })
      )
      expect(encState.enableMutate).not.toHaveBeenCalled()
    })

    it("holds while the sovereign recovery kit is visible, then completes", async () => {
      inSetup()
      render(() => <EncryptionSetupCard />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Show sovereign kit" })
      )
      setConversationalOnboarding(null, { teardown: true })
      expect(screen.getByTestId("encryption-setup-card")).toBeInTheDocument()
      await fireEvent.click(
        screen.getByRole("button", { name: "Finish sovereign" })
      )
      await waitFor(() =>
        expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
          steps: { encryption: "completed" },
        })
      )
    })

    it("does not auto-skip when Standard Protection cannot start", async () => {
      encState.data = baseEncryption({
        unifiedEncryptionAvailable: false,
        canEnableEncryption: false,
        enableBlockedReason: undefined,
      })
      inSetup()
      render(() => <EncryptionSetupCard />)
      flush()
      expect(screen.getByTestId("mock-sovereign-setup")).toBeInTheDocument()
      expect(patch.mutate).not.toHaveBeenCalled()
      // Control: the same account with the flag off is auto-skipped by the
      // same effect, so the assertion above is not vacuous.
      setTestFlags({ inbox_first_setup: true })
      await waitFor(() =>
        expect(patch.mutate).toHaveBeenCalledExactlyOnceWith({
          steps: { encryption: "skipped" },
        })
      )
    })
  })
})
