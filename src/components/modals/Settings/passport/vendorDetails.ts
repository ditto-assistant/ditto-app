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
    hint: "Drop your Claude project files bundle.",
    accept: ".zip,application/zip,.md,text/markdown",
    instructions: "Claude project export coming soon.",
    enabled: false,
  },
  gemini: {
    hint: "Drop your Gemini / Google Workspace Takeout archive.",
    accept: ".zip,application/zip",
    instructions: "Google Takeout export coming soon.",
    enabled: false,
  },
}

export function isVendorEnabled(id: PassportVendorID): boolean {
  return VENDOR_DETAILS[id]?.enabled ?? false
}
