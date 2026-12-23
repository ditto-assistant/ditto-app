/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompanyShowcaseHandoffCard } from "./CompanyShowcaseHandoffCard"

const mocks = vi.hoisted(() => ({
  links: [] as Array<Record<string, unknown>>,
  createMutateAsync: vi.fn(),
  revokeMutate: vi.fn(),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanyInviteLinks: () => ({
    data: { links: mocks.links },
    isPending: false,
    isSuccess: true,
  }),
  useCreateCompanyInviteLink: () => ({
    isPending: false,
    mutate: mocks.createMutateAsync,
  }),
  useRevokeCompanyInviteLink: () => ({
    isPending: false,
    mutate: mocks.revokeMutate,
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe("CompanyShowcaseHandoffCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.links = []
    mocks.createMutateAsync.mockResolvedValue({
      id: "link-1",
      token: "tok-abc",
      url: "https://assistant.heyditto.ai/companies/join/tok-abc",
      audience: "emails",
      allowedDomains: [],
      allowedEmails: ["founder@example.com"],
      role: "owner",
      maxUses: 1,
      active: true,
    })
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  afterEach(() => cleanup())

  it("creates a single-use owner handoff link with preset showcase copy", async () => {
    render(() => (
      <CompanyShowcaseHandoffCard
        company={{
          id: "company-1",
          slug: "course-vault",
          name: "Course Vault",
          description: "",
          kind: "company",
          mainKgID: "app_cv_owner",
          role: "owner",
          createdAt: "2026-12-01T00:00:00Z",
        }}
      />
    ))

    await fireEvent.click(screen.getByTestId("open-showcase-handoff-builder"))
    flush()
    await fireEvent.click(screen.getByTestId("showcase-apply-preset"))
    flush()
    const emailInput = screen.getByTestId(
      "showcase-email-input"
    ) as HTMLInputElement
    await fireEvent.input(emailInput, {
      target: { value: "Founder@Example.com" },
    })
    flush()
    const builtByInput = screen.getByTestId(
      "showcase-built-by-input"
    ) as HTMLInputElement
    await fireEvent.input(builtByInput, {
      target: { value: "Ditto Partner Team" },
    })
    flush()
    await fireEvent.submit(screen.getByTestId("showcase-handoff-form"))
    flush()

    await waitFor(() => {
      expect(mocks.createMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          audience: "emails",
          allowedEmails: ["founder@example.com"],
          role: "owner",
          maxUses: 1,
          expiresInDays: 30,
          showcase: expect.objectContaining({
            headline: "Course Vault — Built & Secured on Ditto",
            builtByName: "Ditto Partner Team",
            ctaLabel: "Claim Your Organization",
            showOrgStats: true,
          }),
        })
      )
    })
  })

  it("shows active non-owner showcase links with only a custom CTA and an accessible copy button", () => {
    mocks.links = [
      {
        id: "link-cta-only",
        token: "tok-cta",
        url: "https://assistant.heyditto.ai/companies/join/tok-cta",
        audience: "anyone",
        allowedDomains: [],
        allowedEmails: [],
        role: "member",
        active: true,
        showcase: {
          ctaLabel: "Join Now",
          showOrgStats: false,
        },
      },
    ]

    render(() => (
      <CompanyShowcaseHandoffCard
        company={{
          id: "company-1",
          slug: "course-vault",
          name: "Course Vault",
          description: "",
          kind: "company",
          mainKgID: "app_cv_owner",
          role: "owner",
          createdAt: "2026-12-01T00:00:00Z",
        }}
      />
    ))

    expect(
      screen.getByRole("button", { name: "Copy showcase link" })
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Revoke showcase link" })
    ).toBeTruthy()
  })
})
