import { app, BrowserWindow, dialog, ipcMain, shell } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createLocalChatConsent } from "./localChatConsent"

// Local capabilities from ditto-desktop (memory index, Ditto Code/Pi, browser
// panel, terminal, engine maintenance and sign-in, OmniSynth). Kept in its own
// module so main.ts only registers it.
const desktopMainDir = dirname(fileURLToPath(import.meta.url))
const nativeRequire = createRequire(import.meta.url)

// Renderer-callable verbs. Anything that names a filesystem path goes through a
// native chooser here instead, so the renderer can never pick a path itself.
const RENDERER_METHODS = new Set([
  "memory.status",
  "memory.scan",
  "memory.remove-coding-chats",
  "memory.search",
  "memory.remove-root",
  "pi.status",
  "pi.run",
  "pi.cancel",
  "engines.status",
  "engines.update",
  "terminal.open",
  "terminal.write",
  "terminal.resize",
  "terminal.close",
  "browser.status",
  "browser.show",
  "browser.hide",
  "browser.navigate",
  "browser.back",
  "browser.forward",
  "browser.reload",
  "omnisynth.status",
  "omnisynth.set-access",
  "omnisynth.launch",
  "omnisynth.set-chat-access",
  "omnisynth.link",
  "omnisynth.unlink",
  "obsidian.status",
  "obsidian.set-enabled",
  "obsidian.install-cli",
  "obsidian.remove-vault",
  "obsidian.link",
  "obsidian.unlink",
  "localHarness.status",
  "localHarness.set-enabled",
  "localHarness.search",
  "localHarness.run",
  "localHarness.link",
  "localHarness.unlink",
  "localChat.env",
  "localChat.history",
  "localChat.past",
  "localChat.send",
  "localChat.cancel",
  "localChat.save-memory",
  "localModels.status",
  "localModels.check-updates",
  "localModels.set-catalog-url",
  "localModels.download",
  "localModels.cancel-download",
  "localModels.activate",
  "localModels.rollback",
  "localModels.delete",
  "localModels.runtime-status",
  "localModels.runtime-start",
  "localModels.runtime-stop",
  "sovereignLocal.answer",
  "sovereignLocal.cancel",
  "sovereignLocal.retrieval-status",
  "sovereignLocal.rank-passages",
  "sovereignLocal.pack-context",
  "t3.status",
  "t3.threads",
  "t3.start",
  "t3.send",
  "t3.show",
])

// Video Studio (`video-studio` capability): Mac-local opt-in, off by default,
// plus the repo checkouts cloud agents may record from. The service itself
// lives in the main process next to the computer relay that carries video_*
// tool calls (desktop/runtime/src/video-service.cjs).
const VIDEO_STUDIO_METHODS = new Set([
  "videoStudio.status",
  "videoStudio.set-enabled",
  "videoStudio.choose-repo",
  "videoStudio.remove-repo",
  "videoStudio.projects",
  "videoStudio.read-cut",
  "videoStudio.qa",
  "videoStudio.deliver",
])

// The local video agent (desktop/runtime/src/video-agent.cjs): runs an
// approved storyboard's tool loop on a local OpenAI-compatible model through
// the same VideoService session the relay uses.
const VIDEO_AGENT_METHODS = new Set([
  "videoStudio.agent-status",
  "videoStudio.set-agent-settings",
  "videoStudio.run-local",
  "videoStudio.cancel-local",
])

// Video tool error codes the Studio view explains in its own words.
const videoErrorCode = (value: unknown): string =>
  typeof value === "string" && /^(video|local)_[a-z_]{1,64}$/.test(value)
    ? value
    : "local-operation-failed"

export interface VideoServiceLike {
  readonly enabled: boolean
  status(): unknown
  details?(): Promise<unknown>
  setEnabled(enabled: boolean): unknown
  addRepo(dir: string): Promise<unknown>
  removeRepo(key: string): unknown
  projects?(): Promise<unknown>
  readCut?(repo: string, slug: string): Promise<unknown>
  call?(
    name: string,
    args: Record<string, unknown>
  ): Promise<{
    isError?: boolean
    structuredContent?: Record<string, unknown>
  }>
  cancelAll(reason?: string): void
  close(): Promise<void>
}

