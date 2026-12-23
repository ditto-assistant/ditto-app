import DOMPurify, { type Config } from "dompurify"

/**
 * Showing and editing an HTML email body on its approval card (DITTO-2469).
 *
 * The body is drawn from a sanitized copy: no scripts, handlers, frames,
 * forms, remote media, classes (which would pick up the app's own styles)
 * or styles outside a small allowlist of text styles, so a drafted email
 * can't run anything, load anything, or escape its preview. Raw input is
 * only ever parsed in an inert document, which never fetches or runs.
 *
 * Editing happens in place on that copy, which keeps every paragraph, list,
 * link and allowed inline style the draft had. When sanitizing would itself
 * change the email (images, a <head> style sheet, a full HTML document,
 * styles outside the allowlist), an edit would silently drop that part, so
 * the body is shown simplified and read-only, and sent exactly as drafted.
 */

// Text styles an email body commonly carries, as the document editor
// allows (documentEditorEngine supportedStyles), plus spacing and simple
// borders. Nothing positions, layers or transforms the preview.
const SAFE_STYLES = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-align",
  "text-transform",
  "letter-spacing",
  "line-height",
  "white-space",
  "vertical-align",
  "color",
  "background-color",
  "list-style-type",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-radius",
])
const UNSAFE_VALUE = /url\s*\(|expression\s*\(|image-set|@import|[{}<>\\]/i

const inertDocument = document.implementation.createHTMLDocument("")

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
  FORBID_ATTR: [
    "srcset",
    "background",
    "contenteditable",
    "class",
    "id",
    "tabindex",
  ],
  ALLOW_DATA_ATTR: false,
}

/** Keeps only allowlisted, URL-free declarations of a style attribute. */
function filterStyle(element: Element): void {
  const style = (element as HTMLElement).style
  if (!style) return
  for (const property of Array.from(style)) {
    const value = style.getPropertyValue(property)
    if (!SAFE_STYLES.has(property) || UNSAFE_VALUE.test(value))
      style.removeProperty(property)
  }
  if (!style.length) element.removeAttribute("style")
}

/** Every element's style attribute as the browser itself writes it. */
function normalizeStyles(root: Element): void {
  for (const element of Array.from(root.querySelectorAll("[style]"))) {
    const style = (element as HTMLElement).style
    if (!style) continue
    if (style.length) element.setAttribute("style", style.cssText)
    else element.removeAttribute("style")
  }
}

function fragment(html: string): HTMLDivElement {
  const root = inertDocument.createElement("div")
  root.innerHTML = html
  return root
}

export function sanitizeEmailHtml(html: string): string {
  // DOMPurify parses in its own inert document; the styles are then
  // filtered on a copy owned by this module's inert document.
  const root = fragment(DOMPurify.sanitize(html, EMAIL_PURIFY) as string)
  for (const element of Array.from(root.querySelectorAll("[style]")))
    filterStyle(element)
  normalizeStyles(root)
  return root.innerHTML
}

/** The same body with nothing removed, written the way sanitizing writes it. */
export function canonicalEmailHtml(html: string): string {
  const root = fragment(html)
  normalizeStyles(root)
  return root.innerHTML
}

// A whole document (a <head> style sheet, <html>/<body> attributes, a
// doctype) has parts outside the body an in-place edit cannot keep.
const DOCUMENT_PART = /<\s*(?:!doctype|html|head|body|style|link|meta)\b/i

/** True when the body can be edited in place without losing anything. */
export function emailHtmlEditableInPlace(html: string): boolean {
  if (DOCUMENT_PART.test(html)) return false
  return sanitizeEmailHtml(html) === canonicalEmailHtml(html)
}

/** Plain text of an edited HTML body, to tell an emptied body from a short one. */
export function emailHtmlText(html: string): string {
  return fragment(sanitizeEmailHtml(html)).textContent ?? ""
}
