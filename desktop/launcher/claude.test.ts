import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { type ClaudeOptions, runHelper, sendToClaude } from "./claude"
import { claudeProblem, MAX_LINK_PROMPT } from "./claudeView"
import { buildView, type ViewInput } from "./view"

const claude = { id: "/Applications/Claude.app", name: "Claude" }
const view = (input: Partial<ViewInput>) =>
  buildView({
    text: "",
    asking: false,
    settingsOpen: false,
    connected: true,
    files: [],
    to: null,
    chats: { apps: [], chats: [], loading: false },
    apps: [claude, { id: "/Applications/Clock.app", name: "Clock" }],
    profiles: [],
    profileStep: null,
    agents: [],
    results: [],
    usage: { items: {}, learned: {} },
    settings: { shortcut: "Command+Space" },
    shortcutActive: true,
    spotlight: "none",
    now: Date.UTC(2026, 11, 1),
    ...input,
  }).groups.flatMap((group) => group.rows)

describe("Claude in the launcher", () => {
  it("opens with Enter and takes a prompt with Tab, only on Claude", () => {
    const [first] = view({ text: "cla" })
    expect(first.action).toEqual({ type: "open-app", id: claude.id })
    expect(first.tab?.action).toEqual({
      type: "write-claude",
      appId: claude.id,
    })
    expect(view({ text: "clock" })[0].tab).toBeUndefined()
  })

  it("sends to the open conversation unless a new chat is picked", () => {
    const rows = view({
      text: "hello",
      to: { step: "claude", appId: claude.id },
    })
    expect(rows.map((row) => row.action)).toEqual([
      { type: "send-claude", target: "current" },
      { type: "send-claude", target: "new" },
    ])
  })

  it("says what is in the way before sending", () => {
    const long = "a".repeat(MAX_LINK_PROMPT + 5)
    expect(claudeProblem("current", "hi", 1)).toMatch(/text only/)
    expect(claudeProblem("new", long, 0)).toMatch(/^5 characters too long/)
    expect(claudeProblem("current", long, 0)).toBe("")
  })
})

describe("sending to Claude", () => {
  const send = async (
    target: "current" | "new",
    more: Partial<ClaudeOptions> = {}
  ) => {
    const options = {
      helper: "/helper",
      openExternal: vi.fn(async () => {}),
      allowed: vi.fn(() => true),
      run: vi.fn(async () => "sent"),
      ...more,
    }
    return {
      ...options,
      outcome: await sendToClaude(target, "a & b?\n#2", options),
    }
  }

  it("fills in a new chat without any permission", async () => {
    const { outcome, openExternal, allowed, run } = await send("new")
    expect(outcome).toEqual({ sent: true })
    expect(openExternal).toHaveBeenCalledWith(
      "claude://claude.ai/new?q=a%20%26%20b%3F%0A%232"
    )
    expect(allowed).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it("asks for permission instead of typing without it", async () => {
    const { outcome, allowed, run } = await send("current", {
      allowed: vi.fn(() => false),
    })
    expect(outcome).toMatchObject({ sent: false, needsPermission: true })
    expect(allowed).toHaveBeenLastCalledWith(true)
    expect(run).not.toHaveBeenCalled()
  })

  it("only calls it sent when the helper saw it go", async () => {
    expect((await send("current")).outcome).toEqual({ sent: true })
    for (const [code, problem] of [
      ["draft", /unsent draft/],
      ["unsure", /may not have sent/],
      ["anything else", /didn’t reach/],
    ] as const) {
      const { outcome } = await send("current", { run: async () => code })
      expect(outcome).toMatchObject({
        sent: false,
        problem: expect.stringMatching(problem),
      })
    }
  })

  it("hands the message to the helper on stdin, never as an argument", async () => {
    const dir = await mkdtemp(join(tmpdir(), "launcher-claude-"))
    try {
      const helper = join(dir, "helper")
      await writeFile(
        helper,
        `#!/bin/sh\necho "$@" > "${dir}/args"\ncat > "${dir}/stdin"\necho '{"result":"sent"}'\n`
      )
      await chmod(helper, 0o755)
      expect(await runHelper(helper, "secret\nline")).toBe("sent")
      expect(await readFile(join(dir, "stdin"), "utf8")).toBe("secret\nline")
      expect(await readFile(join(dir, "args"), "utf8")).toBe(
        "prompt com.anthropic.claudefordesktop\n"
      )
      expect(await runHelper(join(dir, "missing"), "x")).toBe("failed")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