export interface VideoAgentLike {
  status(): unknown
  setSettings(patch: Record<string, unknown>): unknown
  start(storyboard: unknown): unknown
  cancel(episodeId: string, reason?: string): boolean
  cancelAll(reason?: string): void
}

interface CapabilityRuntime {
  call(method: string, uid: unknown, ...args: unknown[]): Promise<unknown>
  close(): Promise<void>
}

interface Registration {
  /** Features an update must fix first (featurePause.ts). */
  pausedFeatures?: () => readonly string[]
  /** The no-sign-in gamma engine's signer (gammaWallet.ts). */
  gamma?: {
    chatTarget(): Promise<{ baseUrl: string; model: string }>
    signedFetch(
      url: string,
      init?: {
        method?: string
        body?: string | Uint8Array | null
        headers?: Record<string, string>
        signal?: AbortSignal
      }
    ): Promise<Response>
  }
  trustedSender(event: IpcMainInvokeEvent): boolean
  isAppContents(contents: WebContents): boolean
  logError(message: string, error?: unknown): void
  busy?: () => boolean
  getVideoService?: () => VideoServiceLike
  getVideoAgent?: () => VideoAgentLike
  getMacRunnerStatus?: () => Promise<unknown>
  getChannelRuntime?: () => unknown
  approveChannelAction?: (
    details: {
      action: string
      service: string
      accountId: string
      accountLabel?: string
      channelId: string
      guildId?: string
      replyToId?: string
      content: string
    },
    signal?: AbortSignal
  ) => Promise<"accept" | "decline">
}

function runtimePath(file: string): string {
  return app.isPackaged
    ? join(app.getAppPath(), "desktop/runtime", file)
    : resolve(desktopMainDir, "../../desktop/runtime", file)
}

function appWindow(isAppContents: Registration["isAppContents"]) {
  return BrowserWindow.getAllWindows().find(
    (window) => !window.isDestroyed() && isAppContents(window.webContents)
  )
}

