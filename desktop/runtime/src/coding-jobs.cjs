"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const registry = require("./harness-registry.cjs")
const { cliProxyModel, resolveCliProxy } = require("./cliproxy.cjs")

/**
 * Coding job dispatch: the API Ditto's workflow engine calls to run a coding
 * sub-task on this computer's own harnesses and subscriptions instead of
 * cloud runners billed in Ditto credits.
 *
 * The dispatcher is transport-neutral. In-process callers use dispatch/get/
 * list/cancel/wait; a cloud relay uses dispatchRelayAction, which applies the
 * person's opt-in and never returns local paths or proxy credentials.
 *
 * Guarantees:
 * - Idempotent on `requestId`, so a retried workflow step never runs twice
 *   while the job is retained.
 * - Jobs only run inside project folders the person chose in Desktop
 *   (`allowedWorkspaces`), revalidated when a queued job starts.
 * - Inference never falls back to Ditto Router. "auto" uses a running
 *   CLIProxy when it serves a model for the harness, otherwise the CLI's own
 *   login; inherited Router/gateway variables are removed either way.
 * - Permission requests are declined unless the host supplies a policy.
 * - Bounded concurrency, queue, output, retention and per-job timeout.
 */

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const SAFE_LABEL = /^[A-Za-z0-9._:@/-]{1,128}$/
const SAFE_MODEL = /^[A-Za-z0-9._:/@-]{1,128}$/
const INFERENCE_MODES = new Set(["auto", "cliproxy", "subscription"])
const TERMINAL = new Set(["succeeded", "failed", "cancelled"])
const MAX_PROMPT_CHARS = 12_000
const MAX_OUTPUT_CHARS = 200_000
const RELAY_OUTPUT_CHARS = 16_000
const DEFAULT_TIMEOUT_MS = 30 * 60_000
const MIN_TIMEOUT_MS = 10_000
const MAX_TIMEOUT_MS = 2 * 60 * 60_000
const RELAY_ACTIONS = Object.freeze([
  "coding_jobs.capabilities",
  "coding_jobs.dispatch",
  "coding_jobs.get",
  "coding_jobs.cancel",
])

class CodingJobError extends Error {
  constructor(message, { code = "invalid_request", retryable = false } = {}) {
    super(message)
    this.name = "CodingJobError"
    this.code = code
    this.retryable = retryable
  }
}

function realDirectory(folder) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return null
  try {
    const resolved = fs.realpathSync(folder)
    return fs.statSync(resolved).isDirectory() ? resolved : null
  } catch {
    return null
  }
}

function isInside(child, root) {
  const relative = path.relative(root, child)
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  )
}

/** Starts T3-adapter harnesses through code-providers.startProvider. */
function providerHarnessStarter(startProvider) {
  return (entry, input) => {
    if (entry.runtime !== "t3-provider")
      throw new CodingJobError(`${entry.name} has no Desktop runtime yet.`, {
        code: "not_ported",
      })
    return startProvider(entry.id, input.prompt, input.workspace, input.onText, {
      stateDir: input.stateDir,
      sessionId: input.sessionId,
      env: input.env,
      onEvent: input.onEvent,
      onTool: input.onTool,
      approve: input.approve,
    })
  }
}

class CodingJobDispatcher {
  constructor({
    allowedWorkspaces,
    stateDir,
    startHarness,
    cancelHarness,
    detectHarnesses = () => registry.detectHarnesses(),
    detectInference = () => resolveCliProxy(),
    approve = async () => "decline",
    env = process.env,
    maxConcurrent = 2,
    maxQueued = 16,
    maxRetained = 100,
    inferenceCacheMs = 10_000,
    now = () => Date.now(),
    createId = randomUUID,
  }) {
    if (typeof allowedWorkspaces !== "function")
      throw new Error("Coding jobs need the person's chosen project folders.")
    if (!startHarness || !cancelHarness) {
      // Lazy, so tests and capability-only hosts never load the worker path.
      const { startProvider } = require("./code-providers.cjs")
      const { cancelLocalTask } = require("./local-task.cjs")
      startHarness ??= providerHarnessStarter(startProvider)
      cancelHarness ??= cancelLocalTask
    }
    Object.assign(this, {
      allowedWorkspaces,
      stateDir,
      startHarness,
      cancelHarness,
      detectHarnesses,
      detectInference,
      approve,
      env,
      maxConcurrent,
      maxQueued,
      maxRetained,
      inferenceCacheMs,
      now,
      createId,
    })
    this.jobs = new Map()
    this.byRequest = new Map()
    this.queue = []
    this.running = new Set()
    this.listeners = new Set()
    this.inferenceCache = null
    this.closing = false
  }

