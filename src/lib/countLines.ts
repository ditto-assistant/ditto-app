/**
 * How many lines a text file has. A line break at the very end finishes the
 * last line; it doesn't start another one. The backend counts the same way
 * (countTotalLines in pkg/services/agentartifacts).
 */
export const countLines = (content: string | undefined): number => {
  if (!content) return 0
  const breaks = content.split("\n").length - 1
  return content.endsWith("\n") ? breaks : breaks + 1
}
