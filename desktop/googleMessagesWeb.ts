import { createHash, randomUUID } from "node:crypto"
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, join } from "node:path"
import { BrowserWindow, session, type WebContents } from "electron"
import {
  bindBrowserPasskeys,
  GOOGLE_PASSKEY_ORIGINS,
} from "./identity/browserPasskeys"
import { createSecureWebPreferences } from "./security"
import { messagesOrigin } from "./googleMessagesWindow"
import { sendWebText } from "./googleMessagesWebSend"
import { probeMessagesPage } from "./googleMessagesWebPage"

type Profile = {
  owner: string
  id: string
  win?: BrowserWindow
  restoringUntil: number
  pending: boolean
  connected: boolean
  sendRevision: number
  queue: Promise<void>
  // Still paired as far as Ditto can tell, but the page can't be read.
  unreadableSince?: number
  // The window was already shown to an agent since the page was last readable.
  shownUnreadable?: boolean
  // The person is looking at a saved pairing. Closing the window keeps it.
  review?: { slot?: string; signInChanged: boolean }
  // Which of Google's signed-in accounts the pairing uses, from the page URL.
  slot?: string
  // The last check landed on Google's sign-in or pairing page.
  gone: boolean
}

// A popup or a slow chat list is usually gone within seconds.
const UNREADABLE_GRACE_MS = 45_000
const UNREADABLE_DETAIL =
  "Google Messages is still paired, but Ditto can’t read the page. Open it, close any message Google is showing, and wait for your chats to load."

// Only Google's own sign-in and pairing pages prove that a pairing is gone.
// Everything else might be a popup, a slow load or a changed layout.
function signedOut(raw: string) {
  try {
    const url = new URL(raw)
    if (url.origin === "https://accounts.google.com") return true
    return (
      url.origin === "https://messages.google.com" &&
      /^\/web\/(?:u\/\d+\/)?(?:welcome|authentication)(?:\/|$)/.test(
        url.pathname
      )
    )
  } catch {
    return false
  }
}

function accountSlot(raw: string) {
  const match = /\/web\/(?:u\/(\d+)\/)?conversations(?:\/|$)/.exec(raw)
  return match ? (match[1] ?? "0") : undefined
}

function onMessages(contents: WebContents) {
  const raw = contents.getURL()
  return (
    messagesOrigin(raw) === "https://messages.google.com" &&
    new URL(raw).pathname.startsWith("/web/")
  )
}

const changed = () =>
  new Error("Google Messages pairing changed. Reconnect to continue.")

// Only Chromium manages the session. The marker holds a random local account
// identifier, never Google identity, page content, cookies or credentials.
export class GoogleMessagesWeb {
  readonly readOnly = false
  private profile?: Profile
  private secured = new WeakSet<Electron.Session>()

  constructor(
    private owner: () => string | null,
    private root: () => string,
    private register: (contents: WebContents) => void,
    private computerUseReady: () => boolean = () => false
  ) {}

  private marker(owner: string) {
    return join(
      this.root(),
      "gm-web-" + createHash("sha256").update(owner).digest("hex")
    )
  }

  private saved(owner: string) {
    try {
      const id = readFileSync(this.marker(owner), "utf8")
      if (!/^gm-web-[a-f0-9]{32}$/.test(id)) {
        unlinkSync(this.marker(owner))
        return undefined
      }
      return id
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      return undefined
    }
  }

  activeAccountId() {
    const owner = this.owner()
    return owner ? this.saved(owner) : undefined
  }

  active() {
    const owner = this.owner()
    if (!owner) return false
    if (this.profile) return this.profile.owner === owner
    return Boolean(this.saved(owner))
  }

  private current(create = false) {
    const owner = this.owner()
    if (!owner) throw changed()
    if (this.profile) {
      if (this.profile.owner !== owner) throw changed()
      return this.profile
    }
    let id = this.saved(owner)
    if (!id) {
      if (!create) throw changed()
      id = "gm-web-" + randomUUID().replaceAll("-", "")
      mkdirSync(this.root(), { recursive: true, mode: 0o700 })
      writeFileSync(this.marker(owner), id, { flag: "wx", mode: 0o600 })
    }
    this.profile = {
      owner,
      id,
      restoringUntil: create ? 0 : Date.now() + 20_000,
      pending: false,
      connected: false,
      gone: false,
      sendRevision: 0,
      queue: Promise.resolve(),
    }
    return this.profile
  }

