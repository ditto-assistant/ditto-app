import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Enumerated identity operations; the main process re-validates every one.
const call = (method: string, ...args: unknown[]) =>
  ipcRenderer.invoke("desktop:identity", method, ...args)

export const identityBridge = {
  setActiveAccount: (uid: string | null) => call("account.set-active", uid),
  status: () => call("account.status"),
  signOut: (uid: string) => call("account.sign-out", uid),
  unlink: () => call("account.unlink"),
  setSessionPersistenceEnabled: (enabled: boolean) =>
    call("session-persistence.set-enabled", enabled),
  startLink: () => call("link.start"),
  pollLink: () => call("link.poll"),
  cancelLink: () => call("link.cancel"),
  openLinkInBrowser: () => call("link.open-browser"),
  devicesStatus: () => call("devices.status"),
  startDevices: () => call("devices.start"),
  stopDevices: () => call("devices.stop"),
  deviceKeyStatus: () => call("devices.key-status"),
  startDeviceEnrollment: () => call("devices.enroll-start"),
  pollDeviceEnrollment: (enrollmentId: string) =>
    call("devices.enroll-status", enrollmentId),
  listDevices: () => call("devices.list"),
  devicePairCode: () => call("devices.pair-code"),
  claimDevice: (code: string) => call("devices.claim", code),
  unpairDevice: (peer: string) => call("devices.unpair", peer),
  requestDevice: (peer: string, method: string, params?: unknown) =>
    call("devices.request", peer, method, params),
  remoteStatus: () => call("remote.status"),
  startRemote: (provider: string, endpoint?: string) =>
    call("remote.start", provider, endpoint),
  stopRemote: () => call("remote.stop"),
  remoteEndpoints: () => call("remote.endpoints"),
  teleportPlan: () => call("teleport.plan"),
  teleportList: () => call("teleport.list"),
  teleportPush: (launchCloud: boolean, endpoint?: string) =>
    call("teleport.push", launchCloud, endpoint),
  tailnetStatus: () => call("tailnet.status"),
  enrollTailnet: (consent: string) => call("tailnet.enroll", consent),
  disenrollTailnet: () => call("tailnet.disenroll"),
  tailnetPairingLink: () => call("tailnet.pairing-link"),
  pairTailnet: (pairingUrl: string) => call("tailnet.pair", pairingUrl),
  unpairTailnet: (peerId: string) => call("tailnet.unpair", peerId),
  revokeTailnet: (peerId: string) => call("tailnet.revoke", peerId),
  reconnectTailnet: (peerId: string) => call("tailnet.reconnect", peerId),
  requestTailnet: (peerId: string, method: string, params?: unknown) =>
    call("tailnet.request", peerId, method, params),
  uploadTailnet: (
    peerId: string,
    bytes: Uint8Array | ArrayBuffer,
    options?: { mimeType?: string; sha256?: string; timeoutMs?: number }
  ) => call("tailnet.upload", peerId, bytes, options),
  onEvent(callback: (event: unknown) => void) {
    const listener = (_event: IpcRendererEvent, value: unknown) =>
      callback(value)
    ipcRenderer.on("desktop:identity-event", listener)
    return () => ipcRenderer.removeListener("desktop:identity-event", listener)
  },
}
