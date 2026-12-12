// The tab remembers only a pointer. The file, credentials, counts and
// excerpts stay out of chat messages, query caches and browser storage.
type HistoryImportSession = {
  jobID?: string
  cancelled?: boolean
}

const key = (scope: string) => `ditto:history-import:v1:${scope}`

export function readHistoryImport(scope: string): HistoryImportSession | null {
  try {
    const raw = sessionStorage.getItem(key(scope))
    if (!raw) return null
    const value = JSON.parse(raw)
    if (value?.uploading === true) return {}
    if (
      typeof value?.jobID !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(value.jobID)
    )
      return null
    return { jobID: value.jobID, cancelled: value.cancelled === true }
  } catch {
    return null
  }
}

export function hasHistoryImport(scope: string): boolean {
  return readHistoryImport(scope) !== null
}

export function rememberHistoryImport(
  scope: string,
  session: HistoryImportSession | null
): void {
  try {
    if (!session) sessionStorage.removeItem(key(scope))
    else
      sessionStorage.setItem(
        key(scope),
        JSON.stringify(
          session.jobID
            ? { jobID: session.jobID, cancelled: session.cancelled }
            : { uploading: true }
        )
      )
  } catch {
    // Storage unavailable. The open card can still finish the import.
  }
}
