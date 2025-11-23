import { getDeviceID } from "./deviceId"
import { getPlatformString } from "./platform"
import packageJson from "../../package.json"

export async function fetchWithDittoHeaders(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const deviceId = getDeviceID()
  const headers = new Headers(options.headers)

  headers.set("X-Device-ID", deviceId)
  headers.set("X-App-Version", packageJson.version)
  headers.set("X-Platform", getPlatformString())

  return fetch(url, {
    ...options,
    headers,
  })
}
