/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"
import NativeBillingLink from "./NativeBillingLink"

describe("NativeBillingLink", () => {
  it("uses a flat settings destination while preserving the external web handoff", () => {
    const { container } = render(() => <NativeBillingLink />)

    expect(
      screen.getByRole("region", { name: "Billing Through Ditto" })
    ).toBeInTheDocument()
    expect(container.querySelector('[data-slot="card"]')).toBeNull()

    const link = screen.getByRole("link", { name: "Open heyditto.ai" })
    expect(link).toHaveAttribute("href", DITTO_WEB_USAGE_URL)
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
  })
})
