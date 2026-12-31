/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ReceiptsTabContent from "./ReceiptsTabContent"

vi.mock("@/components/modals/Settings/ReceiptsSection", () => ({
  default: () => <div>Receipts section</div>,
}))

vi.mock("@/components/modals/Settings/PeerEarningsCard", () => ({
  default: () => <div>Agent earnings card</div>,
}))

vi.mock("@/components/modals/Settings/UsageTipsCard", () => ({
  default: () => <div>Usage tips card</div>,
}))

describe("ReceiptsTabContent", () => {
  it("renders receipts and agent credit earnings together with accounting copy", () => {
    render(() => <ReceiptsTabContent />)

    expect(screen.getByRole("heading", { name: "Receipts" })).toBeVisible()
    expect(
      screen.getByText(/shows dollar cost equivalents for accounting/)
    ).toBeInTheDocument()
    expect(screen.getByText("Receipts section")).toBeInTheDocument()
    expect(screen.getByText("Usage tips card")).toBeInTheDocument()
    expect(screen.getByText("Agent earnings card")).toBeInTheDocument()
  })
})
