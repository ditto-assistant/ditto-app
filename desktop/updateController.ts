import type { UpdateRelease } from "./updateRelease"

export interface UpdateInfo {
  version: string
  files: Array<{ url: string; sha512: string; size?: number }>
  path?: string
  sha512?: string
}

interface Updater {
  checkForUpdates(): Promise<{
    updateInfo: UpdateInfo
    isUpdateAvailable?: boolean
  } | null>
  downloadUpdate(): Promise<unknown>
}

export type UpdateState =
  | {
      kind:
        | "idle"
        | "checking"
        | "current"
        | "downloading"
        | "ready"
        | "error"
        | "uncertain"
    }
  | { kind: "available"; version: string }

// Keep the release API's version, architecture and exact asset binding across
// the second metadata request. Never download a different file on its say-so.
export function validateUpdateInfo(
  release: UpdateRelease,
  info: UpdateInfo
): void {
  const allowedNames = [
    `Ditto-${release.version}-mac-arm64.zip`,
    `Ditto-${release.version}-win-x64.exe`,
  ]
  const name = allowedNames.find((candidate) =>
    release.zipURL.endsWith(`/${candidate}`)
  )
  const file = info.files?.[0]
  if (
    !name ||
    info.version !== release.version ||
    !Array.isArray(info.files) ||
    info.files.length !== 1 ||
    file?.url !== name ||
    info.path !== name ||
    info.sha512 !== file.sha512 ||
    !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
    !Number.isSafeInteger(file.size) ||
    (file.size ?? 0) <= 0 ||
    !release.zipURL.endsWith(`/${name}`)
  )
    throw new Error("Invalid desktop update metadata")
}

export class UpdateController {
  private current: UpdateState = { kind: "idle" }
  /** The release last offered; kept through download and staging. */
  version?: string
  private updater?: Updater
  constructor(
    private discover: () => Promise<UpdateRelease | null>,
    private createUpdater: (release: UpdateRelease) => Updater,
    private onError: (error: unknown) => void = () => {},
    private onChange: (state: UpdateState) => void = () => {}
  ) {}

  get state(): UpdateState {
    return this.current
  }

  set state(next: UpdateState) {
    this.current = next
    if (next.kind === "available") this.version = next.version
    this.onChange(next)
  }

  async check(): Promise<UpdateState> {
    if (
      ["checking", "downloading", "ready", "uncertain"].includes(
        this.state.kind
      )
    )
      return this.state
    this.state = { kind: "checking" }
    this.updater = undefined
    try {
      const release = await this.discover()
      if (!release) return (this.state = { kind: "current" })
      const updater = this.createUpdater(release)
      const result = await updater.checkForUpdates()
      if (!result || result.isUpdateAvailable === false)
        throw new Error("Update is unavailable")
      validateUpdateInfo(release, result.updateInfo)
      this.updater = updater
      return (this.state = { kind: "available", version: release.version })
    } catch (error) {
      this.onError(error)
      return (this.state = { kind: "error" })
    }
  }

  async download(): Promise<UpdateState> {
    if (this.state.kind !== "available" || !this.updater) return this.state
    const updater = this.updater
    this.state = { kind: "downloading" }
    try {
      await updater.downloadUpdate()
      return (this.state = { kind: "ready" })
    } catch (error) {
      this.updater = undefined
      this.onError(error)
      return (this.state = {
        kind: error instanceof UpdateStagingTimeout ? "uncertain" : "error",
      })
    }
  }
}

// Squirrel may still finish after timing out; don't start a competing update.
export class UpdateStagingTimeout extends Error {}
