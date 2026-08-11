/**
 * File references: the ONLY way generated UI can point at media or documents.
 *
 * SECURITY MODEL
 *
 * backend#2125's boundary is "the nested LLM supplies data, while Ditto
 * supplies the catalog, component topology, bindings, and events." A raw
 * `src`/`url` authored by the model would quietly break that: rendering it
 * performs a fetch to a host the model chose, which leaks the viewer's IP and
 * turns any card into a tracking pixel or a phishing frame.
 *
 * So the model never supplies a URL. It supplies a `fileId` naming a file the
 * USER already owns; the host resolves that id to a real (signed) URL through
 * the resolver below. An id the user cannot access resolves to `undefined` and
 * the component renders an inert "unavailable" state — fail closed.
 *
 * External `href`s are not resolved here at all. They render as inert citation
 * chips that fetch nothing until the user clicks (see `CitationChip`).
 */

import { createContext, useContext } from "solid-js"

export interface ResolvedFile {
  fileId: string
  /** Host-issued URL. Never model-authored. */
  url: string
  name: string
  /** MIME type, used to pick audio vs video vs document affordances. */
  mime: string
  sizeBytes?: number
  durationMs?: number
  /** Poster/thumbnail, also host-issued. */
  posterUrl?: string
}

/**
 * Resolves a model-supplied fileId to a real file, or `undefined` when the
 * viewer has no access to it. Called during render, so implementations should
 * read from reactive state to stay live.
 */
export type FileResolver = (fileId: string) => ResolvedFile | undefined

/** Opens a file in the product's own Files surface. */
export type FileOpener = (fileId: string) => void

export interface FileRefHost {
  resolve: FileResolver
  open?: FileOpener
}

/**
 * Default host resolves NOTHING. A surface rendered without an explicit host
 * shows every media/file component as unavailable rather than reaching out to
 * the network — the safe default for tests, docs, and exports.
 */
const NULL_HOST: FileRefHost = { resolve: () => undefined }

const FileRefContext = createContext<FileRefHost>(NULL_HOST)

export const FileRefProvider = FileRefContext.Provider

export function useFileRefs(): FileRefHost {
  return useContext(FileRefContext)
}

/** Human-readable size, e.g. "2.4 MB". */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** Clock time for media transports, e.g. "1:04" or "1:02:03". */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m)
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`
}

/**
 * The display domain for an external link, e.g. "arxiv.org".
 *
 * Returns "" for anything that is not http(s) — the chip then refuses to
 * render a link at all, so `javascript:`/`data:` can never reach the DOM.
 */
export function linkDomain(href: string): string {
  let parsed: URL
  try {
    parsed = new URL(href)
  } catch {
    return ""
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return ""
  return parsed.hostname.replace(/^www\./, "")
}
