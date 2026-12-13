export type DiffLine = {
  kind: "add" | "del" | "context" | "hunk"
  old?: number
  next?: number
  text: string
}
export function splitPatch(patch: string): DiffLine[] {
  let old = 0,
    next = 0
  return patch.split("\n").map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) {
      old = Number(hunk[1])
      next = Number(hunk[2])
      return { kind: "hunk", text }
    }
    if (text.startsWith("+")) return { kind: "add", next: next++, text }
    if (text.startsWith("-")) return { kind: "del", old: old++, text }
    if (text.startsWith(" "))
      return { kind: "context", old: old++, next: next++, text }
    return { kind: "hunk", text }
  })
}
export function runLink(raw?: string) {
  if (!raw) return
  try {
    const url = new URL(raw)
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname !== "/"
    )
      return url.href
  } catch {
    /* Invalid or missing provider link. */
  }
}
export function descriptionText(text: string) {
  return text
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<\/?(?:p|summary|li|h[1-6]|br|details)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n\s*\n/g, "\n")
    .trim()
}

// Reduce formatting noise without rendering third-party HTML or images.
export function reviewText(text: string) {
  return text
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/g, "$1")
    .trim()
}