  private open(profile: Profile) {
    if (profile.win) return profile.win
    const partition = session.fromPartition("persist:" + profile.id)
    if (!this.secured.has(partition)) {
      partition.setPermissionRequestHandler((_wc, _permission, answer) =>
        answer(false)
      )
      partition.setPermissionCheckHandler(() => false)
      partition.on("will-download", (event) => event.preventDefault())
      this.secured.add(partition)
    }
    const win = new BrowserWindow({
      show: false,
      title: "Google Messages",
      width: 1024,
      height: 800,
      webPreferences: {
        ...createSecureWebPreferences({ devTools: false }),
        session: partition,
        backgroundThrottling: false,
      },
    })
    profile.win = win
    const contents = win.webContents
    this.register(contents)
    bindBrowserPasskeys(partition, win, GOOGLE_PASSKEY_ORIGINS)
    win.once("closed", () => {
      if (profile.win !== win) return
      if (profile.pending && this.profile === profile) {
        void this.forget(profile.owner).catch(() => {})
        return
      }
      if (profile.review?.signInChanged && this.profile === profile) {
        void this.forget(profile.owner).catch(() => {})
        return
      }
      profile.win = undefined
      profile.review = undefined
      profile.pending = false
      profile.connected = false
    })
    win.on("page-title-updated", (event) => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: "deny" }))
    const guard = (event: Electron.Event, url: string) => {
      if (!messagesOrigin(url)) event.preventDefault()
    }
    contents.on("will-navigate", guard)
    contents.on("will-redirect", guard)
    contents.on("did-navigate", (_event, url) => {
      const origin = messagesOrigin(url)
      if (!origin) return win.destroy()
      // A sign-in page during a review means the account may have changed.
      if (profile.review && signedOut(url)) profile.review.signInChanged = true
      win.setTitle("Google Messages — " + origin)
    })
    void contents.loadURL("https://messages.google.com/web/").catch(() => {
      if (!win.isDestroyed() && !messagesOrigin(contents.getURL()))
        win.destroy()
    })
    return win
  }

  private check(profile: Profile, win: BrowserWindow) {
    if (
      this.profile !== profile ||
      this.owner() !== profile.owner ||
      profile.win !== win ||
      win.isDestroyed()
    )
      throw changed()
  }

  private allowed(profile: Profile) {
    try {
      return (
        readFileSync(this.marker(profile.owner) + ".send", "utf8") ===
        profile.id
      )
    } catch {
      return false
    }
  }

  setSending(id: string, enabled: boolean) {
    const profile = this.current()
    if (
      !profile.connected ||
      profile.pending ||
      id !== profile.id ||
      this.saved(profile.owner) !== id
    )
      throw changed()
    const file = this.marker(profile.owner) + ".send"
    if (enabled) writeFileSync(file, id, { mode: 0o600 })
    else this.removePermission(profile.owner)
    profile.sendRevision++
  }

  private removePermission(owner: string) {
    try {
      unlinkSync(this.marker(owner) + ".send")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  private unreadable(profile: Profile) {
    return (
      !profile.connected &&
      !profile.pending &&
      profile.unreadableSince !== undefined &&
      profile.restoringUntil <= Date.now()
    )
  }

  private state(profile: Profile) {
    const unreadable = this.unreadable(profile)
    return {
      configured: true,
      readOnly: false,
      connected: profile.connected,
      sendInDitto: profile.connected && this.allowed(profile),
      restoring: profile.restoringUntil > Date.now(),
      loginPending: profile.pending || Boolean(profile.review),
      ...(unreadable
        ? {
            unreadable: true,
            detail: UNREADABLE_DETAIL,
            pairedAccountId: profile.id,
          }
        : {}),
      pairingMethod: "web",
      user: profile.connected
        ? { id: profile.id, displayName: "Google Messages" }
        : undefined,
    }
  }

  async startLogin() {
    // Never expose an existing paired browser for a new sign-in. Rotating
    // its local ID prevents an old conversation from targeting a new account.
    if (this.active()) {
      const existing = this.current()
      if (existing.connected) return this.state(existing)
      if (existing.restoringUntil > Date.now())
        throw new Error("Google Messages is still reconnecting.")
      if (!existing.pending) {
        // Only a sign-out seen on Google's own pages may delete a pairing.
        if (!existing.gone) return this.reviewPairing(existing)
        await this.forget(existing.owner)
        if (this.owner() !== existing.owner || this.active()) throw changed()
      }
    }
    const profile = this.current(true)
    profile.pending = true
    const win = this.open(profile)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return this.state(profile)
  }

  // Show the saved session instead of deleting it. The person can close
  // whatever Google is showing, and the next readable status hides it again.
  private reviewPairing(profile: Profile) {
    const win = this.beginReview(profile)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return this.state(profile)
  }

  private beginReview(profile: Profile) {
    const win = this.open(profile)
    profile.review ??= {
      slot: profile.slot ?? accountSlot(win.webContents.getURL()),
      signInChanged: false,
    }
    return win
  }

  // Lets an agent with Computer Use see the page that Ditto can't read. The
  // window opens behind the person's work, and only once until the page is
  // readable again, so closing it keeps it closed. True while it is on screen.
  showUnreadable(accountId: string) {
    const profile = this.current()
    if (profile.id !== accountId) throw changed()
    if (!this.unreadable(profile) || !this.computerUseReady()) return false
    if (!profile.shownUnreadable) {
      profile.shownUnreadable = true
      const win = this.beginReview(profile)
      if (!win.isVisible()) win.showInactive()
    }
    return Boolean(profile.win?.isVisible() && !profile.win.isMinimized())
  }

  async status() {
    const profile = this.current()
    const win = this.open(profile)
    return this.serialize(profile, async () => {
      this.check(profile, win)
      return this.probe(profile, win)
    })
  }

  private async probe(profile: Profile, win: BrowserWindow) {
    const contents = win.webContents
    let connected = false
    let gone = signedOut(contents.getURL())
    if (!gone && onMessages(contents)) {
      try {
        const state = await probeMessagesPage(contents, { op: "status" })
        connected = state?.connected === true
        gone = state?.signedOut === true || signedOut(contents.getURL())
      } catch {
        // A probe interruption is inconclusive. The origin check below
        // still disconnects immediately if the window navigated away.
        connected = profile.connected
      }
    }
    this.check(profile, win)
    profile.gone = gone
    const review = profile.review
    const slot = accountSlot(contents.getURL())
    const expected = review?.slot ?? profile.slot
    if (
      (review && (gone || review.signInChanged)) ||
      (connected && expected !== undefined && slot !== expected)
    ) {
      // Retire the local ID so an old chat or sending permission can never
      // reach whichever account signs in next.
      await this.forget(profile.owner)
      profile.connected = false
      profile.review = undefined
      profile.unreadableSince = undefined
      return this.state(profile)
    }
    const readable = connected && onMessages(contents)
    if (readable) {
      profile.slot = slot
      profile.shownUnreadable = false
    }
    if (readable || gone) profile.unreadableSince = undefined
    else if (!profile.pending) profile.unreadableSince ??= Date.now()
    profile.connected =
      readable ||
      (profile.connected &&
        !gone &&
        onMessages(contents) &&
        profile.unreadableSince !== undefined &&
        Date.now() - profile.unreadableSince < UNREADABLE_GRACE_MS)
    if (profile.connected) profile.restoringUntil = 0
    if (readable && review) {
      profile.review = undefined
      win.hide()
    }
    if (profile.connected && profile.pending) {
      profile.pending = false
      win.hide()
    }
    return this.state(profile)
  }

  private read(
    accountId: string,
    request: Parameters<typeof probeMessagesPage>[1]
  ) {
    const profile = this.current()
    const win = profile.win
    if (profile.id !== accountId || !win) throw changed()
    const verify = () => {
      this.check(profile, win)
      if (!profile.connected || profile.pending || !onMessages(win.webContents))
        throw changed()
    }
    return this.serialize(profile, async () => {
      verify()
      const rows = await probeMessagesPage(win.webContents, request)
      verify()
      if (!Array.isArray(rows)) throw changed()
      return rows.map((row) => ({ ...row, accountId }))
    })
  }

  private serialize<T>(profile: Profile, task: () => Promise<T>) {
    const result = profile.queue.then(task)
    profile.queue = result.then(
      () => {},
      () => {}
    )
    return result
  }

  conversations(accountId: string) {
    return this.read(accountId, { op: "conversations" })
  }

  messages(id: string, limit: number, beforeId: string, accountId: string) {
    if (beforeId) throw new Error("Older Google Messages are unavailable.")
    const count =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(100, limit) : 50
    return this.read(accountId, { op: "messages", id, limit: count })
  }

  send(
    id: string,
    text: string,
    actionId: string,
    options: { accountId: string; beforeSend: () => void }
  ) {
    const profile = this.current()
    const win = profile.win
    if (
      !win ||
      profile.id !== options.accountId ||
      !actionId ||
      typeof options.beforeSend !== "function"
    )
      throw changed()
    const revision = profile.sendRevision
    const inDitto = this.allowed(profile)
    let presented = false
    const verify = () => {
      this.check(profile, win)
      if (
        !profile.connected ||
        profile.pending ||
        profile.review ||
        revision !== profile.sendRevision ||
        (inDitto && !this.allowed(profile)) ||
        (!presented && win.isVisible()) ||
        !onMessages(win.webContents)
      )
        throw changed()
    }
    return this.serialize(profile, async () => {
      try {
        const ack = await sendWebText(
          win.webContents,
          id,
          text,
          verify,
          () => {
            verify()
            options.beforeSend()
            if (inDitto) return
            presented = true
            win.show()
            win.focus()
          },
          inDitto
        )
        verify()
        return { ...ack, accountId: profile.id, nonce: actionId }
      } finally {
        if (presented && !win.isDestroyed()) win.hide()
      }
    })
  }

  detach() {
    const profile = this.profile
    this.profile = undefined
    profile?.win?.destroy()
  }

  close() {
    this.detach()
  }

  async forget(owner: string) {
    if (this.profile?.owner === owner) this.detach()
    const id = this.saved(owner)
    // Revoke synchronously. Retry abandoned purges even after a restart.
    const marker = this.marker(owner)
    const prefix = basename(marker) + ".revoked-"
    if (id) renameSync(marker, marker + ".revoked-" + id)
    try {
      this.removePermission(owner)
    } catch {
      // Revocation already retired this random ID. A stale permission
      // cannot authorize its replacement or prevent partition cleanup.
    }
    let names: string[]
    try {
      names = readdirSync(this.root())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }
    const revoked = names.filter(
      (name) =>
        name.startsWith(prefix) &&
        /^gm-web-[a-f0-9]{32}$/.test(name.slice(prefix.length))
    )
    await Promise.all(
      revoked.map(async (name) => {
        const partition = session.fromPartition(
          "persist:" + name.slice(prefix.length)
        )
        await partition.clearData().catch(() => partition.clearData())
        try {
          unlinkSync(join(this.root(), name))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        }
      })
    )
  }

  logout() {
    return this.forget(this.current().owner)
  }

  async cancelLogin() {
    const profile = this.current()
    if (profile.review?.signInChanged) {
      await this.forget(profile.owner)
      return { configured: true, connected: false, loginPending: false }
    }
    if (profile.review) {
      profile.review = undefined
      profile.win?.hide()
      return this.state(profile)
    }
    if (profile.connected) return this.state(profile)
    await this.forget(profile.owner)
    return { configured: true, connected: false, loginPending: false }
  }
}
