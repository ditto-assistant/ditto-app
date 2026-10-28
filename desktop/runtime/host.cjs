const fs = require("node:fs")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { MemoryStore } = require("./src/memory.cjs")
const { projectFolder } = require("./src/workspace.cjs")
const {
  providerAvailability,
  startProvider,
} = require("./src/code-providers.cjs")
const { cancelLocalTask } = require("./src/local-task.cjs")

// The host owns one isolated data directory. Imported legacy data is never opened here.
class LocalRuntime {
  constructor({
    home,
    emit = () => {},
    Store = MemoryStore,
    start = startProvider,
    cancel = cancelLocalTask,
    providers = providerAvailability,
    approve = async () => "decline",
  }) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    this.home = fs.realpathSync(home)
    this.store = new Store(this.home)
    this.emit = emit
    this.startProvider = start
    this.cancelTask = cancel
    this.providers = providers
    this.approve = approve
    this.active = new Map()
    this.closing = false
    this.workspace = null
    // Reopening never reruns a task, including one interrupted before its first output.
    this.store.db
      .prepare(
        "UPDATE pi_runs SET status='interrupted',finished_at=? WHERE status='running'"
      )
      .run(new Date().toISOString())
  }
  status() {
    return {
      workspace: this.workspace,
      providers: this.providers(),
      runs: this.workspace
        ? this.store.db
            .prepare(
              "SELECT id,started_at,finished_at,workspace,prompt,response,status,provider,session_id FROM pi_runs WHERE workspace=? ORDER BY id DESC LIMIT 20"
            )
            .all(this.workspace)
        : [],
      active: [...this.active.keys()],
    }
  }
  selectWorkspace(folder) {
    if (this.active.size)
      throw new Error("Stop local tasks before changing project.")
    const resolved = projectFolder(folder)
    if (!resolved) throw new Error("Choose a project folder.")
    this.workspace = resolved
    return this.status()
  }
  run(provider, question, sessionId = randomUUID()) {
    if (this.closing) throw new Error("Local runtime is closing.")
    if (!this.workspace) throw new Error("Choose a project folder.")
    if (!["codex", "claude", "cursor", "grok"].includes(provider))
      throw new Error("Choose a coding engine.")
    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 12000
    )
      throw new Error("Enter a task under 12,000 characters.")
    if (this.active.size >= 4)
      throw new Error("Wait for a local task to finish.")
    if (typeof sessionId !== "string" || !/^[a-f0-9-]{36}$/i.test(sessionId))
      throw new Error("Start a new local conversation.")
    const previous = this.store.piSession(sessionId)
    if (
      previous &&
      (previous.workspace !== this.workspace || previous.provider !== provider)
    )
      throw new Error(
        "Start a new conversation after changing project or engine."
      )
    if ([...this.active.values()].some((task) => task.sessionId === sessionId))
      throw new Error("Wait for this conversation's current task.")
    // A removed/replaced project must not silently run against another folder.
    if (projectFolder(this.workspace) !== this.workspace)
      throw new Error("Choose the project folder again.")
    const workspace = this.workspace
    const id = this.store.startPiRun(workspace, question, provider, sessionId)
    const resumeKey = `provider-session:${sessionId}`
    const approvalLifetime = new AbortController()
    let text = ""
    let run
    const publish = () => {
      this.store.db
        .prepare("UPDATE pi_runs SET response=? WHERE id=?")
        .run(text, id)
      this.emit({ id, type: "text", text })
    }
    try {
      run = this.startProvider(
        provider,
        question,
        workspace,
        (delta) => {
          text = (text + delta).slice(0, 200000)
          publish()
        },
        {
          stateDir: path.join(this.home, "provider-runtime"),
          sessionId,
          resumeCursor: this.store.getSetting(resumeKey, null),
          onResumeCursor: (cursor) => this.store.setSetting(resumeKey, cursor),
          onTool: (tool) => this.emit({ id, type: "tool", tool }),
          approve: (event) =>
            this.approve(provider, event, approvalLifetime.signal),
        }
      )
    } catch (error) {
      this.store.finishPiRun(id, "error", text, String(error))
      this.emit({ id, type: "error" })
      throw error
    }
    const task = {
      child: run.child,
      settled: null,
      sessionId,
      approvalLifetime,
    }
    this.active.set(id, task)
    task.settled = run.result
      .then(
        (result) => {
          if (result.resumeCursor)
            this.store.setSetting(resumeKey, result.resumeCursor)
          text = result.text || text
          const status = result.cancelled ? "cancelled" : "done"
          this.store.finishPiRun(id, status, text)
          this.emit({ id, type: status, text })
        },
        (error) => {
          this.store.finishPiRun(id, "error", text, String(error))
          this.emit({ id, type: "error", text })
        }
      )
      .finally(() => {
        approvalLifetime.abort()
        this.active.delete(id)
      })
    return { id, sessionId }
  }
  cancel(id) {
    if (!Number.isSafeInteger(id)) throw new Error("Choose a local task.")
    const task = this.active.get(id)
    task?.approvalLifetime.abort()
    return this.cancelTask(task?.child)
  }
  close() {
    if (this.closePromise) return this.closePromise
    this.closing = true
    this.closePromise = (async () => {
      for (const task of this.active.values()) {
        task.approvalLifetime.abort()
        this.cancelTask(task.child)
      }
      await Promise.allSettled(
        [...this.active.values()].map((task) => task.settled)
      )
      this.store.close()
    })()
    return this.closePromise
  }
}

module.exports = { LocalRuntime }
