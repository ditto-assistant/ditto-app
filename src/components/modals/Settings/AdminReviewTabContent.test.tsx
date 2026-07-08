/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AdminReviewTabContent from "./AdminReviewTabContent"

const mocks = vi.hoisted(() => ({
  appReview: {
    isLoading: false,
    isPending: false,
    data: { apps: [] },
  } as {
    isLoading: boolean
    isPending: boolean
    data?: { apps: unknown[] }
  },
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ExternalLink: Icon,
    Globe: Icon,
    Instagram: Icon,
    Linkedin: Icon,
    Youtube: Icon,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ email: "staff@omniaura.ai", emailVerified: true }),
  }),
}))

vi.mock("@/hooks/useAppReview", () => ({
  useAppReview: () => mocks.appReview,
  useApproveAppPublish: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRejectAppPublish: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock("./FeatureFlagsAdminSection", () => ({
  default: () => <div>Feature flags editor</div>,
}))

describe("AdminReviewTabContent", () => {
  beforeEach(() => {
    mocks.appReview = {
      isLoading: false,
      isPending: false,
      data: { apps: [] },
    }
  })

  it("does not read app-review data while the query is pending-idle", () => {
    mocks.appReview = {
      isLoading: false,
      isPending: true,
      get data(): { apps: unknown[] } {
        throw new Error("appReview.data was read while pending")
      },
    }

    expect(() => render(() => <AdminReviewTabContent />)).not.toThrow()
    expect(screen.getByText("Feature flags editor")).toBeInTheDocument()
    expect(screen.getByText("No apps to review yet.")).toBeInTheDocument()
  })
})
