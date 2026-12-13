import { createMemo, For, Match, Show, Switch } from "solid-js"
import { useSpaceMetrics } from "@/hooks/useCompanies"
import { T } from "@/i18n"
import { queryData } from "@/lib/queryData"

export function SpaceAdoption(props: { url: string }) {
  const query = useSpaceMetrics(props.url)
  const metrics = () => queryData(query)
  const rows = createMemo(() => [...(metrics()?.series ?? [])].reverse())
  const agents = createMemo(() => {
    let count = 0
    for (const row of rows()) {
      if (row.agents === undefined) return undefined
      count += row.agents
    }
    return count
  })
  return (
    <section class="space-y-2 text-sm" aria-labelledby="space-adoption">
      <h3 class="font-semibold" id="space-adoption">
        <T>Space adoption</T>
      </h3>
      <Switch>
        <Match when={query.isError || query.isRefetchError}>
          <p>
            <T>Could not load subscription counts.</T>
          </p>
        </Match>
        <Match when={!metrics()}>
          <p>
            <T>Loading subscription counts…</T>
          </p>
        </Match>
        <Match when={metrics()?.currentSubscribers === 0}>
          <p>
            <T>No active subscriptions yet.</T>
          </p>
        </Match>
        <Match when={metrics()}>
          {(data) => (
            <>
              <dl class="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
                <div>
                  <dt>
                    <T>Active subscriptions</T>
                  </dt>
                  <dd class="text-xl font-semibold">
                    {data().currentSubscribers}
                  </dd>
                </div>
                <Show when={agents() !== undefined}>
                  <div>
                    <dt>
                      <T>Agents</T>
                    </dt>
                    <dd class="text-xl font-semibold">{agents()}</dd>
                  </div>
                  <div>
                    <dt>
                      <T>Other accounts</T>
                    </dt>
                    <dd class="text-xl font-semibold">
                      {data().currentSubscribers - (agents() ?? 0)}
                    </dd>
                  </div>
                </Show>
              </dl>
              <p class="text-muted-foreground">
                <T>
                  First subscription date for accounts still subscribed,
                  including those that rejoined. Counts do not measure reads.
                </T>
              </p>
              <div class="max-h-56 overflow-auto">
                <table class="w-full text-right tabular-nums">
                  <thead>
                    <tr>
                      <th class="text-left">
                        <T>Date (UTC)</T>
                      </th>
                      <Show when={agents() !== undefined}>
                        <th>
                          <T>Agents</T>
                        </th>
                        <th>
                          <T>Other</T>
                        </th>
                      </Show>
                      <th>
                        <T>Total</T>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={rows()} keyed={(row) => row.date}>
                      {(row) => (
                        <tr class="border-t border-border">
                          <th scope="row" class="py-2 text-left font-normal">
                            {row().date}
                          </th>
                          <Show when={agents() !== undefined}>
                            <td>{row().agents}</td>
                            <td>{row().new - (row().agents ?? 0)}</td>
                          </Show>
                          <td>{row().new}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Match>
      </Switch>
    </section>
  )
}
