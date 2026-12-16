const { validateAccountId } = require("./account-mux.cjs")

const changed = () => new Error("Google Messages account changed. Refresh before continuing.")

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
          this.observe({}, generation, expected)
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

  async logout() {
    const generation = this.reset()
    if (!this.web.active()) return this.native.logout()
    await this.web.logout()
    const data = { connected: false, loginPending: false }
    if (this.generation === generation) this.onEvent({ event: "connection.status", data })
    return data
  }

  async account(expected, generation) {
    const status = await this.web.status()
    this.assertCurrent(generation, true)
    const account = validateAccountId(status.user?.id)
    if (!status.connected || !account || (expected && account !== expected)) throw changed()
    return account
  }

  async read(expected, request) {
    const generation = this.generation
    const account = await this.account(expected, generation)
    const result = await request(account)
    await this.account(account, generation)
    return result
  }

  async conversations(accountId) {
    if (!this.web.active()) return this.native.conversations(accountId)
    return this.read(accountId, account => this.web.conversations(account))
  }

  async messages(id, limit, beforeId, accountId) {
    if (!this.web.active()) return this.native.messages(id, limit, beforeId, accountId)
    if (beforeId) throw new Error("Older Google Messages pages are unavailable in this session.")
    return this.read(accountId, account => this.web.messages(id, limit, "", account))
  }

  async fetchAttachment(...args) {
    if (this.web.active()) throw new Error("Google Messages attachments are unavailable in this session.")
    return this.native.fetchAttachment(...args)
  }

  async ensureReadyForSend(accountId, hasAttachments) {
    if (!this.web.active()) return this.native.ensureReadyForSend(accountId)
    if (this.web.readOnly) throw new Error("Sending is unavailable in this Google Messages session.")
    if (hasAttachments) throw new Error("This Google Messages session supports text only.")
    await this.account(accountId, this.generation)
  }

  async send(id, text, actionId, options) {
    if (!this.web.active()) {
      await this.native.ensureReadyForSend(options.accountId)
      options.beforeSend?.()
      return this.native.send(id, text, actionId, options)
    }
    if (this.web.readOnly) throw new Error("Sending is unavailable in this Google Messages session.")
    if (!options.accountId || options.attachments?.length || options.attachmentPaths?.length) {
      throw new Error("Google Messages needs a connected account and text only.")
    }
    const generation = this.generation
    await this.account(options.accountId, generation)
    const beforeSend = () => {
      this.assertCurrent(generation, true)
      options.beforeSend?.()
    }
    beforeSend()
    return this.web.send(id, text, actionId, { ...options, beforeSend })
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

module.exports = { GoogleMessagesWebChannel }
