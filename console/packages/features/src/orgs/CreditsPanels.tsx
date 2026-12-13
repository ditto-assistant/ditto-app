import { createMutation } from "@tanstack/solid-query";
import { ArrowRightLeft, CreditCard, Wallet } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  type AllowancePeriod,
  type CompanyAllowance,
  companyAPI,
  companyInferenceAPI,
  type CompanyMember,
  type CompanyUsageGroup,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  CREDITS_RATE_NOTE,
  creditsTitle,
  formatCreditsCompact,
  formatCreditsUsd,
  formatDate,
  formatNumber,
  readQueryData,
  usdToCredits,
  useAuth,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  CreditAmount,
  errorMessage,
  Field,
  KeyedFor,
  LoadingRows,
  Notice,
  Pill,
  Segmented,
  Select,
  Stat,
  StatGrid,
  Switch,
  toast,
  UsdInput,
  usdFromCredits,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { useEndpoints } from "../endpoints/EndpointsPanels";
import { useServiceAccounts } from "../service-accounts/ServiceAccountsPanel";

const PERIODS: AllowancePeriod[] = ["daily", "weekly", "monthly", "never"];
const USD_OPTIONS = [10, 25, 50, 100, 250];

export function useCompanyCredits(companyId: () => string) {
  return createQuery(() => ({
    queryKey: queryKeys.companyCredits(companyId()),
    queryFn: () => companyInferenceAPI.credits(companyId()),
    enabled: companyId() !== "",
  }));
}

function periodLabel(period: string) {
  switch (period) {
    case "daily":
      return "per day";
    case "weekly":
      return "per week";
    case "monthly":
      return "per month";
    default:
      return "lifetime";
  }
}

/** Where Stripe sends the browser back after checkout: the page hosting the panel. */
function returnUrl(path: string, extra?: string) {
  const url = new URL(path, window.location.origin);
  if (extra) url.searchParams.set(extra, "1");
  return url.toString();
}

