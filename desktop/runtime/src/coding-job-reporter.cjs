"use strict"

/**
 * Reports a dispatched coding job back to Ditto the way a cloud runner does,
 * through the job-scoped runner callbacks:
 *
 *   POST  /api/v2/agent/jobs/{id}/heartbeat   every 30 s while it runs
 *   POST  /api/v2/agent/jobs/{id}/events      progress (agent_action / agent_observation)
 *   PATCH /api/v2/agent/jobs/{id}/status      completed | failed, with the output
 *
 * The callback host is the Ditto API Desktop itself is signed in to (the
 * relay's base), never a URL taken from a request. The token is the job's
 * own short-lived runner token: it is held in memory for the job's lifetime,
 * sent only to that host, and never persisted, logged or returned.
 */

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const TOKEN = /^[A-Za-z0-9._~+/=-]{16,1024}$/
const HEARTBEAT_MS = 30_000
const PROGRESS_MS = 15_000
const REQUEST_TIMEOUT_MS = 15_000
const MAX_EVENT_CHARS = 2_000
const MAX_FINAL_OUTPUT_CHARS = 100_000
const FINAL_RETRY_DELAYS_MS = [1_000, 4_000, 10_000]

/** A Ditto API origin Desktop may report to: https, or loopback http in development. */
function callbackBase(apiBase) {
  let url
  try {
    url = new URL(String(apiBase))
  } catch {
    return null
  }
  const loopback =
    url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !loopback) return null
  if (url.username || url.password || url.search || url.hash) return null
  return url.origin
}

/** Validates the `runner` part of a dispatch: { jobId, token }. */
function runnerTarget(runner, apiBase) {
  if (runner === undefined || runner === null) return null
  if (!runner || typeof runner !== "object" || Array.isArray(runner))
    throw Object.assign(new Error("runner must be { jobId, token }."), { code: "invalid_request" })
  if (typeof runner.jobId !== "string" || !UUID.test(runner.jobId))
    throw Object.assign(new Error("runner.jobId must be a UUID."), { code: "invalid_request" })
  if (typeof runner.token !== "string" || !TOKEN.test(runner.token))
    throw Object.assign(new Error("runner.token is not a runner token."), { code: "invalid_request" })
  const origin = callbackBase(apiBase)
  if (!origin)
    throw Object.assign(new Error("Ditto Desktop is not linked to a Ditto API for job reports."), {
      code: "invalid_request",
    })
  return { jobId: runner.jobId.toLowerCase(), token: runner.token, origin }
}

function clip(text, limit) {
  const value = String(text ?? "")
  return value.length > limit ? value.slice(value.length - limit) : value
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.())

class RunnerReporter {
  constructor(target, { fetchImpl = globalThis.fetch, heartbeatMs = HEARTBEAT_MS, progressMs = PROGRESS_MS, now = () => Date.now(), retryDelaysMs = FINAL_RETRY_DELAYS_MS } = {}) {
    this.target = target
    this.fetch = fetchImpl
    this.heartbeatMs = heartbeatMs
    this.progressMs = progressMs
    this.now = now
    this.retryDelaysMs = retryDelaysMs
    this.timer = null
    this.reported = 0
    this.lastProgress = 0
    this.finished = false
  }

  url(suffix) {
    return `${this.target.origin}/api/v2/agent/jobs/${this.target.jobId}/${suffix}`
  }

  async send(method, suffix, body) {
    const response = await this.fetch(this.url(suffix), {
      method,
      headers: {
        authorization: `Bearer ${this.target.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    // Drain the body so the connection is reusable; its content is not needed.
    await response.arrayBuffer?.().catch(() => {})
    if (!response.ok) {
      const error = new Error(`Ditto answered ${response.status}.`)
      error.status = response.status
      throw error
    }
  }

  /** Best effort: a lost heartbeat or event never fails the job. */
  quietly(method, suffix, body) {
    return this.send(method, suffix, body).catch(() => {})
  }

  started({ harness, workspaceName, inference, isolation }) {
    const route = inference?.route === "cliproxy" ? "CLIProxy" : "its own sign-in"
    const model = inference?.model ? `, ${inference.model}` : ""
    const where = isolation?.branch ? ` on branch ${isolation.branch}` : ""
    void this.quietly("POST", "events", {
      eventType: "agent_action",
      payload: {
        label: "Ditto Desktop",
        content: `Running ${harness} in ${workspaceName}${where} using ${route}${model}.`,
      },
    })
    void this.quietly("POST", "heartbeat", {})
    this.timer = setInterval(() => void this.quietly("POST", "heartbeat", {}), this.heartbeatMs)
    this.timer.unref?.()
  }

  /** Sends new output at most once per progress interval. */
  progress(output) {
    if (this.finished) return
    const text = String(output ?? "")
    if (text.length <= this.reported || this.now() - this.lastProgress < this.progressMs) return
    const delta = text.slice(this.reported)
    this.reported = text.length
    this.lastProgress = this.now()
    void this.quietly("POST", "events", {
      eventType: "agent_observation",
      payload: { label: "Output", content: clip(delta, MAX_EVENT_CHARS) },
    })
  }

  tool(label) {
    if (this.finished) return
    void this.quietly("POST", "events", {
      eventType: "agent_action",
      payload: { label: "Tool", content: String(label || "tool call").slice(0, 200) },
    })
  }

  /** Reports the terminal state, retrying a few times; resolves either way. */
  async finish(snapshot) {
    if (this.finished) return
    this.finished = true
    clearInterval(this.timer)
    const body = finalStatus(snapshot)
    for (let attempt = 0; ; attempt++) {
      try {
        await this.send("PATCH", "status", body)
        return
      } catch (error) {
        // 4xx other than 408/429 will not improve with a retry.
        const status = error.status ?? 0
        const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429
        if (permanent || attempt >= this.retryDelaysMs.length) return
        await delay(this.retryDelaysMs[attempt])
      }
    }
  }

  stop() {
    this.finished = true
    clearInterval(this.timer)
  }
}

/** The PATCH status body for a terminal job snapshot. */
function finalStatus(snapshot) {
  const parts = []
  if (snapshot.output) parts.push(snapshot.output)
  const result = snapshot.result
  if (result?.commit) {
    parts.push(
      [
        `Changes are on branch ${result.branch} (${result.commit.slice(0, 12)}) in ${snapshot.workspaceName}.`,
        result.stat,
      ]
        .filter(Boolean)
        .join("\n")
    )
  } else if (result?.error) {
    parts.push(result.error)
  }
  const output = clip(parts.join("\n\n"), MAX_FINAL_OUTPUT_CHARS)
  if (snapshot.status === "succeeded") return { status: "completed", output }
  if (snapshot.status === "cancelled")
    return {
      status: "failed",
      output,
      errorCode: "cancelled_on_desktop",
      errorMessage: "The coding job was cancelled on Ditto Desktop.",
    }
  return {
    status: "failed",
    output,
    errorCode: snapshot.errorCode || "desktop_job_failed",
    errorMessage: String(snapshot.error || "The coding job failed on Ditto Desktop.").slice(0, 2_000),
  }
}

module.exports = { RunnerReporter, callbackBase, finalStatus, runnerTarget }
