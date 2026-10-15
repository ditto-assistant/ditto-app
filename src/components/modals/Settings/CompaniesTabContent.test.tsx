/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CompaniesTabContent from "./CompaniesTabContent"

type Company = {
  id: string
  name: string
  slug: string
  description: string
  createdAt: string
  kind: string
  mainKgID: string
  role: string
}
type Member = {
  id: string
  userUid: string
  email: string
  name: string
  handle: string
  role: string
  status: string
  createdAt: string
}

type Query<T> = {
  data: T | undefined
  isSuccess: boolean
  isPending: boolean
  isLoading: boolean
  isError: boolean
  error: unknown
}

const mocks = vi.hoisted(() => ({
  revision: (() => 0) as () => number,
  refresh: () => {},
  uid: "user-a" as string | undefined,
  companies: undefined as Query<{ companies: Company[] }> | undefined,
  members: undefined as Query<{ members: Member[] }> | undefined,
  mutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  tier: 1,
  companyUsage: undefined as
    | { resource: string; limit: number; used: number }
    | undefined,
}))

function query<T>(read: () => Query<T>) {
  return {
    get data() {
      mocks.revision()
      return read().data
    },
    get isSuccess() {
      mocks.revision()
      return read().isSuccess
    },
    get isPending() {
      mocks.revision()
      return read().isPending
    },
    get isLoading() {
      mocks.revision()
      return read().isLoading
    },
    get isError() {
      mocks.revision()
      return read().isError
    },
    get error() {
      mocks.revision()
      return read().error
    },
    refetch: vi.fn(),
  }
}

const success = <T,>(data: T): Query<T> => ({
  data,
  isSuccess: true,
  isPending: false,
  isLoading: false,
  isError: false,
  error: undefined,
})
const pending = <T,>(): Query<T> => ({
  data: undefined,
  isSuccess: false,
  isPending: true,
  isLoading: true,
  isError: false,
  error: undefined,
})

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertTriangle: Icon,
    ArrowRightLeft: Icon,
    Building2: Icon,
    Check: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    Copy: Icon,
    Link2: Icon,
    Lock: Icon,
    Pencil: Icon,
    Plus: Icon,
    ShieldCheck: Icon,
    Trash2: Icon,
    X: Icon,
  }
})
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@solidjs/router", () => ({ useSearchParams: () => [{}] }))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string, values?: Record<string, string>) =>
    Object.entries(values ?? {}).reduce(
      (text, [key, replacement]) => text.replace(`{{${key}}}`, replacement),
      value
    ),
}))
vi.mock("@/components/ui/button", () => ({
  Button: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
}))
vi.mock("@/components/ui/input", () => ({
  Input: (props: JSX.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}))
vi.mock("@/components/ui/label", () => ({
  Label: (props: JSX.LabelHTMLAttributes<HTMLLabelElement>) => (
    <label {...props} />
  ),
}))
vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { children: JSX.Element }) => <>{props.children}</>,
  DialogContent: (props: { children: JSX.Element }) => <>{props.children}</>,
  DialogDescription: (props: { children: JSX.Element }) => (
    <>{props.children}</>
  ),
  DialogFooter: (props: { children: JSX.Element }) => <>{props.children}</>,
  DialogHeader: (props: { children: JSX.Element }) => <>{props.children}</>,
  DialogTitle: (props: { children: JSX.Element }) => <>{props.children}</>,
}))
vi.mock("@/components/ui/ErrorState", () => ({
  default: () => <div>Error</div>,
}))
vi.mock("./GraphManagementCard", () => ({
  default: (props: { name: string }) => <div>{props.name}</div>,
}))
vi.mock("./UpgradeHandleSection", () => ({ default: () => null }))
vi.mock("@/api/companies", () => ({
  joinLinkFor: () => "https://example.test/join",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      mocks.revision()
      return mocks.uid ? { uid: mocks.uid } : undefined
    },
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isLoading: false,
    isPending: false,
    data: { handle: "user" },
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/usePlanTierName", () => ({
  COMPANY_TIER: 1,
  useCompanyTierName: () => () => "Hero",
}))
vi.mock("@/hooks/useEntitlements", () => ({
  useEntitlements: () => query(() => success({ entitlements: [] })),
  usageFor: () => mocks.companyUsage,
}))
vi.mock("@/api/entitlements", () => ({
  atLimit: () => false,
  usageLabel: () => "",
  RESOURCE_COMPANY: "company",
}))
vi.mock("@/lib/effective-plan-tier", () => ({
  effectivePlanTier: () => mocks.tier,
}))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: async () => true }))
vi.mock("@/hooks/useAppStore", () => ({
  useCompanyGraphs: () => query(() => success({ graphs: [] })),
  useCreateDedicatedGraph: mocks.mutation,
  useProvisionCompanyGraph: mocks.mutation,
}))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => query(() => mocks.companies!),
  useCompanyMembers: () => query(() => mocks.members!),
  useCompanyDomains: () => query(() => success({ domains: [] })),
  useCompanyInvites: () => query(() => success({ invites: [] })),
  useCompanyInviteLinks: () => query(() => success({ links: [] })),
  useCompanyMCPConnectionRequests: () => query(() => success({ requests: [] })),
  useCompanyMetrics: () =>
    query(() => success({ currentSubscribers: 0, series: [] })),
  useCompanyLifecycle: () =>
    query(() =>
      success({ apps: 0, graphs: 0, keys: 0, members: 0, domains: 0 })
    ),
  useMyCompanyInvitations: () => query(() => success({ invitations: [] })),
  useCompanyJoinOptions: () => query(() => success({ companies: [] })),
  useCreateCompany: mocks.mutation,
  useAddCompanyMember: mocks.mutation,
  useRemoveCompanyMember: mocks.mutation,
  useUpdateCompanyMember: mocks.mutation,
  useRevokeCompanyInvite: mocks.mutation,
  useAddCompanyDomain: mocks.mutation,
  useDeleteCompanyDomain: mocks.mutation,
  useUpdateCompanySlug: mocks.mutation,
  useUpdateCompany: mocks.mutation,
  usePromoteCompanyToTeam: mocks.mutation,
  useReviewCompanyMCPConnectionRequest: mocks.mutation,
  useDeleteCompany: mocks.mutation,
  useMergeCompany: mocks.mutation,
  useCreateCompanyInviteLink: mocks.mutation,
  useRevokeCompanyInviteLink: mocks.mutation,
  useRespondToCompanyInvitation: mocks.mutation,
  useJoinCompanyByDomain: mocks.mutation,
}))

