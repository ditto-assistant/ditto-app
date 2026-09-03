import type { PromptContextMention } from "@/api/LLM"

const tokenSlug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)

export const appMentionToken = (slug: string) => `@app:${tokenSlug(slug)}`

export const mcpServerMentionToken = (name: string, id: string) => {
  const namePart = tokenSlug(name) || "server"
  const idPart = tokenSlug(id).replace(/[._-]/g, "").slice(0, 8) || "connected"
  return `@mcp:${namePart}-${idPart}`
}

export const activeContextMentions = (
  message: string,
  mentions: readonly PromptContextMention[]
): PromptContextMention[] => {
  const seen = new Set<string>()
  return mentions.filter((mention) => {
    const key = `${mention.type}\0${mention.id}`
    if (!message.includes(mention.token) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
