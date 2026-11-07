import { app, ipcMain } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { join, resolve } from "node:path"

// Imports a ditto-desktop install's local data into this profile. Review and
// consent happen in the renderer; the copy runs on the next launch, before any
// local runtime opens a database (see desktop/runtime/legacy-import.cjs).

type LegacyImportPaths = object

interface LegacyImportModule {
  legacyImportPaths(input: {
    source: string | undefined
    userData: string
  }): LegacyImportPaths
  accountKey(uid: string): string
  inspectLegacyImport(paths: LegacyImportPaths, account: string): unknown
  scheduleLegacyImport(
    paths: LegacyImportPaths,
    reviewID: string,
    account: string
  ): unknown
  runPendingLegacyImport(
    paths: LegacyImportPaths
  ): Promise<{ state: string; reason?: string } | undefined>
}

interface LegacyImportOptions {
  load: () => LegacyImportModule
  smokeHooksEnabled: boolean
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  logError: (message: string, error?: unknown) => void
}

// ditto-desktop stored packaged data here (apps/desktop/src/main.cjs).
function legacySource(smokeHooksEnabled: boolean): string | undefined {
  const override = process.env.DITTO_DESKTOP_LEGACY_DATA_DIR
  if (smokeHooksEnabled && override) return resolve(override)
  return app.isPackaged
    ? join(app.getPath("appData"), "hey-ditto-local")
    : undefined
}

export function installLegacyImport(options: LegacyImportOptions): {
  runPending: () => Promise<void>
} {
  const paths = () =>
    options.load().legacyImportPaths({
      source: legacySource(options.smokeHooksEnabled),
      userData: app.getPath("userData"),
    })

  ipcMain.handle(
    "desktop:legacy-import",
    async (event, method: unknown, uid: unknown, reviewID: unknown) => {
      if (options.isQuitting() || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      try {
        const legacy = options.load()
        switch (method) {
          case "inspect":
            if (typeof uid !== "string") break
            return {
              ok: true,
              value: legacy.inspectLegacyImport(
                paths(),
                legacy.accountKey(uid)
              ),
            }
          case "schedule":
            if (typeof uid !== "string" || typeof reviewID !== "string") break
            return {
              ok: true,
              value: legacy.scheduleLegacyImport(
                paths(),
                reviewID,
                legacy.accountKey(uid)
              ),
            }
          case "restart":
            app.relaunch()
            app.quit()
            return { ok: true }
        }
      } catch (error) {
        options.logError("Ditto Desktop import failed", error)
        return { ok: false, code: "local-operation-failed" }
      }
      return { ok: false, code: "invalid-operation" }
    }
  )

  return {
    runPending: async () => {
      try {
        const result = await options.load().runPendingLegacyImport(paths())
        if (result?.state === "failed")
          options.logError("Ditto Desktop import failed", result.reason)
      } catch (error) {
        options.logError("Ditto Desktop import failed", error)
      }
    },
  }
}