const company = (id: string, name: string): Company => ({
  id,
  name,
  slug: id,
  description: "",
  createdAt: "",
  kind: "company",
  mainKgID: "",
  role: "owner",
})
const member = (id: string, name: string): Member => ({
  id,
  name,
  userUid: id,
  email: `${id}@example.test`,
  handle: id,
  role: "member",
  status: "active",
  createdAt: "",
})

function refreshableState() {
  const [revision, setRevision] = createSignal(0)
  mocks.revision = revision
  mocks.refresh = () => setRevision((value) => value + 1)
}

describe("CompaniesTabContent retained query lists", () => {
  beforeEach(() => {
    refreshableState()
    mocks.uid = "user-a"
    mocks.companies = success({
      companies: [company("alpha", "Alpha"), company("beta", "Beta")],
    })
    mocks.members = success({ members: [member("member-1", "Maya")] })
  })
  afterEach(cleanup)

  it("keeps an expanded keyed company panel, focused name draft, and member row across pending and a reordered same-scope refresh", async () => {
    render(() => <CompaniesTabContent />)
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }))
    fireEvent.click(screen.getByRole("button", { name: "Edit company name" }))
    const draft = screen.getByDisplayValue("Alpha")
    fireEvent.input(draft, { target: { value: "Unsaved Alpha" } })
    draft.focus()
    const originalPanel = draft.closest(".border-t")
    const originalMember = (await screen.findByText("Maya")).closest("div.flex")

    mocks.companies = pending()
    mocks.members = pending()
    mocks.refresh()
    await waitFor(() => {
      expect(screen.getByDisplayValue("Unsaved Alpha")).toBe(draft)
      expect(document.activeElement).toBe(draft)
      expect(screen.getByText("Maya").closest("div.flex")).toBe(originalMember)
    })

    mocks.companies = success({
      companies: [
        company("beta", "Beta"),
        company("alpha", "Alpha server rename"),
      ],
    })
    mocks.members = success({ members: [member("member-1", "Maya refreshed")] })
    mocks.refresh()
    await waitFor(() => {
      expect(screen.getByDisplayValue("Unsaved Alpha")).toBe(draft)
      expect(draft.closest(".border-t")).toBe(originalPanel)
      expect(screen.getByText("Maya refreshed").closest("div.flex")).toBe(
        originalMember
      )
    })
  })

  it("clears A and adopts both cached and delayed B data after a UID change", async () => {
    const cachedA = mocks.companies!
    render(() => <CompaniesTabContent />)
    expect(screen.getByText("Alpha")).toBeInTheDocument()

    // The old A query can remain successful for a turn after auth changes. It
    // must be cleared, never adopted under B's scope.
    mocks.uid = "user-b"
    mocks.refresh()
    await waitFor(() =>
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument()
    )

    // The B query can already have a successful cache entry after that clear.
    mocks.companies = success({ companies: [company("beta", "Beta cached")] })
    mocks.refresh()
    await waitFor(() => {
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument()
      expect(screen.getByText("Beta cached")).toBeInTheDocument()
    })

    // A later UID-B visit can begin cold. It must first clear B's old list,
    // then adopt the successful B result that arrives after pending.
    mocks.uid = "user-a"
    mocks.companies = pending()
    mocks.refresh()
    await waitFor(() =>
      expect(screen.queryByText("Beta cached")).not.toBeInTheDocument()
    )

    mocks.uid = "user-b"
    mocks.refresh()
    await waitFor(() =>
      expect(screen.queryByText("Beta cached")).not.toBeInTheDocument()
    )

    mocks.companies = success({ companies: [company("beta", "Beta delayed")] })
    mocks.refresh()
    await screen.findByText("Beta delayed")

    // A may return to its own prior cache; it is distinct from the B result
    // that was rejected during the account change above.
    mocks.uid = "user-a"
    mocks.companies = cachedA
    mocks.refresh()
    await waitFor(() => {
      expect(screen.queryByText("Beta delayed")).not.toBeInTheDocument()
      expect(screen.getByText("Alpha")).toBeInTheDocument()
    })
  })

  it("clears retained companies on authorization loss and successful empty data", async () => {
    render(() => <CompaniesTabContent />)
    expect(screen.getByText("Alpha")).toBeInTheDocument()

    mocks.companies = {
      ...pending(),
      isError: true,
      error: new Error("HTTP 403"),
    }
    mocks.refresh()
    await waitFor(() =>
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument()
    )

    mocks.companies = success({
      companies: [company("alpha", "Alpha again")],
    })
    mocks.refresh()
    await screen.findByText("Alpha again")
    mocks.companies = success({ companies: [] })
    mocks.refresh()
    await waitFor(() =>
      expect(screen.queryByText("Alpha again")).not.toBeInTheDocument()
    )
  })
})

