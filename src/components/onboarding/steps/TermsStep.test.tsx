/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import TermsStep from "./TermsStep"

vi.mock("@/components/onboarding/useAcceptTerms", () => ({
  useAcceptTerms: () => ({
    tos: { tos: { id: 1, version: "2.0", content: "" } },
    loading: () => false,
    saving: () => false,
    saveError: () => null,
    setSaveError: vi.fn(),
    accept: vi.fn(),
    decline: vi.fn(),
  }),
}))
vi.mock("@/components/AIDataConsentDialog", () => ({
  AIDataConsentDetails: () => <div />,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: () => <div />,
}))

function renderStep(props: { updateOnly: boolean; accepted: boolean }) {
  render(() => (
    <TermsStep
      eyebrow={<span />}
      updateOnly={props.updateOnly}
      accepted={props.accepted}
      onAccepted={vi.fn()}
    />
  ))
}

describe("TermsStep heading (DITTO-1768)", () => {
  afterEach(cleanup)

  it("welcomes a new account that comes Back after accepting", () => {
    // Accepting makes the server report ever_accepted: true for this account,
    // so updateOnly is true here even though it has only seen one version.
    renderStep({ updateOnly: true, accepted: true })
    expect(screen.getByText("Welcome to Ditto")).toBeInTheDocument()
    expect(screen.queryByText("We've updated our Terms")).toBeNull()
    expect(
      screen.getByText("You've accepted the current Terms of Service.")
    ).toBeInTheDocument()
  })

  it("tells an account that owes a revised version the terms changed", () => {
    renderStep({ updateOnly: true, accepted: false })
    expect(screen.getByText("We've updated our Terms")).toBeInTheDocument()
  })

  it("welcomes a new account before it accepts", () => {
    renderStep({ updateOnly: false, accepted: false })
    expect(screen.getByText("Welcome to Ditto")).toBeInTheDocument()
  })
})
