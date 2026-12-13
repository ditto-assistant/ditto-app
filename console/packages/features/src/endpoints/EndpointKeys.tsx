import { createMutation } from "@tanstack/solid-query";
import { Bot, KeyRound, Trash2 } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  endpointSnippets,
  expiryLabel,
  type InferenceEndpoint,
  inferenceAPI,
  type InferenceKey,
  KEY_EXPIRIES,
  type KeyExpiry,
  queryKeys,
  SPEND_PERIODS,
  type SpendPeriod,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatDate,
  formatRelative,
  usdToCredits,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Notice,
  Pill,
  SecretReveal,
  Select,
  toast,
  UsdInput,
  KeyedFor,
} from "@heyditto/console-ui";
import { spendLabel } from "./endpointFormat";
import { useInvalidate } from "../hooks";
import { CannotMintNotice } from "./EndpointManagers";
import { KeyQuickSetup } from "./KeyQuickSetup";
import {
  ReattributeUsageButton,
  useServiceAccounts,
} from "../service-accounts/ServiceAccountsPanel";

/**
 * Whether the signed-in person may mint a key on this endpoint.
 *
 * An org endpoint's listing row carries the caller's own rights, so someone
 * granted mint on a "chosen people" endpoint still gets the form and a member
 * the policy excludes no longer does. Personal endpoints — and any backend that
 * predates access controls, which sends no `access` — fall back to the
 * organization role plus the endpoint's published audience.
 */
export function canMintKeys(endpoint: InferenceEndpoint, canManage: boolean): boolean {
  return (
    endpoint.access?.mint ??
    Boolean(canManage || (endpoint.companyId && endpoint.accessPolicy?.mintKeys === "members"))
  );
}

