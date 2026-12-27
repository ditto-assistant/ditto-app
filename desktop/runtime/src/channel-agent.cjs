const http = require("node:http")
const crypto = require("node:crypto")
const { serviceCapability } = require("./account-mux.cjs")
const {
  agentAccounts,
  resolveAgentAccount,
} = require("./google-messages-web-channel.cjs")

function normalizeSizeBytes(record) {
  const raw = record.size !== undefined ? record.size : record.sizeBytes
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim()
        ? Number(raw)
        : Number.NaN
  return Number.isFinite(num) && num >= 0 ? num : 0
}

function projectSlackAttachment(att) {
  if (!att || typeof att !== "object") return null
  return {
    id: typeof att.id === "string" ? att.id : "",
    filename: typeof att.filename === "string" ? att.filename : "",
    contentType: typeof att.contentType === "string" ? att.contentType : "",
    sizeBytes: normalizeSizeBytes(att),
    downloadedOnDisk: Boolean(att.downloadedOnDisk),
  }
}

function projectSlackFile(file) {
  if (!file || typeof file !== "object") return null
  return {
    id: typeof file.id === "string" ? file.id : "",
    accountId: typeof file.accountId === "string" ? file.accountId : "",
    channelIds: Array.isArray(file.channelIds) ? file.channelIds : [],
    filename: typeof file.filename === "string" ? file.filename : "",
    title: typeof file.title === "string" ? file.title : "",
    contentType: typeof file.contentType === "string" ? file.contentType : "",
    filetype: typeof file.filetype === "string" ? file.filetype : "",
    sizeBytes: normalizeSizeBytes(file),
    createdAt: typeof file.createdAt === "string" ? file.createdAt : "",
    downloadedOnDisk: Boolean(file.downloadedOnDisk),
  }
}

