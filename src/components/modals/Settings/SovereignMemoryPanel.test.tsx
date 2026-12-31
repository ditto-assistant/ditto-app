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
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fromB64, randomBytes, toB64 } from "@/lib/sovereign/bytes"
import {
  generateRecoveryCode,
  generateSigningKey,
} from "@/lib/sovereign/crypto"
import {
  buildRosterEntry,
  deviceIdFromBytes,
  verifyRoster,
} from "@/lib/sovereign/dse1"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import {
  enrollSovereignVault,
  pushMemories,
  restoreFromRecovery,
} from "@/lib/sovereign/vault"
import { createSignal, flush } from "solid-js"
import { setTestFeaturesAnswer, setTestFlags } from "@/test/featureFlags"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import SovereignMemoryPanel, {
  SovereignMemorySection,
} from "./SovereignMemoryPanel"
import { useLocalSovereignDevice } from "@/hooks/useSovereignMemory"
import { queryData } from "@/lib/queryData"

const uid = "panel-user"
const [activeUid, setActiveUid] = createSignal(uid)
const relayRef = vi.hoisted(() => ({
  current: null as null | ReturnType<
    typeof import("@/test/sovereignRelay").createMemoryRelay
  >,
}))
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("@/lib/fetchDittoAPI", async () => {
  const { routeSovereignRequest: route } = await import("@/test/sovereignRelay")
  return {
    fetchDittoAPIOrThrow: (
      url: string,
      schema: { parse: (v: unknown) => unknown },
      options?: { method?: string; body?: unknown }
    ) => route(relayRef.current!.transport, url, schema, options),
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: activeUid() }),
  }),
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
vi.mock("@/lib/toast", () => ({ toast: toastMock }))
// A PRF-capable authenticator (jsdom has no WebAuthn).
vi.mock("@/lib/sovereign/passkey", async () => {
  const bytes = await import("@/lib/sovereign/bytes")
  return {
    passkeyVaultAvailable: () => true,
    setupVaultPasskey: async () => ({
      credentialId: bytes.toB64(bytes.randomBytes(16)),
      salt: bytes.randomBytes(32),
      rpId: "localhost",
      prfOutput: bytes.randomBytes(32),
    }),
  }
})
// The kit's QR/PDF rendering has its own tests; show the code it was given.
vi.mock("@/components/modals/Settings/secrets/RecoveryKit", () => ({
  default: (props: { code: string }) => (
    <p data-testid="mock-recovery-kit">{props.code}</p>
  ),
}))

/** Never "end-to-end" or "E2E" in anything a customer can read. */
const FORBIDDEN_COPY = /end[\s-]*to[\s-]*end|\bE2EE?\b/i

function mount(ui: () => import("@solidjs/web").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
}

beforeEach(() => {
  setActiveUid(uid)
  setTestFeaturesAnswer("current")
  relayRef.current = createMemoryRelay(uid)
  setTestFlags({ sovereign_memory: true })
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

afterEach(async () => {
  cleanup()
  await createBrowserDeviceStore().wipe(uid)
  localStorage.clear()
})

/** Enroll this browser through the same engine the setup card uses. */
async function enrollThisBrowser() {
  const code = generateRecoveryCode()
  const result = await enrollSovereignVault({
    uid,
    transport: relayRef.current!.transport,
    store: createBrowserDeviceStore(),
    platform: "web",
    kgId: `user_memories_${uid}`,
    recoveryCode: code,
    passkey: {
      credentialId: toB64(randomBytes(16)),
      salt: randomBytes(32),
      rpId: "localhost",
      prfOutput: randomBytes(32),
    },
  })
  return { code, deviceId: result.deviceId }
}

describe("SovereignMemorySection", () => {
  it.each(["waiting", "unreadable"] as const)(
    "ignores a cached grant while flags are %s",
    async (answer) => {
      const status = vi.spyOn(relayRef.current!.transport, "status")
      setTestFeaturesAnswer(answer)
      flush()
      mount(() => <SovereignMemorySection />)
      expect(screen.queryByTestId("sovereign-memory-panel")).toBeNull()
      expect(status).not.toHaveBeenCalled()
      setTestFeaturesAnswer("current")
      await screen.findByTestId("sovereign-setup-start")
      expect(status).toHaveBeenCalledOnce()
    }
  )

  it("hides the heading and retry alert when status rejects the new account", async () => {
    const status = vi.spyOn(relayRef.current!.transport, "status")
    mount(() => <SovereignMemorySection />)
    await screen.findByTestId("sovereign-setup-start")
    setTestFeaturesAnswer("waiting")
    flush()
    expect(screen.getByTestId("sovereign-setup-start")).toBeVisible()
    status.mockRejectedValue(new Error("Access denied"))
    setActiveUid("outside-rollout")
    flush()
    expect(screen.queryByTestId("sovereign-memory-panel")).toBeNull()
    expect(status).toHaveBeenCalledOnce()
    setTestFeaturesAnswer("current")
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.queryByTestId("sovereign-memory-panel")).toBeNull()
    )
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByText("Try again")).toBeNull()
  })

  it("renders nothing while the sovereign_memory flag is off", () => {
    setTestFlags({})
    mount(() => <SovereignMemorySection />)
    expect(screen.queryByTestId("sovereign-memory-panel")).toBeNull()
  })
})