  /** Jobs that are running or waiting for a slot. */
  get pending() {
    return this.running.size + this.queue.length
  }

  /** Subscribe to job changes; returns an unsubscribe function. */
  on(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(message) {
    for (const listener of this.listeners) {
      try {
        listener(message)
      } catch {
        // A presentation listener must never break job bookkeeping.
      }
    }
  }

  /** Cached CLIProxy detection, so a workflow fan-out probes once. */
  inference({ refresh = false } = {}) {
    const fresh =
      this.inferenceCache &&
      this.now() - this.inferenceCache.at < this.inferenceCacheMs
    if (!fresh || refresh) {
      const pending = Promise.resolve()
        .then(() => this.detectInference())
        .catch(() => ({
          status: {
            state: "misconfigured",
            available: false,
            baseUrl: null,
            source: null,
            models: [],
            detail: "CLIProxy detection failed.",
          },
          proxy: null,
        }))
      this.inferenceCache = { at: this.now(), pending }
    }
    return this.inferenceCache.pending
  }

  workspaceRoots() {
    const roots = []
    for (const folder of this.allowedWorkspaces() || []) {
      const resolved = realDirectory(folder)
      if (resolved && !roots.includes(resolved)) roots.push(resolved)
    }
    return roots
  }

  resolveWorkspace(requested) {
    const roots = this.workspaceRoots()
    if (!roots.length)
      throw new CodingJobError("Choose a project folder in Ditto Desktop first.", {
        code: "no_workspace",
      })
    if (requested === undefined || requested === null || requested === "") {
      if (roots.length > 1)
        throw new CodingJobError("Name the project folder for this job.")
      return roots[0]
    }
    const resolved = realDirectory(requested)
    if (!resolved || !roots.some((root) => isInside(resolved, root)))
      throw new CodingJobError(
        "Coding jobs can only run in a project folder chosen in Ditto Desktop.",
        { code: "workspace_not_allowed" }
      )
    return resolved
  }

  /**
   * Validate and queue a job. Returns its snapshot immediately; the job runs
   * when a slot is free. Throws CodingJobError for invalid or refused input.
   */
  dispatch(request) {
    if (this.closing)
      throw new CodingJobError("Ditto Desktop is closing.", {
        code: "closing",
        retryable: true,
      })
    if (!request || typeof request !== "object" || Array.isArray(request))
      throw new CodingJobError("Send a coding job request.")
    const { requestId } = request
    if (typeof requestId !== "string" || !UUID.test(requestId))
      throw new CodingJobError("A coding job needs a UUID requestId.")
    const entry = registry.resolveHarness(request.harness)
    if (!entry)
      throw new CodingJobError("Choose a supported coding harness.", {
        code: "unknown_harness",
      })
    const prompt = typeof request.prompt === "string" ? request.prompt.trim() : ""
    if (!prompt || prompt.length > MAX_PROMPT_CHARS)
      throw new CodingJobError(
        `Send a task under ${MAX_PROMPT_CHARS.toLocaleString("en-US")} characters.`
      )
    const inferenceMode = request.inference ?? "auto"
    if (!INFERENCE_MODES.has(inferenceMode))
      throw new CodingJobError("Inference must be auto, cliproxy or subscription.")
    if (
      request.model !== undefined &&
      (typeof request.model !== "string" || !SAFE_MODEL.test(request.model))
    )
      throw new CodingJobError("Model must be a plain model id.")
    const origin = {}
    if (request.origin !== undefined) {
      if (!request.origin || typeof request.origin !== "object")
        throw new CodingJobError("Origin must be an object.")
      for (const key of ["workflowId", "jobId"]) {
        const value = request.origin[key]
        if (value === undefined) continue
        if (typeof value !== "string" || !SAFE_LABEL.test(value))
          throw new CodingJobError(`origin.${key} must be a short id.`)
        origin[key] = value
      }
    }
    const timeoutMs =
      request.timeoutMs === undefined
        ? DEFAULT_TIMEOUT_MS
        : Number(request.timeoutMs)
    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs < MIN_TIMEOUT_MS ||
      timeoutMs > MAX_TIMEOUT_MS
    )
      throw new CodingJobError("timeoutMs must be between 10 seconds and 2 hours.")
    // Fingerprint what the caller sent, so a retry returns the original job
    // even if the chosen project changed in between.
    const fingerprint = JSON.stringify([
      entry.id,
      prompt,
      request.workspace ?? null,
      inferenceMode,
      request.model ?? null,
    ])
    const existing = this.jobs.get(this.byRequest.get(requestId))
    if (existing) {
      if (existing.fingerprint !== fingerprint)
        throw new CodingJobError("This requestId was already used for a different job.", {
          code: "request_conflict",
        })
      return this.snapshot(existing)
    }
    const workspace = this.resolveWorkspace(request.workspace)
    if (!entry.dispatch)
      throw new CodingJobError(
        `${entry.name} is not available for dispatched coding jobs yet.`,
        { code: "not_ported" }
      )
    if (this.running.size + this.queue.length >= this.maxConcurrent + this.maxQueued)
      throw new CodingJobError("Ditto Desktop is busy with coding jobs; retry shortly.", {
        code: "busy",
        retryable: true,
      })

    const job = {
      id: this.createId(),
      requestId,
      fingerprint,
      entry,
      prompt,
      workspace,
      model: request.model,
      timeoutMs,
      origin,
      status: "queued",
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      inference: { mode: inferenceMode, route: null, model: null, baseUrl: null, reason: null },
      output: "",
      outputTruncated: false,
      tools: 0,
      error: null,
      child: null,
      cancelRequested: false,
      approvalLifetime: new AbortController(),
      timer: null,
    }
    job.done = new Promise((resolve) => {
      job.resolveDone = resolve
    })
    this.jobs.set(job.id, job)
    this.byRequest.set(requestId, job.id)
    this.queue.push(job)
    this.emit({ type: "job", job: this.snapshot(job) })
    this.pump()
    return this.snapshot(job)
  }

