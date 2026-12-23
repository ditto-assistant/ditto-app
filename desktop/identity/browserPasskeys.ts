import { type BrowserWindow, dialog, type Session } from "electron"
import {
  choosePasskeyAccount,
  passkeyAccountLabel,
  type WebAuthnAccountChoice,
} from "./passkeys"

export { GOOGLE_PASSKEY_ORIGINS } from "../security"

export async function promptForPasskey(
  parent: BrowserWindow | undefined,
  relyingPartyId: string,
  accounts: readonly WebAuthnAccountChoice[],
  signal?: AbortSignal
) {
  const buttons = [...accounts.map(passkeyAccountLabel), "Cancel"]
  const options = {
    type: "question" as const,
    title: "Choose a passkey",
    message: `Sign in to ${relyingPartyId} with a passkey`,
    buttons,
    cancelId: buttons.length - 1,
    defaultId: 0,
    noLink: true,
    signal,
  }
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  return result.response === options.cancelId ? null : result.response
}

// One listener per session, even when the sign-in flow opens SSO popups.
export function bindBrowserPasskeys(
  partition: Session,
  owner: BrowserWindow,
  origins: readonly string[],
  popups?: ReadonlySet<BrowserWindow>
) {
  const dispose = installInteractivePicker(
    partition,
    () => [owner, ...(popups ?? [])],
    origins
  )
  owner.once("closed", dispose)
}

export function installInteractivePicker(
  partition: Session,
  windows: () => BrowserWindow[],
  origins?: readonly string[]
) {
  const pending = new Map<BrowserWindow, AbortController>()
  const select = (
    _event: Electron.Event,
    details: Electron.SelectWebauthnAccountDetails,
    callback: (id?: string) => void
  ) => {
    const request = new AbortController()
    let settled = false
    let cleanup = () => {}
    const finish = (id?: string) => {
      if (settled) return
      settled = true
      cleanup()
      callback(id)
    }
    const cancel = () => request.abort()
    request.signal.addEventListener("abort", () => finish(), { once: true })
    const choose = async () => {
      const frame = details.frame
      if (!frame) return
      const owner = windows().find(
        (w) => !w.isDestroyed() && w.webContents.mainFrame === frame
      )
      if (!owner) return
      const origin = frame.origin
      if (
        !origin.startsWith("https://") ||
        (origins && !origins.includes(origin)) ||
        pending.has(owner)
      )
        return
      const wc = owner.webContents
      const navigation = (event: {
        isMainFrame: boolean
        isSameDocument: boolean
      }) => {
        if (event.isMainFrame && !event.isSameDocument) cancel()
      }
      pending.set(owner, request)
      cleanup = () => {
        pending.delete(owner)
        wc.removeListener("did-start-navigation", navigation)
        wc.removeListener("render-process-gone", cancel)
        owner.removeListener("closed", cancel)
      }
      wc.on("did-start-navigation", navigation)
      wc.on("render-process-gone", cancel)
      owner.once("closed", cancel)
      const id = await choosePasskeyAccount({
        origin,
        desktopAppOrigin: "",
        authProviderOrigins: origins ?? [origin],
        relyingPartyId: details.relyingPartyId,
        accounts: details.accounts,
        ask: (rp, accounts) =>
          promptForPasskey(owner, rp, accounts, request.signal),
      })
      if (
        !request.signal.aborted &&
        !owner.isDestroyed() &&
        windows().includes(owner) &&
        wc.mainFrame === frame &&
        frame.origin === origin
      )
        return id
    }
    void choose().then(finish, () => {
      console.warn("[passkeys] Browser account selection failed")
      finish()
    })
  }
  partition.on("select-webauthn-account", select)
  return () => {
    partition.removeListener("select-webauthn-account", select)
    for (const request of [...pending.values()]) request.abort()
  }
}
