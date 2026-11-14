import DOMPurify, { type Config } from "dompurify"

/**
 * Showing and editing an HTML email body on its approval card (DITTO-2469).
 *
 * The body is drawn from a sanitized copy: no scripts, handlers, frames,
 * forms or remote media, so a drafted email can't run anything or load
 * anything in the app. Editing happens in place on that copy, which keeps
 * every paragraph, list, link and inline style the draft had. When
 * sanitizing would itself change the email (it carries images, a style
 * sheet, a script), editing it here would silently drop that part, so the
 * body is shown read-only instead and sent exactly as drafted.
 */
const EMAIL_PURIFY: Config = {
  FORBID_TAGS: [
    "style",
    "script",
    "iframe",
    "frame",
    "object",
    "embed",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "img",
    "picture",
    "source",
    "video",
    "audio",
    "svg",
    "math",
    "link",
    "meta",
    "base",
  ],
  FORBID_ATTR: ["srcset", "background", "contenteditable"],
  ALLOW_DATA_ATTR: false,
}

export function sanitizeEmailHtml(html: string): string {
  return DOMPurify.sanitize(html, EMAIL_PURIFY) as string
}

/** The browser's own serialization of html, for comparison. */
export function canonicalEmailHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html")
  return doc.body.innerHTML
}

/** True when the body can be edited in place without losing anything. */
export function emailHtmlEditableInPlace(html: string): boolean {
  return sanitizeEmailHtml(html) === canonicalEmailHtml(html)
}

/** Plain text of an HTML body, to tell an emptied body from a short one. */
export function emailHtmlText(html: string): string {
  const doc = new DOMParser().parseFromString(
    sanitizeEmailHtml(html),
    "text/html"
  )
  return doc.body.textContent ?? ""
}
