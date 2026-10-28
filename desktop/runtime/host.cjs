const fs = require("node:fs")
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
  }) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    this.home = fs.realpathSync(home)
    this.store = new Store(this.home)
    this.emit = emit
    this.startProvider = start
    this.cancelTask = cancel
    this.providers = providers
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
        ? this.store
            .recentPiRuns(100)
            .filter((r) => r.workspace === this.workspace)
            .slice(0, 20)
            .map(({ error: _error, ...run }) => run)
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
  run(provider, question) {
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
    // A removed/replaced project must not silently run against another folder.
    if (projectFolder(this.workspace) !== this.workspace)
      throw new Error("Choose the project folder again.")
    const workspace = this.workspace
    const id = this.store.startPiRun(workspace, question, provider)
    let text = ""
    let run
    const publish = () => {
      this.store.db
        .prepare("UPDATE pi_runs SET response=? WHERE id=?")
        .run(text, id)
      this.emit({ id, type: "text", text })
    }
    try {
      run = this.startProvider(provider, question, workspace, (delta) => {
        text = (text + delta).slice(0, 200000)
        publish()
      })
    } catch (error) {
      this.store.finishPiRun(id, "error", text, String(error))
      this.emit({ id, type: "error" })
      throw error
    }
    const task = { child: run.child, settled: null }
    this.active.set(id, task)
    task.settled = run.result
      .then(
        (result) => {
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
      .finally(() => this.active.delete(id))
    return { id }
  }
  cancel(id) {
    if (!Number.isSafeInteger(id)) throw new Error("Choose a local task.")
    return this.cancelTask(this.active.get(id)?.child)
  }
  close() {
    if (this.closePromise) return this.closePromise
    this.closing = true
    this.closePromise = (async () => {
      for (const task of this.active.values()) this.cancelTask(task.child)
      await Promise.allSettled(
        [...this.active.values()].map((task) => task.settled)
      )
      this.store.close()
    })()
    return this.closePromise
  }
}

module.exports = { LocalRuntime }
