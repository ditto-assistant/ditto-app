import { createEffect, createMemo, createSignal, For, Show, on } from "solid-js";
import { developerAPI } from "@heyditto/api-client";
import {
  createQuery,
  formatCompact,
  siblingConsoleURL,
  useAuth,
  useWorkspace,
} from "@heyditto/console-core";
import { BrandSelect, ErrorText, LoadingRows } from "@heyditto/console-ui";
import { useAuthScopedQuery } from "../hooks";
import { activityStats, spendSeries } from "./metrics";
import { SavingsReveal } from "./SavingsReveal";
import { SessionRolodex } from "./SessionRolodex";
import { SpendChart } from "./SpendChart";
import { activityWindowDays, YearActivityCalendar } from "./YearActivityCalendar";
import "./overview.css";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
const duration = (n: number) =>
  n < 60
    ? Math.round(n) + "s"
    : n < 3600
      ? Math.floor(n / 60) + "m"
      : Math.floor(n / 3600) + "h " + Math.floor((n % 3600) / 60) + "m";
const colors = ["var(--accent)", "var(--fg-muted)", "var(--ink)", "var(--accent-deep)"];

export function DeveloperOverviewPage() {
  const auth = useAuth(),
    workspace = useWorkspace();
  const [days, setDays] = createSignal(30),
    [router, setRouter] = createSignal(""),
    [view, setView] = createSignal("bubbles"),
    [category, setCategory] = createSignal(""),
    [zoom, setZoom] = createSignal(false);
  createEffect(
    on(
      () => [auth.user()?.userID, workspace.companyId()],
      () => {
        setRouter("");
        setCategory("");
      },
    ),
  );
  const query = createQuery(() => ({
    queryKey: ["developer-overview", auth.user()?.userID, workspace.companyId(), days()],
    queryFn: () => developerAPI.overview(days(), workspace.companyId()),
    staleTime: 30000,
    refetchInterval: 60000,
  }));
  // Scoped to the workspace only: a range change keeps the previous window on
  // screen while the next loads instead of blanking the page to a skeleton.
  const retained = useAuthScopedQuery(query, () => workspace.companyId()),
    data = retained.data;
  const stats = createMemo(() =>
    data()
      ? activityStats(data()!.activity, data()!.generatedAt)
      : { current: 0, longest: 0, active: 0 },
  );
  const points = createMemo(() => (data() ? spendSeries(data()!, router()) : []));
  const breakdown = () =>
    data()?.breakdown.filter((b) => !category() || b.category === category()) ?? [];
  return (
    <div class="page impact-page" data-testid="developer-impact">
      <header class="impact-heading">
        <div>
          <span class="eyebrow">YOUR DEVELOPER ACTIVITY</span>
          <h1>Make every token count.</h1>
          <p>
            {workspace.activeCompany()
              ? "Your activity in " + workspace.activeCompany()!.name
              : "Your activity across Ditto Router"}
          </p>
          <a class="pill" href="/endpoints">
            Manage endpoint tools
          </a>
        </div>
        <div class="impact-controls" role="group" aria-label="Time range">
          <For each={[1, 7, 30]}>
            {(n) => (
              <button
                class="pill"
                aria-pressed={days() === n}
                onClick={() => {
                  setDays(n);
                }}
              >
                {n === 1 ? "24 hours" : n + " days"}
              </button>
            )}
          </For>
        </div>
      </header>
      <Show when={retained.error()}>
        <ErrorText error={retained.error()} />
        <button class="pill" onClick={() => query.refetch()}>
          Retry metrics
        </button>
      </Show>
      <Show
        when={data()}
        fallback={
          <Show when={!retained.error()}>
            <LoadingRows />
          </Show>
        }
      >
        {(d) => (
          <>
            <Show when={!d().requests}>
              <div class="impact-empty">
                <h2>Your next session starts the story.</h2>
                <p>Connect a client to a router to begin tracking spend, savings and activity.</p>
                <a class="pill" href="/endpoints">
                  Set up a router
                </a>
              </div>
            </Show>
            <div class="impact-money">
              <section class="impact-spend" classList={{ "is-zoomed": zoom() }}>
                <SavingsReveal
                  data={d()}
                  amount={router() ? points().reduce((s, p) => s + p.spend, 0) : d().spend}
                  showSavings={!router()}
                  controls={
                    <BrandSelect
                      label="Spend by router"
                      value={router()}
                      onChange={setRouter}
                      options={[
                        { value: "", label: "All routers" },
                        ...d().routers.map((r) => ({ value: r.id, label: r.name })),
                      ]}
                    />
                  }
                >
                  <SpendChart
                    points={points()}
                    generatedAt={d().generatedAt}
                    resetKey={router() + ":" + days()}
                    windowDays={d().windowDays}
                    zoomed={zoom()}
                    onToggleZoom={() => setZoom(!zoom())}
                  />
                </SavingsReveal>
              </section>
            </div>
            <section class="impact-activity">
              <div class="impact-section-head">
                <div>
                  <span class="eyebrow">SHOWING UP ADDS UP</span>
                  <h2>Your activity</h2>
                </div>
                <div class="impact-streak">
                  <strong>{stats().current}</strong>
                  <span>day streak</span>
                </div>
              </div>
              <YearActivityCalendar
                activity={d().activity}
                generatedAt={d().generatedAt}
                windowDays={activityWindowDays(d().accountCreatedAt, d().generatedAt)}
              />
              <p class="impact-note">
                Developer browsing is not tracked. An unfinished day does not break your streak.
              </p>
            </section>
            <SessionRolodex
              stats={[
                {
                  label: "Sessions",
                  value: d().sessions,
                  detail: "Across your endpoints in this window.",
                },
                {
                  label: "Input tokens",
                  value: formatCompact(d().inputTokens),
                  detail:
                    "From " +
                    formatCompact(d().tracedRequests) +
                    " recorded traces of " +
                    formatCompact(d().requests) +
                    " ledger requests. Retention may reduce coverage.",
                },
                {
                  label: "Output tokens",
                  value: formatCompact(d().outputTokens),
                  detail: "Recorded trace tokens, not an estimate of unrecorded traffic.",
                },
                {
                  label: "Sessions · last 24h",
                  value: d().sessions24h,
                  detail: "Sessions with request activity in the last 24 hours.",
                },
                {
                  label: "Longest session lifetime",
                  value: duration(d().longestSessionSeconds),
                  detail: "First to last request, including idle time.",
                },
                {
                  label: "Peak active sessions",
                  value: d().peakActiveSessions,
                  detail:
                    "Overlapping " +
                    d().sessionIdleSeconds / 60 +
                    "-minute activity windows, not simultaneous streams.",
                },
                {
                  label: "Active now",
                  value: d().activeSessions,
                  detail:
                    "Request activity within the last " +
                    d().sessionIdleSeconds / 60 +
                    " minutes. Idle sessions can resume.",
                },
              ]}
            />
            <section class="impact-memory">
              <div>
                <span class="eyebrow">MEMORY, PUT TO WORK</span>
                <h2>A little context goes a long way.</h2>
                <p>
                  <strong>{formatCompact(d().memoryInjections)}</strong> memories supplied across{" "}
                  <strong>{formatCompact(d().memoryRequests)}</strong> recorded requests in this
                  window.
                </p>
                <a class="text-link" href="/dittos">
                  Explore your Spaces ↗
                </a>
              </div>
              <div class="impact-memory-story">
                <span class="eyebrow">ROOM TO KEEP GOING</span>
                <strong>
                  {formatCompact(
                    d()
                      .strategies.filter((s) =>
                        [
                          "context_compaction",
                          "result_compression",
                          "tool_compression",
                          "precompaction",
                          "system_prompt_rewrite",
                        ].includes(s.strategy),
                      )
                      .reduce((sum, s) => sum + s.tokens, 0),
                  )}
                </strong>
                <span>context tokens reclaimed</span>
                <p class="impact-note">Recorded optimizations, without guessing time saved.</p>
              </div>
            </section>
            <section>
              <div class="impact-section-head">
                <div>
                  <h2>Model & category breakdown</h2>
                  <p class="impact-note">
                    Sized by recorded tokens, with a minimum for visibility.
                  </p>
                </div>
                <BrandSelect
                  label="Filter category"
                  value={category()}
                  onChange={setCategory}
                  options={[
                    { value: "", label: "All categories" },
                    ...[...new Set(d().breakdown.map((b) => b.category))]
                      .filter(Boolean)
                      .map((c) => ({ value: c, label: c.replaceAll("_", " ") })),
                  ]}
                />
              </div>
              <div class="impact-models">
                <For each={breakdown()}>
                  {(row, i) => (
                    <div class="impact-model">
                      <span
                        class="impact-model-dot"
                        style={{
                          width:
                            Math.max(
                              16,
                              Math.sqrt(
                                (row.inputTokens + row.outputTokens) /
                                  Math.max(
                                    1,
                                    ...d().breakdown.map((b) => b.inputTokens + b.outputTokens),
                                  ),
                              ) * 65,
                            ) + "px",
                          background: colors[i() % colors.length],
                        }}
                      />
                      <div>
                        <strong>{row.model || "Unknown model"}</strong>
                        <span>
                          {row.category.replaceAll("_", " ") || "Unclassified"} ·{" "}
                          {formatCompact(row.inputTokens + row.outputTokens)} tokens
                        </span>
                      </div>
                    </div>
                  )}
                </For>
                <Show when={!breakdown().length}>
                  <p class="impact-note">No recorded traces in this category.</p>
                </Show>
              </div>
            </section>
            <section>
              <div class="impact-section-head">
                <div>
                  <h2>Your routers</h2>
                  <p class="impact-note">
                    Sized by recorded tokens, with a minimum for readability. Accent: personal.
                    Neutral: organization.
                  </p>
                </div>
                <div class="impact-controls" role="group" aria-label="Router view">
                  <For each={["bubbles", "list"]}>
                    {(v) => (
                      <button class="pill" aria-pressed={view() === v} onClick={() => setView(v)}>
                        {v}
                      </button>
                    )}
                  </For>
                  <a class="pill" href="/endpoints">
                    Manage routers ↗
                  </a>
                </div>
              </div>
              <div
                class={view() === "bubbles" ? "impact-router-bubbles" : "impact-router-list"}
                data-testid="impact-routers"
              >
                <For each={d().routers}>
                  {(r) => (
                    <a
                      href={
                        r.deleted
                          ? "/endpoints"
                          : `/endpoints/${r.id}?company=${encodeURIComponent(r.companyId || "personal")}`
                      }
                      class="impact-router"
                      style={{
                        "--bubble-size":
                          Math.round(
                            88 +
                              Math.sqrt(
                                r.tokens / Math.max(1, ...d().routers.map((e) => e.tokens)),
                              ) *
                                100,
                          ) + "px",
                        "--bubble-color": r.companyId ? colors[1] : colors[0],
                      }}
                    >
                      <strong>{r.name}</strong>
                      <span>{formatCompact(r.tokens)} tokens</span>
                      <span>{r.companyId ? "Organization" : "Personal"}</span>
                      <small>
                        {money(r.spend)} · {r.deleted ? "Archived" : "Settings & usage ↗"}
                      </small>
                    </a>
                  )}
                </For>
              </div>
            </section>
            <section>
              <div class="impact-section-head">
                <h2>Recently in flow</h2>
                <span class="impact-note">Latest observed sessions</span>
              </div>
              <div class="impact-recent">
                <For each={d().recentSessions}>
                  {(s) => (
                    <a href={"/endpoints/" + s.endpointId + "?tab=activity&view=sessions"}>
                      <span class="impact-harness">
                        {s.harness ? s.harness.replaceAll("-", " ") : "API client"}
                      </span>
                      <strong>{s.model || "Router session"}</strong>
                      <span>
                        {s.turns} turns ·{" "}
                        <strong class="impact-session-state" data-activity={s.activity}>
                          {s.activity === "active" ? "Active" : "Idle"}
                        </strong>
                      </span>
                      <span>
                        {duration(
                          (new Date(s.lastSeenAt).getTime() - new Date(s.firstSeenAt).getTime()) /
                            1000,
                        )}{" "}
                        ↗
                      </span>
                    </a>
                  )}
                </For>
                <Show when={!d().recentSessions.length}>
                  <p class="impact-note">Your sessions will appear here.</p>
                </Show>
              </div>
            </section>
            {/* The Admin console manages the organization: only for its managers. */}
            <Show when={workspace.companyId() && workspace.canManage()}>
              <footer class="impact-org">
                <span>Teamwide metrics and access controls</span>
                <a
                  class="text-link"
                  href={siblingConsoleURL("admin", "/orgs/" + workspace.companyId())}
                >
                  Open {workspace.activeCompany()?.name ?? "organization"} in Admin ↗
                </a>
              </footer>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}
