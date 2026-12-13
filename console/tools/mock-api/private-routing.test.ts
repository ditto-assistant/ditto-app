// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createBaseState } from "./fixtures";
import { handleConsoleRequest } from "./routes";
import { privateRouterPilot } from "./scenarios/private-router-pilot";

const keyId = "20000000-0000-4000-8000-000000000002";
const now = Date.UTC(2026, 9, 27, 4);

function world(pilot = true) {
  const state = createBaseState(() => now);
  if (pilot) privateRouterPilot.build(state);
  const endpoint = state.endpoints.find((row) => row.companyId === "")!;
  state.endpointKeys[endpoint.id] = [
    { id: keyId, name: "Synthetic sample", revokedAt: null, expiresAt: null },
  ];
  return { state, endpoint };
}

function probe(context: ReturnType<typeof world>, body: unknown) {
  return handleConsoleRequest(
    new Request(
      `https://mock.invalid/api/v5/inference/endpoints/${context.endpoint.id}/private-routing/probe`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    ),
    context.state,
  );
}

describe("private routing probe HTTP route", () => {
  it("reaches the pilot inference route and preserves unknown cache and cost", async () => {
    const response = await probe(world(), { keyId, requests: 3, concurrency: 2 });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.calls).toHaveLength(3);
    for (const call of result.calls) {
      expect(call.complete).toBe(true);
      expect(call.cachedInputTokens).toBeNull();
      expect(call.receiptCostUsd).toBeNull();
    }
  });

  it("hides the route from ordinary endpoints", async () => {
    expect((await probe(world(false), { keyId, requests: 1, concurrency: 1 })).status).toBe(404);
  });

  it.each([
    { keyId, requests: 4, concurrency: 1 },
    { keyId, requests: 3, concurrency: 3 },
    { keyId, requests: 1, concurrency: 2 },
    { keyId: "20000000-0000-4000-8000-000000000099", requests: 1, concurrency: 1 },
  ])("rejects invalid bounds or unavailable key %#", async (body) => {
    expect((await probe(world(), body)).status).toBe(400);
  });

  it.each([
    { revokedAt: new Date(now - 1000).toISOString() },
    { sessionId: "existing-review-session" },
    { expiresAt: new Date(now - 1000).toISOString() },
  ])("refuses inactive keys %#", async (changes) => {
    const context = world();
    Object.assign(context.state.endpointKeys[context.endpoint.id]![0]!, changes);
    expect((await probe(context, { keyId, requests: 1, concurrency: 1 })).status).toBe(400);
  });
});

function patch(context: ReturnType<typeof world>, input: unknown) {
  return handleConsoleRequest(
    new Request(`https://mock.invalid/api/v5/inference/endpoints/${context.endpoint.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
    context.state,
  );
}

describe("atomic private pool updates", () => {
  it("retains an unrelated edit that lands after the pool editor read", async () => {
    const context = world();
    const submitted = { enabled: true, routes: [{ sourceId: "impala-review", weight: 1 }] };
    // The pool editor already read the old bag; another writer now changes it.
    const old = structuredClone(context.endpoint.providerOptions);
    const concurrent = await patch(context, {
      providerOptions: { temperature: 0.9, claude_system_prompt: "new prompt" },
    });
    expect(concurrent.status).toBe(200);
    expect(old).not.toEqual(context.endpoint.providerOptions);
    const saved = await patch(context, { privateUpstreamRouting: submitted });
    expect(saved.status).toBe(200);
    const response = await saved.json();
    expect(response.providerOptions).toEqual({
      temperature: 0.9,
      claude_system_prompt: "new prompt",
      private_upstream_routing: submitted,
    });
    expect(response).not.toHaveProperty("privateUpstreamRouting");
    // A raw editor which read before the pool save must omit the reserved field.
    expect((await patch(context, { providerOptions: { temperature: 0.7 } })).status).toBe(200);
    expect(context.endpoint.providerOptions).toEqual({
      temperature: 0.7,
      private_upstream_routing: submitted,
    });
  });

  it("admits explicit disabling after billing changes, but refuses enabling", async () => {
    const context = world();
    context.endpoint.billingMode = "both";
    const disabled = { enabled: false, routes: [] };
    expect((await patch(context, { privateUpstreamRouting: disabled })).status).toBe(200);
    expect(context.endpoint.providerOptions).toHaveProperty("private_upstream_routing", disabled);
    expect(
      (
        await patch(context, {
          privateUpstreamRouting: {
            enabled: true,
            routes: [{ sourceId: "impala-review", weight: 1 }],
          },
        })
      ).status,
    ).toBe(400);
  });

  it("rejects malformed typed policy and provider options", async () => {
    const policy = { enabled: false, routes: [] };
    expect((await patch(world(), { privateUpstreamRouting: null })).status).toBe(400);
    expect(
      (await patch(world(), { privateUpstreamRouting: policy, providerOptions: null })).status,
    ).toBe(400);
  });

  it("refuses ordinary accounts and ambiguous policy carriers", async () => {
    const policy = { enabled: false, routes: [] };
    expect((await patch(world(false), { privateUpstreamRouting: policy })).status).toBe(403);
    expect(
      (
        await patch(world(), {
          privateUpstreamRouting: policy,
          providerOptions: { private_upstream_routing: policy },
        })
      ).status,
    ).toBe(400);
  });
});
