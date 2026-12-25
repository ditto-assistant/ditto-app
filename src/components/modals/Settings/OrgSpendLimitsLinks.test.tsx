/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import OrgSpendLimitsLinks from "./OrgSpendLimitsLinks"

const mocks = vi.hoisted(() => ({
  companies: [] as Array<Record<string, unknown>>,
  canOpen: true,
}))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    status: "success",
    data: { companies: mocks.companies },
  }),
}))
vi.mock("@/hooks/useOrgSpendLimitsLink", () => ({
  useOrgSpendLimitsLink: () => () => mocks.canOpen,
}))

const company = (id: string, role: string, kind = "company") => ({
  id,
  name: `Org ${id}`,
  slug: id,
  role,
  kind,
})

describe("OrgSpendLimitsLinks", () => {
  afterEach(() => {
    cleanup()
    mocks.companies = []
    mocks.canOpen = true
  })

  it("links each organization to its own limits, not the personal shell", () => {
    mocks.companies = [
      company("own", "owner"),
      company("other", "admin"),
      company("shell", "owner", "personal"),
    ]
    render(() => <OrgSpendLimitsLinks />)

    const links = screen.getAllByRole("link")
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://admin.heyditto.ai/spend?company=own#spending-limits",
      "https://admin.heyditto.ai/spend?company=other#spending-limits",
    ])
    // An admin cannot change limits, so the row says who can.
    expect(
      screen.getAllByText(/Only the owner who funds the organization/)
    ).toHaveLength(1)
  })

  it("names the organizations without linking out where the store forbids it", () => {
    mocks.companies = [company("own", "owner")]
    mocks.canOpen = false
    render(() => <OrgSpendLimitsLinks />)

    expect(screen.getByText("Org own")).toBeInTheDocument()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("renders nothing for someone in no organization", () => {
    mocks.companies = [company("shell", "owner", "personal")]
    const { container } = render(() => <OrgSpendLimitsLinks />)
    expect(container.textContent).toBe("")
  })
})
