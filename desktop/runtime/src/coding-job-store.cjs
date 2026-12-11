"use strict"

const fs = require("node:fs")
const path = require("node:path")

/**
 * Local record of dispatched coding jobs, so the job list, results and
 * idempotency keys survive a restart. One JSON file, written atomically
 * (temp file + rename, mode 0600) and coalesced to at most one write per
 * `delayMs`. It never holds a runner token or proxy key: the dispatcher
 * passes plain records, and `record()` below is the only shape written.
 */

const VERSION = 1
const MAX_STORED_OUTPUT = 20_000
const MAX_STORED_PATCH = 32_000

function record(job) {
  const result = job.result
    ? {
        ...job.result,
        patch: String(job.result.patch || "").slice(0, MAX_STORED_PATCH),
        patchTruncated:
          Boolean(job.result.patchTruncated) ||
          String(job.result.patch || "").length > MAX_STORED_PATCH,
      }
    : null
  return {
    id: job.id,
    requestId: job.requestId,
    fingerprint: job.fingerprint,
    harness: job.entry.id,
    prompt: job.prompt,
    workspace: job.workspace,
    model: job.model ?? null,
    timeoutMs: job.timeoutMs,
    origin: job.origin,
    isolation: job.isolation
      ? {
          mode: job.isolation.mode,
          requested: job.isolation.requested,
          branch: job.isolation.branch ?? null,
          baseCommit: job.isolation.baseCommit ?? null,
          worktree: job.isolation.worktree ?? null,
          repo: job.isolation.repo ?? null,
          reason: job.isolation.reason ?? null,
        }
      : null,
    reportsTo: job.reporter ? job.reporter.target.jobId : null,
    account: job.account ?? null,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    inference: {
      mode: job.inference.mode,
      route: job.inference.route,
      model: job.inference.model,
      reason: job.inference.reason,
    },
    output:
      job.output.length > MAX_STORED_OUTPUT ? job.output.slice(-MAX_STORED_OUTPUT) : job.output,
    outputTruncated: job.outputTruncated || job.output.length > MAX_STORED_OUTPUT,
    tools: job.tools,
    error: job.error,
    errorCode: job.errorCode ?? null,
    retryable: Boolean(job.retryable),
    result,
  }
}

class CodingJobStore {
  constructor(file, { delayMs = 250 } = {}) {
    this.file = file
    this.delayMs = delayMs
    this.timer = null
    this.pending = null
  }

  /** Stored records, oldest first; an unreadable file is treated as empty. */
  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf8"))
      if (data?.version !== VERSION || !Array.isArray(data.jobs)) return []
      return data.jobs.filter((job) => job && typeof job.id === "string" && typeof job.requestId === "string")
    } catch {
      return []
    }
  }

  /** Schedules a write of `jobs()` (called lazily so the newest state wins). */
  schedule(jobs) {
    this.pending = jobs
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), this.delayMs)
    this.timer.unref?.()
  }

  flush() {
    clearTimeout(this.timer)
    this.timer = null
    const jobs = this.pending
    this.pending = null
    if (!jobs) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
      const temp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({ version: VERSION, jobs: jobs().map(record) }), {
        mode: 0o600,
      })
      fs.renameSync(temp, this.file)
    } catch {
      // The record is a convenience; a full disk must not fail a job.
    }
  }
}

module.exports = { CodingJobStore, record }
