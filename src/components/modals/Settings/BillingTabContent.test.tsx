/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import BillingTabContent from "./BillingTabContent"

const mocks = vi.hoisted(() => ({
  isNative: false,
  isNativeIOS: false,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
  isNativeIOSPlatform: () => mocks.isNativeIOS,
}))

vi.mock("./NativeBillingLink", () => ({
  default: () => <div>Browser handoff billing</div>,
}))

vi.mock("./NativeRevenueCatBillingCard", () => ({
  default: () => <div>RevenueCat billing</div>,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ email: "test@example.com", uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: {
      balance: 0,
      planTier: 0,
      subscriptionStatus: "free",
    },
    isLoading: false,
  }),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => ({
    data: { tiers: [] },
    isLoading: false,
  }),
}))

describe("BillingTabContent", () => {
  beforeEach(() => {
    mocks.isNative = false
    mocks.isNativeIOS = false
    vi.clearAllMocks()
  })

  it("renders web Stripe billing outside native builds", () => {
    render(() => <BillingTabContent />)

    expect(screen.getByText("Ditto billing")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
  })

  it("renders RevenueCat billing for native iOS", () => {
    mocks.isNative = true
    mocks.isNativeIOS = true

    render(() => <BillingTabContent />)

    expect(screen.getByText("RevenueCat billing")).toBeInTheDocument()
    expect(screen.queryByText("Browser handoff billing")).toBeNull()
  })

  it("keeps browser handoff billing for other native platforms", () => {
    mocks.isNative = true
    mocks.isNativeIOS = false

    render(() => <BillingTabContent />)

    expect(screen.getByText("Browser handoff billing")).toBeInTheDocument()
    expect(screen.queryByText("RevenueCat billing")).toBeNull()
  })
})
