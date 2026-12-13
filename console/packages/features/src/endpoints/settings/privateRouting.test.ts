import { describe, expect, it } from "vitest";
import {
  privateRoutingError,
  privateRoutingOf,
  routeShare,
  type PrivateUpstreamPolicy,
  type PrivateUpstreamRoute,
} from "./privateRouting";

const policy: PrivateUpstreamPolicy = {
  enabled: true,
  routes: [
    { keyId: "one", weight: 1 },
    { sourceId: "impala-review", weight: 3, requestsPerMinute: 75 },
  ],
};
const allowed = new Set(["key:one", "source:impala-review"]);

describe("private upstream policy", () => {
  it("starts disabled without a saved policy", () => {
    expect(privateRoutingOf({})).toEqual({ enabled: false, routes: [] });
  });
  it("does not require live key availability to disable a structurally valid pool", () => {
    expect(privateRoutingError({ ...policy, enabled: false }, new Set())).toBe("");
  });
  it("normalizes weights across new sessions", () => {
    expect(routeShare(policy.routes[0]!, policy.routes)).toBe("25.0%");
    expect(routeShare(policy.routes[1]!, policy.routes)).toBe("75.0%");
    expect(privateRoutingError(policy, allowed)).toBe("");
  });
  it("does not permit unavailable, duplicate or ambiguous sources", () => {
    expect(privateRoutingError(policy, new Set())).toContain("no longer available");
    expect(
      privateRoutingError({ ...policy, routes: [policy.routes[0]!, policy.routes[0]!] }, allowed),
    ).toContain("only once");
    expect(
      privateRoutingError(
        {
          enabled: true,
          routes: [
            {
              keyId: "one",
              sourceId: "impala-review",
              weight: 1,
            } as unknown as PrivateUpstreamRoute,
          ],
        },
        allowed,
      ),
    ).toContain("one source");
  });
  it("bounds weights and the fixed source quota", () => {
    for (const weight of [0, -1, 101, 1.5, NaN])
      expect(
        privateRoutingError({ enabled: true, routes: [{ keyId: "one", weight }] }, allowed),
      ).toContain("weight");
    expect(
      privateRoutingError(
        {
          enabled: true,
          routes: [{ sourceId: "impala-review", weight: 1, requestsPerMinute: 201 }],
        },
        allowed,
      ),
    ).toContain("200");
    expect(
      privateRoutingError(
        {
          enabled: true,
          routes: [{ sourceId: "impala-review", weight: 1, requestsPerMinute: 200 }],
        },
        allowed,
      ),
    ).toBe("");
  });
  it("keeps fallback-only routes out of primary shares and requires a primary", () => {
    const primary = { sourceId: "impala-review" as const, weight: 1 };
    const backup = { keyId: "one", weight: 1, fallbackOnly: true };
    expect(routeShare(primary, [primary, backup])).toBe("100.0%");
    expect(routeShare(backup, [primary, backup])).toBe("Fallback only");
    expect(privateRoutingError({ enabled: true, routes: [backup] }, allowed)).toContain("primary");
    expect(privateRoutingError({ enabled: true, routes: [primary, backup] }, allowed)).toBe("");
    const malformed = { ...backup, fallbackOnly: "no" } as unknown as PrivateUpstreamRoute;
    expect(privateRoutingError({ enabled: true, routes: [primary, malformed] }, allowed)).toContain(
      "true or false",
    );
  });
});
