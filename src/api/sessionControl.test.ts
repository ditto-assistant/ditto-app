import { beforeEach, describe, expect, it, vi } from "vitest"
import { ErrorPaymentRequired } from "@/types/errors"
import {
  answerSessionPrompt,
  CHAT_SESSION_PROJECT,
  CommandCatalogSchema,
  commandUnavailable,
  filterCommands,
  HarnessNameSchema,
  HostListSchema,
  HostSessionStartResultSchema,
  isRemoteControlTierError,
  parseCommandInput,
  placementLabel,
  RemoteControlTierError,
  type SessionCommand,
  SessionControlSchema,
  SessionModeSchema,
  sessionPath,
  startHostSession,
  submitSessionTurn,
  SubmitTurnResponseSchema,
} from "./sessionControl"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

describe("sessionControl API", () => {
  it("preserves exact-session readiness separately from device presence and queued receipts", () => {
    const parsed = SessionControlSchema.parse({
      placement: { kind: "local", hostId: "device" },
      host: { id: "device", name: "Mac mini", kind: "cli", online: true },
      online: false,
      lastTurn: { turnId: "t", status: "host_offline", queued: true },
    })
    expect(parsed.host?.online).toBe(true)
    expect(parsed.online).toBe(false)
    expect(parsed.lastTurn?.queued).toBe(true)
    expect(
      SubmitTurnResponseSchema.parse({
        turnId: "t",
        status: "host_offline",
        queued: false,
      }).queued
    ).toBe(false)
  })
  beforeEach(() => {
    mocks.fetchDittoAPI.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("parses a local placement with its host and explicit turn status", () => {
    const parsed = SessionControlSchema.parse({
      placement: { kind: "local", hostId: "h1" },
      host: {
        id: "h1",
        name: "MacBook",
        kind: "cli",
        online: true,
        lastSeenAt: null,
      },
      mode: "tui",
      lastTurn: { turnId: "t1", status: "running" },
    })
    expect(parsed.placement.kind).toBe("local")
    expect(parsed.host?.name).toBe("MacBook")
    expect(parsed.lastTurn?.status).toBe("running")
    expect(placementLabel(parsed)).toBe("MacBook")
    expect(placementLabel({ placement: { kind: "cloud" } } as never)).toBe(
      "Ditto Code"
    )
  })

  it.each(["something_new", undefined])(
    "never treats an unrecognized turn status (%s) as successful completion",
    (status) => {
      const parsed = SessionControlSchema.parse({
        placement: { kind: "local", hostId: "h1" },
        lastTurn: { turnId: "t1", status },
        pendingPrompt: { promptId: "p1", kind: "permission", text: "Allow?" },
      })
      expect(parsed.lastTurn?.status).toBe("unknown")
      expect(parsed.lastTurn?.turnId).toBe("t1")
      expect(parsed.placement).toEqual({ kind: "local", hostId: "h1" })
      expect(parsed.pendingPrompt?.promptId).toBe("p1")
    }
  )

  it("encodes the thread id in the session path", () => {
    expect(sessionPath("external:inference-abc")).toBe(
      "/api/v5/sessions/external%3Ainference-abc"
    )
    expect(sessionPath("thread/1")).toBe("/api/v5/sessions/thread%2F1")
  })

  it("posts a turn with text and attachment ids", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      turnId: "t9",
      status: "delivered",
    })
    const res = await submitSessionTurn("thread-1", {
      text: "run the tests",
      attachmentIds: ["file-a", "file-b"],
    })
    expect(res).toEqual({ turnId: "t9", status: "delivered" })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/sessions/thread-1/turns",
      expect.anything(),
      {
        method: "POST",
        body: { text: "run the tests", attachmentIds: ["file-a", "file-b"] },
      }
    )
  })

  it("maps a 402 into RemoteControlTierError", async () => {
    mocks.fetchDittoAPIOrThrow.mockRejectedValue(ErrorPaymentRequired)
    await expect(
      submitSessionTurn("thread-1", { text: "x", attachmentIds: [] })
    ).rejects.toBeInstanceOf(RemoteControlTierError)
    expect(isRemoteControlTierError(ErrorPaymentRequired)).toBe(true)
    expect(isRemoteControlTierError(new Error("nope"))).toBe(false)
  })

  it("parses hosts with their sessions", () => {
    const parsed = HostListSchema.parse({
      hosts: [
        {
          id: "h1",
          name: "MacBook",
          kind: "cli",
          online: true,
          sessions: [{ threadId: "t1", harness: "claude-code" }],
        },
        { id: "h2", name: "Mini", kind: "desktop", online: false },
      ],
    })
    expect(parsed.hosts).toHaveLength(2)
    expect(parsed.hosts[0].sessions[0].threadId).toBe("t1")
    expect(parsed.hosts[1].sessions).toEqual([])
  })

  it("parses a pending prompt and an unsupported last turn", () => {
    const parsed = SessionControlSchema.parse({
      placement: { kind: "local", hostId: "h1" },
      lastTurn: {
        turnId: "t9",
        status: "unsupported",
        reason: "/model is interactive",
      },
      pendingPrompt: {
        promptId: "p1",
        kind: "permission",
        text: "Allow Bash?",
        options: [{ id: "allow", label: "Allow" }],
        default: "allow",
      },
    })
    expect(parsed.lastTurn?.status).toBe("unsupported")
    expect(parsed.pendingPrompt?.kind).toBe("permission")
    expect(parsed.pendingPrompt?.options?.[0].id).toBe("allow")
  })

  it("parses the command catalog with defaults and posts prompt answers", async () => {
    const catalog = CommandCatalogSchema.parse({
      mode: "headless",
      commands: [{ name: "compact", source: "builtin" }],
    })
    expect(catalog.commands[0]).toMatchObject({
      name: "compact",
      description: "",
      headless: true,
    })

    mocks.fetchDittoAPIOrThrow.mockResolvedValue({ status: "answered" })
    await answerSessionPrompt("thread-1", "p 1", "allow")
    expect(mocks.fetchDittoAPIOrThrow.mock.calls[0][0]).toBe(
      "/api/v5/sessions/thread-1/prompts/p%201/answer"
    )
    expect(mocks.fetchDittoAPIOrThrow.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { value: "allow" },
    })
  })

  it("posts command turns with kind and command", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      turnId: "t1",
      status: "delivered",
    })
    await submitSessionTurn("thread-1", {
      text: "/review-pr 42",
      attachmentIds: [],
      kind: "command",
      command: { name: "review-pr", args: "42" },
    })
    expect(mocks.fetchDittoAPIOrThrow.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {
        text: "/review-pr 42",
        attachmentIds: [],
        kind: "command",
        command: { name: "review-pr", args: "42" },
      },
    })
  })

  it("parses /command input", () => {
    expect(parseCommandInput("/review-pr 42 --strict")).toEqual({
      name: "review-pr",
      args: "42 --strict",
    })
    expect(parseCommandInput("  /compact  ")).toEqual({
      name: "compact",
      args: "",
    })
    expect(parseCommandInput("compact")).toBeNull()
    expect(parseCommandInput("/")).toBeNull()
    expect(parseCommandInput("//nope")).toBeNull()
  })

  it("orders the palette skills and custom first, fuzzy-filters, and flags TUI-only commands when headless", () => {
    const catalog: SessionCommand[] = [
      {
        name: "compact",
        description: "Compact context",
        source: "builtin",
        headless: true,
      },
      {
        name: "review-pr",
        description: "Review a PR",
        source: "skill",
        headless: true,
      },
      {
        name: "deploy",
        description: "Deploy a preview",
        source: "custom",
        headless: false,
      },
      {
        name: "clear",
        description: "Fresh conversation",
        source: "builtin",
        headless: true,
      },
      {
        name: "plan",
        description: "Plan mode",
        source: "plugin",
        headless: false,
      },
    ]
    expect(filterCommands(catalog, "").map((c) => c.name)).toEqual([
      "review-pr",
      "deploy",
      "plan",
      "clear",
      "compact",
    ])
    expect(filterCommands(catalog, "rvw").map((c) => c.name)).toEqual([
      "review-pr",
    ])
    expect(filterCommands(catalog, "c").map((c) => c.name)).toEqual([
      "clear",
      "compact",
    ])
    expect(filterCommands(catalog, "zzz")).toEqual([])
    expect(commandUnavailable(catalog[2], "headless")).toBe(true)
    expect(commandUnavailable(catalog[2], "tui")).toBe(false)
    expect(commandUnavailable(catalog[1], "headless")).toBe(false)
  })
})

