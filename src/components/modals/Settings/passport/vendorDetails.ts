import type { PassportVendor, PassportVendorID } from "@/api/passport"
import { NOTE_EXTENSIONS } from "@/lib/noteExtensions"

const pasteExample =
  'Use this format. {"vendor":"paste","memories":[{"prompt":"Hello","response":"Hi","timestamp":"2026-01-01T12:00:00Z"}]}'
const zipAccept = ".zip,application/zip,application/x-zip-compressed"
const noteAccept = [zipAccept, ...NOTE_EXTENSIONS, "text/markdown"].join(",")

/**
 * Per-vendor UI copy + file-input filters. Centralising this means the
 * dropdown label, drop-zone hint, "what to drop" instructions, and the
 * `enabled` gate all stay in sync. Adding a Phase-3 vendor requires only:
 *  1. The backend adapter (in pkg/services/passport/), and
 *  2. A new entry here whose `enabled` field flips to true.
 */
export interface VendorDetail {
  hint: string
  accept: string
  instructions: string
  settingsInstructions?: string
  /** A source also has to be advertised by the current Passport API. */
  enabled: boolean
  /**
   * Whether the source is a *folder* of notes (Obsidian vault, Joplin export,
   * generic notes folder). When true the dropzone offers a folder picker and
   * zips the selection client-side before upload, in addition to accepting a
   * pre-made .zip. The single-file vendors (ChatGPT, etc.) leave this false.
   */
  supportsFolder?: boolean
  /** File types to include when zipping a selected source folder. */
  folderExtensions?: readonly string[]
}

export const VENDOR_DETAILS: Record<PassportVendorID, VendorDetail> = {
  chatgpt: {
    hint: "Drop your ChatGPT data export ZIP.",
    accept: zipAccept,
    instructions:
      "In ChatGPT, request an export under Settings → Data Controls or use the OpenAI Privacy Portal. Choose the original ZIP. Keep all numbered conversation files together.",
    enabled: true,
  },
  ditto: {
    hint: "Drop a signed Ditto passport.zip.",
    accept: zipAccept,
    instructions:
      "Choose the original signed passport.zip from Ditto. For an encrypted passport, enter its vault password or recovery key below.",
    enabled: true,
  },
  paste: {
    hint: "Paste JSON with your exported memories.",
    accept: "application/json,.json",
    instructions: `Paste JSON or choose a .json file. ${pasteExample}`,
    settingsInstructions: `Open your .json file and paste the contents below. ${pasteExample}`,
    enabled: true,
  },
  // Retain the legacy id for existing jobs and links; new uploads use claude.
  claude_code: {
    hint: "Drop a Claude Code session transcript (.jsonl) or a ZIP of them.",
    accept:
      ".jsonl,application/jsonl,application/x-ndjson,text/plain,.zip,application/zip,application/x-zip-compressed",
    instructions:
      "Claude Code writes session transcripts to ~/.claude/projects/. Choose Claude to import either these transcripts or a Claude data export.",
    enabled: true,
    supportsFolder: true,
  },
  claude: {
    hint: "Drop your Claude export (.json or .zip), or Claude Code transcripts (.jsonl).",
    accept:
      ".json,application/json,.jsonl,application/jsonl,application/x-ndjson,text/plain,.zip,application/zip,application/x-zip-compressed",
    instructions:
      "On Claude web or desktop, use Settings → Privacy → Export data. Choose the ZIP or conversations.json. For Claude Code, choose a session .jsonl or its project folder under ~/.claude/projects/.",
    enabled: true,
    supportsFolder: true,
    folderExtensions: [".json", ".jsonl"],
  },
  grok: {
    hint: "Drop your Grok data export ZIP.",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.json,application/json",
    instructions:
      "On Grok, open Settings → Data Controls and download your data. Choose the ZIP or the extracted prod-grok-backend.json file.",
    enabled: true,
  },
  gemini: {
    hint: "Choose the Gemini Apps activity ZIP or MyActivity.json.",
    accept: zipAccept + ",.json,application/json",
    instructions:
      "In Google Takeout, deselect all. Under My Activity, select only Gemini Apps. Prefer JSON and download a ZIP. The separate Gemini option exports Gems.",
    enabled: true,
  },
  markdown: {
    hint: "Choose a Markdown or text file, folder, or ZIP.",
    accept: noteAccept,
    instructions:
      "For Notion, export Markdown & CSV with subpages. For Logseq, use Markdown files. Only text notes are imported. CSV tables, attachments and database backups are excluded.",
    enabled: true,
    supportsFolder: true,
  },
  obsidian: {
    hint: "Pick your Obsidian vault folder (or a .zip of it).",
    accept: noteAccept,
    instructions:
      "Choose your vault folder, its ZIP or a Markdown note. Ditto keeps note text, tags and wikilinks and skips hidden folders such as .obsidian.",
    enabled: true,
    supportsFolder: true,
  },
  joplin: {
    hint: "Drop a Joplin .jex export, or pick a Markdown export folder.",
    accept: ".jex," + noteAccept,
    instructions:
      "Use File → Export all and choose JEX. You can also choose a Markdown + Front Matter folder. Attachments are skipped.",
    enabled: true,
    supportsFolder: true,
  },
  perplexity: {
    hint: "Drop your Perplexity export (.json or .zip).",
    accept:
      ".json,application/json,.zip,application/zip,application/x-zip-compressed",
    instructions:
      "On the Perplexity website, go to Account details → Export my data. Follow the download link in your email. Choose a ZIP or JSON containing supported threads. For Markdown files, choose Markdown / notes.",
    enabled: true,
  },
  google_keep: {
    hint: "Choose a Google Keep Takeout ZIP, the extracted Keep folder or a note JSON file.",
    accept: zipAccept + ",.json,application/json",
    instructions:
      "In Google Takeout, select only Keep and download a ZIP. Ditto reads note text and lists from JSON. HTML copies and attachments are skipped.",
    enabled: true,
    supportsFolder: true,
    folderExtensions: [".json"],
  },
  apple_notes: {
    hint: "Choose a Markdown or text note, folder or ZIP.",
    accept: noteAccept + ",text/plain",
    instructions:
      "In Notes on Mac, select a note and use File → Export To → Markdown. Choose the .md file, or save several notes in one folder and choose it here.",
    enabled: true,
    supportsFolder: true,
  },
}

