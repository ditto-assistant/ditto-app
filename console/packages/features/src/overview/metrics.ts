import type { DeveloperOverview } from "@heyditto/api-client";

export function activityStats(activity: DeveloperOverview["activity"], now: string) {
  const days = new Map(activity.map((d) => [d.date, d.requests]));
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  let current = 0,
    longest = 0,
    run = 0,
    active = 0;
  for (let i = 364; i >= 0; i--) {
    const date = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    if ((days.get(date) ?? 0) > 0) {
      run++;
      active++;
      longest = Math.max(longest, run);
    } else run = 0;
  }
  let offset = (days.get(today.toISOString().slice(0, 10)) ?? 0) > 0 ? 0 : 1;
  for (; offset < 365; offset++) {
    const date = new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10);
    if (!(days.get(date) ?? 0)) break;
    current++;
  }
  return { current, longest, active };
}

export function spendSeries(data: DeveloperOverview, router: string) {
  const hourly = data.windowDays === 1;
  const step = hourly ? 3600000 : 86400000;
  const end = new Date(data.generatedAt);
  if (hourly) end.setUTCMinutes(0, 0, 0);
  else end.setUTCHours(0, 0, 0, 0);
  const points = Array.from({ length: hourly ? 25 : data.windowDays + 1 }, (_, i) => ({
    at: end.getTime() - (hourly ? 24 : data.windowDays) * step + i * step,
    spend: 0,
    saved: 0,
    requests: 0,
  }));
  for (const row of data.timeline) {
    if (router && row.endpointId !== router) continue;
    const date = new Date(row.at);
    if (hourly) date.setUTCMinutes(0, 0, 0);
    else date.setUTCHours(0, 0, 0, 0);
    const point = points.find((p) => p.at === date.getTime());
    if (point) {
      point.spend += row.spend;
      point.saved += row.saved;
      point.requests += row.requests;
    }
  }
  return points;
}
