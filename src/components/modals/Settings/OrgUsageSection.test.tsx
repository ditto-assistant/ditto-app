/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import OrgUsageSection from "./OrgUsageSection"
import { DittoHTTPError } from "@/types/errors"
import type { BillingResources } from "@/api/billingResources"
import { resourcesFixture } from "./resourceBilling.test.fixtures"

vi.mock("./AutoTopUpCard", () => ({
  default: (props: { companyId?: string }) => (
    <div data-testid="org-auto-top-up">{props.companyId}</div>
  ),
}))
vi.mock("./ResourceUsageCard", () => ({
  default: () => <div>Resource usage</div>,
}))
vi.mock("./ResourcePlanCard", () => ({
  default: (props: { canManage?: boolean }) => (
    <div data-testid="org-plan-manager" data-manage={String(props.canManage)}>
      Resource plans
    </div>
  ),
}))
vi.mock("./OrgSpendControlsCard", () => ({
  default: (props: { canManage: boolean }) => (
    <div data-testid="org-spend-manager" data-manage={String(props.canManage)}>
      Org spending limits
    </div>
  ),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: (companyId?: () => string) => ({
    snapshot: () =>
      !companyId && mocks.personalUnavailable
        ? undefined
        : !companyId && mocks.personalBilling
          ? mocks.personalBilling
          : mocks.billing,
    query: {
      get isSuccess() {
        return mocks.billing !== undefined && !mocks.billingError
      },
      get isError() {
        return !companyId && mocks.personalUnavailable
          ? mocks.personalError
          : mocks.billingError
      },
      get error() {
        return mocks.billingErrorStatus
          ? new DittoHTTPError(
              mocks.billingErrorStatus,
              "Billing status denied"
            )
          : undefined
      },
      refetch: mocks.refetchBilling,
    },
  }),
}))

const mocks = vi.hoisted(() => ({
  billing: undefined as BillingResources | undefined,
  personalBilling: undefined as BillingResources | undefined,
  personalUnavailable: false,
  personalError: false,
  billingError: false,
  billingErrorStatus: 0,
  legacyDataError: undefined as Error | undefined,
  refetchBilling: vi.fn(),
  transfer: vi.fn(),
  queryOptions: vi.fn(),
  companies: [] as unknown[],
  credits: {
    balanceTokens: 1_750_000,
    balanceMillicents: 0,
    allowances: [
      {
        memberUid: "me",
        period: "monthly",
        limitTokens: 2_000_000,
        usedTokens: 500_000,
        enabled: true,
      },
    ],
    purchases: [],
    canManage: true,
  },
  usage: {
    rows: [
      {
        bucket: "ditto",
        calls: 4,
        dittoTokens: 900,
        listPriceTokens: 900,
        byokListPriceTokens: 0,
        promptTokens: 1,
        completionTokens: 1,
      },
      {
        bucket: "byok",
        calls: 2,
        dittoTokens: 0,
        listPriceTokens: 0,
        byokListPriceTokens: 300,
        promptTokens: 1,
        completionTokens: 1,
      },
    ],
  },
}))

let authUserAccessor = () => ({ uid: "me" })
let companiesAccessor = () => mocks.companies

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    ArrowRightLeft: Icon,
    Building2: Icon,
    Loader2: Icon,
  }
})

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: authUserAccessor, isLoading: () => false }),
}))

vi.mock("@/api/orgInference", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/orgInference")>()
  return { ...actual, transferCompanyCredits: mocks.transfer }
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: {
    url: string | (() => string)
    enabled?: boolean | (() => boolean)
  }) => {
    mocks.queryOptions(opts)
    return {
      get data() {
        const url = typeof opts.url === "function" ? opts.url() : opts.url
        if (url === "/api/v5/companies") {
          return { companies: companiesAccessor() }
        }
        if (url.endsWith("/credits")) return mocks.credits
        if (url.includes("/usage")) return mocks.usage
        return undefined
      },
      isLoading: false,
      isPending: false,
      isSuccess: true,
      get error() {
        return mocks.legacyDataError
      },
      get isError() {
        return !!mocks.legacyDataError
      },
      refetch: vi.fn(),
    }
  },
}))

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <OrgUsageSection />
    </QueryClientProvider>
  ))
}

