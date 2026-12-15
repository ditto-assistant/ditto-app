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
import { randomBytes, toB64u } from "@/lib/sovereign/bytes"
import {
  generateRecoveryCode,
  generateSigningKey,
} from "@/lib/sovereign/crypto"
import { buildRosterEntry, verifyRoster } from "@/lib/sovereign/dse1"
import { createBrowserDeviceStore } from "@/lib/sovereign/opfsStore"
import {
  enrollSovereignVault,
  restoreFromRecovery,
} from "@/lib/sovereign/vault"
import { setTestFlags } from "@/test/featureFlags"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import SovereignMemoryPanel, {
  SovereignMemorySection,
} from "./SovereignMemoryPanel"

const uid = "panel-user"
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
vi.mock("@/lib/toast", () => ({ toast: toastMock }))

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
    kgIds: [`user_memories_${uid}`],
    recoveryCode: code,
    passkey: {
      credentialId: toB64u(randomBytes(16)),
      salt: randomBytes(32),
      rpId: "localhost",
      prfOutput: randomBytes(32),
    },
  })
  return { code, deviceId: result.deviceId }
}

describe("SovereignMemorySection", () => {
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
    expect(await screen.findByTestId("sovereign-tier")).toHaveTextContent(
      "Sovereign Memory · Zero Ditto Keys"
    )
    expect(screen.getByTestId("sovereign-flow-credentials")).toHaveTextContent(
      "Ditto holds none of them"
    )
    await waitFor(() =>
      expect(screen.getAllByTestId("sovereign-roster-device")).toHaveLength(2)
    )
    const rows = screen.getAllByTestId("sovereign-roster-device")
    const thisRow = rows.find((row) => row.dataset.deviceId === deviceId)!
    const phoneRow = rows.find(
      (row) => row.dataset.deviceId === phone.deviceId
    )!
    expect(thisRow).toHaveTextContent("This device")
    expect(thisRow.querySelector("[data-testid=sovereign-revoke]")).toBeNull()
    expect(screen.getByTestId("sovereign-web-ephemeral")).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)

    await fireEvent.click(
      phoneRow.querySelector<HTMLButtonElement>(
        "[data-testid=sovereign-revoke]"
      )!
    )
    await waitFor(() => expect(toastMock.success).toHaveBeenCalled())
    const keybag = relayRef.current!.state.keybag!
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    expect(roster.devices.get(phone.deviceId)?.status).toBe("revoked")
    expect([...relayRef.current!.state.epochs.values()]).toEqual([2])
    expect(
      keybag.epochKeys.some((w) => w.epoch === 2 && w.target === phone.deviceId)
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
    const keybag = relayRef.current!.state.keybag!
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    const relayKey = await generateSigningKey()
    keybag.roster.push(
      await buildRosterEntry({
        roster,
        action: "add",
        deviceId: "9".repeat(32),
        platform: "desktop",
        signPub: toB64u(relayKey.publicKey),
        kemPub: toB64u(randomBytes(32)),
        signer: relayKey,
      })
    )
    mount(() => <SovereignMemoryPanel />)
    expect(
      await screen.findByTestId("sovereign-roster-error")
    ).toBeInTheDocument()
    expect(screen.queryAllByTestId("sovereign-roster-device")).toHaveLength(0)
  })

  it("switches between Local AI and fail-closed hybrid inference", async () => {
    await enrollThisBrowser()
    mount(() => <SovereignMemoryPanel />)
    const inference = await screen.findByTestId("sovereign-flow-inference")
    expect(inference).toHaveTextContent("Runs on your devices")
    await fireEvent.click(screen.getByLabelText(/Fail-Closed Hybrid ZDR Mode/))
    expect(screen.getByTestId("sovereign-flow-inference")).toHaveTextContent(
      "No zero retention, no request"
    )
    expect(localStorage.getItem(`ditto:sovereign-inference:${uid}`)).toBe(
      "hybrid_zdr"
    )
  })

  it("shows the attested enclave quorum and refuses an unpinned build", async () => {
    await enrollThisBrowser()
    relayRef.current!.state.enclave = {
      available: true,
      launchMeasure: "ab".repeat(48),
      sourceUrl: "https://github.com/ditto-assistant/enclave",
      mpcEnrolled: false,
      quorum: {
        threshold: 2,
        total: 3,
        brokers: ["a", "b", "c"].map((id, index) => ({
          brokerId: id,
          region: "us",
          status: index === 2 ? ("degraded" as const) : ("healthy" as const),
          kemPub: toB64u(randomBytes(32)),
          launchMeasure: "ab".repeat(48),
          attestedAt: null,
        })),
      },
    }
    mount(() => <SovereignMemoryPanel />)
    expect(await screen.findByTestId("sovereign-enclave")).toBeInTheDocument()
    expect(screen.getByTestId("sovereign-launch-measure")).toHaveTextContent(
      "abababab…abababab"
    )
    expect(screen.getByTestId("sovereign-quorum-health")).toHaveTextContent(
      "2 of 3 needed · 2 healthy"
    )
    expect(screen.getByTestId("sovereign-measure-state")).toHaveTextContent(
      "This app version pins no enclave build"
    )
    expect(screen.getByTestId("sovereign-enclave-enrolled")).toHaveTextContent(
      "Off"
    )
    expect(document.body.textContent).not.toMatch(FORBIDDEN_COPY)
  })
})
