const { normalizeAccounts, resolveTargetAccount, validateAccountId } = require("./account-mux.cjs")

const isWebAccount = id => typeof id === "string" && id.startsWith("gm-web-")
const validThread = id => typeof id === "string" && /^[\w=-]{1,256}$/.test(id)
const changed = () => new Error("Google Messages account changed. Refresh before continuing.")

// The backend matches these two sentences exactly (desktopchannels.ErrMessages*).
// Change them there first, or agents get a generic "unavailable" instead.
const WINDOW_OPEN =
  "Ditto can't read the Google Messages page, but the phone is still paired. Nothing was sent. A window titled \"Google Messages\" is now open on that computer. If you have Computer Use there, find it with computer_list_windows and read it with computer_get_window_state. You may close a message Google is showing, then call this tool again. Never type or send a message in that window. Without Computer Use, ask the person to look at it."
const WINDOW_CLOSED =
  "Ditto can't read the Google Messages page, but the phone is still paired. Nothing was sent. Ask the person to choose Open Google Messages in Ditto Desktop's local chat settings and close any message Google is showing. They don't need to pair again."

const pairedButUnreadable = (service, status) =>
  service === "googlemessages" && status?.unreadable === true && isWebAccount(status.pairedAccountId)

// Agents must still find a paired account whose page can't be read. Otherwise
// the tools disappear and nobody learns that the pairing is fine.
function agentAccounts(service, status) {
  if (!pairedButUnreadable(service, status)) return normalizeAccounts(service, status)
  return [{ service, accountId: status.pairedAccountId, connected: true,
    displayName: "Google Messages", handle: "", avatarUrl: "", detail: "" }]
}

// `background` reads, such as cloud sync, never open a window.
function resolveAgentAccount(runtime, service, requested, status, { background = false } = {}) {
  if (!pairedButUnreadable(service, status) || (requested && requested !== status.pairedAccountId))
    return resolveTargetAccount(service, requested, status)
  const shown = !background &&
    runtime.channels?.googleMessages?.showUnreadable?.(status.pairedAccountId) === true
  throw new Error(shown ? WINDOW_OPEN : WINDOW_CLOSED)
}

// Keep the existing host's grant, account mux and send-claim checks in front
// of both providers. No web data enters the native sidecar's SQLite cache.
class GoogleMessagesWebChannel {
  constructor(native, web, onEvent) {
    this.native = native
    this.web = web
    this.onEvent = onEvent
    this.generation = 0
    this.closed = false
  }

  showUnreadable(accountId) {
    this.assertAccount(accountId, this.generation)
    return this.web.showUnreadable?.(accountId) === true
  }

  reset() {
    clearTimeout(this.timer)
    return ++this.generation
  }

  assertCurrent(generation, web) {
    if (this.closed || generation !== this.generation || this.web.active() !== web) throw changed()
  }

  async status() {
    const generation = this.generation
    const web = this.web.active()
    const value = await (web ? this.web : this.native).status()
    this.assertCurrent(generation, web)
    return value
  }

  async startLogin(options) {
    if (options.method !== "web") {
      if (this.web.active()) throw new Error("Disconnect Google Messages before switching sign-in methods.")
      this.reset()
      return this.native.startLogin(options)
    }
    const generation = this.reset()
    if (!this.web.active()) {
      const status = await this.native.status()
      this.assertCurrent(generation, false)
      if (status.connected || status.loginPending) {
        throw new Error("Disconnect or cancel the current Google Messages session first.")
      }
      await this.native.stopSidecar()
      this.assertCurrent(generation, false)
    }
    const status = await this.web.startLogin()
    this.assertCurrent(generation, true)
    this.observe(status, generation)
    return status
  }

  observe(status, generation, expected = this.web.activeAccountId?.()) {
    if (this.closed || generation !== this.generation) return
    if (expected && expected !== this.web.activeAccountId()) return
    if (status.connected && status.user?.id) {
      this.onEvent({ event: "login.completed", accountId: status.user.id,
        data: { connected: true, accountId: status.user.id, displayName: status.user.displayName } })
    } else if (status.loginPending) {
      this.timer = setTimeout(async () => {
        try {
          if (this.closed || generation !== this.generation) return
          if (expected && expected !== this.web.activeAccountId()) {
            this.onEvent({ event: "connection.status", data: { connected: false, loginPending: false } })
            return
          }
          const next = await this.web.status()
          this.assertCurrent(generation, true)
          this.observe(next, generation, expected)
        } catch {
          this.observe({ loginPending: true }, generation, expected)
        }
      }, 1500)
      this.timer.unref?.()
    } else {
      this.onEvent({ event: "login.failed", data: { message: "Google Messages pairing didn’t finish." } })
    }
  }

  async cancelLogin() {
    const generation = this.reset()
    if (!this.web.active()) return this.native.cancelLogin()
    const status = await this.web.cancelLogin()
    if (this.generation === generation) this.onEvent({ event: "connection.status", data: status })
    return status
  }

