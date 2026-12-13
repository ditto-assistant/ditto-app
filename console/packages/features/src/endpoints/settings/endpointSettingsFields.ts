import {
  type BillingMode,
  isHarnessOwnedOptionKey,
  type ContextCompaction,
  type InferenceEndpoint,
  type InferenceEndpointInput,
  type ModelMode,
  type RoutingMode,
  type SpeculativeCompaction,
  type SpendPeriod,
  type StreamGranularity,
} from "@heyditto/api-client";
import { PRIVATE_ROUTING_OPTION, privateRoutingOf } from "./privateRouting";
import { isUnlimitedCredits, usdToCredits } from "@heyditto/console-core";

/** USD for a stored spend limit, for seeding the edit field; 0/null → 0 (no limit). */
export function limitUsdOf(tokens: number | null | undefined) {
  return isUnlimitedCredits(tokens) ? 0 : Number((tokens! / 1_000_000_000).toFixed(9));
}

/**
 * Every field the settings panels edit, read off the loaded row.
 *
 * Two fields the one-big-form version carried are gone rather than moved here.
 * `tools` is owned by Behavior › Tools, which also edits the approval mode and
 * the pre-authorised list that go with it — two editors writing one field with
 * different save semantics is how a batched Save undoes an autosaved
 * checkbox. `systemPrompt` is owned by Behavior › Prompt, where the other
 * prompt lives; two boxes under one word was the whole confusion.
 *
 * The endpoint id is the draft's identity rather than one of its fields: it
 * decides whether a change of row is a refresh to reconcile or a different
 * endpoint to re-seed from.
 */
export function endpointSettingsFields(endpoint: InferenceEndpoint) {
  return {
    name: endpoint.name,
    companyId: endpoint.companyId,
    serviceAccountId: endpoint.serviceAccountId,
    model: endpoint.model,
    modelMode: endpoint.modelMode,
    routing: endpoint.routingMode,
    failover: endpoint.failover ?? { enabled: false, model: "", maxCostUsd: 0 },
    reasoningCeiling: endpoint.reasoningCeiling ?? "",
    aliases: Object.entries(endpoint.aliases) as Array<[string, string]>,
    routes: Object.entries(endpoint.modelRoutes) as Array<[string, string]>,
    /** Only the keys the operator owns; see `providerOptionsText`. */
    providerOptions: providerOptionsText(endpoint),
    privateRouting: privateRoutingOf(endpoint.providerOptions),
    billing: endpoint.billingMode,
    /** Sorted key ids the endpoint may draw from; [] is every enabled key. */
    keyIds: [...(endpoint.providerKeyIds ?? [])].sort(),
    limit: limitUsdOf(endpoint.spendLimitTokens),
    period: endpoint.spendPeriod,
    depth: endpoint.memoryDepth,
    rounds: endpoint.maxToolRounds,
    compaction: endpoint.contextCompaction,
    speculative: endpoint.speculativeCompaction,
    granularity: endpoint.streamGranularity,
  };
}

export type EndpointSettingsFields = ReturnType<typeof endpointSettingsFields>;
export type SettingsFieldKey = keyof EndpointSettingsFields;

/**
 * The raw-JSON view of providerOptions, with the prompt editors' keys removed.
 *
 * Kept next to the field list because the save path has to put them back; see
 * `splitProviderOptions`.
 */
export function providerOptionsText(endpoint: InferenceEndpoint) {
  // Failover and the reasoning ceiling are typed API fields. The backend
  // preserves their latest values under a row lock when an options-only PATCH
  // omits them. Restoring a hidden copy here could overwrite a concurrent
  // change with stale authorization.
  const own: Record<string, unknown> = {};
  for (const [optionKey, value] of Object.entries(endpoint.providerOptions ?? {})) {
    if (
      !isHarnessOwnedOptionKey(optionKey) &&
      optionKey !== "ditto_failover" &&
      optionKey !== "ditto_reasoning_ceiling" &&
      optionKey !== PRIVATE_ROUTING_OPTION
    )
      own[optionKey] = value;
  }
  return JSON.stringify(own, null, 2);
}

/**
 * How each draft field is spelled in the update payload.
 *
 * A panel saves by naming its own fields, so the patch it sends can only ever
 * contain them. That is the structural half of the protection
 * ditto-assistant/backend#2629 asked for: under one Save button, a field left
 * stale in an unrelated part of the form rode along with every write.
 */
export const SETTINGS_FIELD_INPUT: {
  [K in SettingsFieldKey]: (
    value: EndpointSettingsFields[K],
    endpoint: InferenceEndpoint,
  ) => InferenceEndpointInput;
} = {
  name: (value, endpoint) => ({ name: value.trim() || endpoint.slug }),
  companyId: (value) => ({ companyId: value }),
  serviceAccountId: (value) => ({ serviceAccountId: value }),
  model: (value) => ({ model: value.trim() }),
  modelMode: (value) => ({ modelMode: value as ModelMode }),
  routing: (value) => ({ routingMode: value as RoutingMode }),
  failover: (value) => ({ failover: value }),
  reasoningCeiling: (value) => ({ reasoningCeiling: value }),
  aliases: (value) => ({ aliases: pairsToMap(value) }),
  routes: (value) => ({ modelRoutes: pairsToMap(value) }),
  // providerOptions cannot be built from the draft alone: the prompt editors'
  // keys have to come from a fresh read of the row. EndpointSettings handles
  // it; this entry exists so the key list stays exhaustive.
  providerOptions: () => ({}),
  privateRouting: () => ({}),
  billing: (value) => ({ billingMode: value as BillingMode }),
  keyIds: (value) => ({ providerKeyIds: value }),
  limit: (value) => {
    const credits = usdToCredits(value);
    if (
      !Number.isFinite(value) ||
      !Number.isSafeInteger(credits) ||
      value < 0 ||
      (value > 0 && credits === 0)
    )
      throw new Error("Enter a valid spend limit, or 0 for no limit.");
    return { spendLimitTokens: credits };
  },
  period: (value) => ({ spendPeriod: value as SpendPeriod }),
  depth: (value) => ({ memoryDepth: value }),
  rounds: (value) => ({ maxToolRounds: value }),
  compaction: (value) => ({ contextCompaction: value as ContextCompaction }),
  speculative: (value) => ({ speculativeCompaction: value as SpeculativeCompaction }),
  granularity: (value) => ({ streamGranularity: value as StreamGranularity }),
};

function pairsToMap(pairs: Array<[string, string]>) {
  return Object.fromEntries(pairs.map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v));
}
