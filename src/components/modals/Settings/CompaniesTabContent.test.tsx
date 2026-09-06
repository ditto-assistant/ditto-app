/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Company } from "@/api/companies"
import CompaniesTabContent from "./CompaniesTabContent"

const mocks = vi.hoisted(() => {
  const query = (data: unknown) => ({
    data,
    isLoading: false,
    isPending: false,
    isError: false,
    status: "success",
    refetch: vi.fn(),
  })
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false })

  return { query, mutation }
})

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [{}],
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () =>
    mocks.query({
      companies: [
        {
          id: "company-1",
          slug: "acme",
          name: "Acme",
          description: "",
          createdAt: "",
          kind: "company",
          mainKgID: "",
          role: "owner",
        } satisfies Company,
      ],
    }),
  useCompanyMembers: () => mocks.query({ members: [] }),
  useCompanyDomains: () => mocks.query({ domains: [] }),
  useCompanyInvites: () => mocks.query({ invites: [] }),
  useCompanyInviteLinks: () => mocks.query({ links: [] }),
  useCompanyMetrics: () => mocks.query({ currentSubscribers: 0, series: [] }),
  useCompanyLifecycle: () =>
    mocks.query({ apps: 0, graphs: 0, keys: 0, members: 0, domains: 0 }),
  useMyCompanyInvitations: () => mocks.query({ invitations: [] }),
  useCompanyJoinOptions: () => mocks.query({ companies: [] }),
  useCompanyMCPConnectionRequests: () => mocks.query({ requests: [] }),
  useReviewCompanyMCPConnectionRequest: mocks.mutation,
  useCreateCompany: mocks.mutation,
  useAddCompanyMember: mocks.mutation,
  useRemoveCompanyMember: mocks.mutation,
  useUpdateCompanyMember: mocks.mutation,
  useRevokeCompanyInvite: mocks.mutation,
  useAddCompanyDomain: mocks.mutation,
  useDeleteCompanyDomain: mocks.mutation,
  useUpdateCompanySlug: mocks.mutation,
  useUpdateCompany: mocks.mutation,
  useCreateCompanyInviteLink: mocks.mutation,
  useRevokeCompanyInviteLink: mocks.mutation,
  usePromoteCompanyToTeam: mocks.mutation,
  useDeleteCompany: mocks.mutation,
  useMergeCompany: mocks.mutation,
  useRespondToCompanyInvitation: mocks.mutation,
  useJoinCompanyByDomain: mocks.mutation,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1", email: "owner@acme.test" }),
  }),
}))

vi.mock("@/hooks/useAppStore", () => ({
  useCompanyGraphs: () => mocks.query({ graphs: [] }),
  useCreateDedicatedGraph: mocks.mutation,
  useProvisionCompanyGraph: mocks.mutation,
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.query({}),
}))

vi.mock("@/hooks/useEntitlements", () => ({
  useEntitlements: () => mocks.query({ entitlements: [] }),
  usageFor: () => undefined,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))

vi.mock("@/hooks/usePlanTierName", () => ({
  COMPANY_TIER: 2,
  useCompanyTierName: () => () => "Hero",
}))

vi.mock("@/lib/effective-plan-tier", () => ({
  effectivePlanTier: () => 0,
}))

vi.mock("./GraphManagementCard", () => ({
  default: () => <div data-testid="graph-management" />,
}))

vi.mock("./UpgradeHandleSection", () => ({
  default: () => <div data-testid="upgrade-handle" />,
}))

describe("CompaniesTabContent", () => {
  afterEach(() => cleanup())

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