export function EndpointKeys(props: {
  endpoint: InferenceEndpoint;
  baseUrl: string;
  canManage: boolean;
}) {
  const invalidate = useInvalidate();
  const snippets = createMemo(() => endpointSnippets(props.baseUrl, props.endpoint.slug));
  const keys = createQuery(() => ({
    queryKey: queryKeys.endpointKeys(props.endpoint.id),
    queryFn: () => inferenceAPI.keys(props.endpoint.id),
  }));
  const retained = createRetainedQuery({ query: keys, scope: () => props.endpoint.id });
  const [name, setName] = createSignal("");
  const [expiry, setExpiry] = createSignal<KeyExpiry>("never");
  /** Spend limit in USD; 0 = no limit. Sent to the API as credits. */
  const [limit, setLimit] = createSignal(0);
  const [period, setPeriod] = createSignal<SpendPeriod>("monthly");
  const [fresh, setFresh] = createSignal<InferenceKey | null>(null);
  /** "" = the key runs as the minter; otherwise a service account id. */
  const [runAs, setRunAs] = createSignal("");
  const serviceAccounts = useServiceAccounts(() => props.endpoint.companyId);
  const runAsOptions = () => (serviceAccounts.data() ?? []).filter((a) => a.status === "active");
  const create = createMutation(() => ({
    mutationFn: () =>
      inferenceAPI.createKey(props.endpoint.id, {
        name: name().trim() || undefined,
        expiresIn: expiry(),
        spendLimitTokens: limit() > 0 ? usdToCredits(limit()) : undefined,
        spendPeriod: limit() > 0 ? period() : undefined,
        serviceAccountId: runAs() || undefined,
      }),
    onSuccess: (key) => {
      setFresh(key);
      setName("");
      void invalidate(queryKeys.endpointKeys(props.endpoint.id));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (keyId: string) => inferenceAPI.revokeKey(props.endpoint.id, keyId),
    onSuccess: () => {
      toast.success("Key revoked");
      void invalidate(queryKeys.endpointKeys(props.endpoint.id));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const active = () => (retained.data() ?? []).filter((k) => !k.revokedAt);
  const revoked = () => (retained.data() ?? []).filter((k) => k.revokedAt);
  return (
    <div class="stack">
      <Show when={fresh()}>
        {(key) => (
          <>
            <SecretReveal
              secret={key().key ?? ""}
              title={`Key “${key().name || "Unnamed"}” created`}
              note="It won't be shown again. Pick where it goes below — or skip it and let the CLI mint its own."
              onDismiss={() => setFresh(null)}
            />
            <KeyQuickSetup
              slug={props.endpoint.slug}
              baseUrl={props.baseUrl}
              key={key().key ?? ""}
              initialTarget="api"
              api={[
                { title: "cURL · OpenAI compatible", code: snippets().curl },
                { title: "Python · openai", code: snippets().python },
              ]}
            />
          </>
        )}
      </Show>
      <Show when={!fresh() && canMintKeys(props.endpoint, props.canManage)}>
        <Notice title="Coding agents don't need a long-lived key">
          <code>npx @heyditto/cli@latest claude --endpoint {props.endpoint.slug}</code> signs in
          through the browser and mints a temporary key per session. Create a key here for CI,
          servers and other clients you cannot run the CLI in.
        </Notice>
      </Show>
      <Show when={!canMintKeys(props.endpoint, props.canManage)}>
        {/*
          Without this the tab said "No keys yet. Create one…" with nothing to
          create one with, and no reason.
        */}
        <CannotMintNotice endpoint={props.endpoint} />
      </Show>
      <Show when={canMintKeys(props.endpoint, props.canManage)}>
        <div class="inline-form">
          <Field label="Name" class="grow">
            <Input
              value={name()}
              placeholder="Cursor · MacBook"
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field label="Expires" class="narrow">
            <Select
              value={expiry()}
              onChange={(event) => setExpiry(event.currentTarget.value as KeyExpiry)}
              options={KEY_EXPIRIES.map((e) => ({ value: e, label: expiryLabel(e) }))}
            />
          </Field>
          <Field label="Key spend limit (USD)" class="narrow" hint="This key only · 0 = none">
            <UsdInput
              usd={limit()}
              onUsd={(usd) => setLimit(usd ?? 0)}
              aria-label="Key spend limit in USD"
            />
          </Field>
          <Show when={limit() > 0}>
            <Field label="Resets" class="narrow">
              <Select
                value={period()}
                onChange={(event) => setPeriod(event.currentTarget.value as SpendPeriod)}
                options={SPEND_PERIODS.map((p) => ({ value: p, label: p }))}
              />
            </Field>
          </Show>
          <Show when={runAsOptions().length > 0 || props.endpoint.serviceAccountId}>
            <Field
              label="Runs as"
              class="narrow"
              hint={
                props.endpoint.serviceAccountId
                  ? `Endpoint default: ${props.endpoint.serviceAccountName || "service account"}`
                  : "Who the spend is attributed to"
              }
            >
              <Select
                value={runAs()}
                aria-label="Runs as"
                data-testid="key-run-as"
                onChange={(event) => setRunAs(event.currentTarget.value)}
                options={[
                  {
                    value: "",
                    label: props.endpoint.serviceAccountId
                      ? `Endpoint default (${props.endpoint.serviceAccountName || "service account"})`
                      : "Me",
                  },
                  ...runAsOptions().map((a) => ({ value: a.id, label: a.name })),
                ]}
              />
            </Field>
          </Show>
          <Pill
            tone="dark"
            busy={create.isPending}
            data-testid="create-endpoint-key"
            onClick={() => create.mutate()}
            style={{ height: "44px" }}
          >
            <KeyRound aria-hidden="true" /> Create key
          </Pill>
        </div>
      </Show>
      <Show when={retained.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={active().length > 0}
          fallback={
            <p class="muted small">
              {canMintKeys(props.endpoint, props.canManage)
                ? "No keys yet. Create one per client so you can revoke them independently."
                : "No keys on this endpoint yet."}
            </p>
          }
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Expires</th>
                  <th>Spend</th>
                  <th>Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <KeyedFor each={active()} by={(key) => key.id}>
                  {(key) => (
                    <tr>
                      <td>
                        <strong class="cluster">
                          {key().name || "Unnamed key"}
                          <Show when={key().serviceAccountId}>
                            <Chip
                              tone="blue"
                              title={`Runs as service account ${key().serviceAccountName}`}
                            >
                              <Bot aria-hidden="true" />{" "}
                              {key().serviceAccountName || "service account"}
                            </Chip>
                          </Show>
                        </strong>
                        <div class="tiny muted mono">ditto_inf_…{key().keyHint}</div>
                      </td>
                      <td class="tiny muted">
                        {key().expiresAt ? formatDate(key().expiresAt) : "Never"}
                      </td>
                      <td class="tiny muted">{spendLabel(key())}</td>
                      <td class="tiny muted">{formatRelative(key().lastUsedAt)}</td>
                      <td class="end">
                        <Show when={key().serviceAccountId}>
                          <ReattributeUsageButton
                            compact
                            endpoint={props.endpoint}
                            serviceAccountId={key().serviceAccountId}
                            serviceAccountName={key().serviceAccountName || "the service account"}
                            keyId={key().id}
                            keyLabel={key().name || key().keyHint}
                          />
                        </Show>
                        <Show when={props.canManage}>
                          <IconButton
                            label={`Revoke ${key().name || key().keyHint}`}
                            size="sm"
                            danger
                            onClick={() =>
                              confirm({
                                title: `Revoke ${key().name || key().keyHint}?`,
                                danger: true,
                                confirmLabel: "Revoke key",
                                body: <p>Clients using this key lose access immediately.</p>,
                                onConfirm: () => revoke.mutateAsync(key().id),
                              })
                            }
                          >
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        </Show>
                      </td>
                    </tr>
                  )}
                </KeyedFor>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={revoked().length > 0}>
          <details>
            <summary class="tiny muted" style={{ cursor: "pointer" }}>
              {revoked().length} revoked key(s)
            </summary>
            <div class="stack-sm tiny muted mono" style={{ "padding-top": "8px" }}>
              <KeyedFor each={revoked()} by={(key) => key.id}>
                {(key) => (
                  <span>
                    {key().name || "Unnamed"} · …{key().keyHint} · revoked{" "}
                    {formatDate(key().revokedAt)}
                  </span>
                )}
              </KeyedFor>
            </div>
          </details>
        </Show>
      </Show>
    </div>
  );
}
