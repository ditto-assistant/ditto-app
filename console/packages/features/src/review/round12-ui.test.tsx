import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { SpendAgainstLimit } from "./limits";

describe("round 12 copy H8 / lead D9: endpoint spend and review spend, named and dated apart", () => {
  it("says which figure is all endpoint traffic and which is this repository's reviews, with the month's dates", () => {
    render(() => (
      <SpendAgainstLimit
        repo={{ monthlyBudgetUsd: null, spend: { monthSpentUsd: 0 } } as never}
        endpoint={
          {
            name: "Fable · Work",
            spentTokens: 810_000_000,
            spendLimitTokens: 2_000_000_000,
            spendPeriod: "monthly",
          } as never
        }
      />
    ));
    const text = screen.getByTestId("spend-against-limit").textContent ?? "";
    expect(text).toContain("all traffic on the endpoint, not only reviews");
    expect(text).toContain("This repository's reviews: $0.00 this calendar month (");
    // Round 17 (intended): the calendar month, named as such.
    expect(text).toMatch(/this calendar month \([A-Z][a-z]{2} 1 – [A-Z][a-z]{2} \d+, UTC\)/);
  });
});