describe("SovereignMemoryPanel on Standard Protection", () => {
  it("shows the tier, the data flow contract and the opt-in", async () => {
    mount(() => <SovereignMemoryPanel />)
    expect(await screen.findByTestId("sovereign-tier")).toHaveTextContent(
      "Standard Protection"
    )
    expect(screen.getByTestId("sovereign-flow-credentials")).toHaveTextContent(
      "Ditto keeps a recovery copy"
    )
    expect(screen.getByTestId("sovereign-flow-storage")).toBeInTheDocument()
    expect(screen.getByTestId("sovereign-flow-inference")).toBeInTheDocument()
    expect(screen.getByTestId("sovereign-setup-start")).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)
  })
})

describe("SovereignMemoryPanel confirmations", () => {
  it("confirms setup even though the enrolled view replaces the setup card", async () => {
    mount(() => <SovereignMemoryPanel />)
    await fireEvent.click(await screen.findByTestId("sovereign-setup-start"))
    await fireEvent.click(screen.getByTestId("sovereign-passkey"))
    await screen.findByTestId("sovereign-passkey-ready")
    await fireEvent.click(screen.getByTestId("sovereign-continue"))
    await fireEvent.click(await screen.findByTestId("sovereign-kit-saved"))
    await fireEvent.click(screen.getByTestId("sovereign-finish"))
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        "Your vault is ready. Your existing memories are still in the cloud, where Ditto can read them. To copy them to your devices, open About you."
      )
    )
    // The enrolled panel took over: the card and its own message are gone.
    await screen.findByTestId("sovereign-roster")
    expect(screen.queryByTestId("sovereign-setup")).toBeNull()
  })

  it.each([
    ["lost its keys", false],
    ["holds an earlier setup that never finished", true],
  ])("confirms a restore when this browser %s", async (_, leftover) => {
    const { code } = await enrollThisBrowser()
    // Another device wrote two memories; this browser then loses its keys.
    const writer = createMemoryDeviceStore()
    await restoreFromRecovery({
      uid,
      code,
      transport: relayRef.current!.transport,
      store: writer,
      platform: "desktop",
      kgIds: [`user_memories_${uid}`],
    })
    for (const id of ["a", "b"])
      await pushMemories({
        uid,
        transport: relayRef.current!.transport,
        store: writer,
        kgId: `user_memories_${uid}`,
        ops: [{ id, value: { text: id } }],
      })
    const browser = createBrowserDeviceStore()
    await browser.wipe(uid)
    if (leftover) {
      // Another root, and no mark, as a released app leaves it.
      const vault = relayRef.current
      relayRef.current = createMemoryRelay(uid)
      await enrollThisBrowser()
      relayRef.current = vault
      const { confirmedDevice: _confirmed, ...state } =
        await browser.loadState(uid)
      await browser.saveState(uid, state)
    }
    mount(() => <SovereignMemoryPanel />)
    await fireEvent.input(await screen.findByLabelText("Recovery code"), {
      target: { value: code },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith(
        "Vault restored on this device. Memories decrypted here: 2."
      )
    )
  })
})