  pump() {
    while (!this.closing && this.running.size < this.maxConcurrent && this.queue.length) {
      const job = this.queue.shift()
      this.running.add(job)
      void this.run(job).finally(() => {
        this.running.delete(job)
        this.pump()
      })
    }
  }

  /** Decide where this job's inference goes, without ever using Ditto credits. */
  async planInference(job) {
    const { entry } = job
    // Without an isolation plan, inherited gateway variables (for example a
    // Ditto Router base URL) would reach the CLI, so such a harness never runs.
    if (typeof entry.subscriptionEnv !== "function")
      throw new CodingJobError(`${entry.name} has no inference isolation plan yet.`, {
        code: "not_ported",
      })
    const subscription = (reason) => ({
      route: "subscription",
      env: entry.subscriptionEnv({ model: job.model }),
      model: job.model ?? null,
      baseUrl: null,
      reason,
    })
    if (job.inference.mode === "subscription") return subscription("requested")
    if (!entry.cliproxy) {
      if (job.inference.mode === "cliproxy")
        throw new CodingJobError(`${entry.name} cannot use CLIProxy inference yet.`, {
          code: "cliproxy_unsupported",
        })
      return subscription(`${entry.name} has no CLIProxy route yet.`)
    }
    const { status, proxy } = await this.inference()
    const model = proxy
      ? cliProxyModel(proxy.models, entry.cliproxy.modelPattern, job.model)
      : null
    if (!proxy || !model) {
      const reason = !proxy
        ? status.detail
        : job.model
          ? `CLIProxy does not serve ${job.model}.`
          : `CLIProxy serves no ${entry.name} model.`
      if (job.inference.mode === "cliproxy")
        throw new CodingJobError(reason, { code: "cliproxy_unavailable", retryable: true })
      return subscription(reason)
    }
    return {
      route: "cliproxy",
      env: entry.cliproxy.env({ proxy, model, env: this.env }),
      model,
      baseUrl: proxy.baseUrl,
      reason: status.detail,
    }
  }

