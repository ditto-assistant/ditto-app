import { createMutation } from "@tanstack/solid-query";
import { ArrowRightLeft, Bot, Plus, Power } from "lucide-solid";
import { createSignal, createEffect, on, For, Show } from "solid-js";
import {
  type InferenceEndpoint,
  queryKeys,
  type ReattributeResult,
  type ServiceAccount,
  serviceAccountAPI,
  SPEND_PERIODS,
  type SpendPeriod,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  creditsTitle,
  formatCreditsUsd,
  formatDate,
  formatNumber,
  formatRelative,
  usdToCredits,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  CopyButton,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Pill,
  Select,
  toast,
  UsdInput,
  KeyedFor,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

/** Query for the service accounts of one context: an organization, or personal when empty. */
export function useServiceAccounts(companyId: () => string) {
  const query = createQuery(() => ({
    queryKey: queryKeys.serviceAccounts(companyId()),
    queryFn: () => serviceAccountAPI.list(companyId()),
    staleTime: 15_000,
  }));
  // Retained, never read as query.data in render: a tracked `.data` read
  // detaches the surrounding subtree on every observer emission, which drops
  // drafts, focus and scroll in the endpoint and allowance forms that use it.
  return createRetainedQuery({ query, scope: () => companyId() });
}

/** Short display for a service account's uid (`svc_9f3a…`). */
export function shortServiceUid(uid: string) {
  return uid.length > 12 ? `${uid.slice(0, 8)}…` : uid;
}

/**
 * Service accounts of one context. Managers (or the person, for personal
 * ones) create and disable them; every member can see who exists so they can
 * mint keys as one from an endpoint's Keys tab.
 */
export function ServiceAccountsPanel(props: {
  companyId: string;
  contextLabel: string;
  canManage: boolean;
}) {
  const invalidate = useInvalidate();
  const accounts = useServiceAccounts(() => props.companyId);
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  /** Budget in USD; null = none. Sent as credits. */
  const [budgetUsd, setBudgetUsd] = createSignal<number | null>(null);
  const [budgetPeriod, setBudgetPeriod] = createSignal<SpendPeriod>("monthly");
  const refresh = () => invalidate(queryKeys.serviceAccounts(props.companyId));
  const create = createMutation(() => ({
    mutationFn: () =>
      serviceAccountAPI.create({
        companyId: props.companyId || undefined,
        name: name().trim(),
        description: description().trim() || undefined,
        spendLimitTokens: budgetUsd() ? usdToCredits(budgetUsd()!) : undefined,
        spendPeriod: budgetUsd() ? budgetPeriod() : undefined,
      }),
    onSuccess: (created) => {
      toast.success(`Service account “${created.name}” created`);
      setName("");
      setDescription("");
      setBudgetUsd(null);
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const disable = createMutation(() => ({
    mutationFn: (id: string) => serviceAccountAPI.disable(id),
    onSuccess: (account) => {
      toast.success(`“${account.name}” disabled`);
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const enable = createMutation(() => ({
    mutationFn: (id: string) => serviceAccountAPI.update(id, { status: "active" }),
    onSuccess: () => void refresh(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const budget = createMutation(() => ({
    mutationFn: (input: { id: string; spendLimitTokens: number; spendPeriod: SpendPeriod }) =>
      serviceAccountAPI.update(input.id, {
        spendLimitTokens: input.spendLimitTokens,
        spendPeriod: input.spendPeriod,
      }),
    onSuccess: () => {
      toast.success("Budget saved");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const active = () => (accounts.data() ?? []).filter((a) => a.status === "active");
  const disabled = () => (accounts.data() ?? []).filter((a) => a.status !== "active");
  return (
    <div class="stack" data-testid="service-accounts">
      <p class="muted small">
        A service account is who an automation acts as: a GitHub Action, a nightly job, a server.
        Mint a Router key as one and its sessions, savings and spend are attributed to the account
        instead of the person who created the key. Billing stays with {props.contextLabel}.
      </p>
      <Show when={props.canManage}>
        <div class="inline-form">
          <Field label="Name" class="grow">
            <Input
              value={name()}
              placeholder="GitHub Actions · deploy"
              data-testid="service-account-name"
              onInput={(event) => setName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && name().trim()) create.mutate();
              }}
            />
          </Field>
          <Field label="What it runs" class="grow">
            <Input
              value={description()}
              placeholder="PR review bot in ditto-assistant/backend"
              onInput={(event) => setDescription(event.currentTarget.value)}
            />
          </Field>
          <Field label="Budget (USD)" class="narrow" hint="empty = none">
            <UsdInput
              usd={budgetUsd()}
              onUsd={setBudgetUsd}
              allowEmpty
              emptyLabel="none"
              placeholder="none"
              aria-label="Service account budget in USD"
            />
          </Field>
          <Show when={budgetUsd()}>
            <Field label="Resets" class="narrow">
              <Select
                value={budgetPeriod()}
                aria-label="Budget reset period"
                onChange={(event) => setBudgetPeriod(event.currentTarget.value as SpendPeriod)}
                options={SPEND_PERIODS.map((p) => ({ value: p, label: p }))}
              />
            </Field>
          </Show>
          <Pill
            tone="dark"
            busy={create.isPending}
            disabled={!name().trim()}
            data-testid="create-service-account"
            onClick={() => create.mutate()}
            style={{ height: "44px" }}
          >
            <Plus aria-hidden="true" /> Create service account
          </Pill>
        </div>
      </Show>
      <Show when={accounts.isReady()} fallback={<LoadingRows />}>
        <Show
          when={(accounts.data()?.length ?? 0) > 0}
          fallback={
            <EmptyState
              icon={<Bot aria-hidden="true" />}
              title="No service accounts"
              description={
                props.canManage
                  ? "Create one for each automation, then mint its Router keys as that account so spend lands on it."
                  : "An owner or admin can create service accounts for automations; you can then mint keys as them."
              }
            />
          }
        >
          <div class="rows">
            <KeyedFor each={[...active(), ...disabled()]} by={(account) => account.id}>
              {(account) => (
                <ServiceAccountRow
                  account={account()}
                  canManage={props.canManage}
                  busy={disable.isPending || enable.isPending || budget.isPending}
                  onBudget={(spendLimitTokens, spendPeriod) =>
                    budget.mutate({ id: account().id, spendLimitTokens, spendPeriod })
                  }
                  onDisable={() =>
                    confirm({
                      title: `Disable ${account().name}?`,
                      danger: true,
                      confirmLabel: "Disable",
                      body: (
                        <p>
                          Its {account().liveKeys} live key(s) are revoked immediately and endpoints
                          stop defaulting to it. Past sessions keep their attribution.
                        </p>
                      ),
                      onConfirm: () => disable.mutateAsync(account().id),
                    })
                  }
                  onEnable={() => enable.mutate(account().id)}
                />
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </div>
  );
}

function ServiceAccountRow(props: {
  account: ServiceAccount;
  canManage: boolean;
  busy: boolean;
  onBudget: (spendLimitTokens: number, spendPeriod: SpendPeriod) => void;
  onDisable: () => void;
  onEnable: () => void;
}) {
  const a = () => props.account;
  const live = () => a().status === "active";
  const [limitUsd, setLimitUsd] = createSignal<number | null>(
    a().spendLimitTokens ? a().spendLimitTokens! / 1_000_000_000 : null,
  );
  const [period, setPeriod] = createSignal<SpendPeriod>(
    a().spendPeriod === "never" ? "monthly" : a().spendPeriod,
  );
  let editing = false;
  createEffect(
    on(
      () => [a().spendLimitTokens, a().spendPeriod] as const,
      () => {
        if (editing) return;
        setLimitUsd(a().spendLimitTokens ? a().spendLimitTokens! / 1_000_000_000 : null);
        setPeriod(a().spendPeriod === "never" ? "monthly" : a().spendPeriod);
      },
    ),
  );
  const commit = (nextPeriod: SpendPeriod = period()) => {
    editing = false;
    const usd = limitUsd();
    props.onBudget(usd && usd > 0 ? usdToCredits(usd) : 0, usd && usd > 0 ? nextPeriod : "never");
  };
  const budgetLabel = () =>
    a().spendLimitTokens
      ? `${formatCreditsUsd(a().spentTokens)} of ${formatCreditsUsd(a().spendLimitTokens)} ${a().spendPeriod === "never" ? "lifetime" : a().spendPeriod}`
      : `${formatCreditsUsd(a().spentTokens)} spent · no budget`;
  return (
    <div class="row" data-testid="service-account-row">
      <span class="avatar" classList={{ coral: live() }}>
        <Bot aria-hidden="true" />
      </span>
      <span class="lead">
        <strong class="cluster">
          {a().name}
          <Chip tone={live() ? "green" : "paper"}>{live() ? "active" : "disabled"}</Chip>
          <Chip>{a().liveKeys === 1 ? "1 live key" : `${a().liveKeys} live keys`}</Chip>
          <Chip
            tone={a().spendLimitTokens ? "amber" : "paper"}
            title={creditsTitle(a().spentTokens)}
          >
            {budgetLabel()}
          </Chip>
        </strong>
        <small>
          <Show when={a().description}>{a().description} · </Show>
          <span class="mono" title={a().serviceUid}>
            {shortServiceUid(a().serviceUid)}
          </span>
          <CopyButton value={a().serviceUid} label="Copy service uid" size="sm" />
          {" · "}
          {live()
            ? `created ${formatDate(a().createdAt)}`
            : `disabled ${formatRelative(a().disabledAt)}`}
        </small>
      </span>
      <Show when={props.canManage}>
        <span class="trail">
          <Show when={live()}>
            <UsdInput
              usd={limitUsd()}
              onUsd={(value) => {
                editing = true;
                setLimitUsd(value);
              }}
              allowEmpty
              emptyLabel="no budget"
              placeholder="no budget"
              aria-label={`Budget for ${a().name}`}
              style={{ width: "130px" }}
              onBlur={() => editing && commit()}
            />
            <Show when={limitUsd()}>
              <Select
                value={period()}
                aria-label={`Budget reset period for ${a().name}`}
                onChange={(event) => {
                  const next = event.currentTarget.value as SpendPeriod;
                  setPeriod(next);
                  commit(next);
                }}
                options={SPEND_PERIODS.filter((p) => p !== "never").map((p) => ({
                  value: p,
                  label: p,
                }))}
                style={{ "min-height": "36px", padding: "6px 30px 6px 10px", width: "auto" }}
              />
            </Show>
          </Show>
          <Show
            when={live()}
            fallback={
              <Pill size="sm" disabled={props.busy} onClick={props.onEnable}>
                Re-enable
              </Pill>
            }
          >
            <IconButton
              label={`Disable ${a().name}`}
              size="sm"
              danger
              disabled={props.busy}
              onClick={props.onDisable}
            >
              <Power aria-hidden="true" />
            </IconButton>
          </Show>
        </span>
      </Show>
    </div>
  );
}

/**
 * "Re-attribute my past usage" action: moves the caller's own recorded
 * sessions, savings, call stats and org spend rows on one endpoint (or one
 * key) onto a service account. Money never moves. Asks for the window first.
 */
export function ReattributeUsageButton(props: {
  endpoint: InferenceEndpoint;
  serviceAccountId: string;
  serviceAccountName: string;
  keyId?: string;
  keyLabel?: string;
  compact?: boolean;
  onDone?: (result: ReattributeResult) => void;
}) {
  const invalidate = useInvalidate();
  const [sinceDays, setSinceDays] = createSignal("30");
  const run = createMutation(() => ({
    mutationFn: () =>
      serviceAccountAPI.reattribute(props.serviceAccountId, {
        endpointId: props.endpoint.id,
        keyId: props.keyId,
        sinceDays: Number(sinceDays()),
      }),
    onSuccess: (result) => {
      toast.success(
        `Moved ${formatNumber(result.sessions)} sessions, ${formatNumber(result.savings)} savings rows, ${formatNumber(result.calls)} calls and ${formatNumber(result.spend)} spend rows to ${props.serviceAccountName}`,
      );
      void invalidate(queryKeys.endpointSessions(props.endpoint.id));
      props.onDone?.(result);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const scope = () => (props.keyLabel ? `key “${props.keyLabel}”` : "this endpoint");
  const open = () =>
    confirm({
      title: `Re-attribute your past usage to ${props.serviceAccountName}?`,
      confirmLabel: "Re-attribute",
      body: (
        <div class="stack-sm">
          <p>
            Your own recorded usage on {scope()} moves to the service account: sessions, savings,
            call stats and organization spend rows. Traces, receipts and balances stay where they
            are. This does not move anyone else's rows.
          </p>
          <Field label="Window">
            <Select
              value={sinceDays()}
              aria-label="Re-attribute window"
              data-testid="reattribute-window"
              onChange={(event) => setSinceDays(event.currentTarget.value)}
              options={[
                { value: "7", label: "Last 7 days" },
                { value: "30", label: "Last 30 days" },
                { value: "90", label: "Last 90 days" },
                { value: "365", label: "Last year" },
                { value: "0", label: "Everything on record" },
              ]}
            />
          </Field>
        </div>
      ),
      onConfirm: () => run.mutateAsync().then(() => undefined),
    });
  return (
    <Show
      when={props.compact}
      fallback={
        <Pill size="sm" busy={run.isPending} data-testid="reattribute-usage" onClick={open}>
          <ArrowRightLeft aria-hidden="true" /> Re-attribute my past usage
        </Pill>
      }
    >
      <IconButton
        label={`Re-attribute the history of ${props.keyLabel ?? "this key"} to ${props.serviceAccountName}`}
        size="sm"
        disabled={run.isPending}
        onClick={open}
      >
        <ArrowRightLeft aria-hidden="true" />
      </IconButton>
    </Show>
  );
}
