import { describe, expect, it } from "vitest";
import { type BillingSpend, normalizeBillingSpend } from "../../packages/api-client/src/billing";
import { createBaseState } from "./fixtures";
import { mockBillingSpend } from "./spend";

const now = Date.parse("2026-11-15T12:00:00Z");

function spendFor(companyId: string, period = 0, userID = "uid-pat"): BillingSpend {
  const state = createBaseState(() => now);
  const out = mockBillingSpend({
    now,
    companyId,
    period,
    userID,
    companies: state.companies,
    members: state.members,
  });
  expect(out.status).toBe(200);
  return normalizeBillingSpend(out.body as never);
}

/**
 * The simulator must tell the same story as the backend
 * (pkg/api/v5/billing_spend.go), or QA on it validates a fiction.
 */
describe("mock billing spend", () => {
  const OMNI = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
  const KLYRO = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0003";

  it("reports each period's whole pool in periods, agreeing with the selected period", () => {
    for (const index of [0, 1, 2]) {
      const spend = spendFor("", index);
      expect(spend.periods[index]).toEqual(spend.period);
      expect(spend.periods[index]!.used).toBeGreaterThan(0);
    }
    // Every period has its own usage, not just the selected one.
    const current = spendFor("", 0);
    expect(current.periods[1]!.used).toBe(spendFor("", 1).period!.used);
  });

  it("splits every bucket into grant and wallet that add up to what was spent", () => {
    for (const spend of [spendFor(""), spendFor(OMNI), spendFor("", 1)]) {
      const t = spend.totals;
      expect(t.includedCreditUnits + t.walletCreditUnits + t.orgWalletCreditUnits).toBe(
        t.creditUnits,
      );
      for (const rows of [spend.byMember, spend.bySurface, spend.byModel, spend.byScope])
        expect(rows.reduce((n, r) => n + r.creditUnits, 0)).toBe(t.creditUnits);
    }
  });

  it("makes the personal report's org rows equal the org report (one ledger)", () => {
    const personal = spendFor("");
    const org = spendFor(OMNI);
    const row = personal.byScope.find((b) => b.key === OMNI)!;
    expect(row.creditUnits).toBe(org.totals.creditUnits);
    expect(row.includedCreditUnits).toBe(org.totals.includedCreditUnits);
    // The pool is the funding payer's, so both report the same period grant row.
    expect(org.period).toEqual(personal.period);
  });

  it("reports the org allowance as its cap over everything the org consumed", () => {
    const org = spendFor(OMNI);
    // Backend CompanySpendControls.UsedCreditUnits sums credit_consumed for
    // the org, wallet spend included: the cap bounds all of it.
    expect(org.allowance!.used).toBe(org.totals.creditUnits);
    expect(org.allowance!.reserved).toBe(org.totals.reservedCreditUnits);
  });

  it("gives a member their own rows but the org-wide cap, and no payments", () => {
    const member = spendFor(KLYRO);
    expect(member.viewer.restrictedToSelf).toBe(true);
    expect(member.byMember.map((m) => m.key)).toEqual(["uid-pat"]);
    expect(member.allowance!.used).toBeGreaterThan(member.totals.creditUnits);
    expect(member.invoices).toEqual([]);
    expect(member.purchases).toEqual([]);
    expect(member.wallet).toBeNull();
    // The owner's whole-pool figures stay with the owner; the dates remain.
    for (const p of [member.period!, ...member.periods]) {
      expect([p.granted, p.used, p.reserved]).toEqual([0, 0, 0]);
      expect(p.start).not.toBe("");
    }
  });

  it("dates purchases in the past and keeps them stable as the clock moves", () => {
    // The 1st and 2nd of a month are where a "3rd of this month" date would
    // land in the future; a later instant must give the same date.
    for (const at of ["2026-11-01T00:30:00Z", "2026-11-02T23:00:00Z", "2026-11-15T12:00:00Z"]) {
      const t = Date.parse(at);
      const state = createBaseState(() => t);
      const read = (clock: number) =>
        normalizeBillingSpend(
          mockBillingSpend({
            now: clock,
            companyId: "",
            period: 0,
            userID: "uid-pat",
            companies: state.companies,
            members: state.members,
          }).body as never,
        ).purchases;
      const purchases = read(t);
      expect(purchases.length).toBeGreaterThan(0);
      for (const p of purchases) expect(Date.parse(p.createdAt)).toBeLessThan(t);
      expect(read(t + 60_000)).toEqual(purchases);
    }
  });

  it("names the signed-in account even where no roster lists it", () => {
    const state = createBaseState(() => now);
    const out = mockBillingSpend({
      now,
      companyId: "",
      period: 0,
      userID: "uid-solo",
      userName: "Solo Person",
      companies: [],
      members: {},
    });
    const spend = normalizeBillingSpend(out.body as never);
    expect(spend.byMember.map((m) => m.label)).toEqual(["Solo Person"]);
    expect(state.accounts[0]!.displayName).toBe("Pat Lee");
  });

  it("rejects a period it does not have", () => {
    const state = createBaseState(() => now);
    const out = mockBillingSpend({
      now,
      companyId: "",
      period: 3,
      userID: "uid-pat",
      companies: state.companies,
      members: state.members,
    });
    expect(out.status).toBe(400);
  });
});