  async run(job) {
    job.status = "running"
    job.startedAt = this.now()
    this.emit({ type: "job", job: this.snapshot(job) })
    try {
      // The person may have changed project while this job waited.
      if (!this.workspaceRoots().some((root) => isInside(job.workspace, root)))
        throw new CodingJobError("The project folder changed before this job started.", {
          code: "workspace_not_allowed",
        })
      const plan = await this.planInference(job)
      job.inference = {
        mode: job.inference.mode,
        route: plan.route,
        model: plan.model,
        baseUrl: plan.baseUrl,
        reason: plan.reason,
      }
      if (job.cancelRequested) return this.finish(job, "cancelled")
      const started = this.startHarness(job.entry, {
        prompt: job.prompt,
        workspace: job.workspace,
        stateDir: this.stateDir,
        sessionId: job.id,
        env: plan.env,
        onText: (delta) => this.appendOutput(job, delta),
        onEvent: () => {},
        onTool: () => {
          job.tools += 1
          this.emit({ type: "job", job: this.snapshot(job) })
        },
        approve: (event) => this.approve(job.entry.id, event, job.approvalLifetime.signal),
      })
      job.child = started.child
      job.timer = setTimeout(() => {
        job.error = `Coding job timed out after ${Math.round(job.timeoutMs / 1000)} seconds.`
        job.timedOut = true
        this.cancelHarness(job.child)
      }, job.timeoutMs)
      job.timer.unref?.()
      if (job.cancelRequested) this.cancelHarness(job.child)
      const result = await started.result
      if (typeof result?.text === "string" && result.text.length > job.output.length)
        job.output = result.text.slice(0, MAX_OUTPUT_CHARS)
      if (job.timedOut) return this.finish(job, "failed")
      return this.finish(job, result?.cancelled ? "cancelled" : "succeeded")
    } catch (error) {
      job.error = job.timedOut
        ? job.error
        : String(error?.message || "Coding job failed.").slice(0, 2000)
      job.errorCode = error?.code
      return this.finish(job, job.cancelRequested && !job.timedOut ? "cancelled" : "failed")
    }
  }

  appendOutput(job, delta) {
    if (typeof delta !== "string" || !delta) return
    const room = MAX_OUTPUT_CHARS - job.output.length
    if (room <= 0) {
      job.outputTruncated = true
      return
    }
    const text = delta.slice(0, room)
    if (text.length < delta.length) job.outputTruncated = true
    job.output += text
    this.emit({ type: "output", id: job.id, delta: text })
  }

  finish(job, status) {
    if (TERMINAL.has(job.status)) return this.snapshot(job)
    clearTimeout(job.timer)
    job.approvalLifetime.abort()
    job.status = status
    job.finishedAt = this.now()
    job.child = null
    const snapshot = this.snapshot(job)
    this.emit({ type: "job", job: snapshot })
    job.resolveDone(snapshot)
    this.evict()
    return snapshot
  }

  /** Forget the oldest finished jobs beyond the retention limit. */
  evict() {
    const finished = [...this.jobs.values()].filter((job) => TERMINAL.has(job.status))
    for (const job of finished.slice(0, Math.max(0, finished.length - this.maxRetained))) {
      this.jobs.delete(job.id)
      if (this.byRequest.get(job.requestId) === job.id) this.byRequest.delete(job.requestId)
    }
  }

  snapshot(job) {
    return {
      id: job.id,
      requestId: job.requestId,
      harness: job.entry.id,
      status: job.status,
      workspace: job.workspace,
      origin: { ...job.origin },
      inference: { ...job.inference },
      createdAt: new Date(job.createdAt).toISOString(),
      startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
      output: job.output,
      outputTruncated: job.outputTruncated,
      tools: job.tools,
      error: job.error,
      errorCode: job.errorCode ?? null,
    }
  }