export function isVendorEnabled(id: PassportVendorID): boolean {
  return VENDOR_DETAILS[id]?.enabled ?? false
}

/**
 * Canonical dropdown order. The backend lists vendors in Go map-iteration
 * order, which is randomized per request, so we sort the response against this
 * fixed order client-side. "Paste memory JSON" leads because it's the
 * universal path — it works with any assistant, not just the ones that ship a
 * dedicated export adapter. Unknown ids (a future backend adapter) sort last,
 * preserving the "Phase 3 vendors appear automatically" behaviour.
 */
export const VENDOR_ORDER: readonly PassportVendorID[] = [
  "paste",
  "chatgpt",
  "claude",
  "gemini",
  "grok",
  "perplexity",
  "ditto",
  "obsidian",
  "joplin",
  "markdown",
  "google_keep",
  "apple_notes",
]

/**
 * Client-side label overrides applied on top of the server-provided label.
 * We surface "paste" as the universal option rather than its terse server id.
 */
export const VENDOR_LABEL_OVERRIDES: Partial<Record<PassportVendorID, string>> =
  {
    paste: "Paste memory JSON",
    claude: "Claude / Claude Code",
  }

/**
 * Sorts vendors into {@link VENDOR_ORDER} and applies label overrides, so the
 * dropdown is deterministic regardless of the order the backend returns.
 */
export function orderVendors(vendors: PassportVendor[]): PassportVendor[] {
  const rank = (id: PassportVendorID) => {
    const i = VENDOR_ORDER.indexOf(id)
    return i === -1 ? VENDOR_ORDER.length : i
  }
  return vendors
    .filter((v) => v.id !== "claude_code")
    .map((v) => ({ ...v, label: VENDOR_LABEL_OVERRIDES[v.id] ?? v.label }))
    .sort((a, b) => rank(a.id) - rank(b.id))
}
