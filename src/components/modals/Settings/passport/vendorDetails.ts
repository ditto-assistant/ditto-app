import type { PassportVendor, PassportVendorID } from "@/api/passport"
import type { FolderFilter } from "@/lib/zipFolder"
import { NOTE_EXTENSIONS, TRANSCRIPT_EXTENSIONS } from "@/lib/zipFolder"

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
  /**
   * Whether the adapter is actually shippable. When false, the dropdown
   * option appears disabled and the upload button refuses to submit even
   * if a file is selected. ChatGPT and Ditto are wired end-to-end; the
   * others are scaffolded but their parsers are best-effort and still
   * gated behind "coming soon" until QA passes.
   */
  enabled: boolean
  /**
   * Whether the source is a *folder* of notes (Obsidian vault, Joplin export,
   * generic notes folder). When true the dropzone offers a folder picker and
   * zips the selection client-side before upload, in addition to accepting a
   * pre-made .zip. The single-file vendors (ChatGPT, etc.) leave this false.
   */
  supportsFolder?: boolean
  /**
   * Which files to keep from a folder pick, when `supportsFolder` is set.
   * Defaults to note extensions with dot-directories skipped, which is right
   * for a vault but wrong for anything whose data lives in one.
   */
  folderFilter?: FolderFilter
}

/** The folder filter for a vendor, defaulting to the notes-vault behaviour. */
export function folderFilterFor(id: PassportVendorID): FolderFilter {
  return VENDOR_DETAILS[id]?.folderFilter ?? { extensions: NOTE_EXTENSIONS }
}

export const VENDOR_DETAILS: Record<PassportVendorID, VendorDetail> = {
  chatgpt: {
    hint: "Drop your ChatGPT data export ZIP.",
    accept: ".zip,application/zip,application/x-zip-compressed",
    instructions:
      "Settings → Data Controls → Export data in ChatGPT. You'll get an email with a ZIP — drop it here.",
    enabled: true,
  },
  ditto: {
    hint: "Drop a signed Ditto passport.zip.",
    accept: ".zip,application/zip",
    instructions:
      "Export your memory from Ditto below, or use a passport.zip you downloaded earlier.",
    enabled: true,
  },
  paste: {
    hint: "Paste JSON with your exported memories.",
    accept: "application/json,.json",
    instructions:
      'Use shape: {"vendor":"paste","memories":[{"prompt":"...","response":"...","timestamp":"..."}]}. Save as .json or paste below.',
    enabled: true,
  },
  claude_code: {
    hint: "Drop a Claude Code session transcript (.jsonl) or a ZIP of them.",
    accept:
      ".jsonl,application/jsonl,application/x-ndjson,text/plain,.zip,application/zip,application/x-zip-compressed",
    instructions:
      "Claude Code writes one transcript per session to ~/.claude/projects/<project>/<session-id>.jsonl. Drop a single session, or zip the whole project folder to bring over its history at once. Ditto keeps the exchanges: your turns and what Claude concluded, folding the tool calls into a short summary. Re-importing a session you've already brought over only adds what's new.",
    enabled: true,
    supportsFolder: true,
    // Transcripts live under ~/.claude/projects/<project>/<session>.jsonl, so
    // the default "skip dot-directories" rule would discard the whole pick.
    folderFilter: { extensions: TRANSCRIPT_EXTENSIONS, allowHidden: true },
  },
  claude: {
    hint: "Drop your Claude data export ZIP.",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.json,application/json",
    instructions:
      "Settings → Privacy → Export data in Claude. You'll get an email with a ZIP (conversations + projects) — drop it here.",
    enabled: true,
  },
  gemini: {
    hint: "Drop your Google Takeout (Gemini Apps) ZIP.",
    accept: ".zip,application/zip,application/x-zip-compressed",
    instructions:
      "Google Takeout → deselect all → select 'My Activity', set the Gemini Apps format to JSON, export, and drop the ZIP here.",
    enabled: true,
  },
  markdown: {
    hint: "Drop a folder or .zip of your Markdown / text notes.",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.md,text/markdown",
    instructions:
      "Pick a folder of .md/.txt notes — a Logseq graph, a Notion Markdown export, or plain notes — or drop a .zip of one. Each note becomes a memory.",
    enabled: true,
    supportsFolder: true,
  },
  obsidian: {
    hint: "Pick your Obsidian vault folder (or a .zip of it).",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.md,text/markdown",
    instructions:
      "Choose your vault folder and Ditto zips it in your browser before upload. Frontmatter titles, #tags, and [[wikilinks]] are preserved; the .obsidian config folder is skipped.",
    enabled: true,
    supportsFolder: true,
  },
  joplin: {
    hint: "Drop a Joplin .jex export, or pick a Markdown export folder.",
    accept:
      ".jex,.zip,application/zip,application/x-zip-compressed,.md,text/markdown",
    instructions:
      "In Joplin: File → Export all → JEX (or 'Markdown + Front Matter'). Drop the .jex here, or pick the exported folder. Notebooks become sessions.",
    enabled: true,
    supportsFolder: true,
  },
  perplexity: {
    hint: "Drop your Perplexity export (.json or .zip).",
    accept:
      ".json,application/json,.zip,application/zip,application/x-zip-compressed",
    instructions:
      "If your Perplexity account provides a JSON data export, drop the .json or .zip here. Otherwise export sessions as Markdown and use Markdown / notes, or use Paste into any LLM.",
    enabled: true,
  },
  google_keep: {
    hint: "Drop your Google Takeout (Keep) ZIP, or pick your Keep folder.",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.json,application/json",
    instructions:
      "Google Takeout → deselect all → select 'Keep', export, and drop the ZIP here — or pick an extracted Takeout/Keep folder of .json notes. Each note becomes a memory.",
    enabled: true,
    supportsFolder: true,
  },
  apple_notes: {
    hint: "Pick your exported Apple Notes folder (or a .zip of it).",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.md,text/markdown,.txt,text/plain",
    instructions:
      "On Mac, open a note and choose File → Export as → Markdown. Save the notes into one folder, then pick that folder here (Ditto zips it in your browser) or drop a .zip.",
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
 * fixed order client-side. "Paste into any LLM" leads because it's the
 * universal path — it works with any assistant, not just the ones that ship a
 * dedicated export adapter. Unknown ids (a future backend adapter) sort last,
 * preserving the "Phase 3 vendors appear automatically" behaviour.
 */
export const VENDOR_ORDER: readonly PassportVendorID[] = [
  "paste",
  "chatgpt",
  "claude",
  "claude_code",
  "gemini",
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
    paste: "Paste into any LLM",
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
  return [...vendors]
    .map((v) => ({ ...v, label: VENDOR_LABEL_OVERRIDES[v.id] ?? v.label }))
    .sort((a, b) => rank(a.id) - rank(b.id))
}