  get(id) {
    const job = this.jobs.get(id)
    return job ? this.snapshot(job) : null
  }

  list({ workflowId } = {}) {
    return [...this.jobs.values()]
      .filter((job) => !workflowId || job.origin.workflowId === workflowId)
      .map((job) => this.snapshot(job))
      .reverse()
  }

  /** Resolves with the terminal snapshot. */
  wait(id) {
    const job = this.jobs.get(id)
    if (!job) return Promise.reject(new CodingJobError("Unknown coding job.", { code: "not_found" }))
    return job.done
  }

  cancel(id) {
    const job = this.jobs.get(id)
    if (!job || TERMINAL.has(job.status)) return false
    job.cancelRequested = true
    job.approvalLifetime.abort()
    const queued = this.queue.indexOf(job)
    if (queued !== -1) {
      this.queue.splice(queued, 1)
      this.finish(job, "cancelled")
      return true
    }
    if (job.child) this.cancelHarness(job.child)
    // Otherwise the job is still planning inference; run() checks the flag.
    return true
  }

  /** Harness and inference availability, without secrets. */
  async capabilities() {
    const { status } = await this.inference()
    return {
      harnesses: this.detectHarnesses(),
      inference: { cliproxy: status },
      workspaces: this.workspaceRoots(),
      limits: {
        maxConcurrent: this.maxConcurrent,
        maxQueued: this.maxQueued,
        maxPromptChars: MAX_PROMPT_CHARS,
        maxTimeoutMs: MAX_TIMEOUT_MS,
      },
      active: this.running.size,
      queued: this.queue.length,
    }
  }

  /**
   * Relay entry point, shaped like LocalHarness.dispatchRelayAction. Cloud
   * callers see project names rather than local paths, and only the person's
   * opt-in (`allowDispatch`) lets them start work. Reading and cancelling
   * jobs stay available so a workflow can always stop what it started.
   */
  async dispatchRelayAction(name, args = {}, { allowDispatch = false } = {}) {
    if (!RELAY_ACTIONS.includes(name))
      throw new CodingJobError("Unsupported coding job action.")
    if (!args || typeof args !== "object" || Array.isArray(args))
      throw new CodingJobError("Invalid coding job arguments.")
    switch (name) {
      case "coding_jobs.capabilities": {
        const capabilities = await this.capabilities()
        return {
          ...capabilities,
          harnesses: capabilities.harnesses.map(({ binaryPath: _path, ...rest }) => rest),
          workspaces: capabilities.workspaces.map((folder) => ({ name: path.basename(folder) })),
          dispatchEnabled: Boolean(allowDispatch),
        }
      }
      case "coding_jobs.dispatch": {
        if (!allowDispatch)
          throw new CodingJobError("Remote coding jobs are turned off on this computer.", {
            code: "disabled",
          })
        // Cloud callers never name local paths; they run in the chosen project.
        const { workspace: _workspace, ...request } = args
        return relayView(this.dispatch(request))
      }
      case "coding_jobs.get": {
        const snapshot = this.get(String(args.id ?? ""))
        if (!snapshot) throw new CodingJobError("Unknown coding job.", { code: "not_found" })
        return relayView(snapshot)
      }
      case "coding_jobs.cancel":
        return { cancelled: this.cancel(String(args.id ?? "")) }
    }
  }

  close() {
    if (this.closePromise) return this.closePromise
    this.closing = true
    for (const job of [...this.queue]) this.cancel(job.id)
    for (const job of this.running) this.cancel(job.id)
    this.closePromise = Promise.allSettled([...this.jobs.values()].map((job) => job.done)).then(
      () => undefined
    )
    return this.closePromise
  }
}

function relayView(snapshot) {
  const { workspace, output, ...rest } = snapshot
  return {
    ...rest,
    workspaceName: path.basename(workspace),
    output: output.slice(-RELAY_OUTPUT_CHARS),
    outputTruncated: snapshot.outputTruncated || output.length > RELAY_OUTPUT_CHARS,
  }
}

module.exports = {
  CODING_JOB_RELAY_ACTIONS: RELAY_ACTIONS,
  CodingJobDispatcher,
  CodingJobError,
  providerHarnessStarter,
}
