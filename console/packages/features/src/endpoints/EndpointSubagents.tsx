import { createMutation } from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  type InferenceEndpoint,
  type InferenceModelSeen,
  inferenceAPI,
  queryKeys,
  requestKindLabel,
  routableKindFor,
  SUBAGENT_ROUTE_ANY,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery, formatNumber } from "@heyditto/console-core";
import { errorMessage, LoadingRows, TextLink, toast } from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { ModelPicker } from "../models/ModelPicker";

/** One sub-agent rule's row: the model it matches, and the traffic that matched it. */
export type SubagentRow = {
  /** The `subagentRoutes` key this row edits: a requested id, a provider id, or `*`. */
  key: string;
  count: number;
  /** Requested ids that arrived under this rule, busiest first. */
  requested: Array<{ id: string; count: number }>;
  /** Sub-agent requests by archetype, folded the way the Traffic view folds them. */
  kinds: Array<{ kind: string; count: number }>;
};

/**
 * Group sub-agent sightings by the rule that governs them.
 *
 * The backend reports, for each requested id, the rule it matches today
 * (`subagentRule`). Ids that match a named rule share its row, so a rule
 * written as `anthropic/claude-sonnet-5` shows the `claude-sonnet-5` and
 * `sonnet` traffic it catches. Ids caught only by the catch-all, or by no
 * rule, keep a row of their own: that is the row a new, more specific rule
 * would be set from. Rules nothing has matched yet still get a row, so every
 * rule on the endpoint is visible and removable here.
 */
