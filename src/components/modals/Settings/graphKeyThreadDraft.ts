import type { GraphKeyThread } from "@/api/appStore"

export interface GraphKeyThreadDraft {
  scope: string
  read: string[]
  write: string[]
}

export const parseThreadNames = (raw: string): string[] =>
  Array.from(
    new Set(
      raw
        .split(/[\s,]+/)
        .map((name) => name.trim())
        .filter(Boolean)
    )
  )

export const savedThreadDraft = (
  scope: string,
  rows: GraphKeyThread[]
): GraphKeyThreadDraft => ({
  scope,
  read: rows
    .filter((row) => row.canRead)
    .map((row) => row.label || row.threadId),
  write: rows
    .filter((row) => row.canWrite)
    .map((row) => row.label || row.threadId),
})

const sameNames = (left: readonly string[], right: readonly string[]) =>
  JSON.stringify([...new Set(left)].sort()) ===
  JSON.stringify([...new Set(right)].sort())

export const hasThreadGrantChanges = (
  saved: GraphKeyThreadDraft | undefined,
  readText: string,
  writeText: string
): boolean =>
  !!saved &&
  (!sameNames(saved.read, parseThreadNames(readText)) ||
    !sameNames(saved.write, parseThreadNames(writeText)))

export const threadGrantUpdate = (
  saved: GraphKeyThreadDraft,
  readText: string,
  writeText: string
): { read: string[]; write: string[] } => {
  const read = parseThreadNames(readText)
  const write = parseThreadNames(writeText)
  return {
    read: read.length ? read : saved.read,
    write: write.length ? write : saved.write,
  }
}
