import { createMutation } from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  type InferenceEndpoint,
  type InferenceModelSeen,
  inferenceAPI,
  queryKeys,
  requestKindDescription,
  requestKindLabel,
  ROUTABLE_REQUEST_KINDS,
  type RoutableRequestKind,
  routableKindFor,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery, formatNumber } from "@heyditto/console-core";
import { errorMessage, LoadingRows, TextLink, toast } from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { ModelPicker } from "../models/ModelPicker";

/** One archetype's share of the window, with the recorded labels folded into it. */
export type KindTraffic = {
  kind: RoutableRequestKind;
  count: number;
  /** Requests recorded under an older label (`title`, …) that now classify as this kind. */
  legacy: Array<{ label: string; count: number }>;
  /** Requested model ids that carried this kind, busiest first. */
  models: Array<{ requested: string; count: number }>;
};

/**
 * Fold per-model sightings into per-archetype totals.
 *
 * models-seen reports kinds per requested id, which is the right grain for
 * model routes but hides the question an archetype route answers — "how much
 * of this endpoint's traffic is housekeeping?" — across the several ids a
 * harness uses. Kinds the gateway no longer routes (`title`, `auto_review`)
 * are counted under the archetype that serves them today, and anything this
 * console does not know is dropped rather than shown with a route the backend
 * would reject.
 */
export function trafficByKind(models: readonly InferenceModelSeen[]): KindTraffic[] {
  const byKind = new Map<RoutableRequestKind, KindTraffic>();
  for (const kind of ROUTABLE_REQUEST_KINDS)
    byKind.set(kind, { kind, count: 0, legacy: [], models: [] });
  for (const model of models) {
    for (const [recorded, count] of Object.entries(model.kinds)) {
      const kind = routableKindFor(recorded);
      if (!kind || count <= 0) continue;
      const row = byKind.get(kind)!;
      row.count += count;
      if (recorded !== kind) {
        const legacy = row.legacy.find((entry) => entry.label === recorded);
        if (legacy) legacy.count += count;
        else row.legacy.push({ label: recorded, count });
      }
      const seen = row.models.find((entry) => entry.requested === model.requested);
      if (seen) seen.count += count;
      else row.models.push({ requested: model.requested, count });
    }
  }
  for (const row of byKind.values()) row.models.sort((a, b) => b.count - a.count);
  return [...byKind.values()];
}

/**
 * What the traffic through this endpoint is, by archetype, and which model
 * serves each archetype.
 *
 * A coding harness sends far more than its user's turns: tool rounds, thread
 * titles and permission classifiers under a smaller model id, context
 * compactions, quota probes. Seeing that split is what makes an archetype
 * route worth setting — a title prompt does not need the model the session
 * runs on — so the report and the control sit together, as they did in the
 * app's Router settings.
 *
 * Routes save as they are picked. In Behavior › Model & routing
 * (`variant="settings"`) this is the only writer of `kindRoutes`; the
 * settings draft does not carry it, so there is no second copy to disagree
 * with. Under Activity it is the same report with each route as text and a
 * link to the pickers: Activity reports, and only Behavior changes behavior.
 */