// Per-task loopback bridge for Ditto Local chat agent tools (starting with
// Discord; generic by service so Telegram and other local chat apps can plug in
// next). The sandboxed agent receives only an ephemeral loopback port + bearer
// token for this task — never raw Discord tokens or Keychain access.
//
// Guardrails:
// - Reads and writes require explicit `accountId` whenever >1 accounts are
//   connected (no implicit default account).
// - Every outbound send or reply MUST pass Ditto's `approve` callback and
//   receive `"accept"`. Missing, declined, or errored approvals ALWAYS refuse.
async function startChannelAgent({
  channelRuntime,
  approve = async () => "decline",
  services = ["discord"],
  signal,
}) {
  if (!channelRuntime) {
    throw new Error("Local channel runtime is required for channel agent tools.")
  }
  const allowedServices = new Set(services)
  const token = crypto.randomBytes(32).toString("hex")
  let closed = false
  let closing

  async function requireApproval(details) {
    if (closed || signal?.aborted) {
      throw new Error("This local agent task has ended.")
    }
    if (typeof approve !== "function") {
      throw new Error("Outbound chat sends require explicit user approval.")
    }
    let decision = "decline"
    try {
      decision = await approve(details, signal)
    } catch (error) {
      if (closed || signal?.aborted) {
        throw new Error("This local agent task has ended.")
      }
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `Could not complete send approval dialog; message was not sent (${reason || "approval unavailable"}).`,
      )
    }
    if (closed || signal?.aborted) {
      throw new Error("This local agent task has ended.")
    }
    if (decision !== "accept") {
      throw new Error("Message send was declined by the user.")
    }
  }

  const expectedAuth = Buffer.from(`Bearer ${token}`, "utf8")
  const hasValidAuth = (header) => {
    if (typeof header !== "string") return false
    const provided = Buffer.from(header, "utf8")
    return (
      provided.length === expectedAuth.length &&
      crypto.timingSafeEqual(provided, expectedAuth)
    )
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    if (
      closed ||
      request.method !== "POST" ||
      request.url !== "/channel" ||
      !hasValidAuth(request.headers.authorization)
    ) {
      response.writeHead(403).end(JSON.stringify({ error: "Unavailable" }))
      return
    }
    try {
      request.setEncoding("utf8")
      let body = ""
      for await (const chunk of request) {
        body += chunk
        if (body.length > 120000) throw new Error("Channel tool request is too large.")
      }
      if (closed) throw new Error("This local agent task has ended.")
      const input = JSON.parse(body)
      const service = typeof input.service === "string" ? input.service : "discord"
      if (!allowedServices.has(service)) {
        throw new Error(`Unsupported local chat service: ${service}`)
      }
      let result
      switch (input.action) {
        case "list_accounts": {
          const status = await channelRuntime.call("status", service)
          const accounts = agentAccounts(service, status).map((acct) => ({
            service: acct.service,
            accountId: acct.accountId,
            displayName: acct.displayName,
            handle: acct.handle,
            connected: acct.connected,
          }))
          result = {
            service,
            accounts,
            requiresExplicitAccountId: accounts.filter((a) => a.connected).length > 1,
          }
          break
        }
        case "list_conversations": {
          const status = await channelRuntime.call("status", service)
          const target = resolveAgentAccount(channelRuntime, service, input.accountId, status)
          const all = await channelRuntime.call("conversations", service, target.accountId)
          const query =
            typeof input.query === "string" ? input.query.trim().toLowerCase() : ""
          const limit =
            Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100
              ? input.limit
              : 40
          const filtered = (Array.isArray(all) ? all : []).filter((conv) => {
            if (!query) return true
            const hay = `${conv.title || ""} ${conv.guildName || ""} ${conv.topic || ""}`.toLowerCase()
            return hay.includes(query)
          })
          const offset =
            Number.isSafeInteger(input.offset) && input.offset >= 0
              ? Math.min(input.offset, filtered.length)
              : 0
          const page = filtered.slice(offset, offset + limit)
          result = {
            service,
            accountId: target.accountId,
            conversations: page.map((conv) => ({
              id: conv.id,
              title: conv.title,
              kind: conv.kind,
              guildId: conv.guildId || "",
              guildName: conv.guildName || "",
              hasUnread: Boolean(conv.hasUnread),
              latestMessageAt: conv.latestMessageAt || "",
            })),
            total: filtered.length,
            offset,
            hasMore: offset + page.length < filtered.length,
          }
          break
        }
        case "read_messages": {
          if (typeof input.channelId !== "string" || !input.channelId.trim()) {
            throw new Error("channelId is required.")
          }
          const status = await channelRuntime.call("status", service)
          const target = resolveAgentAccount(channelRuntime, service, input.accountId, status)
          const limit =
            Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100
              ? input.limit
              : 30
          const beforeId = typeof input.beforeId === "string" ? input.beforeId : ""
          const messages = await channelRuntime.call(
            "messages",
            service,
            input.channelId,
            limit,
            beforeId,
            target.accountId,
          )
          result = {
            service,
            accountId: target.accountId,
            channelId: input.channelId,
            messages: (Array.isArray(messages) ? messages : []).map((msg) => ({
              id: msg.id,
              channelId: msg.channelId || input.channelId,
              content: msg.content || "",
              timestamp: msg.timestamp || "",
              replyToId: msg.replyToId || "",
              ...(service === "slack" && Array.isArray(msg.attachments)
                ? {
                    attachments: msg.attachments
                      .map(projectSlackAttachment)
                      .filter(Boolean),
                  }
                : {}),
              author: msg.author
                ? {
                    id: msg.author.id || "",
                    displayName: msg.author.displayName || "",
                    handle: msg.author.handle || "",
                    isSelf: Boolean(msg.author.isSelf),
                  }
                : null,
            })),
          }
          break
        }
        case "search_messages": {
          if (service !== "slack") {
            throw new Error(`Local message search is not supported for ${service}.`)
          }
          const query = typeof input.query === "string" ? input.query.trim() : ""
          if (!query) throw new Error("query is required.")
          const status = await channelRuntime.call("status", service)
          const target = resolveAgentAccount(channelRuntime, service, input.accountId, status)
          const limit =
            Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 100
              ? input.limit
              : 30
          const hits = await channelRuntime.call("search", service, query, {
            accountId: target.accountId,
            channelId: typeof input.channelId === "string" ? input.channelId : "",
            limit,
          })
          result = {
            service,
            accountId: target.accountId,
            query,
            results: (Array.isArray(hits) ? hits : []).map((hit) => ({
              id: hit.id || "",
              channelId: hit.channelId || "",
              channelTitle: hit.channelTitle || "",
              channelKind: hit.channelKind || "channel",
              workspaceName: hit.workspaceName || "",
              content: hit.content || "",
              timestamp: hit.timestamp || "",
              replyToId: hit.replyToId || "",
              author: hit.author
                ? {
                    id: hit.author.id || "",
                    displayName: hit.author.displayName || "",
                    handle: hit.author.handle || "",
                    isSelf: Boolean(hit.author.isSelf),
                  }
                : null,
              attachments: Array.isArray(hit.attachments)
                ? hit.attachments.map(projectSlackAttachment).filter(Boolean)
                : [],
            })),
          }
          break
        }
        case "list_files": {
          if (service !== "slack") {
            throw new Error(`Local file listing is not supported for ${service}.`)
          }
          const status = await channelRuntime.call("status", service)
          const target = resolveAgentAccount(channelRuntime, service, input.accountId, status)
          const limit =
            Number.isSafeInteger(input.limit) && input.limit >= 1 && input.limit <= 200
              ? input.limit
              : 50
          const files = await channelRuntime.call("files", service, {
            accountId: target.accountId,
            channelId: typeof input.channelId === "string" ? input.channelId : "",
            downloadedOnly: Boolean(input.downloadedOnly),
            limit,
          })
          result = {
            service,
            accountId: target.accountId,
            files: (Array.isArray(files) ? files : [])
              .map(projectSlackFile)
              .filter(Boolean),
          }
          break
        }
        case "send_message":
        case "reply_message": {
          if (serviceCapability(service)?.readOnly) {
            throw new Error(
              "Local Slack access is read-only. Send messages in Slack Desktop or connect Slack via Ditto Cloud.",
            )
          }
          const isReply = input.action === "reply_message"
          if (typeof input.channelId !== "string" || !input.channelId.trim()) {
            throw new Error("channelId is required.")
          }
          if (typeof input.content !== "string" || !input.content.trim()) {
            throw new Error("Message content is required.")
          }
          const maxLen = service === "discord" ? 4000 : 8000
          if (input.content.length > maxLen) {
            throw new Error(
              `Message content must be under ${maxLen.toLocaleString()} characters.`,
            )
          }
          const replyToId =
            typeof input.replyToId === "string" ? input.replyToId.trim() : ""
          if (isReply && !replyToId) {
            throw new Error("replyToId is required when replying to a Discord message.")
          }
          const guildId = typeof input.guildId === "string" ? input.guildId.trim() : ""
          const status = await channelRuntime.call("status", service)
          // Resolve and enforce explicit accountId BEFORE asking for approval.
          const target = resolveAgentAccount(channelRuntime, service, input.accountId, status)
          await requireApproval({
            action: isReply ? `${service}.reply` : `${service}.send`,
            service,
            accountId: target.accountId,
            accountLabel: target.handle
              ? `${target.displayName} (@${target.handle})`
              : target.displayName,
            channelId: input.channelId,
            guildId,
            replyToId,
            content: input.content,
          })
          if (closed) throw new Error("This local agent task has ended.")
          const actionId =
            typeof input.actionId === "string" && /^[a-f0-9-]{36}$/i.test(input.actionId)
              ? input.actionId
              : crypto.randomUUID()
          const sent = await channelRuntime.call(
            "send",
            service,
            input.channelId,
            input.content,
            actionId,
            target.accountId,
            undefined,
            {
              ...(guildId ? { guildId } : {}),
              ...(replyToId ? { replyToId } : {}),
            },
          )
          result = {
            sent: true,
            service,
            accountId: target.accountId,
            channelId: input.channelId,
            message: sent,
          }
          break
        }
        default:
          throw new Error("Unsupported local chat tool action.")
      }
      response.writeHead(200).end(JSON.stringify(result))
    } catch (error) {
      response.writeHead(400).end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  })

  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })

  return {
    port: server.address().port,
    token,
    close: () => {
      closed = true
      closing ||= new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
      return closing
    },
  }
}

module.exports = { startChannelAgent }
