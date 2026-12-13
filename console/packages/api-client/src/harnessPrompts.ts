import { fetchDitto } from "@heyditto/console-core";

/**
 * Coding harnesses whose system prompt an endpoint can manage. The gateway
 * keys its providerOptions on these names.
 */
export const PROMPT_HARNESSES = ["codex", "claude"] as const;
export type PromptHarness = (typeof PROMPT_HARNESSES)[number];

/** Replace runs the agent on the endpoint's prompt; append adds to the harness's own. */
export const PROMPT_MODES = ["replace", "append"] as const;
export type PromptMode = (typeof PROMPT_MODES)[number];

/** The system prompt a harness ships with, as vendored in the current build. */
export interface HarnessPromptBaseline {
  harness: PromptHarness | string;
  version: string;
  source: string;
  prompt: string;
  chars: number;
}

/** An endpoint's resolved prompt policy for one harness. */
export interface EndpointPromptPolicy {
  harness: PromptHarness;
  /** The endpoint's own text, or null when it has none and runs on the baseline. */
  prompt: string | null;
  mode: PromptMode;
  /** False pins the endpoint to its current baseline instead of tracking new ones. */
  autoUpdate: boolean;
  pinnedVersion: string;
}

const key = (harness: PromptHarness, suffix: string) => `${harness}_${suffix}`;

/**
 * The pre-rename spelling of `codex_system_prompt`, still honoured by the
 * gateway (inference.PromptPolicyFor falls back to it, and ApplyPromptPolicy
 * deletes it on reset). Ignoring it here made the panel describe an endpoint
 * that has one as "running on the stock prompt", and made Reset leave the
 * legacy text in place while reporting success.
 */
const LEGACY_CODEX_PROMPT = "codex_base_instructions";

/**
 * Reads an endpoint's prompt policy out of providerOptions.
 *
 * A missing `<harness>_system_prompt` means "run on the vendored baseline",
 * which is different from an empty string — that means "send no system prompt
 * at all". The editor has to keep those apart or "reset" and "clear" become
 * the same button.
 */
export function readPromptPolicy(
  providerOptions: Record<string, unknown> | undefined,
  harness: PromptHarness,
): EndpointPromptPolicy {
  const options = providerOptions ?? {};
  const canonical = options[key(harness, "system_prompt")];
  const raw =
    typeof canonical === "string" || harness !== "codex" ? canonical : options[LEGACY_CODEX_PROMPT];
  const mode = options[key(harness, "prompt_mode")];
  const auto = options[key(harness, "prompt_autoupdate")];
  const version = options[key(harness, "prompt_version")];
  return {
    harness,
    prompt: typeof raw === "string" ? raw : null,
    mode: mode === "append" ? "append" : "replace",
    autoUpdate: auto !== false,
    pinnedVersion: typeof version === "string" ? version : "",
  };
}

/**
 * Folds a policy back into providerOptions, preserving every key the editor
 * does not own — provider settings like `reasoning` live in the same bag, and
 * a PATCH replaces it wholesale.
 *
 * A null prompt removes the endpoint's text *and* its mode: the mode described
 * text that no longer exists, and leaving it behind would silently apply the
 * next time someone set a prompt.
 */
export function writePromptPolicy(
  providerOptions: Record<string, unknown> | undefined,
  policy: EndpointPromptPolicy,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...providerOptions };
  const promptKey = key(policy.harness, "system_prompt");
  const modeKey = key(policy.harness, "prompt_mode");
  const autoKey = key(policy.harness, "prompt_autoupdate");
  if (policy.prompt === null) {
    delete next[promptKey];
    delete next[modeKey];
    // Reset has to drop the legacy alias too, or the gateway falls back to it
    // and the endpoint keeps running the text the operator just reset away.
    if (policy.harness === "codex") delete next[LEGACY_CODEX_PROMPT];
  } else {
    next[promptKey] = policy.prompt;
    next[modeKey] = policy.mode;
    // Writing the canonical key while leaving the alias behind would leave two
    // sources of truth; the gateway prefers the canonical one, so the alias
    // could only ever resurface after a later reset.
    if (policy.harness === "codex") delete next[LEGACY_CODEX_PROMPT];
  }
  if (policy.autoUpdate) delete next[autoKey];
  else next[autoKey] = false;
  return next;
}

/** Per-harness suffixes the prompt editors own inside providerOptions. */
const OWNED_SUFFIXES = [
  "system_prompt",
  "prompt_mode",
  "prompt_autoupdate",
  "prompt_version",
  "speculative_compaction",
] as const;

/**
 * Whether a providerOptions key belongs to the per-harness editors rather than
 * to the operator.
 *
 * providerOptions is one bag holding two unrelated things: defaults merged
 * into every provider request (`temperature`, `reasoning`), and the prompt
 * policy this module writes. A raw JSON editor over the whole bag therefore
 * shows a harness system prompt as a multi-thousand-character string, and
 * saves a copy of the bag that was read before the prompt editor last wrote —
 * which silently reverts it. The raw editor uses this to leave those keys
 * alone, in both directions.
 */
