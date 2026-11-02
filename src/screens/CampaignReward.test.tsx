import { flush } from "solid-js"
import type { User } from "firebase/auth"
import { createSignal } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  redeem: vi.fn(),
  navigate: vi.fn(),
  invalidate: vi.fn(),
  clear: vi.fn(),
  token: "private-token",
  hash: null as (() => string) | null,
  setSwitching: null as ((pending: boolean) => void) | null,
  account: null as (() => User | null) | null,
}))
vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({
    get hash() {
      return mocks.hash?.() ?? ""
    },
  }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}))
vi.mock("@/api/campaignRewards", () => ({
  previewCampaignReward: mocks.preview,
  redeemCampaignReward: mocks.redeem,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.account?.(), isLoading: () => false }),
}))
vi.mock("@/lib/campaignRewardToken", () => ({
  readCampaignRewardToken: () => mocks.token,
  clearCampaignRewardToken: mocks.clear,
}))
vi.mock("@/components/ActingAccountChooser", () => ({
  ActingAccountChooser: (props: {
    onPendingChange: (pending: boolean) => void
  }) => {
    mocks.setSwitching = props.onPendingChange
    return <p>Claiming as selected account</p>
  },
}))
import CampaignReward from "./CampaignReward"

const offer = {
  id: "reward",
  campaign: "bitcast",
  recipientEmail: "creator@example.test",
  expiresAt: "2026-10-20T12:00:00Z",
  status: "pending",
  benefitKind: "plus_month",
  creditUnits: 10e9,
}
const recipient = { uid: "recipient", email: "creator@example.test" } as User
describe("campaign reward confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.setSwitching = null
    mocks.token = "private-token"
    mocks.hash = null
    mocks.preview.mockResolvedValue({ ok: { reward: offer } })
    mocks.redeem.mockResolvedValue({
      ok: {
        reward: {
          ...offer,
          status: "redeemed",
          benefitUntil: "2026-11-06T12:00:00Z",
        },
      },
    })
    mocks.account = createSignal<User | null>(recipient)[0]
  })
  afterEach(cleanup)
  it("updates a reward fragment in place and ignores an old in-flight claim", async () => {
    const [hash, setHash] = createSignal("")
    mocks.hash = hash
    let finish: ((result: unknown) => void) | undefined
    mocks.redeem.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    expect(mocks.redeem).toHaveBeenCalledWith("private-token", recipient)
    mocks.token = "next-private-token"
    setHash("#next")
    flush()
    await waitFor(() =>
      expect(mocks.preview).toHaveBeenCalledWith(
        "next-private-token",
        recipient
      )
    )
    expect(
      await screen.findByRole("button", { name: "Claim reward" })
    ).toBeEnabled()
    finish!({ ok: { reward: { ...offer, status: "redeemed" } } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText("Reward claimed")).toBeNull()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    // Fragment scrubbing/auth redirects retain the captured tab token.
    setHash("")
    flush()
    expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByText("Reward claimed")
    expect(mocks.redeem).toHaveBeenLastCalledWith(
      "next-private-token",
      recipient
    )
  })
  it("does not accept a previous claim after navigating away and back to the same token", async () => {
    const [hash, setHash] = createSignal("")
    mocks.hash = hash
    let finish: ((result: unknown) => void) | undefined
    mocks.redeem.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    mocks.token = "another-token"
    setHash("#another")
    flush()
    await screen.findByRole("button", { name: "Claim reward" })
    mocks.token = "private-token"
    setHash("#original")
    flush()
    await screen.findByRole("button", { name: "Claim reward" })
    finish!({ ok: { reward: { ...offer, status: "redeemed" } } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText("Reward claimed")).toBeNull()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled()
  })
  it.each(["expired", "revoked"])(
    "does not offer redemption for a %s reward",
    async (status) => {
      mocks.preview.mockResolvedValue({ ok: { reward: { ...offer, status } } })
      render(() => <CampaignReward />)
      expect(
        await screen.findByText("This reward is no longer available.")
      ).toBeTruthy()
      expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
      expect(mocks.redeem).not.toHaveBeenCalled()
    }
  )
  it("previews without granting and claims only on explicit confirmation", async () => {
    render(() => <CampaignReward />)
    const claim = await screen.findByRole("button", { name: "Claim reward" })
    expect(mocks.redeem).not.toHaveBeenCalled()
    expect(
      screen.getByText(/No card, automatic renewal or charge/)
    ).toBeInTheDocument()
    fireEvent.click(claim)
    flush()
    await screen.findByText("Reward claimed")
    expect(mocks.redeem).toHaveBeenCalledExactlyOnceWith(
      "private-token",
      recipient
    )
    expect(mocks.clear).not.toHaveBeenCalled()
    const filter = mocks.invalidate.mock.calls.at(-1)![0].predicate
    expect(
      filter({ queryKey: ["billingResources", "recipient", "personal"] })
    ).toBe(true)
    expect(filter({ queryKey: ["user", "recipient"] })).toBe(true)
    expect(filter({ queryKey: ["conversations", "recipient"] })).toBe(false)
    expect(
      filter({ queryKey: ["billingResources", "other", "personal"] })
    ).toBe(false)

    expect(
      screen.getByText(/without charging. Any paid upgrade stays in place/)
    ).toBeInTheDocument()
  })
  it("fetches the redeemed receipt when returning to the reward page", async () => {
    const first = render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByText("Reward claimed")
    first.unmount()
    mocks.preview.mockResolvedValue({
      ok: {
        reward: {
          ...offer,
          status: "redeemed",
          benefitUntil: "2026-11-06T12:00:00Z",
        },
      },
    })
    render(() => <CampaignReward />)
    expect(await screen.findByText("Reward claimed")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
    expect(mocks.redeem).toHaveBeenCalledTimes(1)
  })
  it("displays the returned Plus credit amount rather than a fixed promise", async () => {
    mocks.preview.mockResolvedValue({
      ok: { reward: { ...offer, creditUnits: 5e9 } },
    })
    render(() => <CampaignReward />)
    expect(
      await screen.findByText(/Includes \$5.00 of usage credits/)
    ).toBeTruthy()
  })
  it("explains paid-plan credits without offering a downgrade", async () => {
    mocks.preview.mockResolvedValue({
      ok: {
        reward: { ...offer, benefitKind: "usage_credit", creditUnits: 19e9 },
      },
    })
    render(() => <CampaignReward />)
    await screen.findByText("$19.00 in usage credits")
    expect(
      screen.getByText(
        /Your paid subscription and included monthly allowance stay unchanged/
      )
    ).toBeInTheDocument()
    expect(mocks.redeem).not.toHaveBeenCalled()
  })
  // DITTO-823 F1: a Free/Flex recipient of the three-month Pro reward was
  // told "$180.00 in usage credits", that their paid subscription stays
  // unchanged, and that "Plus ends".
  it("describes a three-month Pro grant as Pro, with its monthly allowance", async () => {
    const pro = { ...offer, benefitKind: "pro_3_months", creditUnits: 180e9 }
    mocks.preview.mockResolvedValue({ ok: { reward: pro } })
    mocks.redeem.mockResolvedValue({
      ok: {
        reward: {
          ...pro,
          status: "redeemed",
          benefitUntil: "2027-01-15T12:00:00Z",
        },
      },
    })
    render(() => <CampaignReward />)
    await screen.findByText("Three months of Pro, free")
    expect(
      screen.getByText(/Includes \$60.00 of usage credits each month/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/No card, automatic renewal or charge/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/in usage credits/)).toBeNull()
    expect(screen.queryByText(/paid subscription/)).toBeNull()
    expect(screen.queryByText(/Plus/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByText("Reward claimed")
    expect(screen.getByText(/^Pro ends/)).toBeInTheDocument()
    expect(screen.queryByText(/Plus ends/)).toBeNull()
  })
  it("names Plus as ending only for the Plus month", async () => {
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByText("Reward claimed")
    expect(screen.getByText(/^Plus ends/)).toBeInTheDocument()
    expect(screen.queryByText(/Pro ends/)).toBeNull()
  })
  it("makes no plan or subscription claim for an unknown benefit kind", async () => {
    mocks.preview.mockResolvedValue({
      ok: {
        reward: { ...offer, benefitKind: "future_kind", creditUnits: 7e9 },
      },
    })
    render(() => <CampaignReward />)
    await screen.findByText("$7.00 Ditto reward")
    expect(screen.queryByText(/Plus|Pro|paid subscription/)).toBeNull()
  })
  it("displays the actual usage-credit receipt amount", async () => {
    mocks.preview.mockResolvedValue({
      ok: {
        reward: { ...offer, benefitKind: "usage_credit", creditUnits: 5e9 },
      },
    })
    render(() => <CampaignReward />)
    await screen.findByText("$5.00 in usage credits")
    expect(screen.queryByText("$19.00 in usage credits")).toBeNull()
  })
  it("renders rejected preview requests with recovery instead of throwing", async () => {
    mocks.account = createSignal<User | null>({
      ...recipient,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue("disposable-token"),
    } as User)[0]
    mocks.preview.mockRejectedValueOnce(new Error("Reward preview unavailable"))
    render(() => <CampaignReward />)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Reward preview unavailable"
    )
    expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry preview" }))
    flush()
    expect(
      await screen.findByRole("button", { name: "Claim reward" })
    ).toBeTruthy()
  })
  it("blocks reward refresh while the acting account is switching", async () => {
    const reload = vi.fn().mockResolvedValue(undefined)
    mocks.account = createSignal<User | null>({
      ...recipient,
      reload,
      getIdToken: vi.fn().mockResolvedValue("disposable-token"),
    } as User)[0]
    mocks.preview.mockRejectedValueOnce(new Error("Preview unavailable"))
    render(() => <CampaignReward />)
    const refresh = await screen.findByRole("button", {
      name: "Retry preview",
    })
    mocks.setSwitching!(true)
    flush()
    expect(refresh).toBeDisabled()
    fireEvent.click(refresh)
    flush()
    expect(reload).not.toHaveBeenCalled()
  })
  it("ignores an outgoing account's failed refresh after switching", async () => {
    let rejectReload!: (error: Error) => void
    const [account, setAccount] = createSignal<User | null>({
      ...recipient,
      reload: () =>
        new Promise<void>((_, reject) => {
          rejectReload = reject
        }),
      getIdToken: vi.fn(),
    } as User)
    mocks.account = account
    mocks.preview.mockRejectedValueOnce(new Error("Preview unavailable"))
    render(() => <CampaignReward />)
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retry preview",
      })
    )
    flush()
    setAccount({ uid: "incoming", email: "incoming@example.test" } as User)
    rejectReload(new Error("Outgoing account failed"))
    await screen.findByRole("button", { name: "Claim reward" })
    expect(screen.queryByText("Outgoing account failed")).toBeNull()
  })
  it("shows rejected claims and retains the token for retry", async () => {
    mocks.redeem.mockRejectedValueOnce(new Error("Please sign in again"))
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByRole("alert")
    expect(screen.getByRole("alert")).toHaveTextContent("Please sign in again")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled()
    )
    expect(mocks.clear).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(screen.queryByRole("button", { name: "Retry preview" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Claim reward" }))
    flush()
    await screen.findByText("Reward claimed")
  })
  it("refreshes a rejected claim before offering redemption again", async () => {
    let finishPreview!: (value: unknown) => void
    mocks.preview
      .mockResolvedValueOnce({ ok: { reward: offer } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPreview = resolve
          })
      )
    mocks.redeem.mockResolvedValueOnce({ err: new Error("Already claimed") })
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
    finishPreview({ ok: { reward: { ...offer, status: "redeemed" } } })
    await screen.findByText("Reward claimed")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry preview" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
    expect(mocks.redeem).toHaveBeenCalledTimes(1)
  })
  it("offers preview recovery after both a claim and its refresh fail", async () => {
    const account = {
      ...recipient,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue("disposable-token"),
    } as User
    mocks.account = createSignal<User | null>(account)[0]
    mocks.preview
      .mockResolvedValueOnce({ ok: { reward: offer } })
      .mockRejectedValueOnce(new Error("Preview unavailable"))
      .mockResolvedValue({ ok: { reward: { ...offer, status: "redeemed" } } })
    mocks.redeem.mockResolvedValueOnce({ err: new Error("Claim rejected") })
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    const retry = await screen.findByRole("button", { name: "Retry preview" })
    expect(screen.queryByRole("button", { name: "Claim reward" })).toBeNull()
    await waitFor(() => expect(retry).toBeEnabled())
    fireEvent.click(retry)
    flush()
    await screen.findByText("Reward claimed")
    expect(mocks.preview).toHaveBeenCalledTimes(3)
    expect(mocks.redeem).toHaveBeenCalledTimes(1)
  })
  it("discards an old rejected-claim refresh after the reward token changes", async () => {
    const [hash, setHash] = createSignal("")
    mocks.hash = hash
    let finishPreview!: (value: unknown) => void
    mocks.preview
      .mockResolvedValueOnce({ ok: { reward: offer } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPreview = resolve
          })
      )
      .mockResolvedValue({ ok: { reward: offer } })
    mocks.redeem.mockResolvedValueOnce({ err: new Error("Old claim rejected") })
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2))
    mocks.token = "next-private-token"
    setHash("#next")
    flush()
    expect(
      await screen.findByRole("button", { name: "Claim reward" })
    ).toBeEnabled()
    finishPreview({ ok: { reward: { ...offer, status: "redeemed" } } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText("Reward claimed")).toBeNull()
    expect(screen.queryByText("Old claim rejected")).toBeNull()
    expect(screen.getByRole("button", { name: "Claim reward" })).toBeEnabled()
  })
  it("pins an in-flight redemption to its original identity and ignores the receipt after account switching", async () => {
    const [account, setAccount] = createSignal<User | null>(recipient)
    mocks.account = account
    let finish!: (value: unknown) => void
    mocks.redeem.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <CampaignReward />)
    fireEvent.click(await screen.findByRole("button", { name: "Claim reward" }))
    flush()
    setAccount({ uid: "other", email: "other@example.test" } as User)
    finish({ ok: { reward: { ...offer, status: "redeemed" } } })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Claim reward" })
      ).not.toBeDisabled()
    )
    expect(mocks.redeem).toHaveBeenCalledExactlyOnceWith(
      "private-token",
      recipient
    )
    expect(screen.queryByText("Reward claimed")).toBeNull()
    expect(mocks.clear).not.toHaveBeenCalled()
  })
})
