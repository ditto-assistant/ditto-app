/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import NativeBillingLink from "./NativeBillingLink"

type MockUser = {
  balance?: number
  subscriptionStatus?: string
}

const mocks = vi.hoisted(() => ({
  userQuery: {
    data: {
      balance: 5_000_000_000,
      subscriptionStatus: "active",
    } as MockUser | undefined,
    isLoading: false,
    isPending: false,
  },
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

describe("NativeBillingLink", () => {
  beforeEach(() => {
    mocks.userQuery.data = {
      balance: 5_000_000_000,
      subscriptionStatus: "active",
    }
    mocks.userQuery.isLoading = false
    mocks.userQuery.isPending = false
    vi.clearAllMocks()
  })

  it("shows billing status and balance with the external web billing link", () => {
    render(() => <NativeBillingLink />)

    expect(screen.getByText("Status")).toBeInTheDocument()
    expect(screen.getByText("Active")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.getByText("$5.00")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /Open heyditto.ai/i })
    ).toHaveAttribute(
      "href",
      "https://assistant.heyditto.ai/login?redirect=%2F%3FopenModal%3Dsettings%26openTab%3Dusage"
    )
  })

  it("does not read account data while billing details are loading", () => {
    mocks.userQuery.data = undefined
    mocks.userQuery.isLoading = true
    mocks.userQuery.isPending = true

    render(() => <NativeBillingLink />)

    expect(screen.getByText("Status")).toBeInTheDocument()
    expect(screen.getByText("Balance")).toBeInTheDocument()
    expect(screen.queryByText("Free")).toBeNull()
    expect(screen.queryByText("$0.00")).toBeNull()
  })
})
