import { For, Show } from "solid-js";
import { type InferenceEndpoint, inferenceAPI, queryKeys } from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatNumber,
  formatRelative,
} from "@heyditto/console-core";
import { LoadingRows } from "@heyditto/console-ui";

export function EndpointModelsSeen(props: { endpoint: InferenceEndpoint }) {
  const models = createQuery(() => ({
    queryKey: queryKeys.endpointModels(props.endpoint.id),
    queryFn: () => inferenceAPI.modelsSeen(props.endpoint.id),
  }));
  const retained = createRetainedQuery({ query: models, scope: () => props.endpoint.id });
  return (
    <div class="stack">
      <p class="muted small">
        Model ids harnesses sent in the last 30 days, and what this endpoint resolves each one to.
        Add a model route to change the answer.
      </p>
      <Show
        when={retained.isReady()}
        fallback={
          models.isError ? (
            <p class="muted small">Could not load model data.</p>
          ) : (
            <LoadingRows rows={2} />
          )
        }
      >
        <Show
          when={(retained.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">Nothing seen yet.</p>}
        >
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Requested</th>
                  <th>Resolves to</th>
                  <th>Requests</th>
                  <th>Kinds</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                <For each={retained.data()}>
                  {(model) => (
                    <tr>
                      <td class="mono">{model.requested}</td>
                      <td class="mono">{model.resolvedModel || props.endpoint.model}</td>
                      <td>{formatNumber(model.count)}</td>
                      <td class="tiny muted">
                        {Object.entries(model.kinds)
                          .map(([k, v]) => `${k} ${v}`)
                          .join(", ")}
                      </td>
                      <td class="tiny muted">{formatRelative(model.lastSeenAt)}</td>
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
