import type { Json } from "./fixtures";

/**
 * The backend's `GET /api/v5/billing/spend` (backend pkg/api/v5/billing_spend.go)
 * for the simulator. One deterministic ledger per payer: an organization's
 * report is the funding owner's operations narrowed to that organization, so
 * the personal report's per-workspace rows add up to the organization reports.
 */
const USD = 1_000_000_000;
const HIDDEN_POOL = { granted: 0, used: 0, reserved: 0 };
const DAY = 86_400_000;

export type MockOrgSpendPolicy = {
  orgLimitCreditUnits?: number;
  defaultMemberLimitCreditUnits?: number;
  memberLimits: Record<string, number | null>;
};

export function mockSpendLimits(policy?: MockOrgSpendPolicy) {
  const orgLimitCreditUnits = policy?.orgLimitCreditUnits ?? 60 * USD;
  return {
    orgLimitCreditUnits,
    orgLimitAutomatic: policy?.orgLimitCreditUnits === undefined,
    defaultMemberLimitCreditUnits:
      policy?.defaultMemberLimitCreditUnits ?? Math.ceil(orgLimitCreditUnits / 4),
    defaultMemberLimitAutomatic: policy?.defaultMemberLimitCreditUnits === undefined,
  };
}

export function mockMemberSpendLimit(member: Json, policy?: MockOrgSpendPolicy) {
  const uid = String(member.userUid);
  const saved = policy?.memberLimits[uid];
  const override = saved === undefined ? (uid === "uid-alex" ? 25 * USD : null) : saved;
  const inheritsOrgLimit =
    override === null && (member.role === "owner" || member.role === "admin");
  const limits = mockSpendLimits(policy);
  return {
    limitCreditUnits:
      override ??
      (inheritsOrgLimit ? limits.orgLimitCreditUnits : limits.defaultMemberLimitCreditUnits),
    inheritsOrgLimit,
    override: override !== null,
  };
}

type Op = {
  scope: string;
  actor: string;
  surface: string;
  model: string;
  credits: number;
  day: number;
  reserved?: boolean;
};

const SURFACES: Record<string, string> = {
  "gateway-attempt": "Inference API",
  "provider-attempt": "Chat and agents",
  "embedding-attempt": "Memory search",
  "memory-extraction-attempt": "Memory extraction",
  "tool-work": "Tools",
  "voice-window": "Voice",
};

function monthStart(now: number, back: number) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1);
}

/** Spend for one period: a deterministic spread over members, surfaces and models. */
function ledger(orgId: string, members: string[], start: number, days: number, scale: number) {
  const ops: Op[] = [];
  const surfaces = Object.keys(SURFACES);
  const models = ["anthropic/claude-sonnet-4.6", "openai/gpt-5.2", "google/gemini-3-flash", ""];
  for (let day = 0; day < days; day++) {
    for (let i = 0; i < members.length; i++) {
      const weight = ((day * 7 + i * 13) % 11) + 1;
      const credits = Math.round(((weight * 0.21 + (i === 0 ? 0.6 : 0.15)) * USD * scale) / 2);
      ops.push({
        scope: orgId,
        actor: members[i]!,
        surface: surfaces[(day + i) % surfaces.length]!,
        model:
          surfaces[(day + i) % surfaces.length] === "tool-work" ? "" : models[(day * 3 + i) % 3]!,
        credits,
        day: start + day * DAY,
      });
    }
  }
  return ops;
}

/** The plan owner's own (no organization) work on their personal plan. */
function personalLedger(uid: string, start: number, days: number, scale: number) {
  return Array.from(
    { length: days },
    (_, day): Op => ({
      scope: "",
      actor: uid,
      surface: day % 3 === 0 ? "gateway-attempt" : "provider-attempt",
      model: day % 2 ? "anthropic/claude-sonnet-4.6" : "openai/gpt-5.2",
      credits: Math.round(0.35 * USD * scale),
      day: start + day * DAY,
    }),
  );
}

function totals(ops: Op[]) {
  const settled = ops.filter((o) => !o.reserved);
  return {
    creditUnits: settled.reduce((n, o) => n + o.credits, 0),
    reservedCreditUnits: ops.filter((o) => o.reserved).reduce((n, o) => n + o.credits, 0),
    operations: settled.length,
  };
}

/** Splits consumed credits into included (first `granted`, in order) and wallet. */
function withSplit(ops: Op[], granted: number) {
  let left = granted;
  return ops.map((o) => {
    if (o.reserved) return { ...o, included: 0, wallet: 0 };
    const included = Math.min(left, o.credits);
    left -= included;
    return { ...o, included, wallet: o.credits - included };
  });
}

type SplitOp = Op & { included: number; wallet: number };