it.each(["running", "finished"])(
  "accepts an admitted %s response through the real submit schema",
  async (status) => {
    mocks.fetchDittoAPIOrThrow.mockImplementation(
      async (_route: string, schema: { parse: (value: unknown) => unknown }) =>
        schema.parse({ turnId: "already-admitted", status })
    )
    const result = await submitSessionTurn("thread", {
      text: "one prompt",
      attachmentIds: [],
      kind: "prompt",
    })
    expect(result).toEqual({ turnId: "already-admitted", status })
  }
)

describe("BYOS chat & hybrid session start schemas", () => {
  beforeEach(() => {
    mocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("recognizes gemini alongside claude-code, codex and grok", () => {
    for (const h of ["claude-code", "gemini", "grok", "codex"]) {
      expect(HarnessNameSchema.parse(h)).toBe(h)
    }
    expect(SessionModeSchema.parse("chat")).toBe("chat")
    expect(SessionModeSchema.parse("coding")).toBe("coding")
  })

  it("starts a BYOS chat session without a local project", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      threadId: "thread-gemini-1",
      sessionId: "sess-gemini-1",
      hostId: "host-1",
      sessionMode: "chat",
    })
    const res = await startHostSession("host-1", {
      harness: "gemini",
      sessionMode: "chat",
      project: CHAT_SESSION_PROJECT,
      inference: "native",
      prompt: "Check my schedule",
      requestId: "11111111-1111-4111-8111-111111111111",
    })
    expect(HostSessionStartResultSchema.parse(res)).toEqual({
      threadId: "thread-gemini-1",
      sessionId: "sess-gemini-1",
      hostId: "host-1",
      sessionMode: "chat",
    })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/hosts/host-1/sessions",
      HostSessionStartResultSchema,
      {
        method: "POST",
        body: {
          harness: "gemini",
          sessionMode: "chat",
          project: "__ditto_chat__",
          inference: "native",
          prompt: "Check my schedule",
          requestId: "11111111-1111-4111-8111-111111111111",
        },
      }
    )
  })
})