describe("SovereignMemoryPanel on Sovereign Memory", () => {
  it("lists the verified roster and revokes a device with an epoch rotation", async () => {
    const { code, deviceId } = await enrollThisBrowser()
    const phone = await restoreFromRecovery({
      uid,
      code,
      transport: relayRef.current!.transport,
      store: createMemoryDeviceStore(),
      platform: "android",
    })

    mount(() => <SovereignMemoryPanel />)
    expect(await screen.findByTestId("sovereign-tier")).toHaveTextContent("On")
    expect(screen.getByTestId("sovereign-flow-credentials")).toHaveTextContent(
      "Your devices hold the keys"
    )
    await waitFor(() =>
      expect(screen.getAllByTestId("sovereign-roster-device")).toHaveLength(2)
    )
    const rows = screen.getAllByTestId("sovereign-roster-device")
    const thisRow = rows.find((row) => row.dataset.deviceId === deviceId)!
    const phoneRow = rows.find(
      (row) => row.dataset.deviceId === phone.deviceId
    )!
    await waitFor(() => expect(thisRow).toHaveTextContent("This device"))
    expect(thisRow.querySelector("[data-testid=sovereign-revoke]")).toBeNull()
    expect(screen.getByTestId("sovereign-web-ephemeral")).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)

    await fireEvent.click(
      phoneRow.querySelector<HTMLButtonElement>(
        "[data-testid=sovereign-revoke]"
      )!
    )
    await waitFor(() => expect(toastMock.success).toHaveBeenCalled())
    const keybag = await relayRef.current!.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    expect(roster.devices.get(phone.deviceId)?.status).toBe("revoked")
    expect(keybag.epochKeybags.map((row) => row.epoch)).toEqual([2])
    expect(
      keybag.epochKeybags.some((row) => row.targetDeviceId === phone.deviceId)
    ).toBe(false)
    await waitFor(() =>
      expect(
        screen
          .getAllByTestId("sovereign-roster-device")
          .find((row) => row.dataset.deviceId === phone.deviceId)
      ).toHaveTextContent("Revoked")
    )
  })

  it("refuses to show a roster with a ghost device the relay added", async () => {
    await enrollThisBrowser()
    const keybag = await relayRef.current!.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    const relayKey = await generateSigningKey()
    relayRef.current!.state.roster.push(
      await buildRosterEntry({
        roster,
        userId: uid,
        action: "ADD",
        deviceId: deviceIdFromBytes(randomBytes(16)),
        signPub: toB64(relayKey.publicKey),
        kemPub: toB64(randomBytes(32)),
        signer: relayKey,
      })
    )
    mount(() => <SovereignMemoryPanel />)
    // The relay's own status check re-verifies the stored roster and refuses
    // it, as the backend does; the client verifies it again on its own.
    expect(
      await screen.findByText("Couldn't check your memory protection.")
    ).toBeInTheDocument()
    expect(screen.queryAllByTestId("sovereign-roster-device")).toHaveLength(0)
    // A relay that hides the break from status still cannot get the roster
    // rendered: the client's verification of the keybag fails too.
    const transport = relayRef.current!.transport
    transport.status = async () => ({
      namespaces: [],
      mpcBrokers: [],
      envelopes: 0,
      mpcQuorums: 0,
      activeDevices: 1,
      enrolled: true,
      legacyServerWrapPresent: false,
      mpcAvailable: false,
    })
    // The same for a device an earlier app left without any mark.
    const browser = createBrowserDeviceStore()
    for (const marked of [true, false]) {
      if (!marked) {
        const { confirmedDevice: _confirmed, ...state } =
          await browser.loadState(uid)
        await browser.saveState(uid, state)
      }
      cleanup()
      mount(() => <SovereignMemoryPanel />)
      expect(
        await screen.findByTestId("sovereign-roster-error")
      ).toBeInTheDocument()
      expect(screen.queryAllByTestId("sovereign-roster-device")).toHaveLength(0)
      expect(screen.queryByLabelText("Recovery code")).toBeNull()
    }
  })

  it("does not blame the signature check when the relay is unreachable", async () => {
    await enrollThisBrowser()
    const transport = relayRef.current!.transport
    transport.keybag = async () => {
      throw new Error("network down")
    }
    mount(() => <SovereignMemoryPanel />)
    expect(
      await screen.findByTestId("sovereign-roster-unavailable")
    ).toHaveTextContent("Couldn't check your memory protection.")
    expect(screen.queryByTestId("sovereign-roster-error")).toBeNull()
  })

  it("explains selective disclosure and offers no unenforced mode switch", async () => {
    await enrollThisBrowser()
    mount(() => <SovereignMemoryPanel />)
    expect(
      await screen.findByTestId("sovereign-flow-inference")
    ).toHaveTextContent(
      "zero data retention model see your message, recent turns and relevant excerpts"
    )
    expect(screen.queryByTestId("sovereign-inference-mode")).toBeNull()
    expect(screen.queryByRole("radio")).toBeNull()
  })

  it("offers to finish a revocation whose key rotation did not complete", async () => {
    const { code } = await enrollThisBrowser()
    const phone = await restoreFromRecovery({
      uid,
      code,
      transport: relayRef.current!.transport,
      store: createMemoryDeviceStore(),
      platform: "android",
    })
    relayRef.current!.state.failAfter.rotate = new Error("connection reset")
    mount(() => <SovereignMemoryPanel />)
    const row = async () =>
      (await screen.findAllByTestId("sovereign-roster-device")).find(
        (item) => item.dataset.deviceId === phone.deviceId
      )!
    await waitFor(async () =>
      expect(
        (await row()).querySelector("[data-testid=sovereign-revoke]")
      ).not.toBeNull()
    )
    await fireEvent.click(
      (await row()).querySelector<HTMLButtonElement>(
        "[data-testid=sovereign-revoke]"
      )!
    )
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled())
    // The REVOKE committed: the row reads Revoked but keeps the button.
    await waitFor(async () => expect(await row()).toHaveTextContent("Revoked"))
    await fireEvent.click(
      (await row()).querySelector<HTMLButtonElement>(
        "[data-testid=sovereign-revoke]"
      )!
    )
    await waitFor(() => expect(toastMock.success).toHaveBeenCalled())
    const keybag = await relayRef.current!.transport.keybag()
    expect(new Set(keybag.epochKeybags.map((r) => r.epoch))).toEqual(
      new Set([3])
    )
    await waitFor(async () =>
      expect(
        (await row()).querySelector("[data-testid=sovereign-revoke]")
      ).toBeNull()
    )
  })

  it("shows the enclave quorum the relay reports and the build's own pin", async () => {
    await enrollThisBrowser()
    relayRef.current!.state.brokers = ["a", "b", "c"].map((id, index) => ({
      id,
      zone: `zone-${index}`,
      publicKey: toB64(randomBytes(32)),
    }))
    mount(() => <SovereignMemoryPanel />)
    expect(await screen.findByTestId("sovereign-enclave")).toBeInTheDocument()
    expect(screen.getByTestId("sovereign-quorum-health")).toHaveTextContent(
      "2 of 3 brokers needed"
    )
    expect(screen.getByTestId("sovereign-launch-measure")).toHaveTextContent(
      "This app version pins no enclave build"
    )
    expect(screen.getByTestId("sovereign-enclave-enrolled")).toHaveTextContent(
      "Off"
    )
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)
  })

  it("hides the enclave card while the relay has no brokers", async () => {
    await enrollThisBrowser()
    mount(() => <SovereignMemoryPanel />)
    await screen.findByTestId("sovereign-roster")
    expect(screen.queryByTestId("sovereign-enclave")).toBeNull()
  })

  it("renders Sovereign Inference Mode selector and local 2B/9B model manager on Desktop", async () => {
    await enrollThisBrowser()
    const downloadMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
        revision: "b".repeat(40),
        dir: "/tmp/models/9b",
        bytes: 1000,
      },
    }))
    const checkUpdatesMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        checkedAt: Date.now(),
        notModified: false,
        catalogVersion: "2026-12-31",
        updates: [
          {
            modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
            currentRevision: "a".repeat(40),
            latestRevision: "b".repeat(40),
            version: "v7.0",
          },
        ],
      },
    }))

    const prevDesktop = (window as { dittoDesktop?: unknown }).dittoDesktop
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      capabilities: {
        onEvent: () => () => {},
        localModelsStatus: async () => ({
          ok: true as const,
          value: {
            catalogUrl:
              "https://releases.heyditto.ai/local-models/catalog-v1.json",
            catalogVersion: "2026-12-30",
            lastCheckedAt: Date.now(),
            activeModelId: "ditto/qwen35-2b-codemode-executor:v5.1-mlx-8bit",
            hardware: {
              platform: "darwin",
              arch: "arm64",
              totalMemBytes: 32 * 1024 ** 3,
              totalRamGb: 32,
              isAppleSilicon: true,
              tier: "apple_silicon_high",
              preferredFormat: "mlx",
              recommendedExecutorId:
                "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
              recommendedQuantization: "mlx-8bit",
              companionMode: "local_mlx_8bit",
              rationale: "32 GB+ Apple Silicon supports 9B 8-bit MLX.",
            },
            recommendation: {
              primaryExecutorId:
                "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
              alternateExecutorIds: [
                "ditto/qwen35-2b-codemode-executor:v5.1-mlx-8bit",
              ],
              companionModelIds: [],
              hardware: {
                platform: "darwin",
                arch: "arm64",
                totalMemBytes: 32 * 1024 ** 3,
                totalRamGb: 32,
                isAppleSilicon: true,
                tier: "apple_silicon_high",
                preferredFormat: "mlx",
                recommendedExecutorId:
                  "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
                recommendedQuantization: "mlx-8bit",
                companionMode: "local_mlx_8bit",
                rationale: "32 GB+ Apple Silicon supports 9B 8-bit MLX.",
              },
            },
            updates: [],
            models: [
              {
                manifest: {
                  schema_version: "ditto-local-model-manifest-v1",
                  model_id:
                    "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
                  display_name: "Ditto 9B Executor (MLX 8-bit)",
                  hf_repo: "heyditto/qwen35-9b-mlx-8bit",
                  revision: "b".repeat(40),
                  role: "executor",
                  format: "mlx",
                  sha256: "c".repeat(64),
                  quantization: "mlx-8bit",
                  context_window: 131072,
                  memory_mb_estimate: 10800,
                  license: "Apache-2.0",
                  runtime: { supports_vision: true },
                },
                recommended: true,
                recommendedPrimary: true,
                installed: true,
                active: false,
                activeRevision: "a".repeat(40),
                installedDir: "/tmp/models/9b",
                installedBytes: 10_800_000_000,
                canRollback: true,
                priorRevisions: ["0".repeat(40)],
                updateAvailable: true,
                updateInfo: null,
                downloading: null,
              },
            ],
          },
        }),
        localModelsRuntimeStatus: async () => ({
          ok: true as const,
          value: {
            status: "running" as const,
            managed: true,
            engine: "vllm-mlx",
            baseUrl: "http://127.0.0.1:8781/v1",
            modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
            servedModel: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
            pid: 1234,
            healthy: true,
            reachable: true,
            models: [],
            maxModelLen: 131072,
            lastError: null,
            availableEngines: [],
          },
        }),
        localModelsCheckUpdates: checkUpdatesMock,
        localModelsDownload: downloadMock,
      },
    }

    try {
      mount(() => <SovereignMemoryPanel />)
      expect(
        await screen.findByTestId("sovereign-local-models-card")
      ).toBeInTheDocument()
      expect(
        await screen.findByTestId("sovereign-runtime-badge")
      ).toHaveTextContent("Healthy")
      expect(screen.getByTestId("model-recommended-badge")).toHaveTextContent(
        "Recommended"
      )
      expect(screen.getByTestId("model-update-badge")).toHaveTextContent(
        "Update available"
      )
      expect(screen.getByTestId("model-rollback-button")).toBeInTheDocument()

      // Switch to Local model mode and verify DataFlowContract updates accordingly.
      await fireEvent.click(screen.getByTestId("sovereign-mode-local"))
      await waitFor(() =>
        expect(
          screen.getByTestId("sovereign-flow-inference")
        ).toHaveTextContent("Local model mode is on")
      )

      // Trigger OTA update check and download.
      await fireEvent.click(screen.getByTestId("sovereign-check-model-updates"))
      await waitFor(() => expect(checkUpdatesMock).toHaveBeenCalledOnce())
      await fireEvent.click(screen.getByTestId("model-download-button"))
      await waitFor(() => expect(downloadMock).toHaveBeenCalledOnce())

      // Downloading with activate: true must sync localModelId in vault state.
      const deviceStore = createBrowserDeviceStore()
      await waitFor(async () => {
        const savedState = await deviceStore.loadState(uid)
        expect(savedState.localModelId).toBe(
          "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit"
        )
      })

      // Remount with saved local mode: DataFlowContract must never flash Cloud ZDR text.
      cleanup()
      mount(() => <SovereignMemoryPanel />)
      const flowBeforeLoad = await screen.findByTestId(
        "sovereign-flow-inference"
      )
      expect(flowBeforeLoad.textContent).not.toContain(
        "zero data retention model"
      )
      await waitFor(() =>
        expect(
          screen.getByTestId("sovereign-flow-inference")
        ).toHaveTextContent("Local model mode is on")
      )

      // A transient loadState failure during refresh must NOT overwrite saved local mode with cloud_zdr.
      const origGet = IDBObjectStore.prototype.get
      const failStateSpy = vi
        .spyOn(IDBObjectStore.prototype, "get")
        .mockImplementation(function (this: IDBObjectStore, ...args) {
          if (this.name === "state") {
            throw new Error("transient storage read error")
          }
          return origGet.apply(this, args)
        })
      try {
        await fireEvent.click(
          screen.getByTestId("sovereign-check-model-updates")
        )
        await waitFor(() => expect(checkUpdatesMock).toHaveBeenCalledTimes(2))
        expect(
          screen.getByTestId("sovereign-flow-inference")
        ).toHaveTextContent("Local model mode is on")
        expect(
          screen.getByTestId("sovereign-flow-inference").textContent
        ).not.toContain("zero data retention model")
      } finally {
        failStateSpy.mockRestore()
      }

      // Must still pass strict customer copy hygiene check.
      expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)
    } finally {
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = prevDesktop
    }
  })

  it("preserves useLocalSovereignDevice error state when loadState rejects", async () => {
    await enrollThisBrowser()
    const origGet = IDBObjectStore.prototype.get
    const failStateSpy = vi
      .spyOn(IDBObjectStore.prototype, "get")
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        if (this.name === "state") {
          throw new Error("storage read failed")
        }
        return origGet.apply(this, args)
      })
    try {
      const queryRef: {
        current: ReturnType<typeof useLocalSovereignDevice> | null
      } = { current: null }
      function Probe() {
        const local = useLocalSovereignDevice(() => true)
        queryRef.current = local
        return (
          <div data-testid="local-device-probe">
            {local.isError ? "error" : local.isSuccess ? "ok" : "pending"}
          </div>
        )
      }
      mount(() => <Probe />)
      await waitFor(() =>
        expect(screen.getByTestId("local-device-probe")).toHaveTextContent(
          "error"
        )
      )
      expect(queryRef.current?.isSuccess).toBe(false)
      expect(queryRef.current?.isError).toBe(true)
      expect(queryData(queryRef.current!)).toBeUndefined()
    } finally {
      failStateSpy.mockRestore()
    }
  })

  it("handles saveState rejections cleanly in downloadModel and activateModel while still refreshing", async () => {
    await enrollThisBrowser()
    const statusMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        catalogUrl: "https://releases.heyditto.ai/local-models/catalog-v1.json",
        catalogVersion: "2026-12-30",
        lastCheckedAt: Date.now(),
        activeModelId: null,
        hardware: {
          platform: "darwin",
          arch: "arm64",
          totalMemBytes: 32 * 1024 ** 3,
          totalRamGb: 32,
          isAppleSilicon: true,
          tier: "apple_silicon_high",
          preferredFormat: "mlx",
          recommendedExecutorId:
            "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
          recommendedQuantization: "mlx-8bit",
          companionMode: "local_mlx_8bit",
          rationale: "32 GB+ Apple Silicon supports 9B 8-bit MLX.",
        },
        recommendation: {
          primaryExecutorId:
            "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
          companionModelIds: [],
        },
        updates: [],
        models: [
          {
            manifest: {
              schema_version: "ditto-local-model-manifest-v1" as const,
              model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
              display_name: "Ditto 9B Executor (MLX 8-bit)",
              hf_repo: "heyditto/qwen35-9b-mlx-8bit",
              revision: "b".repeat(40),
              role: "executor" as const,
              format: "mlx" as const,
              sha256: "c".repeat(64),
              quantization: "mlx-8bit",
              context_window: 131072,
              memory_mb_estimate: 10800,
              license: "Apache-2.0",
              runtime: { supports_vision: true },
            },
            recommended: true,
            recommendedPrimary: true,
            installed: true,
            active: false,
            activeRevision: "a".repeat(40),
            installedDir: "/tmp/models/9b",
            installedBytes: 10_800_000_000,
            canRollback: false,
            priorRevisions: [],
            updateAvailable: true,
            updateInfo: null,
            downloading: null,
          },
        ],
      },
    }))
    const downloadMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
        revision: "b".repeat(40),
        dir: "/tmp/models/9b",
        bytes: 1000,
      },
    }))
    const activateMock = vi.fn(async () => ({
      ok: true as const,
      value: {
        modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
        revision: "a".repeat(40),
        dir: "/tmp/models/9b",
      },
    }))

    const prevDesktop = (window as { dittoDesktop?: unknown }).dittoDesktop
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      capabilities: {
        onEvent: () => () => {},
        localModelsStatus: statusMock,
        localModelsRuntimeStatus: async () => ({
          ok: true as const,
          value: {
            status: "stopped" as const,
            managed: false,
            engine: null,
            baseUrl: "http://127.0.0.1:8781/v1",
            modelId: null,
            servedModel: null,
            pid: null,
            healthy: false,
            reachable: false,
            models: [],
            maxModelLen: null,
            lastError: null,
            availableEngines: [],
          },
        }),
        localModelsDownload: downloadMock,
        localModelsActivate: activateMock,
      },
    }

    const origPut = IDBObjectStore.prototype.put
    const failPutSpy = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (this: IDBObjectStore, ...args) {
        if (this.name === "state") {
          throw new Error("storage quota exceeded")
        }
        return origPut.apply(this, args)
      })

    try {
      mount(() => <SovereignMemoryPanel />)
      await screen.findByTestId("model-download-button")
      const initialCalls = statusMock.mock.calls.length

      await fireEvent.click(screen.getByTestId("model-download-button"))
      await waitFor(() =>
        expect(toastMock.error).toHaveBeenCalledWith(
          "Model verified and installed, but couldn't save it as your selected local model."
        )
      )
      await waitFor(() =>
        expect(statusMock.mock.calls.length).toBeGreaterThan(initialCalls)
      )

      const callsBeforeActivate = statusMock.mock.calls.length
      await fireEvent.click(screen.getByTestId("model-activate-button"))
      await waitFor(() =>
        expect(toastMock.error).toHaveBeenCalledWith(
          "Switched active local model, but couldn't save your selection."
        )
      )
      await waitFor(() =>
        expect(statusMock.mock.calls.length).toBeGreaterThan(
          callsBeforeActivate
        )
      )
    } finally {
      failPutSpy.mockRestore()
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = prevDesktop
    }
  })

  it("supports WAI-ARIA radio-group roving tabindex and arrow-key navigation for inference mode", async () => {
    await enrollThisBrowser()

    const prevDesktop = (window as { dittoDesktop?: unknown }).dittoDesktop
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      capabilities: {
        onEvent: () => () => {},
        localModelsStatus: async () => ({
          ok: true as const,
          value: {
            catalogVersion: "2026-12-31",
            activeModelId: null,
            hardware: {
              platform: "darwin",
              arch: "arm64",
              totalMemBytes: 32 * 1024 ** 3,
              totalRamGb: 32,
              isAppleSilicon: true,
              tier: "apple_silicon_high",
              preferredFormat: "mlx",
              recommendedExecutorId:
                "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
              recommendedQuantization: "mlx-8bit",
              companionMode: "local_mlx_8bit",
              rationale: "32 GB+ Apple Silicon supports 9B 8-bit MLX.",
            },
            recommendation: {
              primaryExecutorId:
                "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit",
              companionModelIds: [],
            },
            updates: [],
            models: [],
          },
        }),
        localModelsRuntimeStatus: async () => ({
          ok: true as const,
          value: {
            status: "stopped" as const,
            managed: false,
            engine: null,
            baseUrl: "http://127.0.0.1:8781/v1",
            modelId: null,
            servedModel: null,
            pid: null,
            healthy: false,
            reachable: false,
            models: [],
            maxModelLen: null,
            lastError: null,
            availableEngines: [],
          },
        }),
      },
    }

    try {
      mount(() => <SovereignMemoryPanel />)
      const localRadio = await screen.findByTestId("sovereign-mode-local")
      const cloudRadio = screen.getByTestId("sovereign-mode-cloud")

      // Default is cloud_zdr once vault state loads: cloud has tabIndex 0, local has tabIndex -1.
      await waitFor(() => {
        expect(cloudRadio).toHaveAttribute("aria-checked", "true")
        expect(cloudRadio).toHaveAttribute("tabindex", "0")
        expect(localRadio).toHaveAttribute("aria-checked", "false")
        expect(localRadio).toHaveAttribute("tabindex", "-1")
      })

      // ArrowLeft moves focus and selection to Local.
      cloudRadio.focus()
      await fireEvent.keyDown(cloudRadio, { key: "ArrowLeft" })
      await waitFor(() => {
        expect(localRadio).toHaveAttribute("aria-checked", "true")
        expect(localRadio).toHaveAttribute("tabindex", "0")
        expect(cloudRadio).toHaveAttribute("aria-checked", "false")
        expect(cloudRadio).toHaveAttribute("tabindex", "-1")
      })
      expect(document.activeElement).toBe(localRadio)

      // ArrowRight moves focus and selection back to Cloud ZDR.
      await fireEvent.keyDown(localRadio, { key: "ArrowRight" })
      await waitFor(() => {
        expect(cloudRadio).toHaveAttribute("aria-checked", "true")
        expect(cloudRadio).toHaveAttribute("tabindex", "0")
        expect(localRadio).toHaveAttribute("aria-checked", "false")
        expect(localRadio).toHaveAttribute("tabindex", "-1")
      })
      expect(document.activeElement).toBe(cloudRadio)

      // Home selects Local; End selects Cloud ZDR.
      await fireEvent.keyDown(cloudRadio, { key: "Home" })
      await waitFor(() =>
        expect(localRadio).toHaveAttribute("aria-checked", "true")
      )
      expect(document.activeElement).toBe(localRadio)

      await fireEvent.keyDown(localRadio, { key: "End" })
      await waitFor(() =>
        expect(cloudRadio).toHaveAttribute("aria-checked", "true")
      )
      expect(document.activeElement).toBe(cloudRadio)
    } finally {
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = prevDesktop
    }
  })

  it("clears saved localModelId when deleting the selected model and falls back DataFlowContract to cloud_zdr when local state fails to load", async () => {
    await enrollThisBrowser()
    const modelId = "ditto/qwen35-9b-codemode-executor:v6.5-fp8-mlx-8bit"
    const browserStore = createBrowserDeviceStore()
    const seeded = await browserStore.loadState(uid)
    seeded.localModelId = modelId
    await browserStore.saveState(uid, seeded)

    const deleteMock = vi.fn(async () => ({
      ok: true as const,
      value: { deleted: true },
    }))
    const prevDesktop = (window as { dittoDesktop?: unknown }).dittoDesktop
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      capabilities: {
        onEvent: () => () => {},
        localModelsStatus: async () => ({
          ok: true as const,
          value: {
            catalogVersion: "2026-12-31",
            activeModelId: modelId,
            hardware: {
              platform: "darwin",
              arch: "arm64",
              totalMemBytes: 32 * 1024 ** 3,
              totalRamGb: 32,
              isAppleSilicon: true,
              tier: "apple_silicon_high",
              preferredFormat: "mlx",
              recommendedExecutorId: modelId,
              recommendedQuantization: "mlx-8bit",
              companionMode: "local_mlx_8bit",
              rationale: "32 GB+ Apple Silicon supports 9B 8-bit MLX.",
            },
            recommendation: {
              primaryExecutorId: modelId,
              companionModelIds: [],
            },
            updates: [],
            models: [
              {
                manifest: {
                  schema_version: "ditto-local-model-manifest-v1" as const,
                  model_id: modelId,
                  display_name: "Ditto 9B Executor (MLX 8-bit)",
                  hf_repo: "heyditto/qwen35-9b-mlx-8bit",
                  revision: "a".repeat(40),
                  role: "executor" as const,
                  format: "mlx" as const,
                  sha256: "c".repeat(64),
                  quantization: "mlx-8bit",
                  context_window: 131072,
                  memory_mb_estimate: 10800,
                  license: "Apache-2.0",
                  runtime: { supports_vision: true },
                },
                recommended: true,
                recommendedPrimary: true,
                installed: true,
                active: true,
                activeRevision: "a".repeat(40),
                installedDir: "/tmp/models/9b",
                installedBytes: 10_800_000_000,
                canRollback: false,
                priorRevisions: [],
                updateAvailable: false,
                updateInfo: null,
                downloading: null,
              },
            ],
          },
        }),
        localModelsRuntimeStatus: async () => ({
          ok: true as const,
          value: {
            status: "stopped" as const,
            managed: false,
            engine: null,
            baseUrl: "http://127.0.0.1:8781/v1",
            modelId: null,
            servedModel: null,
            pid: null,
            healthy: false,
            reachable: false,
            models: [],
            maxModelLen: null,
            lastError: null,
            availableEngines: [],
          },
        }),
        localModelsDelete: deleteMock,
      },
    }

    try {
      // 1. Deleting the selected model clears state.localModelId cleanly.
      mount(() => <SovereignMemoryPanel />)
      await fireEvent.click(await screen.findByTestId("model-delete-button"))
      await waitFor(() =>
        expect(toastMock.success).toHaveBeenCalledWith(
          "Local model removed from this device."
        )
      )
      const afterDelete = await browserStore.loadState(uid)
      expect(afterDelete.localModelId).toBeUndefined()

      // 2. When local device state query settles with an error on Desktop,
      //    DataFlowContract settles to the default cloud_zdr copy instead of staying on "Checking inference mode…".
      cleanup()
      const origGet = IDBObjectStore.prototype.get
      const failGetSpy = vi
        .spyOn(IDBObjectStore.prototype, "get")
        .mockImplementation(function (this: IDBObjectStore, ...args) {
          if (this.name === "state") {
            throw new Error("indexeddb unavailable")
          }
          return origGet.apply(this, args)
        })
      try {
        mount(() => <SovereignMemoryPanel />)
        await waitFor(() => {
          expect(
            screen.getByTestId("sovereign-flow-inference")
          ).toHaveTextContent("zero data retention model")
        })
        expect(
          screen.getByTestId("sovereign-flow-inference")
        ).not.toHaveTextContent("Checking inference mode")
      } finally {
        failGetSpy.mockRestore()
      }
    } finally {
      ;(window as { dittoDesktop?: unknown }).dittoDesktop = prevDesktop
    }
  })
})
