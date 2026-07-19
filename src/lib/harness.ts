// Agent-execution harnesses (#1962). Ditto Code (OpenHands) is the platform
// default; the BYO harnesses run the user's own connected account. Keep this in
// sync with the backend agentjobs harness constants + keystorage providers.

export const HARNESS_DITTO_CODE = "ditto-code"
export const HARNESS_CLAUDE_CODE = "claude-code"
export const HARNESS_CODEX = "codex"
export const HARNESS_CURSOR = "cursor"
export const HARNESS_ANTIGRAVITY = "antigravity"

export type HarnessId =
  | typeof HARNESS_DITTO_CODE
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
}

export const HARNESSES: HarnessOption[] = [
  {
    id: HARNESS_DITTO_CODE,
    label: "Ditto Code",
    description: "Included with Ditto — no account needed",
    keyProvider: null,
    keyDocsUrl: null,
  },
  {
    id: HARNESS_CLAUDE_CODE,
    label: "Claude Code",
    description: "Runs on your Anthropic account",
    keyProvider: "claude",
    keyDocsUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: HARNESS_CODEX,
    label: "Codex",
    description: "Runs on your OpenAI account",
    keyProvider: "openai",
    keyDocsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: HARNESS_CURSOR,
    label: "Cursor",
    description: "Runs on your Cursor account",
    keyProvider: "cursor",
    keyDocsUrl: "https://cursor.com/settings",
  },
  {
    id: HARNESS_ANTIGRAVITY,
    label: "Antigravity",
    description: "Google's agent — runs on your Google AI Studio key",
    keyProvider: "google-ai",
    keyDocsUrl: "https://aistudio.google.com/apikey",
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
