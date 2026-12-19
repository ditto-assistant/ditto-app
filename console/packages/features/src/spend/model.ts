import type {
  BillingSpend,
  SpendAllowance,
  SpendBucket,
  SpendDay,
  SpendInvoiceStatus,
  BillingPeriod,
  SpendTotals,
} from "@heyditto/api-client";

const DAY_MS = 86_400_000;

/** Spend beyond the plan's grant: the payer's wallet plus an org's own credits. */
export function overage(t: SpendTotals) {
  return t.walletCreditUnits + t.orgWalletCreditUnits;
}

function utcDay(iso: string) {
  return iso.slice(0, 10);
}

/**
 * One value per UTC day of the period, up to today (or the period's end for a
 * past period), with zero for days the backend did not report. The backend
 * only returns days that had settled work.
 */
export function dailySeries(days: SpendDay[], period: BillingPeriod | null, now = Date.now()) {
  if (!period?.start || !period.end) return [];
  const byDay = new Map(days.map((d) => [d.day, d.creditUnits]));
  const start = Date.parse(`${utcDay(period.start)}T00:00:00Z`);
  // The period end is exclusive; stop at today for the current period.
  const last = Math.min(Date.parse(period.end) - 1, now);
  const out: Array<{ day: string; credits: number }> = [];
  for (let t = start; t <= last && out.length < 400; t += DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, credits: byDay.get(day) ?? 0 });
  }
  return out;
}

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const DATE_YEAR = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Nov 1 – Dec 1, 2026": the end is exclusive, so it is shown as the last day. */
export function periodLabel(p: Pick<BillingPeriod, "start" | "end"> | null) {
  if (!p?.start || !p.end) return "";
  const start = new Date(p.start);
  const end = new Date(Date.parse(p.end) - 1);
  return `${DATE.format(start)} – ${DATE_YEAR.format(end)}`;
}

export function periodOptions(periods: BillingPeriod[]) {
  return periods.map((p, i) => ({
    value: String(i),
    label: i === 0 ? `Current period · ${periodLabel(p)}` : periodLabel(p),
  }));
}

/** Whole-percent share of a total; never NaN, never above 100. */
export function share(part: number, total: number) {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, Math.round((part / total) * 100));
}

/** How much of an allowance is spent, not counting work still in progress. */
export function allowanceUsedPercent(a: SpendAllowance | null) {
  if (!a || a.granted <= 0) return 0;
  return share(a.used, a.granted);
}

/** How much of an allowance is spent or held, for the meter. */
export function allowancePercent(a: SpendAllowance | null) {
  if (!a || a.granted <= 0) return 0;
  return share(a.used + a.reserved, a.granted);
}

export function modelLabel(key: string) {
  if (key === "") return "Not attributed to a model";
  if (key === "mixed") return "Several models";
  return key;
}

export function bucketLabel(b: SpendBucket) {
  return b.label || b.key || "Unknown";
}

export const INVOICE_STATUS: Record<
  SpendInvoiceStatus,
  { label: string; tone: "green" | "amber" | "coral" }
> = {
  paid: { label: "Paid", tone: "green" },
  partially_refunded: { label: "Partially refunded", tone: "amber" },
  refunded: { label: "Refunded", tone: "amber" },
  disputed: { label: "Disputed", tone: "coral" },
  hold: { label: "Payment on hold", tone: "coral" },
  // A status this console does not know yet: never shown as paid.
  unknown: { label: "Status unavailable", tone: "amber" },
};

/** The groupings the page offers for this scope; "by organization" is personal only. */
export type SpendGroup = "member" | "surface" | "model" | "scope";

export function spendGroups(spend: BillingSpend) {
  const groups: Array<{ value: SpendGroup; label: string; column: string }> = [
    { value: "member", label: "By member", column: "Member" },
    { value: "surface", label: "By product", column: "Product" },
    { value: "model", label: "By model", column: "Model" },
  ];
  if (spend.scope === "personal")
    groups.push({ value: "scope", label: "By workspace", column: "Workspace" });
  return groups;
}

/** A notice that explains a status the numbers alone cannot. Null when active. */
export function statusNotice(spend: BillingSpend): {
  tone: "paper" | "coral";
  title: string;
  body: string;
} | null {
  if (spend.fundingBlockedReason === "payment_hold" || spend.wallet?.paymentHold)
    return {
      tone: "coral",
      title: "A payment needs attention",
      body: "A refunded or disputed payment is being reconciled. New paid work is paused until it clears; existing data stays available.",
    };
  if (spend.fundingBlockedReason === "debt" || (spend.wallet?.debt ?? 0) > 0)
    return {
      tone: "coral",
      title: "The balance is negative",
      body: "Add credits to clear the balance before new paid work can run.",
    };
  switch (spend.status) {
    case "payment_required":
      return {
        tone: "coral",
        title: "The plan's renewal has not been paid",
        body: "Included usage is paused until the subscription is paid. Purchased credits still work.",
      };
    case "unfunded":
      return {
        tone: "coral",
        title: "This organization is not funded yet",
        body: "Organizations are funded by their owner's Pro plan. Once the owner binds it, members' usage draws from that plan's shared allowance.",
      };
    case "legacy":
      return {
        tone: "paper",
        title: spend.scope === "company" ? "Prepaid organization credits" : "Legacy plan",
        body:
          spend.scope === "company"
            ? "This organization still runs on its own prepaid balance, so there is no plan period to report. Its balance and usage are under Billing."
            : "This account is on a plan from before Flex, Plus and Pro, so there is no plan period to report.",
      };
    case "unavailable":
      return {
        tone: "paper",
        title: "Spend is not available here",
        body: "Usage billing is not running for this account yet.",
      };
  }
  return null;
}
