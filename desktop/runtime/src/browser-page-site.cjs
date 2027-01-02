"use strict";

/**
 * Which website a page, frame or download belongs to. Site permissions, Live
 * View, screenshots and downloads all ask here, so they agree on the answer.
 */

function normalizeWebOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (!u.host) return "";
    return `${u.protocol}//${u.host.toLowerCase()}`;
  } catch {
    return "";
  }
}

/** Sent by the Electron browser when a frame inside a page has navigated. */
const FRAME_NAVIGATED_EVENT = "Ditto.frameNavigated";

/** A blob: address names the site that made it, after the "blob:". */
function withoutBlobPrefix(url) {
  return String(url || "").trim().replace(/^blob:/i, "");
}

/**
 * The website's origin, or "" when the browser does not tie the page to one.
 * Pages such as about:blank, about:srcdoc and data: have no site in their
 * address. The browser's security origin says who wrote about: pages. It is
 * opaque for sandboxed and data: pages, which are then part of the page around
 * them. The address comes first, because a sandboxed page still shows its site.
 */
function pageSite({ url = "", securityOrigin = "" } = {}) {
  return normalizeWebOrigin(withoutBlobPrefix(url)) || normalizeWebOrigin(securityOrigin);
}

module.exports = { FRAME_NAVIGATED_EVENT, normalizeWebOrigin, pageSite, withoutBlobPrefix };
