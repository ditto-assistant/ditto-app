import { describe, expect, expectTypeOf, it } from "vitest";
import { endpointUpdatePatch, normalizeEndpoint } from "./inference";
import type { InferenceEndpoint, PrivateUpstreamRoutingRoute } from "./types";

/**
 * The endpoint the SN118 screener proxies miner source through: recall,
 * recording and traces deliberately off, no memories injected
 * (ditto-assistant/backend#2629).
 */
const privateEndpoint: InferenceEndpoint = normalizeEndpoint({
  id: "8661ac10-f936-4526-867b-1c93e289910c",
  slug: "screener",
  name: "screener",
  model: "openai/gpt-5.6-luna",
  contextCompaction: "balanced",
  memoryDepth: 0,
  recallEnabled: false,
  recordEnabled: false,
  recordTrace: false,
  recordAttachments: false,
  spendPeriod: "monthly",
  spendLimitTokens: null,
  tools: ["search_memories", "web_search"],
});

/** Every field the Configuration form can express, all of them unchanged. */
const untouchedDraft = (endpoint: InferenceEndpoint) => ({
  name: endpoint.name,
  model: endpoint.model,
  systemPrompt: endpoint.systemPrompt,
  contextCompaction: endpoint.contextCompaction,
  memoryDepth: endpoint.memoryDepth,
  maxToolRounds: endpoint.maxToolRounds,
  spendLimitTokens: endpoint.spendLimitTokens ?? 0,
  spendPeriod: endpoint.spendPeriod,
  streamGranularity: endpoint.streamGranularity,
  modelMode: endpoint.modelMode,
  billingMode: endpoint.billingMode,
  routingMode: endpoint.routingMode,
  companyId: endpoint.companyId,
  tools: endpoint.tools,
  aliases: endpoint.aliases,
  modelRoutes: endpoint.modelRoutes,
  providerOptions: endpoint.providerOptions,
});

describe("endpointUpdatePatch", () => {
  it("sends only the context compaction level when that is the control that changed", () => {
    const patch = endpointUpdatePatch(privateEndpoint, {
      ...untouchedDraft(privateEndpoint),
      contextCompaction: "off",
    });
    expect(patch).toEqual({ contextCompaction: "off" });
  });

  it("leaves recall, recording, traces and memory depth alone when another field is saved", () => {
    const patch = endpointUpdatePatch(privateEndpoint, {
      ...untouchedDraft(privateEndpoint),
      systemPrompt: "Review this diff.",
    });
    expect(patch).toEqual({ systemPrompt: "Review this diff." });
    expect(patch).not.toHaveProperty("recallEnabled");
    expect(patch).not.toHaveProperty("recordEnabled");
    expect(patch).not.toHaveProperty("recordTrace");
    expect(patch).not.toHaveProperty("recordAttachments");
    expect(patch).not.toHaveProperty("memoryDepth");
  });

  it("sends nothing when the form still holds the loaded row", () => {
    expect(endpointUpdatePatch(privateEndpoint, untouchedDraft(privateEndpoint))).toEqual({});
  });

  it("still writes a memory field the user did change, including back to zero", () => {
    expect(
      endpointUpdatePatch(privateEndpoint, {
        ...untouchedDraft(privateEndpoint),
        memoryDepth: 12,
      }),
    ).toEqual({ memoryDepth: 12 });
    expect(
      endpointUpdatePatch(normalizeEndpoint({ ...privateEndpoint, memoryDepth: 5 }), {
        memoryDepth: 0,
      }),
    ).toEqual({ memoryDepth: 0 });
    expect(endpointUpdatePatch(privateEndpoint, { recordTrace: true })).toEqual({
      recordTrace: true,
    });
  });

  it("treats a cleared spend limit, a name that falls back to the slug and untrimmed text as unchanged", () => {
    const unnamed = normalizeEndpoint({ ...privateEndpoint, name: "", systemPrompt: " brief " });
    expect(
      endpointUpdatePatch(unnamed, {
        name: unnamed.slug,
        systemPrompt: "brief",
        spendLimitTokens: 0,
      }),
    ).toEqual({});
  });

  it("ignores the order of a tool selection, alias map or provider options", () => {
    const endpoint = normalizeEndpoint({
      ...privateEndpoint,
      aliases: { fast: "openai/gpt-5.6-luna", slow: "anthropic/claude-opus-4.1" },
      providerOptions: { temperature: 0.2, top_p: 1 },
    });
    expect(
      endpointUpdatePatch(endpoint, {
        tools: ["web_search", "search_memories"],
        aliases: { slow: "anthropic/claude-opus-4.1", fast: "openai/gpt-5.6-luna" },
        providerOptions: { top_p: 1, temperature: 0.2 },
      }),
    ).toEqual({});
    expect(endpointUpdatePatch(endpoint, { tools: ["web_search"] })).toEqual({
      tools: ["web_search"],
    });
  });

  it("skips fields the caller left undefined", () => {
    expect(
      endpointUpdatePatch(privateEndpoint, { name: undefined, recallEnabled: undefined }),
    ).toEqual({});
  });
});

describe("private upstream target types", () => {
  it("requires exactly one credential target at compile time", () => {
    expectTypeOf<{ keyId: string; weight: number }>().toExtend<PrivateUpstreamRoutingRoute>();
    expectTypeOf<{
      sourceId: "impala-review";
      weight: number;
    }>().toExtend<PrivateUpstreamRoutingRoute>();
    expectTypeOf<{ weight: number }>().not.toExtend<PrivateUpstreamRoutingRoute>();
    expectTypeOf<{
      keyId: string;
      sourceId: "impala-review";
      weight: number;
    }>().not.toExtend<PrivateUpstreamRoutingRoute>();
  });
});
