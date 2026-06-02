export const DEFAULT_DESKTOP_DEV_URL = "http://localhost:3000"

interface DesktopDevEnvironment {
  [key: string]: string | undefined
  DITTO_DESKTOP_DEV_ARGS?: string
  DITTO_DESKTOP_START_VITE?: string
  DITTO_DESKTOP_URL?: string
}

export interface DesktopDevConfig {
  desktopURL: string
  electronViteArgs: string[]
  shouldManageVite: boolean
}

export function parseDesktopDevArgs(value: string | undefined): string[] {
  return (value ?? "").split(/\s+/).filter(Boolean)
}

export function resolveDesktopDevConfig(
  env: DesktopDevEnvironment
): DesktopDevConfig {
  const desktopURL = env.DITTO_DESKTOP_URL ?? DEFAULT_DESKTOP_DEV_URL

  return {
    desktopURL,
    electronViteArgs: parseDesktopDevArgs(env.DITTO_DESKTOP_DEV_ARGS),
    shouldManageVite:
      env.DITTO_DESKTOP_START_VITE !== "false" &&
      desktopURL === DEFAULT_DESKTOP_DEV_URL,
  }
}

export function getManagedViteArgs(desktopURL: string): string[] {
  const url = new URL(desktopURL)
  return ["--host", "127.0.0.1", "--port", url.port || "3000"]
}

export function isDesktopDevURLAvailableStatus({
  ok,
  status,
}: {
  ok: boolean
  status: number
}): boolean {
  return ok || status < 500
}
