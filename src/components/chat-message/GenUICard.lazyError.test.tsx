import { render, screen } from "@solidjs/testing-library"
import { expect, it, vi } from "vitest"
import { GenUICard, type GenUICardValue } from "./GenUICard"

// DITTO-2802: the billing control loads on demand. When its chunk cannot be
// fetched (a deploy removed it, the network dropped), the failure stays in
// this card instead of reaching an ancestor boundary and replacing the chat.
vi.mock("./useActionHost", () => ({ useActionHost: () => ({}) }))
vi.mock("./GenUIBillingControl", () => {
  throw new Error("Failed to fetch dynamically imported module")
})

const billingCard: GenUICardValue = {
  kind: "gen_ui",
  version: "1",
  uiId: "ui_billing",
  placement: "inline",
  presentation: "status",
  state: "complete",
  eyebrow: "BILLING",
  title: "Account billing",
  summary: "Your plan and usage.",
  sections: [],
  actions: [],
  inputs: [],
  billingControl: { kind: "billing", view: "plans" },
}

it("keeps a billing chunk failure inside its card", async () => {
  render(() => (
    <section aria-label="Conversation">
      <GenUICard value={billingCard} />
      <p>Earlier reply</p>
    </section>
  ))
  expect(
    await screen.findByText(
      "Couldn't load billing controls. Reload to try again."
    )
  ).toBeTruthy()
  expect(screen.getByText("Your plan and usage.")).toBeTruthy()
  expect(screen.getByText("Earlier reply")).toBeTruthy()
})
