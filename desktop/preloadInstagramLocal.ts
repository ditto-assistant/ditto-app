import { ipcRenderer, webUtils } from "electron"

const CHANNEL = "desktop:instagram-local"

export interface DesktopInstagramReceipt {
  readonly ok: boolean
  readonly code: string
  readonly signedIn?: boolean
  readonly username?: string
  readonly mediaId?: string
  readonly permalink?: string
  readonly scheduled?: boolean
}

export interface DesktopInstagramSchedule {
  readonly id: string
  readonly proposalId: string
  readonly publishAt: string
  readonly status: string
  readonly imageCount: number
  readonly permalink?: string
  readonly errorCode?: string
}

export interface DesktopInstagramStatus {
  readonly supported: boolean
  readonly profileScope: "ditto-browser-profile"
  readonly browserRunning: boolean
  readonly signedIn: boolean
  readonly username?: string
  readonly scheduledCount: number
  readonly jobs: readonly DesktopInstagramSchedule[]
}

export type DesktopInstagramResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

function sanitizeReceipt(raw: unknown): DesktopInstagramReceipt | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (typeof record.code !== "string" || !/^[a-z0-9_]+$/.test(record.code)) {
    return null
  }
  const permalink =
    typeof record.permalink === "string" &&
    /^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]{1,32}\/$/.test(
      record.permalink
    )
      ? record.permalink
      : undefined
  const username =
    typeof record.username === "string"
      ? record.username.replace(/[^A-Za-z0-9._]/g, "").slice(0, 30)
      : undefined
  return {
    ok: record.ok === true,
    code: record.code,
    ...(typeof record.signedIn === "boolean"
      ? { signedIn: record.signedIn }
      : {}),
    ...(username ? { username } : {}),
    ...(typeof record.mediaId === "string" &&
    /^[0-9]{1,24}$/.test(record.mediaId)
      ? { mediaId: record.mediaId }
      : {}),
    ...(permalink ? { permalink } : {}),
    ...(record.scheduled === true ? { scheduled: true } : {}),
  }
}

async function invoke<T>(
  action: string,
  payload: unknown,
  read: (value: unknown) => T | null
): Promise<DesktopInstagramResult<T>> {
  const raw = (await ipcRenderer.invoke(CHANNEL, action, payload)) as {
    ok?: unknown
    value?: unknown
    code?: unknown
  } | null
  if (raw?.ok === true) {
    const value = read(raw.value)
    if (value) return { ok: true, value }
  }
  return {
    ok: false,
    code: typeof raw?.code === "string" ? raw.code : "failed",
  }
}

/**
 * Sanitized preload bridge. Session cookies never cross IPC.
 */
export const instagramLocalPreload = Object.freeze({
  pathForFile(file: File): string {
    try {
      const resolved = webUtils.getPathForFile(file)
      return typeof resolved === "string" ? resolved : ""
    } catch {
      return ""
    }
  },
  status(): Promise<DesktopInstagramResult<DesktopInstagramStatus>> {
    return invoke("status", {}, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return null
      const record = value as Record<string, unknown>
      const jobs = Array.isArray(record.jobs)
        ? record.jobs.flatMap((job) => {
            if (!job || typeof job !== "object") return []
            const row = job as Record<string, unknown>
            if (typeof row.id !== "string" || typeof row.publishAt !== "string")
              return []
            return [
              {
                id: row.id,
                proposalId:
                  typeof row.proposalId === "string" ? row.proposalId : "",
                publishAt: row.publishAt,
                status: typeof row.status === "string" ? row.status : "pending",
                imageCount:
                  typeof row.imageCount === "number" ? row.imageCount : 0,
                ...(typeof row.permalink === "string"
                  ? { permalink: row.permalink }
                  : {}),
                ...(typeof row.errorCode === "string"
                  ? { errorCode: row.errorCode }
                  : {}),
              },
            ]
          })
        : []
      return {
        supported: record.supported === true,
        profileScope: "ditto-browser-profile",
        browserRunning: record.browserRunning === true,
        signedIn: record.signedIn === true,
        ...(typeof record.username === "string" && record.username
          ? {
              username: record.username
                .replace(/[^A-Za-z0-9._]/g, "")
                .slice(0, 30),
            }
          : {}),
        scheduledCount:
          typeof record.scheduledCount === "number" ? record.scheduledCount : 0,
        jobs,
      }
    })
  },
  openSignIn(): Promise<DesktopInstagramResult<DesktopInstagramReceipt>> {
    return invoke("open-sign-in", {}, sanitizeReceipt)
  },
  disconnect(): Promise<DesktopInstagramResult<DesktopInstagramStatus>> {
    return invoke("disconnect", {}, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return null
      const record = value as Record<string, unknown>
      return {
        supported: true,
        profileScope: "ditto-browser-profile" as const,
        browserRunning: record.browserRunning === true,
        signedIn: record.signedIn === true,
        scheduledCount:
          typeof record.scheduledCount === "number" ? record.scheduledCount : 0,
        jobs: [],
      }
    })
  },
  execute(request: {
    proposalId?: string
    caption: string
    imagePaths: readonly string[]
    scheduleAt?: string
  }): Promise<
    DesktopInstagramResult<{
      receipt: DesktopInstagramReceipt
      schedule?: DesktopInstagramSchedule
    }>
  > {
    return invoke("execute", request, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return null
      const record = value as Record<string, unknown>
      const receipt = sanitizeReceipt(record.receipt)
      if (!receipt) return null
      const scheduleRaw = record.schedule
      const schedule =
        scheduleRaw &&
        typeof scheduleRaw === "object" &&
        !Array.isArray(scheduleRaw)
          ? {
              id: String((scheduleRaw as { id?: unknown }).id ?? ""),
              proposalId: String(
                (scheduleRaw as { proposalId?: unknown }).proposalId ?? ""
              ),
              publishAt: String(
                (scheduleRaw as { publishAt?: unknown }).publishAt ?? ""
              ),
              status: String(
                (scheduleRaw as { status?: unknown }).status ?? ""
              ),
              imageCount: Number(
                (scheduleRaw as { imageCount?: unknown }).imageCount ?? 0
              ),
            }
          : undefined
      return schedule?.id ? { receipt, schedule } : { receipt }
    })
  },
})
