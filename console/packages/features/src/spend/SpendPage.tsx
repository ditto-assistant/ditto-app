import { CreditCard, Receipt, TriangleAlert } from "lucide-solid";
import { type Accessor, createMemo, createSignal, type JSX, Show } from "solid-js";
import {
  type BillingSpend,
  billingAPI,
  type SpendBucket,
  type SpendMember,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  formatDate,
  formatNumber,
  formatUsd,
  useAuth,
  useWorkspace,
} from "@heyditto/console-core";
import {
  Chip,
  CreditAmount,
  KeyedFor,
  LoadingRows,
  Notice,
  PageHeader,
  QueryView,
  Section,
  Segmented,
  Select,
  Sparkline,
  Stat,
  StatGrid,
} from "@heyditto/console-ui";
import {
  allowancePercent,
  allowanceUsedPercent,
  bucketLabel,
  dailySeries,
  INVOICE_STATUS,
  modelLabel,
  overage,
  periodLabel,
  periodOptions,
  share,
  type SpendGroup,
  spendGroups,
  statusNotice,
} from "./model";
import { OrgSpendControlsEditor } from "./OrgSpendControlsEditor";
import "./spend.css";

export function useBillingSpend(companyId: Accessor<string>, period: Accessor<number>) {
  return createQuery(() => ({
    queryKey: queryKeys.billingSpend(companyId(), period()),
    queryFn: () => billingAPI.spend(companyId(), period()),
  }));
}

/**
 * Spend for the workspace selected in the switcher: the organization, or the
 * signed-in account's own plan when no organization is selected. One backend
 * read model (`GET /api/v5/billing/spend`) serves both, so an organization's
 * figures are the same operations its owner's plan pays for.
 */
export function SpendPage(props: { billingPath?: (companyId: string) => string }) {
  const auth = useAuth();
  const workspace = useWorkspace();
  const companyId = () => workspace.companyId();
  // A period index belongs to the workspace it was picked in: another
  // workspace has its own periods, so switching starts at the current one.
  const [picked, setPicked] = createSignal({ companyId: companyId(), period: 0 });
  const period = () => (picked().companyId === companyId() ? picked().period : 0);
  const setPeriod = (next: number) => setPicked({ companyId: companyId(), period: next });
  const spend = useBillingSpend(companyId, period);
  // The period is a view of the same identity, so it stays out of the scope:
  // the previous period's figures remain while the next one loads.
  const scope = () => `${auth.user()?.userID ?? ""}:${companyId()}`;
  const title = () => {
    const company = workspace.activeCompany();
    return company ? company.name || `@${company.slug}` : "Your account";
  };
  return (
    <div class="page">
      <PageHeader
        kicker={title()}
        title="Spend"
        description={
          companyId()
            ? "What this organization spent this billing period, how much the plan's included usage covered, and what went past it."
            : "What your plan covered this billing period, what went past it, and the organizations it funds."
        }
      />
      <QueryView
        query={spend}
        scope={scope}
        loading={<LoadingRows rows={6} />}
        errorTitle="We couldn't load spend"
      >
        {(data) => (
          <SpendBody
            data={data()}
            period={period()}
            onPeriod={setPeriod}
            billingPath={props.billingPath}
            limits={
              <Show
                when={
                  period() === 0 &&
                  data()?.scope === "company" &&
                  data()?.companyId === companyId() &&
                  data()?.ownerFunded &&
                  data()?.viewer.canManage &&
                  data()?.viewer.isFundingOwner &&
                  auth.user()?.userID &&
                  scope()
                }
                keyed
              >
                {(_scope) => {
                  const id = companyId();
                  const userID = auth.user()!.userID;
                  return (
                    <OrgSpendControlsEditor
                      companyId={id}
                      userID={userID}
                      reportMembers={data()?.byMember ?? []}
                    />
                  );
                }}
              </Show>
            }
          />
        )}
      </QueryView>
    </div>
  );
}

