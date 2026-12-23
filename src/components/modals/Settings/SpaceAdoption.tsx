import { createMemo, For, Match, Show, Switch } from "solid-js"
import type { CompanySubscriberMetrics } from "@/api/companies"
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
              <Show when={data().activity}>
                {(days) => <SpaceActivity days={days()} />}
              </Show>
              <Show
                when={data().currentSubscribers > 0}
                fallback={
                  <p>
                    <T>No active subscriptions yet.</T>
                  </p>
                }
              >
                <h4 class="font-medium">
                  <T>Active subscriptions by start date</T>
                </h4>
                <p class="text-muted-foreground">
                  <T>
                    First subscription date for accounts still subscribed,
                    including those that rejoined.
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
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </section>
  )
}

function SpaceActivity(props: {
  days: NonNullable<CompanySubscriberMetrics["activity"]>
}) {
  const total = (key: "joined" | "departed" | "searches" | "fetches") =>
    props.days.reduce((sum, day) => sum + day[key], 0)
  return (
    <section class="space-y-2 border-t border-border pt-3">
      <h4 class="font-medium">
        <T>Subscriber activity · Last 30 days</T>
      </h4>
      <Show
        when={props.days.length > 0}
        fallback={
          <p class="text-muted-foreground">
            <T>No activity recorded in this period.</T>
          </p>
        }
      >
        <dl class="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
          <div>
            <dt>
              <T>Joined</T>
            </dt>
            <dd class="text-lg font-semibold">{total("joined")}</dd>
          </div>
          <div>
            <dt>
              <T>Left</T>
            </dt>
            <dd class="text-lg font-semibold">{total("departed")}</dd>
          </div>
          <div>
            <dt>
              <T>Searches</T>
            </dt>
            <dd class="text-lg font-semibold">{total("searches")}</dd>
          </div>
          <div>
            <dt>
              <T>Full fetches</T>
            </dt>
            <dd class="text-lg font-semibold">{total("fetches")}</dd>
          </div>
        </dl>
        <p class="text-muted-foreground">
          <T>
            Reach counts subscribers who received a result that day, once each.
            Agents are included in reach.
          </T>
        </p>
        <div class="max-h-56 overflow-auto">
          <table class="w-full text-right tabular-nums">
            <thead>
              <tr>
                <th class="text-left">
                  <T>Date (UTC)</T>
                </th>
                <th>
                  <T>Reach</T>
                </th>
                <th>
                  <T>Agents</T>
                </th>
                <th>
                  <T>Joined</T>
                </th>
                <th>
                  <T>Left</T>
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={props.days} keyed={(day) => day.date}>
                {(day) => (
                  <tr class="border-t border-border">
                    <th scope="row" class="py-2 text-left font-normal">
                      {day().date}
                    </th>
                    <td>{day().reached}</td>
                    <td>{day().agents}</td>
                    <td>{day().joined}</td>
                    <td>{day().departed}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
        <p class="text-muted-foreground">
          <T>
            Searches and full fetches count chat and MCP calls that returned
            memories from this Space. Joins include automatic subscriptions and
            reactivations. Only recorded days are shown.
          </T>
        </p>
      </Show>
      <p class="text-muted-foreground">
        <T>Ask Ditto “How is my Space doing?” for a summary.</T>
      </p>
    </section>
  )
}
