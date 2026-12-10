/**
 * Electron main-process driver for local Instagram posts.
 *
 * Opens instagram.com in the Ditto Chrome profile and evaluates the page
 * script from `instagramSession.ts`. Chrome keeps the cookies. This process
 * never calls Cookie or Network.getCookies CDP methods and never persists
 * session material. Scheduled posts that Instagram will not hold are stored
 * locally as caption + file paths and published later from the same profile.
 */
import { app, dialog, ipcMain } from "electron"
import type { BrowserWindow, IpcMainInvokeEvent } from "electron"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  buildInstagramExpression,
  classifyImage,
  emptyScheduleFile,
  INSTAGRAM_HOME_URL,
  INSTAGRAM_MAX_IMAGE_BYTES,
  INSTAGRAM_MAX_IMAGES,
  INSTAGRAM_MIN_IMAGES,
  type InstagramPageResult,
  type InstagramPublishPayload,
  type InstagramScheduleFile,
  type InstagramScheduleJob,
  publicScheduleView,
  sanitizeInstagramResult,
  upsertScheduleJob,
  validateCaption,
  validateScheduleAt,
} from "./instagramSession"

export const INSTAGRAM_LOCAL_CHANNEL = "desktop:instagram-local"
const SCHEDULE_FILENAME = "instagram-local-schedule.json"
const COOKIE_CDP_METHODS = new Set([
  "Network.getCookies",
  "Network.getAllCookies",
  "Storage.getCookies",
  "Network.setCookie",
  "Network.setCookies",
  "Network.deleteCookies",
])

export interface InstagramBrowser {
  isRunning(): boolean
  getProfileDir(): string
  ensureRunning(options?: { initialUrl?: string }): Promise<unknown>
  sendCdp(
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string }
  ): Promise<unknown>
}

export interface InstagramExecuteRequest {
  readonly proposalId?: string
  readonly caption?: string
  readonly imagePaths?: readonly string[]
  readonly scheduleAt?: string
}

export interface InstagramLocalControllerOptions {
  readonly runtime: InstagramBrowser
  readonly userDataDir: string
  readonly allowedRoots: readonly string[]
  readonly now?: () => number
  readonly confirm?: (summary: {
    caption: string
    imageCount: number
    scheduleAt?: string
  }) => Promise<boolean>
  readonly logError?: (message: string) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function insideRoot(filePath: string, root: string): boolean {
  const relative = path.relative(root, filePath)
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  )
}

export class InstagramLocalController {
  private readonly runtime: InstagramBrowser
  private readonly userDataDir: string
  private readonly allowedRoots: readonly string[]
  private readonly now: () => number
  private readonly confirm: InstagramLocalControllerOptions["confirm"]
  private readonly logError: (message: string) => void
  private timer: ReturnType<typeof setInterval> | null = null
  private stopped = false
  private publishing = false

