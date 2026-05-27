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
    hint: "Drop a .zip of your Markdown / text notes.",
    accept:
      ".zip,application/zip,application/x-zip-compressed,.md,text/markdown",
    instructions:
      "Zip up any folder of .md/.txt notes — an Obsidian vault, a Logseq graph, a Notion Markdown export, or plain notes — and drop it here. Each note becomes a memory.",
    enabled: true,
  },
}

export function isVendorEnabled(id: PassportVendorID): boolean {
  return VENDOR_DETAILS[id]?.enabled ?? false
}
