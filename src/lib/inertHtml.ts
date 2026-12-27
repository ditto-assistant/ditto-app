import { parseDittoLink } from "@/lib/ditto-links"
import { isFirstPartyAutoLoadImageSrc } from "@/lib/trustedImageUrl"

const inertDocument = document.implementation.createHTMLDocument("")

// The last ones hold text that the page may read as elements, or the reverse.
const LOADING_ELEMENTS =
  "style,link,script,base,meta,iframe,frame,frameset,object,embed,portal,video,audio,source,track,applet,bgsound,image,feImage,use,noscript,noembed,noframes,xmp,plaintext"
const LOADING_ATTRIBUTES = new Set([
  "srcset",
  "imagesrcset",
  "poster",
  "background",
  "data",
  "dynsrc",
  "lowsrc",
  "xlink:href",
  "ping",
  // Copied from here into the document editor, it would set attributes there.
  "data-pm-slice",
])
// A function that can name a file, or whose result isn't known here. var() only
// reads the app's own values, as no custom property is let through.
const LOADING_VALUE =
  /(?:url|src|image|image-set|cross-fade|element|paint|env|attr|if)\s*\(|\\/i

/**
 * The last step before the document editor's HTML enters the page: nothing in
 * it loads by itself but our own images. It doesn't look for patterns in the
 * text. The browser parses it in a document that loads nothing, and what is
 * left out is decided on the elements and styles it made of it.
 *
 * `resolveImage` gives the address of a Ditto image, which may be elsewhere.
 */
export function withoutOutsideLoads(
  html: string,
  resolveImage?: (href: string) => string | undefined
): string {
  const template = inertDocument.createElement("template")
  template.innerHTML = html
  let changed = false
  const clean = (root: DocumentFragment) => {
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (element.matches(LOADING_ELEMENTS)) {
        element.remove()
        changed = true
        continue
      }
      if (element instanceof HTMLTemplateElement) clean(element.content)
      for (const { name, value } of Array.from(element.attributes)) {
        const lower = name.toLowerCase()
        const loads =
          LOADING_ATTRIBUTES.has(lower) ||
          (lower === "src" && !mayLoad(element, value, resolveImage)) ||
          // Drawing attributes such as fill="url(…)" are read as CSS.
          (element.namespaceURI !== "http://www.w3.org/1999/xhtml" &&
            lower !== "style" &&
            LOADING_VALUE.test(value))
        if (!loads) continue
        element.removeAttribute(name)
        changed = true
      }
      if (element.hasAttribute("style") && cleanStyle(element as HTMLElement))
        changed = true
    }
  }
  clean(template.content)
  return changed ? template.innerHTML : html
}

function mayLoad(
  element: Element,
  src: string,
  resolveImage?: (href: string) => string | undefined
): boolean {
  if (element.localName !== "img") return false
  if (isFirstPartyAutoLoadImageSrc(src)) return true
  const href = element.getAttribute("data-markdown-src") ?? ""
  return !!parseDittoLink(href) && resolveImage?.(href) === src
}

/** Reports whether it left something out. */
function cleanStyle(element: HTMLElement): boolean {
  const { style } = element
  if (!style) {
    element.removeAttribute("style")
    return true
  }
  // Escapes, comments and strings are read by the browser: write what it read.
  let changed = /[\\"']|\/\*/.test(element.getAttribute("style") ?? "")
  for (const property of Array.from(style)) {
    const value = style.getPropertyValue(property)
    if (!property.startsWith("--") && !LOADING_VALUE.test(value)) continue
    style.removeProperty(property)
    changed = true
  }
  // A shorthand with var() has no value of its own above, only here.
  const text = LOADING_VALUE.test(style.cssText) ? "" : style.cssText
  if (!changed && text) return false
  if (text) element.setAttribute("style", text)
  else element.removeAttribute("style")
  return true
}

const PLAIN_FUNCTIONS =
  /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([\w\s.,%/+-]*\)|var\(--[\w-]+\)/gi

/**
 * A color, a size, a font or a word, and nothing that could end the value. Its
 * quotes come in pairs, so a ";" that ended it was not within quotes.
 */
export const isPlainValue = (value: string) =>
  /^(?:[^"']|"[^"']*"|'[^"']*')*$/.test(value) &&
  /^[^();:\\{}!@<>/]+$/.test(value.replace(PLAIN_FUNCTIONS, "x"))

const isPlainStyle = (text: string) =>
  text.split(";").every((declaration) => {
    if (!declaration.trim()) return true
    const colon = declaration.indexOf(":")
    return (
      /^\s*(?!--)[a-z-]+\s*$/i.test(declaration.slice(0, Math.max(0, colon))) &&
      isPlainValue(declaration.slice(colon + 1))
    )
  })

/**
 * Leaves only styles that read the same to everyone. The document editor reads
 * style attributes as text, drops the quotes in a value and writes it into a
 * new attribute, so a quoted text could become a style of its own.
 *
 * An attribute that is plain already stays as it was written. Reports whether
 * all styles could be kept.
 */
export function keepPlainStyles(root: ParentNode): boolean {
  let all = true
  for (const element of root.querySelectorAll<HTMLElement>("[style]")) {
    if (isPlainStyle(element.getAttribute("style") ?? "")) continue
    const { style } = element
    for (const property of Array.from(style ?? []))
      if (
        property.startsWith("--") ||
        !isPlainValue(style.getPropertyValue(property))
      ) {
        style.removeProperty(property)
        all = false
      }
    const text = style?.cssText ?? ""
    if (text && isPlainStyle(text)) {
      element.setAttribute("style", text)
      continue
    }
    if (text) all = false
    element.removeAttribute("style")
  }
  return all
}
