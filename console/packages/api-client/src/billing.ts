import { fetchDitto } from "@heyditto/console-core";

/**
 * Credits split by the pool that paid them. `included` came from the plan's
 * monthly grant; `wallet` from the payer's purchased or pay-as-you-go
 * balance; `orgWallet` from an organization's own prepaid credits. Wallet +
 * orgWallet is spend beyond the plan (overage). `reserved` is work in flight.
 */
export type SpendTotals = {
  creditUnits: number;
  includedCreditUnits: number;
  walletCreditUnits: number;
  orgWalletCreditUnits: number;
  reservedCreditUnits: number;
  operations: number;
};

export type SpendBucket = SpendTotals & { key: string; label: string };

export type SpendMember = SpendBucket & {
  kind: string;
  /** The member's monthly cap in an owner-funded org's current period. */
  limitCreditUnits: number | null;
  override: boolean;
};

export type SpendDay = SpendTotals & { day: string };

/** One grant period of the funding payer; granted/used/reserved are its whole pool. */
export type BillingPeriod = {
  start: string;
  end: string;
  granted: number;
  used: number;
  reserved: number;
};

/** `unknown` is a status this client does not recognise; it never claims payment succeeded. */
export type SpendInvoiceStatus =
  | "paid"
  | "partially_refunded"
  | "refunded"
  | "disputed"
  | "hold"
  | "unknown";

export type SpendInvoice = {
  invoiceId: string;
  planKey: string;
  paidSeats: number;
  periodStart: string;
  periodEnd: string;
  appliedAt: string;
  amountCents: number;
  refundedCents: number;
  status: SpendInvoiceStatus;
};

export type SpendPurchase = { id: number; cents: number; createdAt: string; receiptUrl: string };

/**
 * Personal scope: the plan's included grant for the period (`used` is what the
 * grant covered). Org scope: the organization's monthly spending cap on its
 * owner's plan (`used` is everything the org consumed, wallet spend included,
 * because the cap bounds all of it).
 */
export type SpendAllowance = { granted: number; used: number; reserved: number; remaining: number };

export type SpendWallet = {
  balance: number;
  reserved: number;
  available: number;
  debt: number;
  paymentHold: boolean;
};

/**
 * `active` and `payment_required` are v5 plans; `legacy` is a pre-v5 plan or
 * prepaid org; `unfunded` is an org whose owner has not bound it to a Pro
 * plan; `unavailable` means v5 billing is not running for this payer.
 */
export type SpendStatus = "active" | "payment_required" | "legacy" | "unfunded" | "unavailable";

export type BillingSpend = {
  scope: "personal" | "company";
  companyId: string;
  status: SpendStatus;
  fundingBlockedReason: string;
  ownerFunded: boolean;
  viewer: { canManage: boolean; isFundingOwner: boolean; restrictedToSelf: boolean };
  plan: {
    key: string;
    name: string;
    version: string;
    paidSeats: number;
    purchaseType: string;
    billingModel: string;
  } | null;
  allowance: SpendAllowance | null;
  wallet: SpendWallet | null;
  period: BillingPeriod | null;
  periods: BillingPeriod[];
  totals: SpendTotals;
  days: SpendDay[];
  byMember: SpendMember[];
  bySurface: SpendBucket[];
  byModel: SpendBucket[];
  byScope: SpendBucket[];
  invoices: SpendInvoice[];
  purchases: SpendPurchase[];
  creditUnitsPerUSD: number;
};

export type OrgSpendControls = {
  ownerFunded: boolean;
  ownerUID: string;
  orgLimitCreditUnits: number;
  orgLimitAutomatic: boolean;
  defaultMemberLimitCreditUnits: number;
  defaultMemberLimitAutomatic: boolean;
  members: Array<{
    userUID: string;
    limitCreditUnits: number;
    usedCreditUnits: number;
    override: boolean;
    inheritsOrgLimit?: boolean;
  }>;
};

export type OrgSpendControlChange = {
  orgLimitCreditUnits?: number;
  orgLimitAutomatic?: boolean;
  defaultMemberLimitCreditUnits?: number;
  defaultMemberLimitAutomatic?: boolean;
  memberLimits?: Array<{ userUID: string; limitCreditUnits: number | null }>;
};

async function requestOrgSpendControls(companyId: string, change?: OrgSpendControlChange) {
  const path = "/api/v5/companies/" + encodeURIComponent(companyId) + "/billing/spend-controls";
  const controls = await fetchDitto<OrgSpendControls | null>(
    path,
    change === undefined ? undefined : { method: "PATCH", body: change },
  );
  if (!controls || !Array.isArray(controls.members)) {
    throw new Error("Spending limits are unavailable.");
  }
  return controls;
}

const STATUSES: readonly SpendStatus[] = [
  "active",
  "payment_required",
  "legacy",
  "unfunded",
  "unavailable",
];
const INVOICE_STATUSES: readonly SpendInvoiceStatus[] = [
  "paid",
  "partially_refunded",
  "refunded",
  "disputed",
  "hold",
];

type Wire<T> = { [K in keyof T]?: T[K] | null };

function totals(t: Wire<SpendTotals> | null | undefined): SpendTotals {
  return {
    creditUnits: t?.creditUnits ?? 0,
    includedCreditUnits: t?.includedCreditUnits ?? 0,
    walletCreditUnits: t?.walletCreditUnits ?? 0,
    orgWalletCreditUnits: t?.orgWalletCreditUnits ?? 0,
    reservedCreditUnits: t?.reservedCreditUnits ?? 0,
    operations: t?.operations ?? 0,
  };
}

