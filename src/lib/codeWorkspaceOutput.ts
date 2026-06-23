const normalizeOutputFileLine = (line: string): string =>
  line
    .trim()
    .replace(/^[-*]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/^`(.+)`$/, "$1")
    .replace(/^\.\//, "")
    .trim()

export const cleanAgentOutputForReview = (
  output: string | undefined | null,
  filePaths: readonly string[]
): string => {
  const trimmedOutput = output?.trimEnd() ?? ""
  if (!trimmedOutput || filePaths.length === 0) return trimmedOutput

  const normalizedFilePaths = new Set(
    filePaths.map((path) => path.replace(/^\.\//, ""))
  )
  const lines = trimmedOutput.split(/\r?\n/)
  let filesHeaderIndex = -1

  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^files:\s*\.{0,}$/i.test(lines[i].trim())) {
      filesHeaderIndex = i
      break
    }
  }

  if (filesHeaderIndex === -1) return trimmedOutput

  const manifestLines = lines
    .slice(filesHeaderIndex + 1)
    .map(normalizeOutputFileLine)
    .filter(Boolean)

  if (manifestLines.length === 0) {
    return lines.slice(0, filesHeaderIndex).join("\n").trimEnd()
  }

  const allManifestLinesAreStructuredFiles = manifestLines.every((line) =>
    normalizedFilePaths.has(line)
  )

  if (!allManifestLinesAreStructuredFiles) return trimmedOutput
  return lines.slice(0, filesHeaderIndex).join("\n").trimEnd()
}