  constructor(options: InstagramLocalControllerOptions) {
    this.runtime = options.runtime
    this.userDataDir = options.userDataDir
    this.allowedRoots = options.allowedRoots
    this.now = options.now ?? (() => Date.now())
    this.confirm = options.confirm
    this.logError = options.logError ?? (() => {})
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      void this.publishDueJobs()
    }, 20_000)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  cancelAll(): void {
    const file = this.readSchedule()
    this.writeSchedule({
      jobs: file.jobs.map((job) =>
        job.status === "pending" ? { ...job, status: "cancelled" } : job
      ),
    })
  }

  async status() {
    const jobs = this.readSchedule().jobs
    let signedIn = false
    let username: string | undefined
    if (this.runtime.isRunning()) {
      try {
        const listed = await this.guardedCdp("Target.getTargets")
        const infos =
          isRecord(listed) && Array.isArray(listed.targetInfos)
            ? listed.targetInfos
            : []
        const hasInstagram = infos.some((info) => {
          if (!isRecord(info) || info.type !== "page") return false
          const url = typeof info.url === "string" ? info.url : ""
          return (
            url.startsWith(INSTAGRAM_HOME_URL) ||
            url.startsWith("https://instagram.com/")
          )
        })
        if (hasInstagram) {
          const session = await this.evaluate("status", {})
          signedIn = session.signedIn === true
          username = session.username
        }
      } catch {
        signedIn = false
      }
    }
    return {
      supported: true,
      profileScope: "ditto-browser-profile" as const,
      browserRunning: this.runtime.isRunning(),
      signedIn,
      ...(username ? { username } : {}),
      scheduledCount: jobs.filter((job) => job.status === "pending").length,
      jobs: jobs.map(publicScheduleView),
    }
  }

  async openSignIn(): Promise<InstagramPageResult> {
    this.assertActive()
    await this.runtime.ensureRunning({ initialUrl: INSTAGRAM_HOME_URL })
    return this.evaluate("status", {})
  }

  async execute(request: InstagramExecuteRequest): Promise<{
    receipt: InstagramPageResult
    schedule?: ReturnType<typeof publicScheduleView>
  }> {
    this.assertActive()
    const caption = validateCaption(request.caption ?? "")
    const paths = this.resolveImages(request.imagePaths ?? [])
    const scheduleUnix = validateScheduleAt(request.scheduleAt, this.now())
    const proposalId = (request.proposalId ?? "").trim() || randomUUID()
    if (this.confirm) {
      const approved = await this.confirm({
        caption,
        imageCount: paths.length,
        ...(request.scheduleAt ? { scheduleAt: request.scheduleAt } : {}),
      })
      if (!approved) {
        return { receipt: { ok: false, code: "cancelled" } }
      }
    }
    if (!scheduleUnix) {
      const receipt = await this.publishPaths(caption, paths)
      return { receipt }
    }
    const native = await this.publishPaths(caption, paths, scheduleUnix)
    if (native.ok && native.scheduled) {
      const job = this.saveJob({
        id: randomUUID(),
        proposalId,
        caption,
        imagePaths: paths,
        publishAt: new Date(scheduleUnix * 1000).toISOString(),
        status: "scheduled_on_instagram",
        ...(native.mediaId ? { mediaId: native.mediaId } : {}),
        ...(native.permalink ? { permalink: native.permalink } : {}),
      })
      return { receipt: native, schedule: publicScheduleView(job) }
    }
    if (native.code === "schedule_unavailable") {
      const job = this.saveJob({
        id: randomUUID(),
        proposalId,
        caption,
        imagePaths: paths,
        publishAt: new Date(scheduleUnix * 1000).toISOString(),
        status: "pending",
        ...(native.uploadIds?.length ? { uploadIds: native.uploadIds } : {}),
      })
      return {
        receipt: { ok: true, code: "queued_locally", scheduled: true },
        schedule: publicScheduleView(job),
      }
    }
    return { receipt: native }
  }

  async publishDueJobs(): Promise<void> {
    if (this.stopped || this.publishing) return
    const due = this.readSchedule().jobs.filter(
      (job) =>
        job.status === "pending" && Date.parse(job.publishAt) <= this.now()
    )
    for (const job of due) {
      this.publishing = true
      try {
        let receipt = job.uploadIds?.length
          ? await this.publishPaths(job.caption, [], undefined, job.uploadIds)
          : await this.publishPaths(job.caption, [...job.imagePaths])
        if (
          job.uploadIds?.length &&
          !receipt.ok &&
          receipt.code === "configure_failed"
        ) {
          receipt = await this.publishPaths(job.caption, [...job.imagePaths])
        }
        this.saveJob({
          ...job,
          status: receipt.ok ? "posted" : "failed",
          ...(receipt.mediaId ? { mediaId: receipt.mediaId } : {}),
          ...(receipt.permalink ? { permalink: receipt.permalink } : {}),
          ...(receipt.ok ? {} : { errorCode: receipt.code }),
        })
      } catch (error) {
        const code = error instanceof Error ? error.message : "failed"
        this.logError(`instagram local schedule failed: ${code}`)
        this.saveJob({ ...job, status: "failed", errorCode: code })
      } finally {
        this.publishing = false
      }
    }
  }

  private assertActive(): void {
    if (this.stopped) throw new Error("stopped")
  }

  private resolveImages(rawPaths: readonly string[]): string[] {
    if (
      rawPaths.length < INSTAGRAM_MIN_IMAGES ||
      rawPaths.length > INSTAGRAM_MAX_IMAGES
    ) {
      throw new Error("invalid_media")
    }
    const roots = this.allowedRoots
      .map((root) => {
        try {
          return fs.realpathSync(root)
        } catch {
          return ""
        }
      })
      .filter(Boolean)
    return rawPaths.map((raw) => {
      if (typeof raw !== "string" || raw.includes("\0"))
        throw new Error("invalid_media")
      const resolved = fs.realpathSync(raw)
      if (!roots.some((root) => insideRoot(resolved, root))) {
        throw new Error("path_not_allowed")
      }
      const stat = fs.statSync(resolved)
      if (
        !stat.isFile() ||
        stat.size <= 0 ||
        stat.size > INSTAGRAM_MAX_IMAGE_BYTES
      ) {
        throw new Error("invalid_media")
      }
      return resolved
    })
  }

  private async publishPaths(
    caption: string,
    imagePaths: readonly string[],
    scheduledPublishTime?: number,
    reuseUploadIds?: readonly string[]
  ): Promise<InstagramPageResult> {
    if (reuseUploadIds && reuseUploadIds.length > 0) {
      return this.evaluate("publish", {
        caption,
        images: [],
        reuseUploadIds,
      })
    }
    const images: InstagramPublishPayload["images"] = imagePaths.map(
      (imagePath) => {
        const bytes = fs.readFileSync(imagePath)
        const mimeType = classifyImage(bytes)
        if (!mimeType) throw new Error("invalid_media")
        return {
          name: path.basename(imagePath).slice(0, 120),
          mimeType,
          base64: bytes.toString("base64"),
        }
      }
    )
    const payload: InstagramPublishPayload = {
      caption,
      images,
      ...(scheduledPublishTime ? { scheduledPublishTime } : {}),
    }
    return this.evaluate("publish", payload)
  }

  private async evaluate(
    op: "status" | "publish",
    payload: InstagramPublishPayload | Record<string, never>
  ): Promise<InstagramPageResult> {
    if (!this.runtime.isRunning()) {
      await this.runtime.ensureRunning({ initialUrl: INSTAGRAM_HOME_URL })
    }
    const expression = buildInstagramExpression(op, payload)
    const listed = await this.guardedCdp("Target.getTargets")
    const infos =
      isRecord(listed) && Array.isArray(listed.targetInfos)
        ? listed.targetInfos
        : []
    let targetId = ""
    for (const info of infos) {
      if (!isRecord(info) || info.type !== "page") continue
      const url = typeof info.url === "string" ? info.url : ""
      if (
        url.startsWith(INSTAGRAM_HOME_URL) ||
        url.startsWith("https://instagram.com/")
      ) {
        targetId = typeof info.targetId === "string" ? info.targetId : ""
        break
      }
    }
    if (!targetId) {
      const created = await this.guardedCdp("Target.createTarget", {
        url: INSTAGRAM_HOME_URL,
      })
      targetId =
        isRecord(created) && typeof created.targetId === "string"
          ? created.targetId
          : ""
    }
    if (!targetId) return { ok: false, code: "browser_unavailable" }
    const attached = await this.guardedCdp("Target.attachToTarget", {
      targetId,
      flatten: true,
    })
    const sessionId =
      isRecord(attached) && typeof attached.sessionId === "string"
        ? attached.sessionId
        : ""
    try {
      const evaluated = await this.guardedCdp(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId ? { sessionId } : undefined
      )
      if (!isRecord(evaluated) || !isRecord(evaluated.result)) {
        return { ok: false, code: "page_error" }
      }
      if (evaluated.exceptionDetails) return { ok: false, code: "page_error" }
      return sanitizeInstagramResult(evaluated.result.value)
    } finally {
      if (sessionId) {
        await this.guardedCdp("Target.detachFromTarget", { sessionId }).catch(
          () => undefined
        )
      }
    }
  }

  private async guardedCdp(
    method: string,
    params?: Record<string, unknown>,
    opts?: { sessionId?: string }
  ): Promise<unknown> {
    if (COOKIE_CDP_METHODS.has(method)) {
      throw new Error("cookie_access_forbidden")
    }
    return this.runtime.sendCdp(method, params, opts)
  }

  private schedulePath(): string {
    return path.join(this.userDataDir, SCHEDULE_FILENAME)
  }

  private readSchedule(): InstagramScheduleFile {
    try {
      const raw = fs.readFileSync(this.schedulePath(), "utf8")
      const parsed = JSON.parse(raw) as InstagramScheduleFile
      if (!parsed || !Array.isArray(parsed.jobs)) return emptyScheduleFile()
      return parsed
    } catch {
      return emptyScheduleFile()
    }
  }

  private writeSchedule(file: InstagramScheduleFile): void {
    fs.mkdirSync(this.userDataDir, { recursive: true, mode: 0o700 })
    const target = this.schedulePath()
    const tmp = `${target}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(file), { mode: 0o600 })
    fs.renameSync(tmp, target)
  }

  private saveJob(job: InstagramScheduleJob): InstagramScheduleJob {
    this.writeSchedule(upsertScheduleJob(this.readSchedule(), job))
    return job
  }
}

function errorCode(error: unknown): string {
  if (error instanceof Error) {
    const known = new Set([
      "caption_too_long",
      "invalid_schedule",
      "schedule_too_soon",
      "schedule_too_far",
      "invalid_media",
      "path_not_allowed",
      "stopped",
      "cookie_access_forbidden",
    ])
    if (known.has(error.message)) return error.message
  }
  return "failed"
}

export function registerInstagramLocalService(options: {
  runtime: InstagramBrowser
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  logError: (message: string, error?: unknown) => void
  getParentWindow: () => BrowserWindow | null
}): InstagramLocalController {
  const roots = (["pictures", "downloads", "desktop", "userData"] as const)
    .flatMap((name) => {
      try {
        return [app.getPath(name)]
      } catch {
        return []
      }
    })
    .filter((root) => {
      try {
        return fs.existsSync(root)
      } catch {
        return false
      }
    })
  let userDataDir = ""
  try {
    userDataDir = app.getPath("userData")
  } catch {
    userDataDir = app.getPath("temp")
  }
  const controller = new InstagramLocalController({
    runtime: options.runtime,
    userDataDir,
    allowedRoots: roots,
    logError: (message) => options.logError(message),
    confirm: async (summary) => {
      const parent = options.getParentWindow()
      const when = summary.scheduleAt
        ? `\n\nSchedule: ${summary.scheduleAt}`
        : "\n\nThis publishes now."
      const preview = summary.caption.trim().slice(0, 280) || "(no caption)"
      const box = {
        type: "question" as const,
        buttons: ["Cancel", "Publish on Instagram"],
        defaultId: 0,
        cancelId: 0,
        title: "Publish on Instagram",
        message: `Publish ${summary.imageCount} photo${summary.imageCount === 1 ? "" : "s"} from this computer?`,
        detail: `${preview}${when}\n\nInstagram stays signed in inside the Ditto browser profile. Ditto does not copy the session.`,
      }
      const result = parent
        ? await dialog.showMessageBox(parent, box)
        : await dialog.showMessageBox(box)
      return result.response === 1
    },
  })
  controller.start()

  ipcMain.handle(
    INSTAGRAM_LOCAL_CHANNEL,
    async (event: IpcMainInvokeEvent, action: unknown, payload: unknown) => {
      if (!options.trustedSender(event) || options.isQuitting()) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        if (action === "status") {
          return { ok: true, value: await controller.status() }
        }
        if (action === "open-sign-in") {
          return { ok: true, value: await controller.openSignIn() }
        }
        if (action === "disconnect") {
          controller.cancelAll()
          return { ok: true, value: await controller.status() }
        }
        if (action === "execute") {
          if (!isRecord(payload)) return { ok: false, code: "invalid_request" }
          const imagePaths = Array.isArray(payload.imagePaths)
            ? payload.imagePaths.filter(
                (item): item is string => typeof item === "string"
              )
            : []
          const result = await controller.execute({
            proposalId:
              typeof payload.proposalId === "string"
                ? payload.proposalId
                : undefined,
            caption: typeof payload.caption === "string" ? payload.caption : "",
            imagePaths,
            scheduleAt:
              typeof payload.scheduleAt === "string"
                ? payload.scheduleAt
                : undefined,
          })
          return { ok: true, value: result }
        }
        return { ok: false, code: "unknown_action" }
      } catch (error) {
        options.logError("instagram local action failed", error)
        return { ok: false, code: errorCode(error) }
      }
    }
  )
  return controller
}