function SpendBody(props: {
  data: BillingSpend;
  period: number;
  onPeriod: (period: number) => void;
  billingPath?: (companyId: string) => string;
  limits?: JSX.Element;
}) {
  const notice = () => statusNotice(props.data);
  const hasPlanPeriod = () => props.data.period !== null;
  return (
    <>
      <Show when={notice()}>
        {(n) => (
          <Notice
            tone={n().tone}
            icon={n().tone === "coral" ? <TriangleAlert aria-hidden="true" /> : undefined}
            title={n().title}
            actions={
              props.data.status === "legacy" &&
              props.data.scope === "company" &&
              props.billingPath ? (
                <a class="text-link tiny" href={props.billingPath(props.data.companyId)}>
                  Open Billing
                </a>
              ) : undefined
            }
          >
            {n().body}
          </Notice>
        )}
      </Show>
      <Show when={props.data.viewer.restrictedToSelf}>
        <Notice title="Your own spend">
          You see what you spent in this organization. Owners and admins see every member.
        </Notice>
      </Show>
      <Show when={hasPlanPeriod() || props.data.wallet}>
        <PlanSection data={props.data} period={props.period} onPeriod={props.onPeriod} />
      </Show>
      {props.limits}
      <Show when={hasPlanPeriod()}>
        <DailySection data={props.data} />
        <BreakdownSection data={props.data} />
      </Show>
      <PaymentsSection data={props.data} />
    </>
  );
}

function PlanSection(props: {
  data: BillingSpend;
  period: number;
  onPeriod: (period: number) => void;
}) {
  const t = () => props.data.totals;
  const a = () => props.data.allowance;
  const plan = () => props.data.plan;
  const seats = () => {
    const p = plan();
    if (!p || p.paidSeats <= 1) return "";
    return `${formatNumber(p.paidSeats)} licenses`;
  };
  // An owner-funded org's allowance is its monthly spending cap, which bounds
  // everything the org consumes (wallet spend included), not the plan grant.
  const isCap = () => props.data.scope === "company" && props.data.ownerFunded;
  const allowanceSub = () => {
    if (props.data.scope === "company" && props.data.ownerFunded)
      return props.period === 0
        ? "This organization's monthly cap on the owner's Pro plan"
        : "Caps are reported for the current period only";
    return "Included with the plan this period";
  };
  return (
    <Section
      number="01"
      title="Plan and allowance"
      description={
        props.data.period
          ? `Billing period ${periodLabel(props.data.period)} (UTC).`
          : "No plan period applies to this workspace."
      }
      actions={
        <Show when={props.data.periods.length > 1}>
          <Select
            aria-label="Billing period"
            value={String(props.period)}
            options={periodOptions(props.data.periods)}
            onChange={(event) => props.onPeriod(Number(event.currentTarget.value))}
          />
        </Show>
      }
    >
      <div class="stack" style={{ gap: "16px" }}>
        <StatGrid>
          <Stat
            label="Plan"
            value={plan()?.name || "—"}
            sub={
              props.data.ownerFunded
                ? `Funded by the owner's plan${seats() ? ` · ${seats()}` : ""}`
                : seats() || undefined
            }
          />
          <Stat
            label="Spent this period"
            value={<CreditAmount credits={t().creditUnits} usdOnly />}
            sub={`${formatNumber(t().operations)} billed operations`}
          />
          <Stat
            label="Covered by the plan"
            value={<CreditAmount credits={t().includedCreditUnits} usdOnly />}
            sub="Drawn from included usage"
          />
          <Stat
            label="Beyond the plan"
            value={<CreditAmount credits={overage(t())} usdOnly />}
            sub={
              t().orgWalletCreditUnits > 0
                ? "Purchased credits, including the organization's own"
                : "Purchased or pay-as-you-go credits"
            }
          />
        </StatGrid>
        <Show when={a()}>
          {(allowance) => (
            <div
              class="spend-meter"
              role="meter"
              aria-label={isCap() ? "Organization monthly cap spent" : "Included usage spent"}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={allowancePercent(allowance())}
            >
              <div class="between" style={{ gap: "10px", "flex-wrap": "wrap" }}>
                <span class="small">
                  <strong>
                    <CreditAmount credits={allowance().used} usdOnly />
                  </strong>{" "}
                  of <CreditAmount credits={allowance().granted} usdOnly />{" "}
                  {isCap() ? "cap used" : "used"}
                  {/* Settled usage only, matching the solid bar; held work is listed below. */}
                  <Show when={allowance().granted > 0}>
                    {" "}
                    ({allowanceUsedPercent(allowance())}%)
                  </Show>
                </span>
                <span class="muted tiny">{allowanceSub()}</span>
              </div>
              <div class="track" aria-hidden="true">
                <i style={{ width: `${allowanceUsedPercent(allowance())}%` }} />
                <i
                  class="held"
                  style={{
                    width: `${Math.max(0, allowancePercent(allowance()) - allowanceUsedPercent(allowance()))}%`,
                  }}
                />
              </div>
              <div class="legend muted">
                <span>
                  Remaining <CreditAmount credits={allowance().remaining} usdOnly />
                </span>
                <Show when={allowance().reserved > 0}>
                  <span>
                    Held for work in progress{" "}
                    <CreditAmount credits={allowance().reserved} usdOnly />
                  </span>
                </Show>
                <Show when={allowance().granted === 0}>
                  <span>This plan has no included usage; everything is pay as you go.</span>
                </Show>
              </div>
            </div>
          )}
        </Show>
        <Show when={props.data.wallet}>
          {(wallet) => (
            <p class="muted small" data-testid="spend-wallet">
              {props.data.scope === "company" ? "Organization credits" : "Purchased credits"}{" "}
              available: <CreditAmount credits={wallet().available} />
              <Show when={wallet().reserved > 0}>
                {" "}
                · <CreditAmount credits={wallet().reserved} usdOnly /> held
              </Show>
            </p>
          )}
        </Show>
      </div>
    </Section>
  );
}