describe("CompaniesTabContent role controls", () => {
  beforeEach(() => {
    refreshableState()
    mocks.uid = "user-a"
    mocks.companies = success({ companies: [company("acme", "Acme")] })
    mocks.members = success({ members: [] })
  })
  afterEach(cleanup)

  it("gives the member and invite-link role controls distinct names", () => {
    render(() => <CompaniesTabContent />)

    fireEvent.click(screen.getByRole("button", { name: /Acme/ }))

    expect(
      screen.getByRole("combobox", { name: "Member invite role" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: "Invite link role" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: "Role" })).toBeNull()
  })
})

// DITTO-829: a versioned Pro subscriber can keep a legacy tier below the
// company tier. The plan's company entitlement, not that tier, decides.
describe("CompaniesTabContent company creation gate", () => {
  const upgrade = /Upgrade to the .* plan to create a team company/
  beforeEach(() => {
    refreshableState()
    mocks.uid = "user-a"
    mocks.companies = success({ companies: [] })
    mocks.members = success({ members: [] })
  })
  afterEach(() => {
    mocks.tier = 1
    mocks.companyUsage = undefined
    cleanup()
  })

  it("offers creation when the plan grants companies below the legacy tier", () => {
    mocks.tier = 0
    mocks.companyUsage = { resource: "company", limit: 1, used: 0 }
    render(() => <CompaniesTabContent />)
    expect(screen.getByPlaceholderText("Acme Inc")).toBeInTheDocument()
    expect(screen.queryByText(upgrade)).toBeNull()
  })

  it("asks to upgrade when the plan grants no companies", () => {
    mocks.tier = 0
    mocks.companyUsage = { resource: "company", limit: 0, used: 0 }
    render(() => <CompaniesTabContent />)
    expect(screen.getByText(upgrade)).toBeInTheDocument()
    expect(screen.queryByPlaceholderText("Acme Inc")).toBeNull()
  })

  it("falls back to the legacy tier before entitlements load", () => {
    mocks.tier = 1
    mocks.companyUsage = undefined
    render(() => <CompaniesTabContent />)
    expect(screen.getByPlaceholderText("Acme Inc")).toBeInTheDocument()
  })
})
