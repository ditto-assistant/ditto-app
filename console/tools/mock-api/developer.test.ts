import { describe, expect, it } from "vitest";
import { activityStats, spendSeries } from "../../packages/features/src/overview/metrics";
import { developerOverview } from "./developer";
import type { InferenceEndpoint } from "@heyditto/api-client";

describe("personal impact metrics", () => {
  it("keeps yesterday's streak until the UTC day ends, but stops at gaps", () => {
    const activity = ["2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12"].map((date) => ({
      date,
      requests: 1,
    }));
    expect(activityStats(activity, "2026-09-13T23:59:59Z")).toEqual({
      current: 4,
      longest: 4,
      active: 4,
    });
    expect(activityStats(activity, "2026-09-14T00:00:00Z")).toEqual({
      current: 0,
      longest: 4,
      active: 4,
    });
    expect(activityStats([], "2026-09-13T12:00:00Z")).toEqual({
      current: 0,
      longest: 0,
      active: 0,
    });
  });
  it("includes both partial hourly buckets and filters routers without losing charges", () => {
    const data = developerOverview([], 1);
    data.generatedAt = "2026-09-13T12:30:00Z";
    data.timeline = [
      { at: "2026-09-12T12:00:00Z", endpointId: "a", spend: 3, saved: 1, requests: 1 },
      { at: "2026-09-13T12:00:00Z", endpointId: "a", spend: 7, saved: 2, requests: 1 },
      { at: "2026-09-13T12:00:00Z", endpointId: "b", spend: 5, saved: 0, requests: 1 },
    ];
    expect(spendSeries(data, "")).toHaveLength(25);
    expect(spendSeries(data, "").reduce((sum, p) => sum + p.spend, 0)).toBe(15);
    expect(spendSeries(data, "").reduce((sum, p) => sum + p.requests, 0)).toBe(3);
    expect(spendSeries(data, "a").reduce((sum, p) => sum + p.spend, 0)).toBe(10);
    expect(spendSeries(data, "a").reduce((sum, p) => sum + p.requests, 0)).toBe(2);
    expect(spendSeries(data, "a")[1].spend).toBe(0);
    expect(spendSeries(data, "a")[1].requests).toBe(0);
  });
  it("keeps zero and single-point spend buckets explicit", () => {
    const data = developerOverview([], 0);
    data.generatedAt = "2026-09-13T12:30:00Z";
    data.windowDays = 0;
    data.timeline = [
      { at: "2026-09-13T00:00:00Z", endpointId: "a", spend: 0, saved: 0, requests: 4 },
    ];
    expect(spendSeries(data, "")).toEqual([
      { at: Date.parse("2026-09-13T00:00:00Z"), spend: 0, saved: 0, requests: 4 },
    ]);
  });
  it.each([1, 7, 30])("reconciles simulator totals for %s days", (days) => {
    const endpoints = [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ] as InferenceEndpoint[];
    const d = developerOverview(endpoints, days);
    expect(d.breakdown.reduce((s, b) => s + b.requests, 0)).toBe(d.tracedRequests);
    expect(d.routers.reduce((s, r) => s + r.tokens, 0)).toBe(d.inputTokens + d.outputTokens);
    expect(d.routers.reduce((s, r) => s + r.spend, 0)).toBeCloseTo(d.spend);
    expect(d.strategies.reduce((s, r) => s + r.saved, 0)).toBeCloseTo(d.saved);
    expect(d.sessions24h).toBeLessThanOrEqual(d.sessions);
    expect(d.tracedRequests).toBeLessThanOrEqual(d.requests);
  });
});