function DailySection(props: { data: BillingSpend }) {
  const series = createMemo(() => dailySeries(props.data.days, props.data.period));
  const values = () => series().map((d) => d.credits);
  const peak = () =>
    series().reduce((best, d) => (d.credits > best.credits ? d : best), {
      day: "",
      credits: 0,
    });
  return (
    <Section
      number="02"
      title="Daily spend"
      description="Settled spend per UTC day. Work still running is not included until it settles."
    >
      <Show
        when={values().some((v) => v > 0)}
        fallback={<p class="muted small">No settled spend in this period yet.</p>}
      >
        <div class="spend-chart">
          <Sparkline
            values={values}
            label={`Daily spend, ${series().length} days, highest ${formatUsd(peak().credits / props.data.creditUnitsPerUSD)} on ${peak().day}`}
          />
          <div class="axis muted">
            <span>{series()[0]?.day}</span>
            <span>
              Highest day <CreditAmount credits={peak().credits} usdOnly /> · {peak().day}
            </span>
            <span>{series().at(-1)?.day}</span>
          </div>
        </div>
      </Show>
    </Section>
  );
}

function BreakdownSection(props: { data: BillingSpend }) {
  const [group, setGroup] = createSignal<SpendGroup>("member");
  const groups = () => spendGroups(props.data);
  const current = () => (groups().some((g) => g.value === group()) ? group() : "member");
  const rows = (): Array<SpendBucket | SpendMember> => {
    switch (current()) {
      case "surface":
        return props.data.bySurface;
      case "model":
        return props.data.byModel;
      case "scope":
        return props.data.byScope;
      default:
        return props.data.byMember;
    }
  };
  const total = () => props.data.totals.creditUnits;
  const label = (row: SpendBucket | SpendMember) => {
    if (current() === "model") return modelLabel(row.key);
    if (current() === "member" && !row.label) return row.key || "Unknown";
    return bucketLabel(row);
  };
  const showCaps = () =>
    current() === "member" && props.data.byMember.some((m) => m.limitCreditUnits !== null);
  return (
    <Section
      number="03"
      title="Breakdown"
      description="Where this period's spend went. Each view adds up to the same total."
      actions={
        <Segmented
          label="Group spend by"
          value={current()}
          options={groups()}
          onChange={setGroup}
        />
      }
    >
      <Show
        when={rows().length > 0}
        fallback={<p class="muted small">Nothing to break down in this period.</p>}
      >
        <div class="table-wrap">
          <table class="table" data-testid="spend-breakdown">
            <thead>
              <tr>
                <th>{groups().find((g) => g.value === current())?.column}</th>
                <th>Spent</th>
                <th>Share</th>
                <th>Covered by plan</th>
                <th>Beyond plan</th>
                <th>In progress</th>
                <Show when={showCaps()}>
                  <th>Monthly cap</th>
                </Show>
              </tr>
            </thead>
            <tbody>
              <KeyedFor each={rows()} by={(row) => `${current()}:${row.key}`}>
                {(row) => (
                  <tr>
                    <td>
                      <span class="cluster" title={row().key || undefined}>
                        {label(row())}
                        <Show when={(row() as SpendMember).kind === "service"}>
                          <Chip tone="blue">service account</Chip>
                        </Show>
                      </span>
                    </td>
                    <td>
                      <CreditAmount credits={row().creditUnits} />
                    </td>
                    <td>
                      <span class="spend-share">
                        <span class="bar" aria-hidden="true">
                          <i style={{ width: `${share(row().creditUnits, total())}%` }} />
                        </span>
                        <span class="tiny">{share(row().creditUnits, total())}%</span>
                      </span>
                    </td>
                    <td>
                      <CreditAmount credits={row().includedCreditUnits} usdOnly />
                    </td>
                    <td>
                      <CreditAmount credits={overage(row())} usdOnly />
                    </td>
                    <td class="tiny">
                      <Show
                        when={row().reservedCreditUnits > 0}
                        fallback={<span class="muted">—</span>}
                      >
                        <CreditAmount credits={row().reservedCreditUnits} usdOnly />
                      </Show>
                    </td>
                    <Show when={showCaps()}>
                      <td class="tiny">
                        <MemberCap member={row() as SpendMember} />
                      </td>
                    </Show>
                  </tr>
                )}
              </KeyedFor>
            </tbody>
          </table>
        </div>
      </Show>
    </Section>
  );
}

