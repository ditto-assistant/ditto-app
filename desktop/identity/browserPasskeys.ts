import { type BrowserWindow, dialog, type Session } from "electron"
import {
  choosePasskeyAccount,
  passkeyAccountLabel,
  type WebAuthnAccountChoice,
} from "./passkeys"

export const GOOGLE_PASSKEY_ORIGINS = ["https://accounts.google.com"] as const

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

// Only for a dedicated interactive partition. Never attach to agent-controlled
// browser targets or delegate a prompt to an unrelated focused window.
export function bindBrowserPasskeys(
  partition: Session,
  owner: BrowserWindow,
  origins: readonly string[]
) {
  let pending: AbortController | undefined
  const cancel = () => pending?.abort()
  const select = (
    _event: Electron.Event,
    details: Electron.SelectWebauthnAccountDetails,
    callback: (id?: string) => void
  ) => {
    if (pending) return callback()
    const request = new AbortController()
    pending = request
    const finish = (id?: string) => {
      if (pending !== request) return
      pending = undefined
      callback(id)
    }
    request.signal.addEventListener("abort", () => finish(), { once: true })
    const choose = async () => {
      const frame = details.frame
      if (
        !frame ||
        owner.isDestroyed() ||
        frame !== owner.webContents.mainFrame
      )
        return
      const origin = frame.origin
      const id = await choosePasskeyAccount({
        origin,
        desktopAppOrigin: "",
        authProviderOrigins: origins,
        relyingPartyId: details.relyingPartyId,
        accounts: details.accounts,
        ask: (rp, accounts) =>
          promptForPasskey(owner, rp, accounts, request.signal),
      })
      if (
        !request.signal.aborted &&
        !owner.isDestroyed() &&
        owner.webContents.mainFrame === frame &&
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
  owner.webContents.on("did-start-navigation", (event) => {
    if (event.isMainFrame) cancel()
  })
  owner.webContents.on("render-process-gone", cancel)
  owner.once("closed", () => {
    partition.removeListener("select-webauthn-account", select)
    cancel()
  })
}
