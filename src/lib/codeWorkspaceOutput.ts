const normalizeOutputFileLine = (line: string): string =>
  line
    .trim()
    .replace(/^[-*]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/^`(.+)`$/, "$1")
    .replace(/^\.\//, "")
    .trim()

const fileManifestHeadingPattern =
  /^(files|files edited|edited files|changed files|modified files|touched files):\s*\.{0,}$/i

const isStrongFileManifestLine = (
  line: string,
  knownFilePaths: ReadonlySet<string>
): boolean =>
  knownFilePaths.has(line) ||
  line.includes("/") ||
  line.includes("\\") ||
  line.startsWith(".") ||
  /\.[A-Za-z0-9][A-Za-z0-9_-]{0,12}$/.test(line)

const isWeakFileManifestLine = (line: string): boolean =>
  /^[A-Za-z0-9@+_.-]+$/.test(line)

export const cleanAgentOutputForReview = (
  output: string | undefined | null,
  filePaths: readonly string[]
): string => {
  const trimmedOutput = output?.trimEnd() ?? ""
  if (!trimmedOutput) return trimmedOutput

  const normalizedFilePaths = new Set(
    filePaths.map((path) => path.replace(/^\.\//, ""))
  )
  const lines = trimmedOutput.split(/\r?\n/)
  let filesHeaderIndex = -1

  for (let i = lines.length - 1; i >= 0; i--) {
    if (fileManifestHeadingPattern.test(lines[i].trim())) {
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

  const strongManifestLines = manifestLines.filter((line) =>
    isStrongFileManifestLine(line, normalizedFilePaths)
  )
  const allManifestLinesLookLikeFiles = manifestLines.every(
    (line) =>
      isStrongFileManifestLine(line, normalizedFilePaths) ||
      isWeakFileManifestLine(line)
  )

  if (!allManifestLinesLookLikeFiles || strongManifestLines.length === 0) {
    return trimmedOutput
  }

  return lines.slice(0, filesHeaderIndex).join("\n").trimEnd()
}
