import type { DeveloperOverview, InferenceEndpoint } from "../../packages/api-client/src";

/** Fixed clock and arithmetic fixtures keep time filters and charts reproducible. */
export function developerOverview(endpoints: InferenceEndpoint[], days: number): DeveloperOverview {
  const now = new Date("2026-09-13T12:00:00Z");
  const routers = endpoints.map((e) => ({
    id: e.id,
    name: e.name,
    slug: e.slug,
    companyId: e.companyId || null,
    memoryId: e.kgId,
    deleted: false,
    spend: 0,
    tokens: 0,
    requests: 0,
  }));
  const timeline: DeveloperOverview["timeline"] = [];
  for (let d = days === 1 ? 23 : days - 1; d >= 0; d--)
    for (let i = 0; i < routers.length; i++) {
      const spend = (i + 1) * ((d % 5) + 2) * 0.37;
      const requests = (i + 1) * ((d % 4) + 3) * 8;
      const at = new Date(now.getTime() - d * (days === 1 ? 3600000 : 86400000)).toISOString();
      timeline.push({ at, endpointId: routers[i].id, spend, saved: spend * 0.32, requests });
      routers[i].spend += spend;
      routers[i].requests += requests;
    }
  const requests = timeline.reduce((s, p) => s + p.requests, 0);
  const activity = Array.from({ length: 365 }, (_, i) => ({
    date: new Date(now.getTime() - (364 - i) * 86400000).toISOString().slice(0, 10),
    requests: routers.length && (i % 13 > 2 || i > 355) ? ((i * 17) % 97) + 2 : 0,
  }));
  const categories = ["normal", "auto_review", "compaction", "probe", "progress_update", "title"];
  const tracedRequests = Math.floor(requests * 0.83);
  const shares = [0.56, 0.18, 0.12, 0.07, 0.04, 0.03];
  let remaining = tracedRequests;
  const breakdown = routers.length
    ? categories.map((category, i) => {
        const count =
          i === categories.length - 1 ? remaining : Math.floor(tracedRequests * shares[i]);
        remaining -= count;
        return {
          model: i % 2 ? "anthropic/claude-sonnet-4.6" : "openai/gpt-5.4",
          category,
          requests: count,
          inputTokens: count * 2400,
          outputTokens: count * 430,
        };
      })
    : [];
  let remainingTokens = tracedRequests * 2830;
  routers.forEach((r, i) => {
    r.tokens =
      i === routers.length - 1
        ? remainingTokens
        : Math.floor((tracedRequests * 2830 * r.requests) / requests);
    remainingTokens -= r.tokens;
  });
  return {
    generatedAt: now.toISOString(),
    accountCreatedAt: routers.length ? "2026-01-03T12:00:00Z" : "2026-09-10T12:00:00Z",
    windowDays: days,
    trackedSince: routers.length ? "2026-01-03T00:00:00Z" : null,
    spend: timeline.reduce((s, p) => s + p.spend, 0),
    saved: timeline.reduce((s, p) => s + p.saved, 0),
    requests,
    inputTokens: breakdown.reduce((s, p) => s + p.inputTokens, 0),
    outputTokens: breakdown.reduce((s, p) => s + p.outputTokens, 0),
    tracedRequests,
    memoryInjections: Math.floor(requests * 0.48),
    memoryRequests: Math.floor(requests * 0.29),
    sessions: routers.length ? days * 5 + 3 : 0,
    sessions24h: routers.length ? 8 : 0,
    longestSessionSeconds: routers.length ? 27632 : 0,
    peakActiveSessions: routers.length ? 7 : 0,
    activeSessions: routers.length ? 1 : 0,
    sessionIdleSeconds: 600,
    peakParallelStreams: null,
    activity,
    timeline,
    breakdown,
    strategies: routers.length
      ? [
          {
            strategy: "kind_route",
            saved: timeline.reduce((s, p) => s + p.saved, 0) * 0.7,
            tokens: 0,
          },
          {
            strategy: "context_compaction",
            saved: timeline.reduce((s, p) => s + p.saved, 0) * 0.2,
            tokens: requests * 280,
          },
          {
            strategy: "system_prompt_rewrite",
            saved: timeline.reduce((s, p) => s + p.saved, 0) * 0.1,
            tokens: requests * 140,
          },
        ]
      : [],
    routers,
    recentSessions: routers.flatMap((e, i) => [
      {
        id: "demo-session-" + i,
        endpointId: e.id,
        harness: i % 2 ? "codex" : "claude-code",
        model: "claude-sonnet-4.6",
        turns: 73 - i * 12,
        firstSeenAt: new Date(now.getTime() - 27632000 + i * 3600000).toISOString(),
        lastSeenAt: new Date(now.getTime() - (i === 0 ? 60000 : 1200000)).toISOString(),
        activity: i === 0 ? "active" : "idle",
      },
    ]),
  };
}