function group(ops: SplitOp[], key: (o: SplitOp) => string, label: (k: string) => string) {
  const map = new Map<string, SplitOp[]>();
  for (const o of ops) {
    const k = key(o);
    map.set(k, [...(map.get(k) ?? []), o]);
  }
  return [...map.entries()]
    .map(([k, rows]) => ({ key: k, label: label(k), ...bucketTotals(rows) }))
    .sort((a, b) => b.creditUnits - a.creditUnits || a.key.localeCompare(b.key));
}

function bucketTotals(rows: SplitOp[]) {
  const t = totals(rows);
  return {
    ...t,
    includedCreditUnits: rows.reduce((n, o) => n + o.included, 0),
    walletCreditUnits: rows.reduce((n, o) => n + o.wallet, 0),
    orgWalletCreditUnits: 0,
  };
}

export function mockBillingSpend(input: {
  now: number;
  companyId: string;
  period: number;
  userID: string;
  /** The signed-in account's display name. */
  userName?: string;
  companies: Json[];
  members: Record<string, Json[]>;
  policy?: MockOrgSpendPolicy;
}): { status: number; body: Json } {
  const { now, companyId, period, userID, userName, companies, members } = input;
  const company = companies.find((c) => c.id === companyId);
  const personal = !companyId || company?.kind === "personal";
  if (companyId && !company) return { status: 404, body: { message: "company not found" } };
  // Pat funds Omni Aura with Pro; Klyro Labs is funded by its owner (Sam).
  const funded = companies.filter((c) => c.kind === "company");
  const ownerOf = (c: Json) =>
    String(
      ((members[String(c.id)] ?? []) as Json[]).find((m) => m.role === "owner")?.userUid ??
        (c.role === "owner" ? userID : ""),
    );
  const periods = [0, 1, 2].map((back) => {
    const start = monthStart(now, back);
    const end = monthStart(now, back - 1);
    return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), back };
  });
  if (period < 0 || period >= periods.length)
    return { status: 400, body: { message: "That billing period is not available." } };
  const granted = 60 * USD;
  const payerMembers = (orgId: string) =>
    ((members[orgId] ?? []) as Json[])
      .filter((m) => m.status === "active" && m.role !== "viewer")
      .map((m) => String(m.userUid));
  const payerFor = personal ? userID : company ? ownerOf(company) : "";
  /**
   * The funding payer's whole ledger for one period, split into grant and
   * wallet in time order: every org the payer funds plus the payer's own
   * work, exactly the rows the backend's period grant is drawn from.
   */
  const payerLedger = (index: number) => {
    const p = periods[index]!;
    const start = Date.parse(p.start);
    const days = Math.min(
      Math.ceil((Math.min(Date.parse(p.end), now) - start) / DAY),
      Math.round((Date.parse(p.end) - start) / DAY),
    );
    const scale = index === 0 ? 1 : 1.15;
    const ops: Op[] = [];
    for (const org of funded.filter((c) => ownerOf(c) === payerFor)) {
      const ids = payerMembers(String(org.id));
      if (ids.length > 0) ops.push(...ledger(String(org.id), ids, start, days, scale));
    }
    ops.push(...personalLedger(payerFor, start, days, scale));
    // In-flight work, one per scope, independent of who is looking: the pool
    // is the payer's, so every view of it must hold the same reservations.
    if (index === 0)
      for (const scope of new Set(ops.map((o) => o.scope))) {
        const last = ops.filter((o) => o.scope === scope).at(-1)!;
        ops.push({ ...last, credits: Math.round(0.42 * USD), reserved: true });
      }
    ops.sort((x, y) => x.day - y.day);
    return withSplit(ops, granted);
  };
  /** The grant row the backend returns for a period: the payer's whole pool. */
  const pool = (ledgerRows: SplitOp[]) => ({
    used: ledgerRows.filter((o) => !o.reserved).reduce((n, o) => n + o.included, 0),
    reserved: ledgerRows.filter((o) => o.reserved).reduce((n, o) => n + o.credits, 0),
  });
  const ledgers = periods.map((_, i) => payerLedger(i));
  const selected = periods[period]!;
  const whole = ledgers[period]!;
  // An org report is the payer's ledger narrowed to that org; the split into
  // grant and wallet was already decided over the whole pool.
  const split = personal ? whole : whole.filter((o) => o.scope === companyId);
  const manager = personal || company?.role === "owner" || company?.role === "admin";
  const isFundingOwner = personal || payerFor === userID;
  const showPool = isFundingOwner;
  const visible = manager ? split : split.filter((o) => o.actor === userID);
  // The backend labels people from the users table; the mock knows the
  // signed-in account's name even where no roster lists it.
  const memberName = (uid: string) => {
    if (uid === userID && userName) return userName;
    for (const list of Object.values(members))
      for (const m of list as Json[]) if (m.userUid === uid) return String(m.name || m.email || "");
    return "";
  };
  const { used: usedAll, reserved: reservedAll } = pool(whole);
  const memberBuckets = group(visible, (o) => o.actor, memberName);
  const currentMembers =
    !personal && period === 0
      ? (members[companyId] ?? []).filter(
          (member) => member.status === "active" && (manager || member.userUid === userID),
        )
      : [];
  const activeMembers = new Map(currentMembers.map((member) => [member.userUid, member]));
  for (const uid of activeMembers.keys()) {
    const key = String(uid);
    if (!memberBuckets.some((item) => item.key === key)) {
      memberBuckets.push({ key, label: memberName(key), ...bucketTotals([]) });
    }
  }
  const byMember = memberBuckets.map((m) => {
    const active = activeMembers.get(m.key);
    return {
      ...m,
      kind: m.key.startsWith("svc_") ? "service" : "user",
      ...(active
        ? mockMemberSpendLimit(active, input.policy)
        : { limitCreditUnits: null, override: false }),
    };
  });
  const daily = new Map<string, SplitOp[]>();
  for (const o of visible.filter((x) => !x.reserved)) {
    const k = new Date(o.day).toISOString().slice(0, 10);
    daily.set(k, [...(daily.get(k) ?? []), o]);
  }
  const t = bucketTotals(visible);
  const orgTotals = bucketTotals(split);
  const orgCap = mockSpendLimits(input.policy).orgLimitCreditUnits;
  const body: Json = {
    scope: personal ? "personal" : "company",
    companyId: companyId || undefined,
    status: "active",
    ownerFunded: !personal,
    viewer: { canManage: manager, isFundingOwner, restrictedToSelf: !manager },
    plan: { key: "pro", name: "Pro", version: "2026_10_actual_usage_v5", paidSeats: 5 },
    allowance: personal
      ? {
          granted,
          used: usedAll,
          reserved: reservedAll,
          remaining: Math.max(granted - usedAll - reservedAll, 0),
        }
      : period === 0
        ? // The org's monthly cap (backend CompanySpendControls): everything the
          // whole org consumed counts against it, wallet spend included, and
          // a member reading their own spend still sees the org-wide figure.
          {
            granted: orgCap,
            used: orgTotals.creditUnits,
            reserved: orgTotals.reservedCreditUnits,
            remaining: Math.max(orgCap - orgTotals.creditUnits - orgTotals.reservedCreditUnits, 0),
          }
        : null,
    wallet: manager
      ? personal
        ? { balance: 18 * USD, reserved: 0, available: 18 * USD, debt: 0, paymentHold: false }
        : { balance: 12.4 * USD, reserved: 0, available: 12.4 * USD, debt: 0, paymentHold: false }
      : null,
    // The pool is the funding owner's whole personal plan: an org viewer who
    // is not that owner gets the dates only (backend SpendFilter.HidePool).
    period: {
      start: selected.start,
      end: selected.end,
      ...(showPool ? { granted, used: usedAll, reserved: reservedAll } : HIDDEN_POOL),
    },
    periods: periods.map((p, i) => ({
      start: p.start,
      end: p.end,
      ...(showPool ? { granted, ...pool(ledgers[i]!) } : HIDDEN_POOL),
    })),
    totals: t,
    days: [...daily.entries()].map(([day, rows]) => ({ day, ...bucketTotals(rows) })),
    byMember,
    bySurface: group(
      visible,
      (o) => o.surface,
      (k) => SURFACES[k] ?? k,
    ),
    byModel: group(
      visible,
      (o) => o.model,
      () => "",
    ),
    byScope: group(
      visible,
      (o) => o.scope,
      (k) => (k ? String(companies.find((c) => c.id === k)?.name ?? "") : "Personal"),
    ),
    invoices: isFundingOwner
      ? periods.map((p, i) => ({
          invoiceId: `in_mock_${p.back}`,
          planKey: "pro",
          paidSeats: 5,
          periodStart: p.start,
          periodEnd: p.end,
          appliedAt: p.start,
          amountCents: 12_200,
          refundedCents: i === 2 ? 2_500 : 0,
          status: i === 2 ? "partially_refunded" : "paid",
        }))
      : [],
    purchases: manager
      ? [
          {
            id: 7,
            cents: 2_500,
            // Stable across refetches (the world clock advances between
            // fetches) and always in the past: the 3rd of the previous month.
            createdAt: new Date(monthStart(now, 1) + 2 * DAY).toISOString(),
            receiptUrl: "https://pay.stripe.com/receipts/mock",
          },
        ]
      : [],
    creditUnitsPerUSD: USD,
  };
  return { status: 200, body };
}
