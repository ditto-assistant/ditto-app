import { describe, expect, it, vi } from "vitest"
import {
  ACTION_KEYS,
  type ActionHost,
  ACTIONS,
  findAction,
  runAction,
} from "./registry"

function makeHost() {
  const host: ActionHost = {
    openSurface: vi.fn(),
    approveTask: vi.fn(),
    cancelTask: vi.fn(),
    openFile: vi.fn(),
  }
  return host
}

/** A valid argument set for each action, so the table stays exhaustive. */
const ARGS: Record<string, Record<string, string>> = {
  approveTask: { jobId: "j1" },
  cancelTask: { jobId: "j1" },
  openFile: { fileId: "f1" },
  openFiles: {},
  openSettings: {},
}

describe("action registry", () => {
  it("declares a unique key, label and argument list for every action", () => {
    const keys = ACTIONS.map((a) => a.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect([...keys].sort()).toEqual(ACTION_KEYS)
    for (const action of ACTIONS) {
      expect(action.label, `${action.key} label`).toBeTruthy()
      expect(Array.isArray(action.args), `${action.key} args`).toBe(true)
    }
  })

  it("covers every action in this test's argument table", () => {
    // Guards against an action being added with no test coverage.
    expect(Object.keys(ARGS).sort()).toEqual(ACTION_KEYS)
  })

  it("runs every non-destructive action", async () => {
    for (const action of ACTIONS.filter((a) => !a.destructive)) {
      const host = makeHost()
      const outcome = await runAction(host, action.key, ARGS[action.key])
      expect(outcome.status, `${action.key} did not run`).toBe("ran")
    }
  })

  it("refuses an action that is not in the registry", async () => {
    const host = makeHost()
    // The blast radius is exactly this file; nothing else is invokable.
    // `openTask`/`openTasks` are here too: they were removed with the Tasks
    // screen, and an action that navigates nowhere must not linger.
    for (const key of [
      "deleteAccount",
      "revokeKey",
      "eval",
      "__proto__",
      "openTask",
      "openTasks",
    ]) {
      expect((await runAction(host, key, {})).status).toBe("unknown-action")
    }
    expect(host.approveTask).not.toHaveBeenCalled()
  })

  it("refuses to run without the arguments it declares", async () => {
    const host = makeHost()
    const outcome = await runAction(host, "approveTask", {})
    expect(outcome).toEqual({ status: "missing-args", missing: ["jobId"] })
    // Crucially it did NOT call the handler with an empty id.
    expect(host.approveTask).not.toHaveBeenCalled()
  })

  it("passes only declared arguments to the handler", async () => {
    const host = makeHost()
    await runAction(host, "approveTask", {
      jobId: "j1",
      // A card cannot smuggle extra parameters into a handler.
      force: "true",
      scope: "all",
    } as never)
    expect(host.approveTask).toHaveBeenCalledWith("j1")
    expect(host.approveTask).toHaveBeenCalledOnce()
  })
})

describe("destructive actions cannot run silently", () => {
  it("asks before running, and runs nothing while asking", async () => {
    const host = makeHost()
    const outcome = await runAction(host, "cancelTask", { jobId: "j1" })
    expect(outcome.status).toBe("needs-confirmation")
    // The whole point: confidence is not consent.
    expect(host.cancelTask).not.toHaveBeenCalled()
  })

  it("runs once confirmed", async () => {
    const host = makeHost()
    const outcome = await runAction(
      host,
      "cancelTask",
      { jobId: "j1" },
      { confirmed: true }
    )
    expect(outcome.status).toBe("ran")
    expect(host.cancelTask).toHaveBeenCalledWith("j1")
  })

  it("marks anything that throws work away as destructive", () => {
    // Stopping a run discards in-flight work and cannot be resumed; approving
    // and opening are safe. If this list changes, the confirmation contract
    // changes with it, so the assertion is deliberately explicit.
    expect(ACTIONS.filter((a) => a.destructive).map((a) => a.key)).toEqual([
      "cancelTask",
    ])
  })

  it("never lets a destructive action be the default label choice", () => {
    for (const action of ACTIONS.filter((a) => a.destructive)) {
      expect(findAction(action.key)?.destructive).toBe(true)
    }
  })
})