export function isHarnessOwnedOptionKey(optionKey: string): boolean {
  if ([LEGACY_CODEX_PROMPT, "claude_inference", "claude_remote_transport"].includes(optionKey))
    return true;
  return PROMPT_HARNESSES.some((harness) =>
    OWNED_SUFFIXES.some((suffix) => optionKey === key(harness, suffix)),
  );
}

/** Splits providerOptions into the operator's keys and the prompt editors'. */
export function splitProviderOptions(providerOptions: Record<string, unknown> | undefined): {
  own: Record<string, unknown>;
  harness: Record<string, unknown>;
} {
  const own: Record<string, unknown> = {};
  const harness: Record<string, unknown> = {};
  for (const [optionKey, value] of Object.entries(providerOptions ?? {})) {
    if (isHarnessOwnedOptionKey(optionKey)) harness[optionKey] = value;
    else own[optionKey] = value;
  }
  return { own, harness };
}

/**
 * What the agent actually runs on, given a policy and the baseline. This is
 * the right-hand side of the diff, so it has to match how the gateway folds
 * the two together.
 */
export function effectivePrompt(policy: EndpointPromptPolicy, baseline: string): string {
  if (policy.prompt === null) return baseline;
  if (policy.mode === "replace") return policy.prompt;
  const parts = [baseline.trim(), policy.prompt.trim()].filter(Boolean);
  return parts.join("\n\n");
}

export const harnessPromptsAPI = {
  /** The vendored baselines, identical for every caller and stable per build. */
  async list(): Promise<HarnessPromptBaseline[]> {
    const res = await fetchDitto<{ harnesses?: HarnessPromptBaseline[] }>(
      "/api/v5/inference/harness-prompts",
    );
    return res.harnesses ?? [];
  },
};

/** One recorded version of an endpoint's prompt. */
export interface PromptRevision {
  seq: number;
  recordedAt: string;
  harness: PromptHarness | string;
  /** null means the revision reset the endpoint to the vendored baseline. */
  prompt: string | null;
  mode: PromptMode | string;
  baselineVersion: string;
  actorUid: string;
  source: "console" | "cli" | "api" | string;
  /** Set when this revision was an undo or redo of another. */
  revertedFromSeq?: number;
  prevHash: string;
  entryHash: string;
}

/** The audit view for one endpoint and harness. */
export interface PromptRevisionsPage {
  harness: PromptHarness | string;
  revisions: PromptRevision[];
  /** False means replaying the chain failed: the history must not be shown as fact. */
  verified: boolean;
  brokenAt?: number;
  brokenReason?: string;
  /** True when the chain was too long to replay whole; see verifiedFrom. */
  partial?: boolean;
  /** Oldest revision actually replayed, when partial. */
  verifiedFrom?: number;
  current: { prompt: string | null; mode: PromptMode | string; baselineVersion: string };
}

/**
 * How many revisions the history endpoint returns unasked. Mirrors
 * promptrevisions.DefaultListLimit on the backend so the panel can say when it
 * is showing a truncated view rather than the whole chain.
 */
export const PROMPT_REVISION_PAGE = 50;

export const promptRevisionsAPI = {
  /** An endpoint's prompt history for one harness, newest first. */
  list(endpointId: string, harness: PromptHarness): Promise<PromptRevisionsPage> {
    return fetchDitto<PromptRevisionsPage>(
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/prompt-revisions?harness=${harness}`,
      { headers: { "X-Ditto-Surface": "console" } },
    );
  },
  /**
   * Restores a stored revision. Undo and redo are the same call: undo names an
   * earlier revision, redo names one an undo moved away from. Either way the
   * server appends rather than rewrites, which is why redo is possible at all.
   */
  revert(endpointId: string, harness: PromptHarness, seq: number): Promise<unknown> {
    return fetchDitto(
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId)}/prompt-revisions/revert`,
      {
        method: "POST",
        body: { harness, seq },
        headers: { "X-Ditto-Surface": "console" },
      },
    );
  },
};

/**
 * A harness's speculative-compaction override, kept in providerOptions next to
 * its prompt policy. An override is optional: absent means the harness inherits
 * the endpoint's `speculativeCompaction` column, which is why this is a
 * separate concept from the endpoint-level setting.
 */
export type SpeculativeOverride = "inherit" | "off" | "snapshot" | "auto";

const specKey = (harness: PromptHarness) => key(harness, "speculative_compaction");

/** Reads a harness's speculative override; "inherit" when none is set. */
export function readSpeculativeOverride(
  providerOptions: Record<string, unknown> | undefined,
  harness: PromptHarness,
): SpeculativeOverride {
  const raw = (providerOptions ?? {})[specKey(harness)];
  if (raw === "off" || raw === "snapshot" || raw === "auto") return raw;
  return "inherit";
}

/**
 * Folds a harness's speculative override back into providerOptions, preserving
 * every other key. "inherit" removes the override so the endpoint column
 * applies again.
 */
export function writeSpeculativeOverride(
  providerOptions: Record<string, unknown> | undefined,
  harness: PromptHarness,
  override: SpeculativeOverride,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...providerOptions };
  if (override === "inherit") delete next[specKey(harness)];
  else next[specKey(harness)] = override;
  return next;
}
