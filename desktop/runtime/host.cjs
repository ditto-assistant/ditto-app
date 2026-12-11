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
const {
  CodingJobDispatcher,
  providerHarnessStarter,
} = require("./src/coding-jobs.cjs")

const WORKSPACE_SETTING = "selectedWorkspace"

// A project is identified by its resolved path AND the directory itself. A folder
// deleted and recreated (or swapped for a symlink to elsewhere) at the same path
// is a different project and must be chosen again, never silently reused.
function workspaceIdentity(folder) {
  const resolved = projectFolder(folder)
  if (!resolved) return null
  const stat = fs.statSync(resolved, { bigint: true })
  return { path: resolved, dev: String(stat.dev), ino: String(stat.ino) }
}

function sameWorkspace(saved) {
  if (!saved || typeof saved.path !== "string") return false
  const current = workspaceIdentity(saved.path)
  return Boolean(
    current &&
    current.path === saved.path &&
    current.dev === saved.dev &&
    current.ino === saved.ino
  )
}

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
    jobOptions = {},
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
    this.workspaceIdentity = null
    this.workspaceReplaced = false
    // Dispatched coding jobs (workflow engine) share this host's project
    // choice, provider runtime and shutdown drain. They deliberately do not
    // reuse the interactive approval dialog: unattended work declines
    // permission requests until a job-specific policy exists. Nothing
    // dispatches until a caller is wired; constructing it starts no work.
    this.jobs = new CodingJobDispatcher({
      allowedWorkspaces: () => {
        const workspace = this.currentWorkspace()
        return workspace ? [workspace] : []
      },
      stateDir: path.join(this.home, "provider-runtime"),
      startHarness: providerHarnessStarter((...args) =>
        this.startProvider(...args)
      ),
      cancelHarness: (child) => this.cancelTask(child),
      ...jobOptions,
    })
    const saved = this.store.getSetting(WORKSPACE_SETTING, null)
    if (saved && sameWorkspace(saved)) {
      this.workspace = saved.path
      this.workspaceIdentity = saved
    } else if (saved) {
      // Keep the record out of the way, but tell the person why it is gone.
      this.store.setSetting(WORKSPACE_SETTING, null)
      this.workspaceReplaced = true
    }
    // Reopening never reruns a task, including one interrupted before its first output.
    this.store.db
      .prepare(
        "UPDATE pi_runs SET status='interrupted',finished_at=? WHERE status='running'"
      )
      .run(new Date().toISOString())
  }
  /** The selected project, revalidated; null when it was removed or replaced. */
  currentWorkspace() {
    if (this.workspace && !sameWorkspace(this.workspaceIdentity)) return null
    return this.workspace
  }
  status() {
    return {
      workspace: this.workspace,
      workspaceReplaced: this.workspaceReplaced,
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
    if (this.active.size || this.jobs.pending)
      throw new Error("Stop local tasks before changing project.")
    const identity = workspaceIdentity(folder)
    if (!identity) throw new Error("Choose a project folder.")
    this.workspace = identity.path
    this.workspaceIdentity = identity
    this.workspaceReplaced = false
    this.store.setSetting(WORKSPACE_SETTING, identity)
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
    if (!sameWorkspace(this.workspaceIdentity)) {
      this.workspace = null
      this.workspaceIdentity = null
      this.workspaceReplaced = true
      this.store.setSetting(WORKSPACE_SETTING, null)
      throw new Error("Choose the project folder again.")
    }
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
      await Promise.allSettled([
        ...[...this.active.values()].map((task) => task.settled),
        this.jobs.close(),
      ])
      this.store.close()
    })()
    return this.closePromise
  }
}

module.exports = { LocalRuntime }