/** Balance, top-up, owner transfer and the purchase history. */
export function OrgCreditsPanel(props: {
  companyId: string;
  companyName: string;
  isOwner: boolean;
  /** Caller-side gate; the backend's `canManage` is always required too. */
  canManage?: boolean;
  /** Path Stripe returns to after checkout; defaults to the Developer console's `/credits`. */
  returnPath?: string;
}) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const credits = useCompanyCredits(() => props.companyId);
  const retainedCredits = createRetainedQuery({
    query: credits,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}`,
  });
  const creditsData = retainedCredits.data;
  const [usd, setUsd] = createSignal(25);
  /** Owner transfer amount, in USD; converted to credits on submit. */
  const [transferUsd, setTransferUsd] = createSignal<number | null>(1);
  const transferTokens = () => usdToCredits(transferUsd() ?? 0);
  const refresh = () =>
    invalidate(queryKeys.companyCredits(props.companyId), queryKeys.entitlements);
  const returnPath = () => props.returnPath ?? `/credits?company=${props.companyId}`;
  const checkout = createMutation(() => ({
    mutationFn: () =>
      companyInferenceAPI.checkout(props.companyId, {
        usd: usd(),
        successUrl: returnUrl(returnPath(), "purchased"),
        cancelUrl: returnUrl(returnPath()),
      }),
    onSuccess: (result) => {
      if (result.url) window.location.assign(result.url);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const transfer = createMutation(() => ({
    mutationFn: () => companyInferenceAPI.transfer(props.companyId, transferTokens()),
    onSuccess: (result) => {
      toast.success(
        `Moved ${formatCreditsUsd(result.transferredTokens)} (${formatCreditsCompact(result.transferredTokens)}) to ${props.companyName}`,
      );
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const canManage = () => (props.canManage ?? true) && (creditsData()?.canManage ?? false);
  const ownerWalletOnly = () => creditsData()?.ownerWalletOnly === true;
  return (
    <div class="stack" style={{ gap: "18px" }}>
      <Show when={retainedCredits.isReady()} fallback={<LoadingRows rows={2} />}>
        <StatGrid>
          <Show when={ownerWalletOnly()}>
            <Stat label="Funding" value="Owner’s Pro wallet" sub="Managed in personal billing" />
          </Show>
          <Show when={!ownerWalletOnly()}>
            <Stat
              label="Organization balance"
              value={
                <span title={creditsTitle(creditsData()?.balanceTokens ?? 0)}>
                  {formatCreditsUsd(creditsData()?.balanceTokens ?? 0)}
                </span>
              }
              sub={
                <span title={creditsTitle(creditsData()?.balanceTokens ?? 0)}>
                  {formatCreditsCompact(creditsData()?.balanceTokens ?? 0)}
                </span>
              }
            />
          </Show>
          <Stat
            label="Members with an allowance"
            value={String((creditsData()?.allowances ?? []).filter((a) => a.enabled).length)}
            sub="can mint keys and spend"
          />
          <Stat
            label="Purchases"
            value={String(creditsData()?.purchases.length ?? 0)}
            sub={canManage() ? "visible to managers" : "managers only"}
          />
        </StatGrid>
        <Show when={!ownerWalletOnly() && (creditsData()?.balanceTokens ?? 0) <= 0}>
          <Notice tone="coral" title="The organization has no credits">
            Org-owned endpoints in “Ditto credits” or “Both” billing answer 402 until the balance is
            funded. Endpoints in “My own keys” billing keep working.
          </Notice>
        </Show>
        <Show when={canManage() && !ownerWalletOnly()}>
          <div class="grid-2">
            <div class="panel">
              <div class="panel-head">
                <h3>
                  <CreditCard aria-hidden="true" /> Add credits
                </h3>
              </div>
              <div class="panel-body stack-sm">
                <p class="small muted">
                  Card checkout through Stripe. Credits land on the organization, not on you.
                </p>
                <Segmented
                  label="Amount"
                  value={String(usd())}
                  options={USD_OPTIONS.map((v) => ({ value: String(v), label: `$${v}` }))}
                  onChange={(value) => setUsd(Number(value))}
                />
              </div>
              <div class="panel-foot">
                <Pill
                  tone="coral"
                  size="sm"
                  busy={checkout.isPending}
                  data-testid="buy-credits"
                  onClick={() => checkout.mutate()}
                >
                  Continue to checkout
                </Pill>
              </div>
            </div>
            <Show when={props.isOwner}>
              <div class="panel">
                <div class="panel-head">
                  <h3>
                    <ArrowRightLeft aria-hidden="true" /> Transfer from my balance
                  </h3>
                </div>
                <div class="panel-body stack-sm">
                  <p class="small muted">
                    Move credits you already own into the organization. Atomic, and it refuses to
                    overdraw your personal balance.
                  </p>
                  <Field label="Amount (USD)" hint={CREDITS_RATE_NOTE}>
                    <UsdInput
                      min="0.01"
                      usd={transferUsd()}
                      onUsd={setTransferUsd}
                      emptyLabel="enter an amount"
                      aria-label="Amount to transfer in USD"
                    />
                  </Field>
                </div>
                <div class="panel-foot">
                  <Pill
                    tone="dark"
                    size="sm"
                    busy={transfer.isPending}
                    disabled={transferTokens() <= 0}
                    onClick={() =>
                      confirm({
                        title: `Move ${formatCreditsUsd(transferTokens())} to ${props.companyName}?`,
                        confirmLabel: "Transfer credits",
                        body: (
                          <p>
                            {formatCreditsCompact(transferTokens())} leave your personal balance
                            immediately and cannot be moved back from here.
                          </p>
                        ),
                        onConfirm: () => transfer.mutateAsync(),
                      })
                    }
                  >
                    Transfer
                  </Pill>
                </div>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={canManage() && (creditsData()?.purchases.length ?? 0) > 0}>
          <details>
            <summary class="tiny muted" style={{ cursor: "pointer" }}>
              Purchase history
            </summary>
            <div class="table-wrap" style={{ "padding-top": "8px" }}>
              <table class="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Credited</th>
                    <th>Paid</th>
                    <th>By</th>
                    <th>Reference</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={creditsData()!.purchases}>
                    {(purchase) => (
                      <tr>
                        <td class="tiny muted">{formatDate(purchase.createdAt)}</td>
                        <td>
                          <CreditAmount credits={purchase.tokens} />
                        </td>
                        <td class="tiny">
                          {purchase.cents ? `$${(purchase.cents / 100).toFixed(2)}` : "—"}
                        </td>
                        <td class="tiny mono">{purchase.createdByUid}</td>
                        <td class="tiny mono muted">{purchase.paymentId}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </details>
        </Show>
      </Show>
    </div>
  );
}

/** Per-member consumption grants: who may spend the organization's credits, and how much. */
export function OrgAllowancesPanel(props: { companyId: string; canManage?: boolean }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const credits = useCompanyCredits(() => props.companyId);
  const retainedCredits = createRetainedQuery({
    query: credits,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}`,
  });
  const creditsData = retainedCredits.data;
  const members = createQuery(() => ({
    queryKey: queryKeys.companyMembers(props.companyId),
    queryFn: () => companyAPI.members(props.companyId),
  }));
  const retainedMemberQuery = createRetainedQuery({
    query: members,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}`,
  });
  const canManage = () => (props.canManage ?? true) && (creditsData()?.canManage ?? false);
  const allowanceFor = (uid: string) =>
    (creditsData()?.allowances ?? []).find((a) => a.memberUid === uid);
  const save = createMutation(() => ({
    mutationFn: (input: {
      memberUid: string;
      period: string;
      limitTokens: number | null;
      enabled: boolean;
    }) =>
      companyInferenceAPI.setAllowance(props.companyId, input.memberUid, {
        period: input.period,
        limitTokens: input.limitTokens,
        enabled: input.enabled,
      }),
    onSuccess: () => void invalidate(queryKeys.companyCredits(props.companyId)),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const clear = createMutation(() => ({
    mutationFn: (memberUid: string) =>
      companyInferenceAPI.clearAllowance(props.companyId, memberUid),
    onSuccess: () => void invalidate(queryKeys.companyCredits(props.companyId)),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const active = createMemo(() =>
    (retainedMemberQuery.data() ?? []).filter((m) => m.status === "active"),
  );
  const serviceAccounts = useServiceAccounts(() => props.companyId);
  /** Active service accounts, shaped like members so they share the row. */
  const serviceRows = createMemo(() =>
    (serviceAccounts.data() ?? [])
      .filter((a) => a.status === "active")
      .map(
        (a): CompanyMember =>
          ({
            id: a.id,
            userUid: a.serviceUid,
            email: "",
            name: a.name,
            handle: "",
            role: "service account",
            status: "active",
          }) as unknown as CompanyMember,
      ),
  );
  return (
    <div class="stack" style={{ gap: "14px" }}>
      <p class="muted small">
        A member needs an enabled allowance to mint keys on org endpoints and to spend the
        organization's credits. Owners and admins always can. Service accounts spend without one
        until you grant it; then it caps them like a member. Leave the limit empty for unlimited.
      </p>
      <Show
        when={active().length > 0 || (retainedMemberQuery.isReady() && retainedCredits.isReady())}
        fallback={<LoadingRows rows={3} />}
      >
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Allowance</th>
                <th>Resets</th>
                <th>Used</th>
                <th>Enabled</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {/* Keyed by uid: service rows are rebuilt objects, and a refetch
                  must update a row in place rather than remount its inputs. */}
              <KeyedFor each={[...active(), ...serviceRows()]} by={(member) => member.userUid}>
                {(member) => (
                  <AllowanceRow
                    member={member()}
                    allowance={allowanceFor(member().userUid)}
                    canManage={canManage()}
                    busy={save.isPending || clear.isPending}
                    onSave={(input) => save.mutate({ memberUid: member().userUid, ...input })}
                    onClear={() => clear.mutate(member().userUid)}
                  />
                )}
              </KeyedFor>
            </tbody>
          </table>
        </div>
      </Show>
    </div>
  );
}

function AllowanceRow(props: {
  member: CompanyMember;
  allowance: CompanyAllowance | undefined;
  canManage: boolean;
  busy: boolean;
  onSave: (input: { period: string; limitTokens: number | null; enabled: boolean }) => void;
  onClear: () => void;
}) {
  const manager = () => props.member.role === "owner" || props.member.role === "admin";
  /** Limit in USD; the API still receives credits. Null (empty) means unlimited. */
  const [limitUsd, setLimitUsd] = createSignal<number | null>(
    usdFromCredits(props.allowance?.limitTokens),
  );
  const [period, setPeriod] = createSignal<string>(props.allowance?.period ?? "monthly");
  const limitTokens = () => {
    const usd = limitUsd();
    return usd !== null && usd > 0 ? usdToCredits(usd) : null;
  };
  const commit = (enabled: boolean) =>
    props.onSave({ period: period(), limitTokens: limitTokens(), enabled });
  return (
    <tr>
      <td>
        <strong>
          {props.member.name || props.member.handle || props.member.email || props.member.userUid}
        </strong>
        <div class="tiny muted">
          {props.member.role}
          <Show when={props.member.email && props.member.name}> · {props.member.email}</Show>
        </div>
      </td>
      <td>
        <Show when={!manager()} fallback={<Chip tone="ink">always</Chip>}>
          <Show
            when={props.canManage}
            fallback={
              <span class="tiny">
                <Show when={props.allowance} fallback="—">
                  <CreditAmount credits={props.allowance!.limitTokens} limit />
                </Show>
              </span>
            }
          >
            <UsdInput
              usd={limitUsd()}
              onUsd={setLimitUsd}
              allowEmpty
              emptyLabel="unlimited"
              placeholder="unlimited"
              aria-label={`Allowance for ${props.member.email || props.member.userUid}`}
              style={{ width: "150px" }}
              onBlur={() => props.allowance && commit(props.allowance.enabled)}
            />
          </Show>
        </Show>
      </td>
      <td class="tiny">
        <Show when={!manager()} fallback={<span class="muted">—</span>}>
          <Show when={props.canManage} fallback={periodLabel(props.allowance?.period ?? "monthly")}>
            <Select
              value={period()}
              aria-label={`Reset period for ${props.member.email || props.member.userUid}`}
              onChange={(event) => {
                setPeriod(event.currentTarget.value);
                if (props.allowance)
                  props.onSave({
                    period: event.currentTarget.value,
                    limitTokens: limitTokens(),
                    enabled: props.allowance.enabled,
                  });
              }}
              options={PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
            />
          </Show>
        </Show>
      </td>
      <td class="tiny muted">
        <Show when={props.allowance} fallback="—">
          <span title={creditsTitle(props.allowance!.usedTokens)}>
            {formatCreditsUsd(props.allowance!.usedTokens)}
            <Show when={props.allowance!.limitTokens}>
              {" "}
              / {formatCreditsUsd(props.allowance!.limitTokens)}
            </Show>
          </span>
          <div class="muted">{formatCreditsCompact(props.allowance!.usedTokens)} used</div>
        </Show>
      </td>
      <td>
        <Show when={!manager()} fallback={<Chip tone="green">manager</Chip>}>
          <Switch
            checked={props.allowance?.enabled ?? false}
            disabled={!props.canManage || props.busy}
            label={props.allowance?.enabled ? "On" : "Off"}
            onChange={(on) => commit(on)}
          />
        </Show>
      </td>
      <td class="end">
        <Show when={props.canManage && props.allowance && !manager()}>
          <button type="button" class="text-link tiny" onClick={props.onClear}>
            Reset
          </button>
        </Show>
      </td>
    </tr>
  );
}

const GROUPS: ReadonlyArray<{ value: CompanyUsageGroup; label: string }> = [
  { value: "member", label: "By member" },
  { value: "endpoint", label: "By endpoint" },
  { value: "provider", label: "By provider" },
  { value: "leg", label: "By billing leg" },
];

/** Usage rollups; BYOK legs are shown but flagged as not billed by Ditto. */
export function OrgUsagePanel(props: { companyId: string }) {
  const auth = useAuth();
  const [groupBy, setGroupBy] = createSignal<CompanyUsageGroup>("member");
  const usage = createQuery(() => ({
    queryKey: queryKeys.companyUsage(props.companyId, groupBy()),
    queryFn: () => companyInferenceAPI.usage(props.companyId, groupBy()),
  }));
  const retainedUsage = createRetainedQuery({
    query: usage,
    scope: () => `${auth.user()?.userID ?? ""}:${props.companyId}:${groupBy()}`,
  });
  const usageData = retainedUsage.data;
  // "By endpoint" buckets are endpoint ids (backend SummarizeCompanySpend):
  // named from the organization's endpoint list, else a short id.
  const endpoints = useEndpoints(() => props.companyId);
  const bucketName = (bucket: string) => {
    if (groupBy() !== "endpoint") return bucket;
    if (!bucket) return "No endpoint";
    // Until the list has loaded, a bucket missing from it is unknown, not deleted.
    if (!endpoints.isSuccess) return "Loading…";
    const endpoint = endpoints.data?.endpoints.find((ep) => ep.id === bucket);
    // Round 16 manager M: a bucket the endpoint list doesn't have is a
    // deleted endpoint, never a raw id.
    return endpoint?.name || endpoint?.slug || "Deleted endpoint";
  };
  // The window the rows cover, as the backend reports it (its own query: the
  // rows stay a plain, structurally shared array).
  const windowQuery = createQuery(() => ({
    queryKey: [...queryKeys.companyUsage(props.companyId, groupBy()), "window"],
    queryFn: async () => {
      const { from, to } = await companyInferenceAPI.usageWindow(props.companyId, groupBy());
      return { from, to };
    },
  }));
  /** "Last month (Aug 30 – Sep 30, UTC)", from the window the backend reported. */
  const usageWindow = () => {
    const rows = windowQuery.isSuccess ? readQueryData(windowQuery) : undefined;
    if (!rows?.from || !rows.to) return "";
    const day = (iso: string) =>
      new Date(iso).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
    // Round 17: a rolling window, never "this month" (the Review pages'
    // calendar month to date).
    const days = Math.round((Date.parse(rows.to) - Date.parse(rows.from)) / 86_400_000);
    return `Rolling ${days} days (${day(rows.from)} – ${day(rows.to)}, UTC), not the calendar month`;
  };
  const totals = createMemo(() => {
    const rows = usageData() ?? [];
    return {
      calls: rows.reduce((n, r) => n + r.calls, 0),
      ditto: rows.reduce((n, r) => n + r.dittoTokens, 0),
      byok: rows.reduce((n, r) => n + r.byokListPriceTokens, 0),
    };
  });
  return (
    <div class="stack" style={{ gap: "14px" }}>
      <div class="between" style={{ "flex-wrap": "wrap", gap: "10px" }}>
        <span class="kicker plain">
          {/* Round 16 manager H: the window, named; not the endpoint's month. */}
          <Show when={usageWindow()}>
            {(w) => <span data-testid="usage-window">{w()} · </span>}
          </Show>
          <Wallet aria-hidden="true" /> {formatNumber(totals().calls)} calls ·{" "}
          <span title={creditsTitle(totals().ditto)}>
            {formatCreditsUsd(totals().ditto)} billed ({formatCreditsCompact(totals().ditto)})
          </span>
          <Show when={totals().byok > 0}>
            {" "}
            ·{" "}
            <span title={creditsTitle(totals().byok)}>
              {formatCreditsUsd(totals().byok)} on your own keys
            </span>
          </Show>
        </span>
        <Segmented
          label="Group usage by"
          value={groupBy()}
          options={GROUPS}
          onChange={setGroupBy}
        />
      </div>
      <Show when={retainedUsage.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show
          when={(usageData()?.length ?? 0) > 0}
          fallback={<p class="muted small">No usage in this period yet.</p>}
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>{GROUPS.find((g) => g.value === groupBy())?.label.replace("By ", "")}</th>
                  <th>Calls</th>
                  <th>Billed by Ditto</th>
                  <th>On your own keys</th>
                  <th>Tokens in → out</th>
                </tr>
              </thead>
              <tbody>
                <For each={usageData()}>
                  {(row) => (
                    <tr>
                      <td class="mono">
                        <Show when={row.bucketLabel} fallback={bucketName(row.bucket)}>
                          <span class="cluster" title={row.bucket}>
                            {row.bucketLabel}
                            <Show when={row.bucketKind === "service"}>
                              <Chip tone="blue">service account</Chip>
                            </Show>
                          </span>
                        </Show>
                        <Show when={groupBy() === "leg" && row.bucket === "byok"}>
                          {" "}
                          <Chip tone="amber">not billed by Ditto</Chip>
                        </Show>
                      </td>
                      <td>{formatNumber(row.calls)}</td>
                      <td>
                        <CreditAmount credits={row.dittoTokens} />
                      </td>
                      <td class="tiny">
                        <Show
                          when={row.byokListPriceTokens > 0}
                          fallback={<span class="muted">—</span>}
                        >
                          <span title={creditsTitle(row.byokListPriceTokens)}>
                            ≈ {formatCreditsUsd(row.byokListPriceTokens)} at list price
                          </span>{" "}
                          <Chip tone="amber">not billed by Ditto</Chip>
                        </Show>
                      </td>
                      <td class="tiny muted">
                        {formatNumber(row.promptTokens)} → {formatNumber(row.completionTokens)}
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </Show>
    </div>
  );
}