export function EndpointTraffic(props: {
  endpoint: InferenceEndpoint;
  canManage: boolean;
  /** Settings carries the pickers; Activity shows the same rows read-only. */
  variant?: "activity" | "settings";
}) {
  const editable = () => props.variant === "settings";
  const invalidate = useInvalidate();
  const models = createQuery(() => ({
    queryKey: queryKeys.endpointModels(props.endpoint.id),
    queryFn: () => inferenceAPI.modelsSeen(props.endpoint.id),
  }));
  const retained = createRetainedQuery({ query: models, scope: () => props.endpoint.id });
  const traffic = createMemo(() => trafficByKind(retained.data() ?? []));
  const total = createMemo(() => traffic().reduce((sum, row) => sum + row.count, 0));

  // The routes on screen: the endpoint's, except while a pick is saving or
  // its confirming refetch is outstanding. A refetch started by an earlier
  // pick could otherwise land mid-save, drop the newer pick from this map,
  // and the next pick would send the incomplete map and delete that route.
  // The pickers stay disabled for that whole window (`busy`), so no second
  // save — or its failure rollback — can start from a stale map.
  const [routes, setRoutes] = createSignal<Record<string, string>>({});
  const [confirming, setConfirming] = createSignal(0);

  const save = createMutation(() => ({
    mutationFn: (input: { kindRoutes: Record<string, string>; kind: RoutableRequestKind }) =>
      inferenceAPI.update(
        props.endpoint.id,
        { kindRoutes: input.kindRoutes },
        { surface: "console" },
      ),
    onSuccess: (_result, input) => {
      // Picks save on their own, so say so: with no Save button and no
      // confirmation, only a reload proved a route had stuck.
      const label = requestKindLabel(input.kind);
      const model = input.kindRoutes[input.kind];
      toast.success(`Saved: ${label} → ${model || "the requested model"}`);
      setConfirming((n) => n + 1);
      void invalidate(
        queryKeys.endpoints(props.endpoint.companyId),
        queryKeys.endpoints(""),
        queryKeys.endpointModels(props.endpoint.id),
      ).finally(() => setConfirming((n) => n - 1));
    },
    onError: (cause: unknown) => {
      setRoutes({ ...props.endpoint.kindRoutes });
      toast.error(errorMessage(cause));
    },
  }));
  const busy = () => save.isPending || confirming() > 0;

  // Another endpoint's routes always replace the map, even mid-save: a pick
  // here must never send one endpoint's routes to another.
  let shownEndpoint = "";
  createEffect(() => {
    const endpointId = props.endpoint.id;
    const confirmed = { ...props.endpoint.kindRoutes };
    if (endpointId === shownEndpoint && busy()) return;
    shownEndpoint = endpointId;
    setRoutes(confirmed);
  });

  const setRoute = (kind: RoutableRequestKind, model: string) => {
    const next = { ...routes() };
    if (model) next[kind] = model;
    else delete next[kind];
    // Only routable kinds go back: the backend drops anything else, and a
    // stale key from an older backend would otherwise ride along forever.
    const clean = Object.fromEntries(
      Object.entries(next).filter(([key, value]) => routableKindFor(key) === key && value),
    );
    setRoutes(clean);
    save.mutate({ kindRoutes: clean, kind });
  };

  const share = (count: number) =>
    total() > 0 ? `${Math.round((count / total()) * 1000) / 10}%` : "—";

  return (
    <div class="stack" data-testid="endpoint-traffic">
      <Show
        when={props.variant === "settings"}
        fallback={
          <p class="muted small" style={{ margin: 0 }}>
            What harnesses sent through this endpoint in the last 30 days, grouped by what each
            request was doing, and the model each kind runs on.
          </p>
        }
      >
        <p class="muted small" style={{ margin: 0 }}>
          Each request type uses the endpoint's default model unless another is picked here.
          {props.canManage ? " Picks save immediately." : ""} Counts are the last 30 days of
          traffic.
        </p>
      </Show>
      <Show when={retained.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show when={total() === 0}>
          <p class="muted small" style={{ margin: 0 }}>
            No traffic recorded yet. Routes set here apply to the first request of each kind.
          </p>
        </Show>
        <div class="rows">
          <For each={traffic()}>
            {(row) => (
              <div class="traffic-row" data-kind={row.kind}>
                <div class="traffic-lead">
                  <div class="between" style={{ gap: "10px" }}>
                    <strong>{requestKindLabel(row.kind)}</strong>
                    <span class="tiny muted" data-testid={`traffic-count-${row.kind}`}>
                      {formatNumber(row.count)} · {share(row.count)}
                    </span>
                  </div>
                  <div class="traffic-track" role="presentation" aria-hidden="true">
                    <span
                      style={{
                        width: total() > 0 ? `${(row.count / total()) * 100}%` : "0%",
                      }}
                    />
                  </div>
                  <small class="muted">{requestKindDescription(row.kind)}</small>
                  <Show when={row.models.length > 0}>
                    <small class="tiny muted">
                      Sent as{" "}
                      <For each={row.models.slice(0, 3)}>
                        {(model, index) => (
                          <>
                            {index() > 0 ? ", " : ""}
                            <span class="mono">{model.requested}</span> {formatNumber(model.count)}
                          </>
                        )}
                      </For>
                      <Show when={row.models.length > 3}>
                        {` and ${row.models.length - 3} more`}
                      </Show>
                    </small>
                  </Show>
                  <Show when={row.legacy.length > 0}>
                    <small class="tiny muted">
                      Includes{" "}
                      {row.legacy
                        .map((entry) => `${formatNumber(entry.count)} recorded as ${entry.label}`)
                        .join(", ")}
                      .
                    </small>
                  </Show>
                </div>
                <Show
                  when={editable()}
                  fallback={
                    <div class="traffic-route" data-testid={`traffic-route-${row.kind}`}>
                      <span class="small">
                        <Show
                          when={routes()[row.kind]}
                          fallback={<span class="muted">Requested model</span>}
                        >
                          {(model) => (
                            <>
                              → <span class="mono">{model()}</span>
                            </>
                          )}
                        </Show>
                      </span>
                    </div>
                  }
                >
                  <div class="traffic-route">
                    <ModelPicker
                      compact
                      label={`Model for ${requestKindLabel(row.kind).toLowerCase()}`}
                      placeholder="Requested model"
                      value={routes()[row.kind] ?? ""}
                      disabled={!props.canManage || busy()}
                      onChange={(model) => setRoute(row.kind, model)}
                      data-testid={`traffic-route-${row.kind}`}
                    />
                    <Show when={props.canManage && routes()[row.kind]}>
                      <TextLink
                        disabled={busy()}
                        aria-label={`Serve ${requestKindLabel(row.kind).toLowerCase()} with the requested model`}
                        onClick={() => setRoute(row.kind, "")}
                      >
                        Use requested model
                      </TextLink>
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
        <Show when={editable() && !props.canManage}>
          <p class="tiny muted" style={{ margin: 0 }}>
            Owners and admins of this endpoint change its routes.
          </p>
        </Show>
      </Show>
    </div>
  );
}