function MemberCap(props: { member: SpendMember }) {
  return (
    <Show when={props.member.limitCreditUnits !== null} fallback={<span class="muted">—</span>}>
      <span class="cluster">
        <CreditAmount credits={props.member.limitCreditUnits} usdOnly />
        <Show when={props.member.override}>
          <Chip>custom</Chip>
        </Show>
      </span>
    </Show>
  );
}

function PaymentsSection(props: { data: BillingSpend }) {
  const invoicesHidden = () =>
    props.data.scope === "company" && props.data.ownerFunded && !props.data.viewer.isFundingOwner;
  const empty = () => props.data.invoices.length === 0 && props.data.purchases.length === 0;
  return (
    <Show when={!props.data.viewer.restrictedToSelf}>
      <Section
        number="04"
        title="Invoices and payments"
        description="Subscription invoices verified from Stripe, and credit purchases."
      >
        <div class="stack" style={{ gap: "14px" }}>
          <Show when={invoicesHidden()}>
            <p class="muted small">
              The plan's invoices belong to the owner who funds this organization, so only they see
              them here.
            </p>
          </Show>
          <Show when={props.data.invoices.length > 0}>
            <div class="table-wrap">
              <table class="table" data-testid="spend-invoices">
                <thead>
                  <tr>
                    <th>
                      <Receipt aria-hidden="true" /> Plan period
                    </th>
                    <th>Plan</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  <KeyedFor each={props.data.invoices} by={(invoice) => invoice.invoiceId}>
                    {(invoice) => (
                      <tr>
                        <td>
                          <span title={invoice().invoiceId}>
                            {periodLabel({
                              start: invoice().periodStart,
                              end: invoice().periodEnd,
                            })}
                          </span>
                        </td>
                        <td class="tiny spend-nowrap">
                          {invoice().planKey === "solo"
                            ? "Plus"
                            : invoice().planKey === "pro"
                              ? "Pro"
                              : invoice().planKey}
                          <Show when={invoice().paidSeats > 1}>
                            {" "}
                            · {invoice().paidSeats} licenses
                          </Show>
                        </td>
                        <td class="spend-nowrap">
                          {formatUsd(invoice().amountCents / 100)}
                          <Show when={invoice().refundedCents > 0}>
                            <span class="muted tiny spend-refund">
                              {formatUsd(invoice().refundedCents / 100)} refunded
                            </span>
                          </Show>
                        </td>
                        <td class="spend-nowrap">
                          <Chip tone={INVOICE_STATUS[invoice().status].tone}>
                            {INVOICE_STATUS[invoice().status].label}
                          </Chip>
                        </td>
                      </tr>
                    )}
                  </KeyedFor>
                </tbody>
              </table>
            </div>
          </Show>
          <Show when={props.data.purchases.length > 0}>
            <div class="table-wrap">
              <table class="table" data-testid="spend-purchases">
                <thead>
                  <tr>
                    <th>
                      <CreditCard aria-hidden="true" /> Credit purchase
                    </th>
                    <th>Amount</th>
                    <th>Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  <KeyedFor each={props.data.purchases} by={(purchase) => purchase.id}>
                    {(purchase) => (
                      <tr>
                        <td>{formatDate(purchase().createdAt)}</td>
                        <td>{formatUsd(purchase().cents / 100)}</td>
                        <td class="tiny">
                          <Show
                            when={purchase().receiptUrl}
                            fallback={<span class="muted">—</span>}
                          >
                            <a
                              class="text-link"
                              href={purchase().receiptUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Stripe receipt ↗
                            </a>
                          </Show>
                        </td>
                      </tr>
                    )}
                  </KeyedFor>
                </tbody>
              </table>
            </div>
          </Show>
          <Show when={empty() && !invoicesHidden()}>
            <p class="muted small">No invoices or credit purchases yet.</p>
          </Show>
        </div>
      </Section>
    </Show>
  );
}