export function subagentRows(
  models: readonly InferenceModelSeen[],
  routes: Record<string, string>,
): SubagentRow[] {
  const rows = new Map<string, SubagentRow>();
  const rowFor = (key: string) => {
    let row = rows.get(key);
    if (!row) {
      row = { key, count: 0, requested: [], kinds: [] };
      rows.set(key, row);
    }
    return row;
  };
  for (const model of models) {
    if (model.subagentCount <= 0) continue;
    const rule = model.subagentRule;
    // The catch-all has its own row; ids it catches keep theirs, and an id
    // that is literally "*" folds into that row rather than duplicating it.
    if (model.requested === SUBAGENT_ROUTE_ANY) continue;
    const row = rowFor(rule && rule !== SUBAGENT_ROUTE_ANY ? rule : model.requested);
    row.count += model.subagentCount;
    const seen = row.requested.find((entry) => entry.id === model.requested);
    if (seen) seen.count += model.subagentCount;
    else row.requested.push({ id: model.requested, count: model.subagentCount });
    for (const [recorded, count] of Object.entries(model.subagentKinds)) {
      const kind = routableKindFor(recorded) ?? recorded;
      const entry = row.kinds.find((k) => k.kind === kind);
      if (entry) entry.count += count;
      else row.kinds.push({ kind, count });
    }
  }
  for (const key of Object.keys(routes)) if (key !== SUBAGENT_ROUTE_ANY) rowFor(key);
  for (const row of rows.values()) {
    row.requested.sort((a, b) => b.count - a.count);
    row.kinds.sort((a, b) => b.count - a.count);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/**
 * Sub-agent traffic through this endpoint and where it runs.
 *
 * A coding harness fans work out to sub-agents — Claude Code's Task tool,
 * reviewers, explorers — that ask for the same model as the session unless
 * told otherwise, and on a long workflow they are most of the spend. A
 * sub-agent rule sends them somewhere cheaper by the model they asked for
 * (Fable → Opus, Opus → Sonnet, Sonnet → a flash model) while the main loop
 * keeps its model. Archetype routes still win: a sub-agent's title prompt goes
 * where titles go.
 *
 * Rules save as they are picked, like archetype routes on the Traffic view.
 * This view is the only writer of `subagentRoutes`.
 */
export function EndpointSubagents(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
  /** Activity's copy: the same rows, each rule as text, no pickers. */
  readOnly?: boolean;
}) {
  const invalidate = useInvalidate();
  const models = createQuery(() => ({
    queryKey: queryKeys.endpointModels(props.endpoint.id),
    queryFn: () => inferenceAPI.modelsSeen(props.endpoint.id),
  }));
  const retained = createRetainedQuery({
    query: models,
    scope: () => props.endpoint.id,
  });

  // The rules on screen: the endpoint's, except while local edits are ahead
  // of it. `pending` counts saves whose result the endpoint query has not
  // reflected yet; a refetch that lands mid-save carries the older rules.
  const [routes, setRoutes] = createSignal<Record<string, string>>({});
  const [pending, setPending] = createSignal(0);
  createEffect(() => {
    const server = props.endpoint.subagentRoutes;
    if (pending() === 0) setRoutes({ ...server });
  });
  // A "from" model picked in the add row, waiting for its target.
  const [adding, setAdding] = createSignal("");

  const rows = createMemo(() => subagentRows(retained.data() ?? [], routes()));
  const total = createMemo(() =>
    (retained.data() ?? []).reduce((sum, model) => sum + model.subagentCount, 0),
  );
  // A model literally named "*" folds into the fixed catch-all row below, so
  // that row carries its count and the per-row counts still add up to the total.
  const literalAny = createMemo(() =>
    (retained.data() ?? [])
      .filter((model) => model.requested === SUBAGENT_ROUTE_ANY)
      .reduce((sum, model) => sum + model.subagentCount, 0),
  );
  const all = createMemo(() =>
    (retained.data() ?? []).reduce((sum, model) => sum + model.count, 0),
  );

  const save = createMutation(() => ({
    mutationFn: (input: { routes: Record<string, string>; key: string; model: string }) =>
      inferenceAPI.update(
        props.endpoint.id,
        { subagentRoutes: input.routes },
        { surface: "console" },
      ),
    onSuccess: async (_result, input) => {
      // The background-request pickers above confirm each pick; these looked
      // the same and said nothing, so a tester reloaded to find out.
      const asked = input.key === SUBAGENT_ROUTE_ANY ? "any other model" : input.key;
      toast.success(
        input.model
          ? `Saved: sub-agents asking for ${asked} → ${input.model}`
          : `Saved: sub-agents asking for ${asked} use the requested model`,
      );
      await invalidate(
        queryKeys.endpoints(props.endpoint.companyId),
        queryKeys.endpoints(""),
        queryKeys.endpointModels(props.endpoint.id),
      );
    },
    onError: (cause: unknown) => {
      toast.error(errorMessage(cause));
    },
    onSettled: (_data: unknown, error: unknown) => {
      setPending((n) => Math.max(0, n - 1));
      if (error && pending() === 0) setRoutes({ ...props.endpoint.subagentRoutes });
    },
  }));

  const setRule = (key: string, model: string) => {
    const next = { ...routes() };
    if (model) next[key] = model;
    else delete next[key];
    setRoutes(next);
    setPending((n) => n + 1);
    save.mutate({ routes: next, key, model });
  };

  const fallback = () => routes()[SUBAGENT_ROUTE_ANY] ?? "";
  const share = (count: number) =>
    all() > 0 ? `${Math.round((count / all()) * 1000) / 10}% of all traffic` : "";

  return (
    <div class="stack" data-testid="endpoint-subagents">
      <p class="muted small" style={{ margin: 0 }}>
        Requests a coding harness's sub-agents made through this endpoint in the last 30 days, by
        the model they asked for. Route a model to a cheaper one and only sub-agents move — the main
        session keeps what it asked for. Background-request routes still win.
      </p>
      <Show when={retained.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show
          when={total() > 0}
          fallback={
            <p class="muted small" style={{ margin: 0 }} data-testid="subagents-empty">
              No sub-agent traffic recorded yet. Rules set here apply to the first sub-agent request
              that matches.
            </p>
          }
        >
          <p class="small" style={{ margin: 0 }} data-testid="subagents-total">
            <strong>{formatNumber(total())}</strong> sub-agent requests
            <Show when={share(total())}>
              <span class="muted"> · {share(total())}</span>
            </Show>
          </p>
        </Show>
        <div class="rows">
          <For each={rows()}>
            {(row) => {
              const target = () => routes()[row.key] ?? "";
              return (
                <div class="traffic-row" data-subagent-rule={row.key}>
                  <div class="traffic-lead">
                    <div class="between" style={{ gap: "10px" }}>
                      <strong class="mono">{row.key}</strong>
                      <span class="tiny muted" data-testid={`subagent-count-${row.key}`}>
                        {formatNumber(row.count)}
                      </span>
                    </div>
                    <Show when={total() > 0}>
                      <div class="traffic-track" role="presentation" aria-hidden="true">
                        <span style={{ width: `${(row.count / total()) * 100}%` }} />
                      </div>
                    </Show>
                    <Show when={row.requested.some((entry) => entry.id !== row.key)}>
                      <small class="tiny muted">
                        Sent as{" "}
                        {row.requested
                          .map((entry) => `${entry.id} ${formatNumber(entry.count)}`)
                          .join(", ")}
                      </small>
                    </Show>
                    <Show when={row.kinds.length > 0}>
                      <small class="tiny muted">
                        {row.kinds
                          .slice(0, 4)
                          .map(
                            (entry) =>
                              `${requestKindLabel(entry.kind)} ${formatNumber(entry.count)}`,
                          )
                          .join(" · ")}
                      </small>
                    </Show>
                    <Show when={row.count === 0}>
                      <small class="tiny muted">No sub-agent has asked for this model yet.</small>
                    </Show>
                    <Show when={!target() && fallback()}>
                      <small class="tiny muted" data-testid={`subagent-fallback-${row.key}`}>
                        Runs on <span class="mono">{fallback()}</span> through the any-other-model
                        rule.
                      </small>
                    </Show>
                  </div>
                  <Show
                    when={!props.readOnly}
                    fallback={
                      <div class="traffic-route" data-testid={`subagent-route-${row.key}`}>
                        <span class="small">
                          <Show
                            when={target()}
                            fallback={
                              <Show
                                when={fallback()}
                                fallback={<span class="muted">Requested model</span>}
                              >
                                <span class="muted">Any-other-model rule</span>
                              </Show>
                            }
                          >
                            → <span class="mono">{target()}</span>
                          </Show>
                        </span>
                      </div>
                    }
                  >
                    <div class="traffic-route">
                      <ModelPicker
                        compact
                        label={`Model for sub-agents asking for ${row.key}`}
                        placeholder={fallback() ? "Any-other-model rule" : "Requested model"}
                        value={target()}
                        disabled={!props.canManage || save.isPending}
                        onChange={(model) => setRule(row.key, model)}
                        data-testid={`subagent-route-${row.key}`}
                      />
                      <Show when={props.canManage && target()}>
                        <TextLink
                          disabled={save.isPending}
                          aria-label={`Remove the sub-agent rule for ${row.key}`}
                          onClick={() => setRule(row.key, "")}
                        >
                          Remove rule
                        </TextLink>
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
          <div class="traffic-row" data-subagent-rule={SUBAGENT_ROUTE_ANY}>
            <div class="traffic-lead">
              <div class="between" style={{ gap: "10px" }}>
                <strong>Any other model</strong>
                <Show when={literalAny() > 0}>
                  <span class="tiny muted" data-testid="subagent-count-any">
                    {formatNumber(literalAny())}
                  </span>
                </Show>
              </div>
              <Show when={literalAny() > 0 && total() > 0}>
                <div class="traffic-track" role="presentation" aria-hidden="true">
                  <span style={{ width: `${(literalAny() / total()) * 100}%` }} />
                </div>
              </Show>
              <small class="muted">
                Sub-agents asking for a model no rule above names. Leave it on the requested model
                to reroute only what you name.
              </small>
            </div>
            <Show
              when={!props.readOnly}
              fallback={
                <div class="traffic-route" data-testid="subagent-route-any">
                  <span class="small">
                    <Show when={fallback()} fallback={<span class="muted">Requested model</span>}>
                      → <span class="mono">{fallback()}</span>
                    </Show>
                  </span>
                </div>
              }
            >
              <div class="traffic-route">
                <ModelPicker
                  compact
                  label="Model for sub-agents asking for any other model"
                  placeholder="Requested model"
                  value={fallback()}
                  disabled={!props.canManage || save.isPending}
                  onChange={(model) => setRule(SUBAGENT_ROUTE_ANY, model)}
                  data-testid="subagent-route-any"
                />
                <Show when={props.canManage && fallback()}>
                  <TextLink
                    disabled={save.isPending}
                    aria-label="Remove the any-other-model sub-agent rule"
                    onClick={() => setRule(SUBAGENT_ROUTE_ANY, "")}
                  >
                    Use requested model
                  </TextLink>
                </Show>
              </div>
            </Show>
          </div>
          <Show when={props.canManage && !props.readOnly}>
            <div class="traffic-row" data-testid="subagent-add">
              <div class="traffic-lead">
                <strong>Add a rule</strong>
                <small class="muted">
                  For a model no sub-agent has asked for yet. Provider prefixes and version dots do
                  not matter: <span class="mono">anthropic/claude-sonnet-5</span> also catches{" "}
                  <span class="mono">claude-sonnet-5</span>.
                </small>
                <ModelPicker
                  compact
                  label="When a sub-agent asks for"
                  placeholder="When a sub-agent asks for…"
                  value={adding()}
                  disabled={save.isPending}
                  onChange={setAdding}
                  data-testid="subagent-add-from"
                />
              </div>
              <div class="traffic-route">
                <ModelPicker
                  compact
                  label="Run it on"
                  placeholder="Run it on…"
                  value=""
                  disabled={!adding() || save.isPending}
                  onChange={(model) => {
                    const from = adding();
                    if (!from || !model) return;
                    setAdding("");
                    setRule(from, model);
                  }}
                  data-testid="subagent-add-to"
                />
                <Show when={adding()}>
                  <TextLink onClick={() => setAdding("")}>Cancel</TextLink>
                </Show>
              </div>
            </div>
          </Show>
        </div>
        <Show when={!props.canManage && !props.readOnly}>
          <p class="tiny muted" style={{ margin: 0 }}>
            Owners and admins of this endpoint change its routes.
          </p>
        </Show>
      </Show>
    </div>
  );
}
