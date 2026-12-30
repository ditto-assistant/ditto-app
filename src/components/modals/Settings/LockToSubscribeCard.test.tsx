import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AlphaLockStatus } from "@/api/alphaLock"
import { alphaLockFixture } from "@/simulator/routes/alphaLock"

const api = vi.hoisted(() => ({
  fetchAlphaLockStatus: vi.fn(),
  refreshAlphaLock: vi.fn(),
}))
vi.mock("@/api/alphaLock", () => api)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
const gate = vi.hoisted(() => ({ surface: true, flag: true }))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isCryptoPurchaseSurface: () => gate.surface,
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => gate.flag }))
const notices = vi.hoisted(() => ({
  notifyError: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/errors", () => ({ notifyError: notices.notifyError }))
vi.mock("@/lib/toast", () => ({ toast: notices }))

const { default: LockToSubscribeSection, LockToSubscribeCard } =
  await import("./LockToSubscribeCard")

const alpha = (whole: number) => BigInt(whole) * 1_000_000_000n
const ALICE = alphaLockFixture().wallets[0].address

function active(whole: number): AlphaLockStatus {
  const lockedRao = alpha(whole).toString()
  return {
    ...alphaLockFixture(),
    wallets: [{ address: ALICE, lockedRao, perpetual: true }],
    active: {
      planKey: "solo",
      address: ALICE,
      lockedRao,
      minimumRao: alpha(3_000).toString(),
      monthlyUsageUnits: 10_000_000_000,
      perpetual: true,
    },
    result: "active",
  }
}

function mount(
  status: AlphaLockStatus | null,
  props: Parameters<typeof LockToSubscribeCard>[0] = {}
) {
  api.fetchAlphaLockStatus.mockResolvedValue(status)
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <LockToSubscribeCard desktop={false} checkDelayMs={0} {...props} />
    </QueryClientProvider>
  ))
}

function wallet(staked = alpha(60_000)) {
  const lock = vi.fn(async (_input: unknown, sent?: () => void) => {
    sent?.()
    return { blockHash: "0x1" }
  })
  return {
    lock,
    props: {
      deps: {
        connect: async () => ({
          stakedUnits: async () => staked,
          lock,
          disconnect: async () => undefined,
        }),
      },
      connectWallets: async () => [{ address: ALICE }] as never,
      signerFor: async () => ({}) as never,
    },
  }
}

const offer = () => screen.getByTestId("alpha-lock-offer").textContent
const typeCustom = (value: string) => {
  fireEvent.click(screen.getByRole("radio", { name: /Custom/ }))
  flush()
  fireEvent.input(screen.getByLabelText("Alpha to lock in total"), {
    target: { value },
  })
  flush()
}

beforeEach(() => {
  vi.clearAllMocks()
  gate.surface = true
  gate.flag = true
})

describe("LockToSubscribeCard", () => {
  it("offers Plus, Pro and a custom amount in alpha", async () => {
    mount(alphaLockFixture())
    expect(await screen.findByText("3,000 alpha")).toBeTruthy()
    expect(screen.getByText("15,000 alpha")).toBeTruthy()
    expect(screen.getByText("Up to 50,000 alpha")).toBeTruthy()
    expect(offer()).toContain("You get Plus with $10 of usage a month")
    fireEvent.click(screen.getByRole("radio", { name: /Pro/ }))
    flush()
    expect(offer()).toContain("You get Pro with $60 of usage a month")
  })

  it.each([
    ["20,000", "You get Pro with $80 of usage a month"],
    ["2999", "The smallest lock is 3,000 alpha."],
    ["50001", "The most you can lock for a plan is 50,000 alpha."],
    ["lots", "Enter an amount of alpha."],
  ])("answers a custom amount of %s", async (value, message) => {
    mount(alphaLockFixture())
    await screen.findByText("3,000 alpha")
    typeCustom(value)
    expect(offer()).toContain(message)
  })

  it("does not offer more than the program has room for", async () => {
    mount({ ...alphaLockFixture(), roomRao: alpha(5_000).toString() })
    await screen.findByText("Up to 5,000 alpha")
    fireEvent.click(screen.getByRole("radio", { name: /Pro/ }))
    flush()
    expect(offer()).toContain("The most you can lock for a plan is 5,000 alpha")
  })

  it("locks from the linked wallet, then waits for the plan", async () => {
    const { lock, props } = wallet()
    api.refreshAlphaLock
      .mockResolvedValueOnce({ ...alphaLockFixture(), result: "not_locked" })
      .mockResolvedValueOnce(active(3_000))
    mount(alphaLockFixture(), props)
    fireEvent.click(
      await screen.findByRole("button", { name: "Lock 3,000 alpha" })
    )
    await waitFor(() =>
      expect(notices.success).toHaveBeenCalledWith("Plus is on.")
    )
    expect(lock.mock.calls[0][0]).toMatchObject({ addUnits: alpha(3_000) })
    expect(api.refreshAlphaLock).toHaveBeenCalledTimes(2)
    expect(
      (await screen.findByTestId("alpha-lock-active")).textContent
    ).toContain("Your lock pays for Plus")
  })

  it("tops up an existing lock instead of locking it all again", async () => {
    const { lock, props } = wallet()
    api.refreshAlphaLock.mockResolvedValue(active(15_000))
    mount(active(3_000), props)
    await screen.findByTestId("alpha-lock-active")
    fireEvent.click(screen.getByRole("radio", { name: /Pro/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Lock 12,000 alpha" }))
    await waitFor(() => expect(lock).toHaveBeenCalled())
    expect(lock.mock.calls[0][0]).toMatchObject({ addUnits: alpha(12_000) })
  })

  it("does not lock from a wallet that isn't the linked one", async () => {
    const { lock, props } = wallet()
    mount(alphaLockFixture(), { ...props, connectWallets: async () => [] })
    fireEvent.click(
      await screen.findByRole("button", { name: "Lock 3,000 alpha" })
    )
    await waitFor(() => expect(notices.notifyError).toHaveBeenCalled())
    expect(notices.notifyError.mock.calls[0][0]).toMatchObject({
      code: "alpha_lock_wallet_not_here",
    })
    expect(lock).not.toHaveBeenCalled()
  })

  it("does not take a lock from someone who already has a plan", async () => {
    mount({ ...alphaLockFixture(), hasOtherPlan: true })
    expect(await screen.findByText(/You already have a plan/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Lock/ })).toBeNull()
  })

  it("asks for a linked coldkey first", async () => {
    mount({ ...alphaLockFixture(), wallets: [] })
    expect(
      await screen.findByRole("button", { name: "Link a coldkey" })
    ).toBeTruthy()
  })

  it("gives the desktop app the btcli commands", async () => {
    mount(alphaLockFixture(), { desktop: true })
    expect((await screen.findByTestId("btcli-lock")).textContent).toMatch(
      /btcli tx lock-stake --netuid 118 --hotkey \S+ --amount-alpha 3000/
    )
    expect(
      screen.getByText("btcli tx set-perpetual-lock --netuid 118 --enabled")
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Lock \d/ })).toBeNull()
  })
})

describe("LockToSubscribeSection", () => {
  it.each([
    [false, true],
    [true, false],
  ])("is hidden and asks nothing (surface %s, flag %s)", (surface, flag) => {
    gate.surface = surface
    gate.flag = flag
    const client = new QueryClient()
    const { container } = render(() => (
      <QueryClientProvider client={client}>
        <LockToSubscribeSection />
      </QueryClientProvider>
    ))
    flush()
    expect(container.textContent).toBe("")
    expect(api.fetchAlphaLockStatus).not.toHaveBeenCalled()
  })
})