  async logout(accountId) {
    if (accountId && (this.web.active() || isWebAccount(accountId))) {
      this.assertAccount(accountId, this.generation)
    }
    const generation = this.reset()
    if (!this.web.active()) return this.native.logout()
    await this.web.logout()
    const data = { connected: false, loginPending: false }
    if (this.generation === generation) this.onEvent({ event: "connection.status", data })
    return data
  }

  assertAccount(id, generation) {
    this.assertCurrent(generation, true)
    if (!isWebAccount(id) || this.web.activeAccountId() !== id) throw changed()
  }

  async account(expected, generation) {
    const status = await this.web.status()
    this.assertCurrent(generation, true)
    const account = validateAccountId(status.user?.id)
    if (!status.connected || status.loginPending || status.restoring || (expected && account !== expected)) throw changed()
    this.assertAccount(account, generation)
    return account
  }

  async read(expected, request) {
    const generation = this.generation
    const account = await this.account(expected, generation)
    const result = await request(account)
    await this.account(account, generation)
    return result
  }

  // A request resolved against a paired web account must never fall back to
  // a sidecar session after logout, owner change, or an in-flight restore.
  async nativeRead(accountId, request) {
    if (isWebAccount(accountId)) throw changed()
    const generation = this.generation
    const result = await request()
    this.assertCurrent(generation, false)
    return result
  }

  async conversations(accountId) {
    if (!this.web.active()) return this.nativeRead(accountId, () => this.native.conversations(accountId))
    return this.read(accountId, account => this.web.conversations(account))
  }

  async messages(id, limit, beforeId, accountId) {
    if (!this.web.active()) return this.nativeRead(accountId, () => this.native.messages(id, limit, beforeId, accountId))
    if (!validThread(id) || !isWebAccount(accountId)) throw changed()
    if (beforeId) throw new Error("Older Google Messages pages are unavailable in this session.")
    return this.read(accountId, async account => {
      const rows = await this.web.messages(id, limit, "", account)
      if (!Array.isArray(rows) || rows.some(row => row?.channelId !== id || row.accountId !== account)) throw changed()
      return rows
    })
  }

  async fetchAttachment(...args) {
    if (this.web.active()) throw new Error("Google Messages attachments are unavailable in this session.")
    return this.nativeRead(args[3], () => this.native.fetchAttachment(...args))
  }

  async ensureReadyForSend(accountId, hasAttachments, id) {
    if (!this.web.active()) {
      if (isWebAccount(accountId)) throw changed()
      const generation = this.generation
      await this.native.ensureReadyForSend(accountId)
      this.assertCurrent(generation, false)
      return
    }
    if (this.web.readOnly || typeof this.web.send !== "function") throw new Error("Sending is unavailable in this Google Messages session.")
    if (hasAttachments) throw new Error("This Google Messages session supports text only.")
    if (!validThread(id) || !isWebAccount(accountId)) throw changed()
    await this.account(accountId, this.generation)
  }

  async send(id, text, actionId, options) {
    const generation = this.generation
    const { accountId, beforeSend } = options
    const web = this.web.active()
    await this.ensureReadyForSend(accountId, options.attachments?.length || options.attachmentPaths?.length, id)
    this.assertCurrent(generation, web)
    if (!web) {
      beforeSend?.()
      return this.native.send(id, text, actionId, options)
    }
    // This synchronous, one-shot authorization is called by the host only
    // after verifying the destination and draft, immediately before showing the composer.
    let attempted = false
    let authorized = false
    let authorizationError
    const authorize = () => {
      if (attempted) throw changed()
      attempted = true
      try {
        this.assertAccount(accountId, generation)
        beforeSend?.()
        authorized = true
      } catch (error) {
        // The editor may replace errors while clearing a staged draft.
        authorizationError = error
        throw error
      }
    }
    try {
      const receipt = await this.web.send(id, text, actionId, { accountId, beforeSend: authorize })
      // Match the relay's SendMessage receipt contract before committing a
      // durable success. A draft or pending bubble is not an acknowledgement.
      if (!authorized || typeof receipt?.id !== "string" || !receipt.id.trim() ||
          receipt.accountId !== accountId || receipt.channelId !== id ||
          receipt.nonce !== actionId || receipt.content !== text ||
          receipt.author?.isSelf !== true || receipt.status || receipt.queued) throw changed()
      return receipt
    } catch (error) {
      if (!authorized) throw authorizationError ?? error
      throw new Error("Google Messages delivery is uncertain. Check the thread and do not resend under a new intent.")
    } finally {
      attempted = true
    }
  }

  stopSidecar() {
    return this.native.stopSidecar()
  }

  async close() {
    this.closed = true
    this.reset()
    await Promise.all([this.native.close(), this.web.close()])
  }
}

module.exports = {
  GoogleMessagesWebChannel,
  WINDOW_CLOSED,
  WINDOW_OPEN,
  agentAccounts,
  resolveAgentAccount,
}