const acme = {
  id: "c1",
  slug: "acme",
  name: "Acme",
  kind: "company",
  role: "owner",
  description: "",
  createdAt: "",
  mainKgID: "",
}

describe("OrgUsageSection", () => {
  it("waits for the org credit rate before offering personal-Pro-owner spend controls", () => {
    mocks.companies = [acme]
    mocks.billing = undefined
    mocks.personalBilling = resourcesFixture({
      billingModel: "flexible_credits",
      planKey: "pro",
    })
    mocks.billingError = false
    renderSection()
    expect(screen.getByText("Loading organization billing status")).toBeTruthy()
    expect(screen.queryByTestId("org-spend-manager")).toBeNull()
    mocks.personalBilling = undefined
  })
  it.each([
    { bound: true, funder: "me", canManage: true },
    { bound: true, funder: "another-owner", canManage: false },
    { bound: false, funder: undefined, canManage: true },
  ])(
    "uses enrolled funding ownership while preserving unbound org enrollment: $bound/$funder",
    ({ bound, funder, canManage }) => {
      mocks.companies = [acme]
      mocks.billing = resourcesFixture({
        billingModel: "flexible_credits",
        planKey: "pro",
        ownerFunded: bound,
        fundingOwnerUID: funder,
      })
      renderSection()
      expect(screen.getByTestId("org-spend-manager")).toHaveAttribute(
        "data-manage",
        String(canManage)
      )
      expect(screen.getByTestId("org-plan-manager")).toHaveAttribute(
        "data-manage",
        String(canManage)
      )
    }
  )
  beforeEach(() => {
    mocks.billingErrorStatus = 0
    mocks.legacyDataError = undefined
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.billingError = false
    mocks.personalUnavailable = false
    mocks.personalError = false
    mocks.personalBilling = undefined
    vi.clearAllMocks()
    mocks.companies = []
    authUserAccessor = () => ({ uid: "me" })
    companiesAccessor = () => mocks.companies
  })
  it("keeps organization financial controls read-only while funding status is unavailable", () => {
    mocks.billing = undefined
    mocks.companies = [acme]
    renderSection()
    expect(screen.getByTestId("org-plan-manager")).toHaveAttribute(
      "data-manage",
      "false"
    )
    expect(screen.queryByTestId("org-spend-manager")).toBeNull()
    expect(screen.queryByTestId("org-auto-top-up")).toBeNull()
    const opts = mocks.queryOptions.mock.calls
      .map(([opts]) => opts)
      .find(
        (opts) =>
          typeof opts.url === "function" && opts.url().includes("/usage")
      )
    expect(opts.enabled()).toBe(false)
  })
  it.each([0, 403])(
    "retains independent read-only legacy balance and usage when billing fails (%s)",
    (status) => {
      mocks.billingErrorStatus = status
      mocks.billing = undefined
      mocks.billingError = true
      mocks.companies = [acme]
      renderSection()
      expect(
        screen.getByText("Couldn't load organization billing status")
      ).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }))
      expect(mocks.refetchBilling).toHaveBeenCalledOnce()
      expect(screen.getByText(/1,750,000/)).toBeTruthy()
      expect(screen.queryByTestId("org-auto-top-up")).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Transfer credits to org" })
      ).toBeNull()
      const options = mocks.queryOptions.mock.calls.map(([opts]) => opts)
      expect(
        options
          .find(
            (opts) =>
              typeof opts.url === "function" && opts.url().includes("/usage")
          )
          .enabled()
      ).toBe(true)
      expect(screen.getByTestId("org-plan-manager")).toHaveAttribute(
        "data-manage",
        "false"
      )
    }
  )
  it.each([401, 403])(
    "does not show legacy balances when the legacy endpoints themselves deny access (%s)",
    (status) => {
      mocks.billing = undefined
      mocks.billingError = true
      mocks.billingErrorStatus = 403
      mocks.legacyDataError = new DittoHTTPError(status, "Legacy read denied")
      mocks.companies = [acme]
      renderSection()
      expect(screen.queryByText(/1,750,000/)).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Transfer credits to org" })
      ).toBeNull()
    }
  )
  it("keeps legacy org admins read-only while allowing flexible org admins", () => {
    mocks.companies = [{ ...acme, role: "admin" }]
    renderSection()
    expect(screen.getByTestId("org-plan-manager")).toHaveAttribute(
      "data-manage",
      "false"
    )
  })
  it("keeps a legacy-funded org on its own controls when its owner has flexible Pro", () => {
    mocks.personalBilling = resourcesFixture({
      billingModel: "flexible_credits",
      planKey: "pro",
    })
    mocks.companies = [acme]
    renderSection()
    expect(screen.getByText(/1,750,000/)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Transfer credits to org" })
    ).toBeTruthy()
    expect(screen.queryByTestId("org-spend-manager")).toBeNull()
  })
  it.each([false, true])(
    "does not block a legacy org on its owner's personal billing (error=%s)",
    (error) => {
      mocks.personalUnavailable = true
      mocks.personalError = error
      mocks.companies = [acme]
      renderSection()
      expect(screen.getByText(/1,750,000/)).toBeTruthy()
      expect(
        screen.queryByText("Loading organization billing status")
      ).toBeNull()
      expect(
        screen.queryByText("Couldn't load organization billing status")
      ).toBeNull()
      expect(
        screen.getByRole("button", { name: "Transfer credits to org" })
      ).toBeTruthy()
    }
  )
  it("keeps the authoritative legacy balance and transfer visible after a background billing refresh fails", () => {
    mocks.billingError = true
    mocks.companies = [acme]
    renderSection()
    expect(screen.getByText(/1,750,000/)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Transfer credits to org" })
    ).toBeTruthy()
  })
  it.each([false, true])(
    "shows personal owner billing %s recovery before hiding spend controls",
    (failed) => {
      mocks.billing = resourcesFixture({
        status: "unfunded",
        billingModel: "flexible_credits",
        ownerFunded: false,
      })
      mocks.personalUnavailable = true
      mocks.personalError = failed
      mocks.billingError = failed
      mocks.companies = [acme]
      renderSection()
      expect(
        screen.getByText(
          failed
            ? "Couldn't load organization billing status"
            : "Loading organization billing status"
        )
      ).toBeTruthy()
      expect(screen.queryByTestId("org-spend-manager")).toBeNull()
      if (failed) {
        fireEvent.click(
          screen.getByRole("button", { name: /retry|try again/i })
        )
        expect(mocks.refetchBilling).toHaveBeenCalledOnce()
      }
    }
  )
  it("does not render legacy transfer controls for an unfunded flexible org", () => {
    mocks.billing = resourcesFixture({
      status: "unfunded",
      billingModel: "flexible_credits",
      ownerFunded: false,
      planKey: "pro",
    })
    mocks.companies = [acme]
    renderSection()
    expect(screen.queryByText(/Move credits/)).toBeNull()
    const opts = mocks.queryOptions.mock.calls
      .map(([opts]) => opts)
      .find(
        (opts) =>
          typeof opts.url === "function" && opts.url().includes("/usage")
      )
    expect(opts.enabled()).toBe(false)
  })
  it("disables the hidden legacy usage query for an owner-funded org", () => {
    mocks.billing = resourcesFixture({ ownerFunded: true })
    mocks.companies = [acme]
    renderSection()
    const opts = mocks.queryOptions.mock.calls
      .map(([opts]) => opts)
      .find(
        (opts) =>
          typeof opts.url === "function" && opts.url().includes("/usage")
      )
    expect(opts.enabled()).toBe(false)
  })
  it("replaces the independent org balance and top-up controls with owner spend caps", () => {
    mocks.billing = resourcesFixture({
      billingModel: "flexible_credits",
      ownerFunded: true,
      fundingOwnerUID: "me",
      planKey: "pro",
    })
    mocks.companies = [
      { id: "org-1", name: "Team", role: "owner", kind: "company" },
    ]
    renderSection()
    expect(screen.getByText("Org spending limits")).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: "Transfer credits to org" })
    ).toBeNull()
    expect(screen.queryByTestId("org-auto-top-up")).toBeNull()
    expect(screen.queryByText(/Balance:.*credits/)).toBeNull()
  })

  it.each(["owner", "admin", "member"])(
    "offers personal top-up access only to the actual funding owner (%s)",
    (role) => {
      mocks.billing = resourcesFixture({
        billingModel: "flexible_credits",
        ownerFunded: true,
        fundingOwnerUID: "me",
        planKey: "pro",
      })
      mocks.companies = [{ id: "org-1", name: "Team", role, kind: "company" }]
      renderSection()
      expect(
        screen.getByText(
          "The funding owner manages auto-top-up in their personal Usage settings."
        )
      ).toBeTruthy()
      expect(
        screen.queryByRole("link", { name: "Manage personal auto-top-up" }) !==
          null
      ).toBe(role === "owner")
      expect(screen.queryByTestId("org-auto-top-up")).toBeNull()
    }
  )
  it("renders nothing for users without organizations", () => {
    mocks.companies = [{ ...acme, kind: "personal" }]
    renderSection()
    expect(screen.queryByText("Organizations")).toBeNull()
  })

  it("shows balance, the caller's allowance and BYOK legs labelled as unbilled", () => {
    mocks.companies = [acme]
    renderSection()
    expect(screen.getByText("Acme")).toBeInTheDocument()
    expect(screen.getByText(/1,750,000/)).toBeInTheDocument()
    expect(
      screen.getByText(/1,500,000 of 2,000,000 credits left/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Your keys · not billed by Ditto/)
    ).toBeInTheDocument()
  })

  it("lets an owner transfer credits to the org", async () => {
    mocks.companies = [acme]
    mocks.transfer.mockResolvedValue({
      ok: {
        balanceTokens: 2_500_000,
        transferredTokens: 1_000_000,
        paymentId: "p",
      },
    })
    renderSection()
    const input = screen.getByLabelText(/Credits to transfer to Acme/)
    fireEvent.input(input, { target: { value: "1,000,000" } })
    fireEvent.click(
      screen.getByRole("button", { name: /Transfer credits to org/ })
    )
    await waitFor(() =>
      expect(mocks.transfer).toHaveBeenCalledWith("c1", 1_000_000)
    )
  })

  it("hides the transfer control from non-owners", () => {
    mocks.companies = [{ ...acme, role: "member" }]
    renderSection()
    expect(
      screen.queryByRole("button", { name: /Transfer credits to org/ })
    ).toBeNull()
    expect(screen.queryByTestId("org-auto-top-up")).toBeNull()
  })

  it.each(["owner", "admin"])(
    "lets an organization %s manage its own automatic top-ups",
    (role) => {
      mocks.companies = [{ ...acme, role }]
      renderSection()
      expect(screen.getByTestId("org-auto-top-up")).toHaveTextContent("c1")
    }
  )

  it("does not carry a transfer draft across users when the same org reappears", async () => {
    const [authUser, setAuthUser] = createSignal({ uid: "user-a" })
    const [companies, setCompanies] = createSignal([acme])
    authUserAccessor = authUser
    companiesAccessor = companies
    renderSection()

    const input = screen.getByLabelText(/Credits to transfer to Acme/)
    fireEvent.input(input, { target: { value: "1,000,000" } })
    expect(input).toHaveValue("1,000,000")

    setAuthUser({ uid: "user-b" })
    // The user-scoped companies query has reloaded and still contains Acme.
    setCompanies([])
    setCompanies([acme])

    await waitFor(() => {
      expect(screen.getByLabelText(/Credits to transfer to Acme/)).toHaveValue(
        ""
      )
    })
  })
})
