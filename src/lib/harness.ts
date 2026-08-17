// Agent-execution harnesses (#1962). Ditto Code (OpenHands) is the platform
// default; the BYO harnesses run the user's own connected account. Keep this in
// sync with the backend agentjobs harness constants + keystorage providers.

export const HARNESS_DITTO_CODE = "ditto-code"
export const HARNESS_PI = "pi"
export const HARNESS_CLAUDE_CODE = "claude-code"
export const HARNESS_CODEX = "codex"
export const HARNESS_CURSOR = "cursor"
export const HARNESS_ANTIGRAVITY = "antigravity"

export type HarnessId =
  | typeof HARNESS_DITTO_CODE
  | typeof HARNESS_PI
  | typeof HARNESS_CLAUDE_CODE
  | typeof HARNESS_CODEX
  | typeof HARNESS_CURSOR
  | typeof HARNESS_ANTIGRAVITY

export interface HarnessOption {
  id: HarnessId
  label: string
  /** Short line for the dropdown / settings row. */
  description: string
  /**
   * The user_key_storage provider whose enabled key authenticates this
   * harness, or null for the platform-billed default (needs no user key).
   */
  keyProvider: string | null
  /**
   * Where the user creates the API key for a BYO harness (shown as a
   * "Get a key" docs link next to the Configure action). null for Ditto Code.
   */
  keyDocsUrl: string | null
  /**
   * Human-friendly text for the "billing:" field on an approval card. A BYO
   * harness runs on the user's own connected account, so the platform
   * billingMode (`ditto_tokens`, …) is misleading — we show e.g. "Your
   * Anthropic key" instead (#2098). null for the platform default (Ditto
   * Code), where the job's humanized billingMode is shown instead.
   */
  billingLabel: string | null
}

export const HARNESSES: HarnessOption[] = [
  {
    id: HARNESS_DITTO_CODE,
    label: "Ditto Code",
    description: "Included with Ditto — no account needed",
    keyProvider: null,
    keyDocsUrl: null,
    billingLabel: null,
  },
  {
    // Platform-billed like Ditto Code (same models + billing modes), but runs
    // the pi coding agent (pi.dev) on the slim runner image — faster startup.
    id: HARNESS_PI,
    label: "Pi",
    description: "Included with Ditto — faster startup",
    keyProvider: null,
    keyDocsUrl: null,
    billingLabel: null,
  },
  {
    id: HARNESS_CLAUDE_CODE,
    label: "Claude Code",
    description: "Runs on your Anthropic account",
    keyProvider: "claude",
    keyDocsUrl: "https://console.anthropic.com/settings/keys",
    billingLabel: "Your Anthropic key",
  },
  {
    id: HARNESS_CODEX,
    label: "Codex",
    description: "Runs on your OpenAI account",
    keyProvider: "openai",
    keyDocsUrl: "https://platform.openai.com/api-keys",
    billingLabel: "Your OpenAI key",
  },
  {
    id: HARNESS_CURSOR,
    label: "Cursor",
    description: "Runs on your Cursor account",
    keyProvider: "cursor",
    keyDocsUrl: "https://cursor.com/settings",
    billingLabel: "Your Cursor account",
  },
  {
    id: HARNESS_ANTIGRAVITY,
    label: "Antigravity",
    description: "Google's agent — runs on your Google AI Studio key",
    keyProvider: "google-ai",
    keyDocsUrl: "https://aistudio.google.com/apikey",
    billingLabel: "Your Google key",
  },
]

const HARNESS_BY_ID = new Map(HARNESSES.map((h) => [h.id as string, h]))

/** Normalize a raw/empty harness id to a known option (defaults to Ditto Code). */
export function harnessOption(id: string | undefined | null): HarnessOption {
  return (id && HARNESS_BY_ID.get(id)) || HARNESSES[0]
}

export function harnessLabel(id: string | undefined | null): string {
  return harnessOption(id).label
}

/** True when the harness needs a connected BYO account. */
export function harnessNeedsKey(id: string | undefined | null): boolean {
  return harnessOption(id).keyProvider !== null
}

// Human-friendly labels for the raw agent-job billingMode values the backend
// emits. Keep in sync with the backend agentjobs billing modes + the picker in
// NewAgentModal ("Ditto tokens" / "BYOK OpenRouter").
const BILLING_MODE_LABELS: Record<string, string> = {
  ditto_tokens: "Ditto tokens",
  byok_openrouter: "Your OpenRouter key",
}

/** Humanize a raw billingMode value; falls back to the raw value, "" if empty. */
export function billingModeLabel(mode: string | undefined | null): string {
  if (!mode) return ""
  return BILLING_MODE_LABELS[mode] ?? mode
}

/**
 * billingLabelForHarness resolves the "billing:" text shown on an approval
 * card. A BYO harness runs on the user's own connected account, so its own
 * billingLabel wins ("Your Anthropic key"); Ditto Code — or an unknown/absent
 * harness — falls back to the humanized billingMode (#2098).
 */
export function billingLabelForHarness(
  harnessId: string | undefined | null,
  billingMode: string | undefined | null
): string {
  const option = harnessOption(harnessId)
  return option.billingLabel ?? billingModeLabel(billingMode)
}
