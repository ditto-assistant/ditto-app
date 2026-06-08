import type { PassportVendorID } from "@/api/passport"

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
      "Export your Perplexity threads or library as JSON (or a .zip of them) and drop it here. Each thread's queries and answers become memories, with citations preserved.",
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
      "Apple ships no structured export — share or save your notes as .txt/.md files into a folder, then pick it (Ditto zips it in your browser) or drop a .zip. Each note becomes a memory.",
    enabled: true,
    supportsFolder: true,
  },
}

export function isVendorEnabled(id: PassportVendorID): boolean {
  return VENDOR_DETAILS[id]?.enabled ?? false
}