function bucket(b: Wire<SpendBucket>): SpendBucket {
  return { ...totals(b), key: b.key ?? "", label: b.label ?? "" };
}

function period(p: Wire<BillingPeriod>): BillingPeriod {
  return {
    start: p.start ?? "",
    end: p.end ?? "",
    granted: p.granted ?? 0,
    used: p.used ?? 0,
    reserved: p.reserved ?? 0,
  };
}

/** A plain JSON object, or null for null, scalars and arrays (`typeof [] === "object"`). */
function record<T>(value: unknown): Wire<T> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Wire<T>)
    : null;
}

/** A wire collection keeping only plain-object rows: null, scalar and array rows are dropped. */
function rows<T>(value: unknown): Wire<T>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const r = record<T>(row);
    return r ? [r] : [];
  });
}

/** Normalizes the wire shape; exported for tests and the simulator. */
export function normalizeBillingSpend(wire: Wire<BillingSpend> | null | undefined): BillingSpend {
  // A 204 resolves to undefined and a JSON null is possible: both read as an
  // empty (unavailable) report rather than throwing.
  const res = record<BillingSpend>(wire) ?? {};
  const viewer = record<BillingSpend["viewer"]>(res.viewer) ?? {};
  const plan = record<NonNullable<BillingSpend["plan"]>>(res.plan);
  const allowance = record<SpendAllowance>(res.allowance);
  const wallet = record<SpendWallet>(res.wallet);
  const selected = record<BillingPeriod>(res.period);
  return {
    scope: res.scope === "company" ? "company" : "personal",
    companyId: res.companyId ?? "",
    status: STATUSES.includes(res.status as SpendStatus)
      ? (res.status as SpendStatus)
      : "unavailable",
    fundingBlockedReason: res.fundingBlockedReason ?? "",
    ownerFunded: res.ownerFunded ?? false,
    viewer: {
      canManage: viewer.canManage ?? false,
      isFundingOwner: viewer.isFundingOwner ?? false,
      restrictedToSelf: viewer.restrictedToSelf ?? false,
    },
    plan: plan
      ? {
          key: plan.key ?? "",
          name: plan.name ?? "",
          version: plan.version ?? "",
          paidSeats: plan.paidSeats ?? 0,
          purchaseType: plan.purchaseType ?? "",
          billingModel: plan.billingModel ?? "",
        }
      : null,
    allowance: allowance
      ? {
          granted: allowance.granted ?? 0,
          used: allowance.used ?? 0,
          reserved: allowance.reserved ?? 0,
          remaining: allowance.remaining ?? 0,
        }
      : null,
    wallet: wallet
      ? {
          balance: wallet.balance ?? 0,
          reserved: wallet.reserved ?? 0,
          available: wallet.available ?? 0,
          debt: wallet.debt ?? 0,
          paymentHold: wallet.paymentHold ?? false,
        }
      : null,
    period: selected ? period(selected) : null,
    periods: rows<BillingPeriod>(res.periods).map(period),
    totals: totals(record<SpendTotals>(res.totals)),
    days: rows<SpendDay>(res.days).map((d) => ({
      ...totals(d),
      day: d.day ?? "",
    })),
    byMember: rows<SpendMember>(res.byMember).map((m) => ({
      ...bucket(m),
      kind: m.kind ?? "",
      limitCreditUnits: m.limitCreditUnits ?? null,
      override: m.override ?? false,
    })),
    bySurface: rows<SpendBucket>(res.bySurface).map(bucket),
    byModel: rows<SpendBucket>(res.byModel).map(bucket),
    byScope: rows<SpendBucket>(res.byScope).map(bucket),
    invoices: rows<SpendInvoice>(res.invoices).map((i) => ({
      invoiceId: i.invoiceId ?? "",
      planKey: i.planKey ?? "",
      paidSeats: i.paidSeats ?? 0,
      periodStart: i.periodStart ?? "",
      periodEnd: i.periodEnd ?? "",
      appliedAt: i.appliedAt ?? "",
      amountCents: i.amountCents ?? 0,
      refundedCents: i.refundedCents ?? 0,
      status: INVOICE_STATUSES.includes(i.status as SpendInvoiceStatus)
        ? (i.status as SpendInvoiceStatus)
        : "unknown",
    })),
    purchases: rows<SpendPurchase>(res.purchases).map((p) => ({
      id: p.id ?? 0,
      cents: p.cents ?? 0,
      createdAt: p.createdAt ?? "",
      receiptUrl: p.receiptUrl ?? "",
    })),
    creditUnitsPerUSD: res.creditUnitsPerUSD ?? 1_000_000_000,
  };
}

/** v5 spend: one read model for a personal account or an organization. */
export const billingAPI = {
  orgSpendControls(companyId: string) {
    return requestOrgSpendControls(companyId);
  },
  updateOrgSpendControls(companyId: string, change: OrgSpendControlChange) {
    return requestOrgSpendControls(companyId, change);
  },
  /**
   * `companyId` "" reads the caller's personal plan (including the org work it
   * funds); an org id reads that org. `period` 0 is the current billing
   * period, 1 the one before, up to 11.
   */
  async spend(companyId: string, period = 0): Promise<BillingSpend> {
    const params = new URLSearchParams();
    if (companyId) params.set("companyId", companyId);
    if (period > 0) params.set("period", String(period));
    const query = params.toString();
    const res = await fetchDitto<Wire<BillingSpend>>(
      `/api/v5/billing/spend${query ? `?${query}` : ""}`,
    );
    return normalizeBillingSpend(res);
  },
};
