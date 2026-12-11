"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { execFile } = require("node:child_process")

/**
 * Per-job git isolation for dispatched coding jobs, the Desktop counterpart
 * of T3 orchestration's worktrees and checkpoints.
 *
 * prepare() gives a job its own worktree on a new `ditto/job-<id>` branch,
 * cut from the project's HEAD. The person's checkout, including any
 * uncommitted edits, is never touched. finalize() commits whatever the
 * harness changed to that branch (the job's checkpoint), records the diff
 * against the starting commit, and removes the worktree. A job that changed
 * nothing leaves no branch behind.
 *
 * Every git call has a timeout, never prompts, skips hooks and signing, and
 * ignores inherited GIT_* variables that would point git at another
 * repository. Operations on one repository are serialized.
 */

const GIT_TIMEOUT_MS = 60_000
const MAX_PATCH_CHARS = 64_000
const MAX_STAT_CHARS = 8_000
const MAX_FILES = 200
const MAX_BUFFER = 16 * 1024 * 1024
const FALLBACK_NAME = "Ditto Desktop"
const FALLBACK_EMAIL = "desktop@heyditto.ai"
const SCRUBBED_GIT_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CEILING_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
]

class GitIsolation {
  constructor({
    root,
    env = process.env,
    git = "git",
    timeoutMs = GIT_TIMEOUT_MS,
  }) {
    if (typeof root !== "string" || !path.isAbsolute(root))
      throw new Error("Git isolation needs an absolute state directory.")
    this.root = root
    this.git = git
    this.timeoutMs = timeoutMs
    this.env = { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" }
    for (const key of SCRUBBED_GIT_ENV) delete this.env[key]
    this.locks = new Map()
  }

  run(args, cwd) {
    return new Promise((resolve, reject) => {
      execFile(
        this.git,
        args,
        {
          cwd,
          env: this.env,
          timeout: this.timeoutMs,
          maxBuffer: MAX_BUFFER,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          if (error) {
            const detail = String(stderr || error.message || "")
              .trim()
              .split("\n")
              .slice(-1)[0]
            const failure = new Error(detail || "git failed.")
            failure.code = error.code
            return reject(failure)
          }
          resolve(String(stdout))
        }
      )
    })
  }

  /** Runs `task` after every earlier operation on the same repository. */
  serialize(repo, task) {
    const previous = this.locks.get(repo) || Promise.resolve()
    const next = previous.catch(() => {}).then(task)
    const settled = next.catch(() => {})
    this.locks.set(repo, settled)
    void settled.then(() => {
      if (this.locks.get(repo) === settled) this.locks.delete(repo)
    })
    return next
  }

  /**
   * Gives a job its own worktree. Returns { mode: "worktree", cwd, worktree,
   * repo, branch, baseCommit } or { mode: "none", cwd: workspace, reason }
   * when the folder cannot be isolated (not a repository, no commits, git
   * missing); the job then runs in the chosen folder itself.
   */
  async prepare({ jobId, workspace }) {
    let repo
    let baseCommit
    try {
      repo = (await this.run(["rev-parse", "--show-toplevel"], workspace)).trim()
      baseCommit = (await this.run(["rev-parse", "--verify", "HEAD^{commit}"], workspace)).trim()
    } catch (error) {
      const reason = /not a git repository/i.test(error.message)
        ? "The project folder is not a git repository."
        : error.code === "ENOENT"
          ? "git is not installed."
          : /HEAD|unknown revision|ambiguous argument/i.test(error.message)
            ? "The repository has no commits yet."
            : `git could not read the project: ${error.message}`
      return { mode: "none", cwd: workspace, reason }
    }
    repo = fs.realpathSync(repo)
    const subdir = path.relative(repo, workspace)
    const branch = `ditto/job-${String(jobId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 8)}`
    const worktree = path.join(this.root, String(jobId))
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 })
    await this.serialize(repo, () =>
      this.run(["worktree", "add", "--quiet", "-b", branch, worktree, baseCommit], repo)
    )
    const cwd = subdir && !subdir.startsWith("..") ? path.join(worktree, subdir) : worktree
    fs.mkdirSync(cwd, { recursive: true })
    return { mode: "worktree", cwd, worktree, repo, branch, baseCommit }
  }

  /**
   * Commits the job's changes to its branch, measures the diff and removes
   * the worktree. Returns the job result ({ branch, commit, baseCommit, stat,
   * files, patch, patchTruncated }); an unchanged job returns commit null and
   * its branch is deleted.
   */
  async finalize(isolation, { message }) {
    if (!isolation || isolation.mode !== "worktree") return null
    const { worktree, repo, branch, baseCommit } = isolation
    return this.serialize(repo, async () => {
      let commit = null
      try {
        if (fs.existsSync(worktree)) {
          await this.run(["add", "--all"], worktree)
          const staged = (await this.run(["diff", "--cached", "--name-only"], worktree)).trim()
          if (staged) {
            const identity = await this.identity(worktree)
            await this.run(
              [
                "-c",
                "commit.gpgsign=false",
                ...identity,
                "commit",
                "--quiet",
                "--no-verify",
                "-m",
                message,
              ],
              worktree
            )
          }
          // The harness may have committed, or even switched branches, itself.
          commit = (await this.run(["rev-parse", "HEAD"], worktree)).trim()
        } else {
          commit = (await this.run(["rev-parse", "--verify", `refs/heads/${branch}`], repo)).trim()
        }
      } catch (error) {
        // Keep the worktree: removing it now would throw the job's work away.
        return {
          branch,
          commit: null,
          baseCommit,
          stat: "",
          files: [],
          patch: "",
          patchTruncated: false,
          error: `Could not save the job's changes: ${error.message}`.slice(0, 500),
        }
      }
      await this.run(["worktree", "remove", "--force", worktree], repo).catch(() => {
        fs.rmSync(worktree, { recursive: true, force: true })
        return this.run(["worktree", "prune"], repo).catch(() => {})
      })
      if (commit && commit !== baseCommit)
        await this.run(["branch", "--force", branch, commit], repo).catch(() => {})
      if (!commit || commit === baseCommit) {
        await this.run(["branch", "-D", branch], repo).catch(() => {})
        return {
          branch: null,
          commit: null,
          baseCommit,
          stat: "",
          files: [],
          patch: "",
          patchTruncated: false,
        }
      }
      const range = `${baseCommit}..${commit}`
      const [stat, names, patch] = await Promise.all([
        this.run(["diff", "--stat", "--no-color", range], repo),
        this.run(["diff", "--name-status", "--no-color", "-M", range], repo),
        this.run(["diff", "--no-color", "--no-ext-diff", range], repo),
      ])
      const files = names
        .split("\n")
        .filter(Boolean)
        .slice(0, MAX_FILES)
        .map((line) => {
          const [status, ...paths] = line.split("\t")
          return { status: status.charAt(0), path: paths[paths.length - 1] }
        })
      return {
        branch,
        commit,
        baseCommit,
        stat: stat.trim().slice(0, MAX_STAT_CHARS),
        files,
        patch: patch.slice(0, MAX_PATCH_CHARS),
        patchTruncated: patch.length > MAX_PATCH_CHARS,
      }
    })
  }

  /** The repository's own author when configured, otherwise a neutral one. */
  async identity(cwd) {
    const read = (key) => this.run(["config", "--get", key], cwd).then((value) => value.trim(), () => "")
    const [name, email] = await Promise.all([read("user.name"), read("user.email")])
    return [
      ...(name ? [] : ["-c", `user.name=${FALLBACK_NAME}`]),
      ...(email ? [] : ["-c", `user.email=${FALLBACK_EMAIL}`]),
    ]
  }
}

module.exports = { GitIsolation, MAX_PATCH_CHARS }