export function registerDesktopCapabilities(options: Registration): void {
  let runtime: CapabilityRuntime | undefined
  let quitting = false
  let drained = false
  const emit = (event: unknown) => {
    for (const window of BrowserWindow.getAllWindows())
      if (options.isAppContents(window.webContents))
        window.webContents.send("desktop:capability-event", event)
  }
  const getRuntime = () => {
    if (!runtime) {
      const { CapabilityRuntime } = nativeRequire(
        runtimePath("capability-host.cjs")
      )
      const { DesktopBrowser } = nativeRequire(runtimePath("src/browser.cjs"))
      runtime = new CapabilityRuntime({
        home: join(app.getPath("userData"), "local-capabilities"),
        modelsRoot: join(app.getPath("userData"), "local-models"),
        piScript: app.isPackaged
          ? join(
              app.getAppPath(),
              "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
            )
          : resolve(
              desktopMainDir,
              "../../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
            ),
        harnessBinding: app.isPackaged
          ? join(
              process.resourcesPath,
              "channel-sidecars",
              "ditto-harness.node"
            )
          : resolve(
              desktopMainDir,
              "../../desktop/runtime/native/bin/ditto-harness.node"
            ),
        codemodeSidecar: app.isPackaged
          ? join(
              process.resourcesPath,
              "channel-sidecars",
              process.platform === "win32"
                ? "ditto-codemode-sidecar.exe"
                : "ditto-codemode-sidecar"
            )
          : resolve(
              desktopMainDir,
              "../../desktop/runtime/native/bin",
              process.platform === "win32"
                ? "ditto-codemode-sidecar.exe"
                : "ditto-codemode-sidecar"
            ),
        emit,
        gammaTransport: options.gamma ?? null,
        cloudPaused: () =>
          options.pausedFeatures?.().includes("local-chat-cloud-engines") ??
          false,
        externalBusy: options.busy,
        getChannelRuntime: options.getChannelRuntime,
        approveChannelAction: options.approveChannelAction,
        createBrowser: (partition: string, onState: (s: unknown) => void) => {
          const window = appWindow(options.isAppContents)
          return window ? new DesktopBrowser(window, onState, partition) : null
        },
      }) as CapabilityRuntime
    }
    return runtime!
  }
  const choose = async (title: string) => {
    const window = appWindow(options.isAppContents)
    const dialogOptions = {
      title,
      properties: ["openDirectory" as const],
    }
    const selection = window
      ? await dialog.showOpenDialog(window, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)
    return selection.canceled ? null : (selection.filePaths[0] ?? null)
  }

  const consent = createLocalChatConsent(async (question) => {
    const window = appWindow(options.isAppContents)
    if (!window) return false
    const { response } = await dialog.showMessageBox(window, {
      type: "question",
      title: question.title,
      message: question.message,
      detail: question.detail,
      buttons: ["Don’t Allow", question.confirm],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    return response === 1
  })

  ipcMain.handle(
    "desktop:capabilities",
    async (event, method: unknown, uid: unknown, ...args: unknown[]) => {
      if (
        quitting ||
        !options.trustedSender(event) ||
        typeof method !== "string"
      )
        return { ok: false, code: "unauthorized" }
      try {
        if (method === "macRunner.status") {
          if (!options.getMacRunnerStatus)
            return { ok: false, code: "invalid-operation" }
          return { ok: true, value: await options.getMacRunnerStatus() }
        }
        if (VIDEO_AGENT_METHODS.has(method)) {
          const agent = options.getVideoAgent?.()
          if (!agent) return { ok: false, code: "invalid-operation" }
          try {
            switch (method) {
              case "videoStudio.agent-status":
                return { ok: true, value: agent.status() }
              case "videoStudio.set-agent-settings":
                if (!args[0] || typeof args[0] !== "object")
                  return { ok: false, code: "invalid-operation" }
                return {
                  ok: true,
                  value: agent.setSettings(args[0] as Record<string, unknown>),
                }
              case "videoStudio.run-local":
                return { ok: true, value: agent.start(args[0]) }
              case "videoStudio.cancel-local":
                if (typeof args[0] !== "string")
                  return { ok: false, code: "invalid-operation" }
                return { ok: true, value: agent.cancel(args[0], "user") }
            }
          } catch (error) {
            // Storyboard, settings and busy refusals keep their code.
            const code = (error as { code?: unknown } | null)?.code
            if (typeof code === "string" && code.startsWith("video_"))
              return { ok: false, code: videoErrorCode(code) }
            throw error
          }
        }
        if (VIDEO_STUDIO_METHODS.has(method)) {
          const video = options.getVideoService?.()
          if (!video) return { ok: false, code: "invalid-operation" }
          switch (method) {
            case "videoStudio.status":
              return {
                ok: true,
                value: video.details ? await video.details() : video.status(),
              }
            case "videoStudio.set-enabled":
              return { ok: true, value: video.setEnabled(args[0] === true) }
            case "videoStudio.choose-repo": {
              const folder = await choose("Choose a repository checkout")
              if (!folder) return { ok: true, value: null }
              try {
                return { ok: true, value: await video.addRepo(folder) }
              } catch (error) {
                // Known refusals keep their code so Settings can say what to
                // fix; the message stays in the main process.
                const code = (error as { code?: unknown } | null)?.code
                if (
                  code === "video-repo-not-checkout" ||
                  code === "video-repo-no-origin"
                )
                  return { ok: false, code }
                throw error
              }
            }
            case "videoStudio.remove-repo":
              if (typeof args[0] !== "string")
                return { ok: false, code: "invalid-operation" }
              return { ok: true, value: video.removeRepo(args[0]) }
            case "videoStudio.projects":
              if (!video.projects)
                return { ok: false, code: "invalid-operation" }
              return { ok: true, value: await video.projects() }
            case "videoStudio.read-cut":
              if (
                !video.readCut ||
                typeof args[0] !== "string" ||
                typeof args[1] !== "string"
              )
                return { ok: false, code: "invalid-operation" }
              try {
                return {
                  ok: true,
                  value: await video.readCut(args[0], args[1]),
                }
              } catch (error) {
                const code = (error as { code?: unknown } | null)?.code
                if (typeof code === "string" && code.startsWith("video_"))
                  return { ok: false, code: videoErrorCode(code) }
                throw error
              }
            case "videoStudio.qa":
            case "videoStudio.deliver": {
              // The same tool calls agents make, so local STOP, the on/off
              // switch and the action log apply to the Studio view too.
              if (
                !video.call ||
                typeof args[0] !== "string" ||
                typeof args[1] !== "string"
              )
                return { ok: false, code: "invalid-operation" }
              const input: Record<string, unknown> = {
                repo: args[0],
                slug: args[1],
              }
              if (method === "videoStudio.deliver") {
                if (typeof args[2] !== "string")
                  return { ok: false, code: "invalid-operation" }
                input.title = args[2]
              }
              const result = await video.call(
                method === "videoStudio.qa" ? "video_cut_qa" : "video_deliver",
                input
              )
              const structured = result.structuredContent ?? {}
              if (result.isError)
                return { ok: false, code: videoErrorCode(structured.code) }
              return { ok: true, value: structured }
            }
          }
        }
        const local = getRuntime()
        switch (method) {
          case "memory.choose-root": {
            const folder = await choose("Choose a folder to index")
            return {
              ok: true,
              value: folder
                ? await local.call("memory.add-root", uid, folder)
                : null,
            }
          }
          case "memory.add-coding-chats":
            return {
              ok: true,
              value: await consent.addCodingChats((name, ...rest) =>
                local.call(name, uid, ...rest)
              ),
            }
          case "localChat.set-excerpts": {
            const { excerptEngineLabel } = nativeRequire(
              runtimePath("src/local-env.cjs")
            )
            return {
              ok: true,
              value: await consent.setExcerpts(
                (name, ...rest) => local.call(name, uid, ...rest),
                args[0],
                excerptEngineLabel
              ),
            }
          }
          case "localChat.env":
            return {
              ok: true,
              value: {
                ...((await local.call(method, uid, ...args)) as object),
                pausedFeatures: options.pausedFeatures?.() ?? [],
              },
            }
          case "memory.export": {
            const result = (await local.call("memory.export", uid)) as {
              folder: string
            }
            await shell.openPath(result.folder)
            return { ok: true, value: result }
          }
          case "pi.choose-workspace": {
            const folder = await choose("Choose a project folder")
            return {
              ok: true,
              value: folder
                ? await local.call("pi.set-workspace", uid, folder)
                : null,
            }
          }
          case "obsidian.choose-vault": {
            const folder = await choose("Choose an Obsidian vault folder")
            return {
              ok: true,
              value: folder
                ? await local.call("obsidian.add-vault", uid, folder)
                : null,
            }
          }
          case "pi.default-workspace":
            return {
              ok: true,
              value: await local.call("pi.set-workspace", uid, null),
            }
          case "pi.login":
          case "engines.login": {
            // The engine's own sign-in runs in Terminal; Ditto never handles
            // the provider credential.
            const { command } = (await local.call(method, uid, ...args)) as {
              command: string
            }
            const failure = await shell.openPath(command)
            if (failure) throw new Error(failure)
            return { ok: true, value: true }
          }
        }
        if (!RENDERER_METHODS.has(method))
          return { ok: false, code: "invalid-operation" }
        return { ok: true, value: await local.call(method, uid, ...args) }
      } catch (error) {
        const errCode = (error as { code?: unknown } | null)?.code
        if (errCode === "feature-paused")
          return { ok: false, code: "feature-paused" }
        if (
          typeof errCode === "string" &&
          /^sovereign_local_[a-z_]{1,64}$/.test(errCode)
        )
          return { ok: false, code: errCode }
        options.logError("Local capability operation failed", error)
        // Detail stays in the desktop log; the renderer shows its own copy.
        return { ok: false, code: "local-operation-failed" }
      }
    }
  )

  app.on("before-quit", (event) => {
    if (!runtime || drained) return
    event.preventDefault()
    quitting = true
    const closing = runtime
    runtime = undefined
    void closing.close().finally(() => {
      drained = true
      app.quit()
    })
  })
}
