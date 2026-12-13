import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import {
  inferenceAPI,
  type InferenceEndpoint,
  type InferenceKey,
  queryKeys,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery, fetchDitto, useAuth } from "@heyditto/console-core";
import { ErrorText, Field, Notice, Select } from "@heyditto/console-ui";

export type PrivateProbeCall = {
  status: number;
  provider?: string;
  latencyMs: number;
  ttftMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  receiptCostUsd: number | null;
  complete: boolean;
};
export type PrivateProbeResult = {
  startedAt: string;
  elapsedMs: number;
  calls: PrivateProbeCall[];
};

export function usableProbeKeys(keys: InferenceKey[], now = Date.now()): InferenceKey[] {
  return keys.filter(
    (key) =>
      !key.sessionBound && !key.revokedAt && (!key.expiresAt || Date.parse(key.expiresAt) > now),
  );
}

export function probeSummary(result: PrivateProbeResult): string {
  const complete = result.calls.filter(
    (call) => call.complete && call.status >= 200 && call.status < 300,
  );
  const cached = complete.filter((call) => call.cachedInputTokens != null).length;
  const receipts = complete.filter((call) => call.receiptCostUsd != null).length;
  return `${complete.length}/${result.calls.length} completed · cache usage reported on ${cached}/${complete.length} · cost receipts on ${receipts}/${complete.length}`;
}

/** Explicit, small owner-only sample. It cannot establish sustained capacity. */
export function SettingsPrivateRoutingProbe(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
}) {
  return (
    <Show when={props.canManage && props.endpoint.privateUpstreamRoutingAllowed === true}>
      <PrivateRoutingProbe endpoint={props.endpoint} />
    </Show>
  );
}

function PrivateRoutingProbe(props: { endpoint: InferenceEndpoint }) {
  const auth = useAuth();
  const scope = () => `${auth.user()?.userID ?? ""}:${props.endpoint.id}`;
  const keys = createQuery(() => ({
    queryKey: queryKeys.endpointKeys(props.endpoint.id),
    queryFn: () => inferenceAPI.keys(props.endpoint.id),
    enabled:
      props.endpoint.privateUpstreamRoutingAllowed === true &&
      props.endpoint.billingMode === "byok",
  }));
  const retained = createRetainedQuery({ query: keys, scope });
  const usable = createMemo(() => usableProbeKeys(retained.data() ?? []));
  const [selection, setSelection] = createSignal<{ scope: string; keyId: string }>({
    scope: "",
    keyId: "",
  });
  const selected = () => (selection().scope === scope() ? selection().keyId : "");
  const [parallel, setParallel] = createSignal("1");
  const [busy, setBusy] = createSignal(false);
  let active: AbortController | undefined;
  onCleanup(() => active?.abort());
  const [error, setError] = createSignal<unknown>();
  createEffect(
    on(
      scope,
      () => {
        active?.abort();
        setError(undefined);
        setResult(undefined);
      },
      { defer: true },
    ),
  );
  const [result, setResult] = createSignal<{ scope: string; value: PrivateProbeResult }>();
  const visibleResult = () => (result()?.scope === scope() ? result()?.value : undefined);
  const run = async () => {
    if (
      busy() ||
      !usable().some((key) => key.id === selected()) ||
      !props.endpoint.privateUpstreamRoutingAllowed
    )
      return;
    const runScope = scope();
    const endpointId = props.endpoint.id;
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    const controller = new AbortController();
    active = controller;
    try {
      const value = await fetchDitto<PrivateProbeResult>(
        `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/private-routing/probe`,
        {
          method: "POST",
          signal: controller.signal,
          body: { keyId: selected(), requests: 3, concurrency: Number(parallel()) },
        },
      );
      if (scope() === runScope) setResult({ scope: runScope, value });
    } catch (err) {
      if (scope() === runScope) setError(err);
    } finally {
      if (active === controller) active = undefined;
      setBusy(false);
    }
  };
  return (
    <Show when={props.endpoint.privateUpstreamRoutingAllowed === true}>
      <fieldset class="span-2 stack-sm" data-testid="private-routing-probe">
        <legend>Synthetic routing check</legend>
        <Notice>
          Send three harmless prompts through the saved route. Each call allows up to 32 output
          tokens; provider requests stop after 30 seconds. Accounting may finish later. This uses
          provider credit. Ditto credit limits do not cap BYOK provider charges. Retries share the
          same limit of three provider attempts.
        </Notice>
        <p class="muted">
          The check disables memory, tools and endpoint prompts. Three short requests cannot
          establish sustained throughput or cache performance. Save routing changes before testing.
        </p>
        <Show
          when={props.endpoint.billingMode === "byok"}
          fallback={<Notice>Choose My own provider keys to run this private check.</Notice>}
        >
          <div class="inline-form">
            <Field
              label="Existing endpoint key"
              class="grow"
              hint="Choose a key without a session restriction. No key secret is sent to the browser."
            >
              <Select
                value={selected()}
                onChange={(event) =>
                  setSelection({ scope: scope(), keyId: event.currentTarget.value })
                }
                options={[
                  { value: "", label: "Choose an active key" },
                  ...usable().map((key) => ({
                    value: key.id,
                    label: `${key.name || "Endpoint key"} · ends ${key.keyHint}`,
                  })),
                ]}
              />
            </Field>
            <Field label="Concurrent requests">
              <Select
                value={parallel()}
                onChange={(event) => setParallel(event.currentTarget.value)}
                options={[
                  { value: "1", label: "1" },
                  { value: "2", label: "2" },
                ]}
              />
            </Field>
            <button
              class="button"
              type="button"
              disabled={busy() || !usable().some((key) => key.id === selected())}
              onClick={() => void run()}
            >
              {busy() ? "Running check…" : "Run three requests"}
            </button>
          </div>
          <Show when={retained.isReady() && usable().length === 0}>
            <p class="muted">Create an endpoint key in Keys before testing.</p>
          </Show>
          <ErrorText error={keys.error ?? error()} />
        </Show>
        <Show when={visibleResult()}>
          {(value) => (
            <div class="stack-sm" aria-live="polite" data-testid="private-routing-probe-result">
              <p>{probeSummary(value())}</p>
              <p class="muted">
                Elapsed {(value().elapsedMs / 1000).toFixed(2)}s. First token includes reasoning
                when the provider streams it. Missing usage or cost stays unknown.
              </p>
              <div class="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Call</th>
                      <th>Provider</th>
                      <th>Status</th>
                      <th>Elapsed</th>
                      <th>First token</th>
                      <th>Cache read</th>
                      <th>Receipt cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={value().calls}>
                      {(call, index) => (
                        <tr>
                          <td>{index() + 1}</td>
                          <td>{call.provider || "Unknown"}</td>
                          <td>
                            {call.complete ? "Complete" : "Incomplete"} ({call.status})
                          </td>
                          <td>{call.latencyMs}ms</td>
                          <td>{call.ttftMs == null ? "Unknown" : `${call.ttftMs}ms`}</td>
                          <td>
                            {call.cachedInputTokens == null
                              ? "Unknown"
                              : `${call.cachedInputTokens} tokens`}
                          </td>
                          <td>
                            {call.receiptCostUsd == null
                              ? "Unknown"
                              : `$${call.receiptCostUsd.toFixed(6)}`}
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Show>
      </fieldset>
    </Show>
  );
}
