import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  type OrgSpendControls,
  OrgSpendControlsSchema,
} from "@/api/orgSpendControls"
import { notifyError } from "@/lib/errors"
import OrgSpendControlsCard from "./OrgSpendControlsCard"

const mocks = vi.hoisted(() => ({
  snapshot: undefined as OrgSpendControls | undefined,
  save: vi.fn(),
  refetch: vi.fn(),
  error: false,
}))
let actorUIDAccessor = () => "owner"
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: actorUIDAccessor() }) }),
}))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanyMembers: () => ({
    isSuccess: true,
    isError: false,
    data: { members: [{ userUid: "member", name: "Alex" }] },
  }),
}))
let queryPendingAccessor = () => false
let spendSnapshotAccessor = () => mocks.snapshot
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get isSuccess() {
      return !queryPendingAccessor() && !mocks.error
    },
    isError: mocks.error,
    get data() {
      if (queryPendingAccessor())
        throw new Error("Pending data must not be read")
      return spendSnapshotAccessor()
    },
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/api/orgSpendControls", async (original) => ({
  ...(await original<typeof import("@/api/orgSpendControls")>()),
  updateOrgSpendControls: mocks.save,
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

function card(
  canManage: boolean | (() => boolean) = true,
  creditUnitsPerUSD = 1_000_000_000,
  companyId: string | (() => string) = "org",
  onFundingChanged?: () => void
) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <OrgSpendControlsCard
        companyId={typeof companyId === "function" ? companyId() : companyId}
        canManage={typeof canManage === "function" ? canManage() : canManage}
        creditUnitsPerUSD={creditUnitsPerUSD}
        onFundingChanged={onFundingChanged}
      />
    </QueryClientProvider>
  ))
}
describe("owner-funded org spend controls", () => {
  beforeEach(() => {
    actorUIDAccessor = () => "owner"
    queryPendingAccessor = () => false
    spendSnapshotAccessor = () => mocks.snapshot
    mocks.error = false
    mocks.save.mockReset().mockResolvedValue({})
    mocks.refetch.mockReset().mockImplementation(async () => ({
      isSuccess: true,
      data: spendSnapshotAccessor(),
    }))
    vi.mocked(notifyError).mockClear()
    mocks.snapshot = {
      ownerFunded: true,
      ownerUID: "owner",
      periodStart: "2026-10-01T00:00:00Z",
      periodEnd: "2026-11-01T00:00:00Z",
      orgLimitCreditUnits: 60000000000,
      orgLimitAutomatic: true,
      defaultMemberLimitCreditUnits: 15000000000,
      defaultMemberLimitAutomatic: true,
      usedCreditUnits: 4000000000,
      reservedCreditUnits: 2000000000,
      remainingCreditUnits: 54000000000,
      members: [
        {
          userUID: "member",
          limitCreditUnits: 15000000000,
          usedCreditUnits: 3000000000,
          reservedCreditUnits: 1000000000,
          remainingCreditUnits: 11000000000,
          override: true,
        },
      ],
    }
  })
  it("keeps a legacy org's credits visible while offering the Pro switch", () => {
    mocks.snapshot = {
      ...mocks.snapshot!,
      ownerFunded: false,
      orgCreditUnits: 53_070_000_000,
      fundingBlockedReason: "",
    }
    card()
    expect(screen.getByText(/Org credits to keep:/).textContent).toContain(
      "$53.07"
    )
    const consent = screen.getByRole("checkbox", {
      name: /I authorize this org/,
    })
    fireEvent.click(consent)
    flush()
    expect(
      screen.getByRole("button", { name: "Use my Pro plan for this org" })
    ).toBeEnabled()
    expect(screen.getByText(/Org auto-refills will/).textContent).toContain(
      "my personal refill settings will not change"
    )
  })

  it("shows an omitted org balance as unknown in both funding states", () => {
    mocks.snapshot = { ...mocks.snapshot!, ownerFunded: false }
    const unfunded = card()
    expect(screen.getByText(/Org credits to keep:/)).toHaveTextContent("—")
    unfunded.unmount()
    mocks.snapshot = { ...mocks.snapshot!, ownerFunded: true }
    card()
    expect(screen.getByText(/Org credit balance:/)).toHaveTextContent("—")
  })

  it("still displays a confirmed zero org balance", () => {
    mocks.snapshot = { ...mocks.snapshot!, orgCreditUnits: 0 }
    card()
    expect(screen.getByText(/Org credit balance:/)).toHaveTextContent("$0.00")
  })

  it("preserves unknown blockers and disables switching", () => {
    mocks.snapshot = OrgSpendControlsSchema.parse({
      ...mocks.snapshot!,
      ownerFunded: false,
      fundingBlockedReason: "future_hold",
    })
    card()
    expect(screen.getByRole("status")).toHaveTextContent(
      "This org's funding needs attention. Contact support."
    )
    expect(
      screen.getByRole("checkbox", { name: /I authorize this org/ })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Use my Pro plan for this org" })
    ).toBeDisabled()
  })

  it("explains live commitments before a blocked funding request", () => {
    mocks.snapshot = {
      ...mocks.snapshot!,
      ownerFunded: false,
      orgCreditUnits: 53_070_000_000,
      fundingBlockedReason: "pending_refill",
    }
    card()
    expect(screen.getByRole("status")).toHaveTextContent(
      "An org refill is still processing"
    )
    expect(
      screen.getByRole("checkbox", { name: /I authorize this org/ })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Use my Pro plan for this org" })
    ).toBeDisabled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("explains a payment hold after funding is active", () => {
    mocks.snapshot = {
      ...mocks.snapshot!,
      fundingBlockedReason: "payment_hold",
    }
    card()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Contact support to resolve the org's outstanding payment before continuing org work."
    )
  })

  it("keeps a reset member display aligned with the edited default", async () => {
    card()
    fireEvent.click(
      screen.getByRole("button", { name: "Use default member limit" })
    )
    flush()
    fireEvent.input(
      screen.getByLabelText("Default monthly member limit (USD)"),
      { target: { value: "23" } }
    )
    flush()
    expect(screen.getByLabelText("Monthly limit for Alex (USD)")).toHaveValue(
      "23"
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        defaultMemberLimitCreditUnits: 23_000_000_000,
        memberLimits: [{ userUID: "member", limitCreditUnits: null }],
      })
    )
  })
  it("reports a rejected save when only management permission was revoked", async () => {
    const [canManage, setCanManage] = createSignal(true)
    let reject!: (error: Error) => void
    mocks.save.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    card(canManage)
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "75" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
    setCanManage(false)
    flush()
    const error = new Error("save rejected after revocation")
    reject(error)
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        error,
        expect.anything(),
        expect.objectContaining({
          operation: "Unable to save org spending limits",
        })
      )
    )
    expect(mocks.refetch).not.toHaveBeenCalled()
  })
  it.each(["actor", "org", "funding owner", "disposed", "restored permission"])(
    "does not reveal an old rejected save after %s changes",
    async (changed) => {
      const [canManage, setCanManage] = createSignal(true)
      const [actor, setActor] = createSignal("owner")
      const [company, setCompany] = createSignal("org")
      const [snapshot, setSnapshot] = createSignal(mocks.snapshot)
      actorUIDAccessor = actor
      spendSnapshotAccessor = snapshot
      let reject!: (error: Error) => void
      mocks.save.mockImplementation(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail
          })
      )
      const view = card(canManage, 1_000_000_000, company)
      fireEvent.input(
        screen.getByLabelText("Monthly org spending limit (USD)"),
        { target: { value: "75" } }
      )
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Save org spending limits" })
      )
      flush()
      await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
      setCanManage(false)
      flush()
      if (changed === "actor") setActor("another-user")
      else if (changed === "org") setCompany("another-org")
      else if (changed === "funding owner")
        setSnapshot({ ...mocks.snapshot!, ownerUID: "another-owner" })
      else if (changed === "disposed") view.unmount()
      else setCanManage(true)
      flush()
      reject(new Error("stale private error"))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(notifyError).not.toHaveBeenCalled()
      expect(mocks.refetch).not.toHaveBeenCalled()
    }
  )
  it("keeps the submitted draft locked until the authoritative refresh arrives", async () => {
    const [snapshot, setSnapshot] = createSignal(mocks.snapshot)
    spendSnapshotAccessor = snapshot
    let complete!: (result: unknown) => void
    mocks.refetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    card()
    const input = screen.getByLabelText("Monthly org spending limit (USD)")
    const save = screen.getByRole("button", {
      name: "Save org spending limits",
    })
    fireEvent.input(input, { target: { value: "75" } })
    flush()
    fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    expect(input).toHaveValue("75")
    expect(input).toBeDisabled()
    expect(save).toBeDisabled()
    fireEvent.click(save)
    flush()
    expect(mocks.save).toHaveBeenCalledOnce()
    const fresh = {
      ...mocks.snapshot!,
      orgLimitCreditUnits: 74_000_000_000,
      orgLimitAutomatic: false,
    }
    setSnapshot(fresh)
    flush()
    expect(input).toHaveValue("75")
    complete({ isSuccess: true, data: fresh })
    await waitFor(() => expect(input).toHaveValue("74"))
    expect(input).toBeEnabled()
    expect(save).toBeDisabled()
  })
  it.each(["resolved error", "rejected read"])(
    "retains the dirty draft after a %s refresh",
    async (failure) => {
      const error = new Error("Refresh denied")
      if (failure === "resolved error")
        mocks.refetch.mockResolvedValue({ isSuccess: false, error })
      else mocks.refetch.mockRejectedValue(error)
      card()
      const input = screen.getByLabelText("Monthly org spending limit (USD)")
      const save = screen.getByRole("button", {
        name: "Save org spending limits",
      })
      fireEvent.input(input, { target: { value: "75" } })
      flush()
      fireEvent.click(save)
      flush()
      await waitFor(() =>
        expect(notifyError).toHaveBeenCalledWith(
          error,
          expect.anything(),
          expect.anything()
        )
      )
      expect(input).toHaveValue("75")
      expect(save).toBeEnabled()
    }
  )
  it("ignores an old refresh after switching orgs away and back", async () => {
    const [company, setCompany] = createSignal("org")
    const [snapshot, setSnapshot] = createSignal(mocks.snapshot)
    spendSnapshotAccessor = snapshot
    let complete!: (result: unknown) => void
    mocks.refetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    card(true, 1_000_000_000, company)
    const input = screen.getByLabelText("Monthly org spending limit (USD)")
    fireEvent.input(input, { target: { value: "75" } })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    setCompany("other")
    flush()
    setCompany("org")
    flush()
    fireEvent.input(input, { target: { value: "90" } })
    flush()
    complete({
      isSuccess: true,
      data: { ...mocks.snapshot!, orgLimitCreditUnits: 75_000_000_000 },
    })
    await Promise.resolve()
    setSnapshot({ ...mocks.snapshot!, orgLimitCreditUnits: 80_000_000_000 })
    flush()
    expect(input).toHaveValue("90")
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeEnabled()
    expect(notifyError).not.toHaveBeenCalled()
  })
  it("resets the old owner's draft when the authoritative funding owner changes", async () => {
    const [snapshot, setSnapshot] = createSignal(mocks.snapshot)
    spendSnapshotAccessor = snapshot
    let complete!: (result: unknown) => void
    mocks.refetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    card()
    const input = screen.getByLabelText("Monthly org spending limit (USD)")
    const save = screen.getByRole("button", {
      name: "Save org spending limits",
    })
    fireEvent.input(input, { target: { value: "75" } })
    flush()
    fireEvent.click(save)
    flush()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    const fresh = {
      ...mocks.snapshot!,
      ownerUID: "new-owner",
      orgLimitCreditUnits: 40_000_000_000,
    }
    setSnapshot(fresh)
    flush()
    expect(input).toHaveValue("40")
    expect(save).toBeDisabled()
    complete({ isSuccess: true, data: fresh })
    await Promise.resolve()
    expect(input).toHaveValue("40")
    expect(save).toBeDisabled()
    expect(mocks.save).toHaveBeenCalledOnce()
  })
  it("fences a changed-owner response until the observer publishes fresh data", async () => {
    mocks.refetch.mockResolvedValue({
      isSuccess: true,
      data: { ...mocks.snapshot!, ownerUID: "new-owner" },
    })
    card()
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "75" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Save org spending limits" })
      ).toBeNull()
    )
    expect(mocks.save).toHaveBeenCalledOnce()
  })
  it("clears funding consent when the same org moves to another funding owner", () => {
    const [snapshot, setSnapshot] = createSignal({
      ...mocks.snapshot!,
      ownerFunded: false,
    })
    spendSnapshotAccessor = snapshot
    card()
    const consent = screen.getByLabelText(/I authorize this org/)
    const fund = screen.getByRole("button", {
      name: "Use my Pro plan for this org",
    })
    fireEvent.click(consent)
    flush()
    expect(fund).toBeEnabled()
    setSnapshot({ ...snapshot(), ownerUID: "new-owner" })
    flush()
    expect(consent).not.toBeChecked()
    expect(fund).toBeDisabled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("ignores refresh completion after management authority is lost", async () => {
    const [canManage, setCanManage] = createSignal(true)
    let complete!: (result: unknown) => void
    mocks.refetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    card(canManage)
    const input = screen.getByLabelText("Monthly org spending limit (USD)")
    fireEvent.input(input, { target: { value: "75" } })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    setCanManage(false)
    flush()
    complete({
      isSuccess: true,
      data: { ...mocks.snapshot!, orgLimitCreditUnits: 75_000_000_000 },
    })
    await Promise.resolve()
    expect(input).toBeDisabled()
    expect(input).toHaveValue("60")
    expect(
      screen.queryByRole("button", { name: "Save org spending limits" })
    ).toBeNull()
    expect(notifyError).not.toHaveBeenCalled()
  })
  it("drops removed members from pending edits while preserving a valid org change", async () => {
    const [snapshot, setSnapshot] = createSignal(mocks.snapshot)
    spendSnapshotAccessor = snapshot
    card()
    fireEvent.input(screen.getByLabelText(/Monthly limit for/), {
      target: { value: "" },
    })
    flush()
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeDisabled()
    setSnapshot({ ...mocks.snapshot!, members: [] })
    flush()
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "75" },
    })
    flush()
    const save = screen.getByRole("button", {
      name: "Save org spending limits",
    })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 75000000000,
        memberLimits: [],
      })
    )
  })
  it("explains an invalid org cap and clears the error after correction", () => {
    card()
    const input = screen.getByLabelText("Monthly org spending limit (USD)")
    fireEvent.input(input, { target: { value: "" } })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid org limit"
    )
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeDisabled()
    fireEvent.input(input, { target: { value: "75" } })
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeEnabled()
  })
  it("explains an invalid edited default member cap", () => {
    card()
    const input = screen.getByLabelText("Default monthly member limit (USD)")
    fireEvent.input(input, { target: { value: "" } })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid default member limit"
    )
    fireEvent.input(input, { target: { value: "20" } })
    flush()
    expect(screen.queryByText(/Enter a valid default member limit/)).toBeNull()
  })
  it("updates only the changed org cap without converting member defaults into overrides", async () => {
    card()
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "75" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 75000000000,
        memberLimits: [],
      })
    )
    expect(screen.getByText(/Org usage: \$4.00. Reserved: \$2.00/)).toBeTruthy()
  })
  it("uses the resolved credit rate when editing limits", async () => {
    card(true, 2_000_000_000)
    expect(screen.getByText(/Org usage: \$2.00. Reserved: \$1.00/)).toBeTruthy()
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "75" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 150000000000,
        memberLimits: [],
      })
    )
  })
  it("keeps an exact prefilled cap when automatic mode is disabled", async () => {
    mocks.snapshot!.orgLimitCreditUnits = 1
    card(true, 3)
    fireEvent.click(
      screen.getByLabelText("Keep the org cap equal to the included allowance")
    )
    flush()
    const save = screen.getByRole("button", {
      name: "Save org spending limits",
    })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 1,
        memberLimits: [],
      })
    )
  })
  it("prefills and edits tiny org, default, and member caps as exact plain USD decimals", async () => {
    mocks.snapshot!.orgLimitCreditUnits = 1
    mocks.snapshot!.defaultMemberLimitCreditUnits = 2
    mocks.snapshot!.members[0]!.limitCreditUnits = 3
    card()
    const org = screen.getByLabelText(
      "Monthly org spending limit (USD)"
    ) as HTMLInputElement
    const defaults = screen.getByLabelText(
      "Default monthly member limit (USD)"
    ) as HTMLInputElement
    const member = screen.getByLabelText(
      "Monthly limit for Alex (USD)"
    ) as HTMLInputElement
    expect([org.value, defaults.value, member.value]).toEqual([
      "0.000000001",
      "0.000000002",
      "0.000000003",
    ])
    fireEvent.input(org, { target: { value: "0.000000002" } })
    flush()
    fireEvent.input(defaults, { target: { value: "0.000000003" } })
    flush()
    fireEvent.input(member, { target: { value: "0.000000004" } })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 2,
        defaultMemberLimitCreditUnits: 3,
        memberLimits: [{ userUID: "member", limitCreditUnits: 4 }],
      })
    )
  })
  it("round-trips canonical repeating USD prefills without changing authorizations", async () => {
    mocks.snapshot!.orgLimitCreditUnits = 1
    mocks.snapshot!.defaultMemberLimitCreditUnits = 2
    mocks.snapshot!.members[0]!.limitCreditUnits = 4
    card(true, 3)
    const org = screen.getByLabelText(
      "Monthly org spending limit (USD)"
    ) as HTMLInputElement
    const defaults = screen.getByLabelText(
      "Default monthly member limit (USD)"
    ) as HTMLInputElement
    const member = screen.getByLabelText(
      "Monthly limit for Alex (USD)"
    ) as HTMLInputElement
    expect([org.value, defaults.value, member.value]).toEqual([
      "0.333333333333333333",
      "0.666666666666666666",
      "1.333333333333333333",
    ])
    for (const input of [org, defaults, member])
      fireEvent.input(input, { target: { value: input.value } })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 1,
        defaultMemberLimitCreditUnits: 2,
        memberLimits: [{ userUID: "member", limitCreditUnits: 4 }],
      })
    )
  })
  it("rejects an edited repeating decimal that would require rounding the authorization", () => {
    mocks.snapshot!.orgLimitCreditUnits = 1
    card(true, 3)
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "0.333333333333333334" },
    })
    flush()
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeDisabled()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("returns a member override to the shared default without changing either org cap", async () => {
    card()
    fireEvent.click(
      screen.getByRole("button", { name: "Use default member limit" })
    )
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        memberLimits: [{ userUID: "member", limitCreditUnits: null }],
      })
    )
  })
  it("saves an edited sub-cent cap using exact credit precision", async () => {
    card()
    fireEvent.input(screen.getByLabelText("Monthly org spending limit (USD)"), {
      target: { value: "3.000003" },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Save org spending limits" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitCreditUnits: 3_000_003_000,
        memberLimits: [],
      })
    )
  })
  it("identifies the member field that blocks saving", () => {
    card()
    fireEvent.input(screen.getByLabelText("Monthly limit for Alex (USD)"), {
      target: { value: "" },
    })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent("valid member limit")
    expect(
      screen.getByRole("button", { name: "Save org spending limits" })
    ).toBeDisabled()
  })
  it("keeps non-owner controls read-only", () => {
    card(false)
    expect(
      (
        screen.getByLabelText(
          "Monthly org spending limit (USD)"
        ) as HTMLInputElement
      ).disabled
    ).toBe(true)
    expect(
      screen.queryByRole("button", { name: "Save org spending limits" })
    ).toBeNull()
    expect(screen.getByLabelText("Monthly limit for Alex (USD)")).toBeTruthy()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("blocks exponent and partial amounts before sending a spending authorization", () => {
    card()
    const amount = screen.getByLabelText("Monthly org spending limit (USD)")
    fireEvent.input(amount, { target: { value: "1e3" } })
    flush()
    expect(
      screen
        .getByRole("button", { name: "Save org spending limits" })
        .hasAttribute("disabled")
    ).toBe(true)
    fireEvent.input(amount, { target: { value: "25." } })
    flush()
    expect(
      screen
        .getByRole("button", { name: "Save org spending limits" })
        .hasAttribute("disabled")
    ).toBe(true)
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("requires separate consent before binding an existing org to the owner's wallet", async () => {
    mocks.snapshot = { ...mocks.snapshot!, ownerFunded: false, members: [] }
    card()
    const fund = screen.getByRole("button", {
      name: "Use my Pro plan for this org",
    })
    expect(fund.hasAttribute("disabled")).toBe(true)
    fireEvent.click(screen.getByLabelText(/I authorize this org/))
    flush()
    fireEvent.click(fund)
    flush()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith("org", {
        orgLimitAutomatic: true,
        defaultMemberLimitAutomatic: true,
        memberLimits: [],
      })
    )
  })
  it.each(["resolved error", "rejected read"])(
    "reports successful funding with a %s refresh as unverified",
    async (failure) => {
      const error = new Error("Funding refresh denied")
      mocks.snapshot = { ...mocks.snapshot!, ownerFunded: false, members: [] }
      if (failure === "resolved error")
        mocks.refetch.mockResolvedValue({ isSuccess: false, error })
      else mocks.refetch.mockRejectedValue(error)
      card()
      const consent = screen.getByLabelText(/I authorize this org/)
      fireEvent.click(consent)
      flush()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Use my Pro plan for this org",
        })
      )
      flush()
      await waitFor(() =>
        expect(notifyError).toHaveBeenCalledWith(error, expect.anything(), {
          operation: "Unable to verify org funding",
          where: "Settings › Org usage",
        })
      )
      expect(mocks.save).toHaveBeenCalledOnce()
      expect(consent).not.toBeChecked()
      expect(
        screen.getByRole("button", {
          name: "Use my Pro plan for this org",
        })
      ).toBeDisabled()
    }
  )
  it.each([false, true])(
    "requires the refreshed ownerFunded=%s state before reporting funding success",
    async (ownerFunded) => {
      const changed = vi.fn()
      mocks.snapshot = { ...mocks.snapshot!, ownerFunded: false, members: [] }
      mocks.refetch.mockResolvedValue({
        isSuccess: true,
        data: { ...mocks.snapshot, ownerFunded },
      })
      card(true, 1_000_000_000, "org", changed)
      const consent = screen.getByLabelText(/I authorize this org/)
      fireEvent.click(consent)
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Use my Pro plan for this org" })
      )
      flush()
      await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
      if (ownerFunded) {
        await waitFor(() => expect(changed).toHaveBeenCalledOnce())
        expect(notifyError).not.toHaveBeenCalled()
      } else {
        await waitFor(() =>
          expect(notifyError).toHaveBeenCalledWith(
            expect.any(Error),
            expect.anything(),
            {
              operation: "Unable to verify org funding",
              where: "Settings › Org usage",
            }
          )
        )
        expect(changed).not.toHaveBeenCalled()
      }
      expect(consent).not.toBeChecked()
      expect(mocks.save).toHaveBeenCalledOnce()
    }
  )
  it("reports a rejected funding mutation as a funding failure without refreshing", async () => {
    const error = new Error("Funding rejected")
    mocks.snapshot = { ...mocks.snapshot!, ownerFunded: false, members: [] }
    mocks.save.mockRejectedValue(error)
    card()
    const consent = screen.getByLabelText(/I authorize this org/)
    fireEvent.click(consent)
    flush()
    fireEvent.click(
      screen.getByRole("button", {
        name: "Use my Pro plan for this org",
      })
    )
    flush()
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(error, expect.anything(), {
        operation: "Unable to fund the org from your plan",
        where: "Settings › Org usage",
      })
    )
    expect(mocks.refetch).not.toHaveBeenCalled()
    expect(consent).toBeChecked()
  })
  it("tracks identity on a cold mount without reading pending query data", () => {
    const [pending, setPending] = createSignal(true)
    queryPendingAccessor = pending
    expect(() => card()).not.toThrow()
    setPending(false)
    flush()
    expect(
      screen.getByLabelText("Monthly org spending limit (USD)")
    ).toHaveValue("60")
  })

  it("fails closed when spending controls cannot be verified", () => {
    mocks.error = true
    card()
    expect(screen.getByRole("alert")).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Save org spending limits" })
    ).toBeNull()
    expect(mocks.save).not.toHaveBeenCalled()
  })
})
