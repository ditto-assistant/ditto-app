import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  activeGraphIsStudent,
  cachedStudentPrivateThreadId,
  clearStudentPrivateThreadCache,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  isActiveStudentSpaceKg,
  isStudentSharedThreadId,
  pickStudentTargetAgent,
  shouldRedirectStudentThread,
  syncActiveStudentSpaceKgID,
} from "./studentPrivateThread"

const apiMocks = vi.hoisted(() => ({
  createChatAgentThread: vi.fn(),
}))

vi.mock("@/api/chatAgents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chatAgents")>()
  return {
    ...actual,
    createChatAgentThread: apiMocks.createChatAgentThread,
  }
})

const coachAgent = ChatAgentSchema.parse({
  id: "agent-coach",
  name: "Course Coach",
  kind: "agent",
  mainThreadId: "coach-shared-main",
  kgId: "app_test-course_owner",
  metadata: { agentProfile: "course_coach" },
})

const mainAgent = ChatAgentSchema.parse({
  id: "main:app_test-course_owner",
  name: "Test Course",
  kind: "main",
  mainThreadId: "main:app_test-course_owner",
  kgId: "app_test-course_owner",
})

const privateSession: Session = {
  id: "student-priv-1",
  type: "chat",
  title: "Course Coach",
  status: "active",
  pinned: false,
  agentId: "agent-coach",
  threadKind: "normal",
  visibility: "private",
  kgID: "app_test-course_owner",
  createdAt: "2026-12-15T10:00:00Z",
  updatedAt: "2026-12-15T10:00:00Z",
}

const otherSpacePrivateSession: Session = {
  ...privateSession,
  id: "other-space-priv-1",
  kgID: "app_other-course_owner",
}

describe("studentPrivateThread", () => {
  beforeEach(() => {
    clearStudentPrivateThreadCache()
    syncActiveStudentSpaceKgID(null)
    apiMocks.createChatAgentThread.mockReset()
  })

  it("identifies student Spaces via isStudent or role", () => {
    expect(activeGraphIsStudent({ isStudent: true })).toBe(true)
    expect(activeGraphIsStudent({ role: "student" })).toBe(true)
    expect(activeGraphIsStudent({ role: "owner" })).toBe(false)
    expect(activeGraphIsStudent(undefined)).toBe(false)
  })

  it("classifies shared targets and fails closed while directory is empty or pending", () => {
    const agents = [mainAgent, coachAgent]
    expect(
      isStudentSharedThreadId(null, agents, [], "app_test-course_owner")
    ).toBe(true)
    expect(
      isStudentSharedThreadId("main", agents, [], "app_test-course_owner")
    ).toBe(true)
    expect(
      isStudentSharedThreadId(
        "main:app_test-course_owner",
        agents,
        [],
        "app_test-course_owner"
      )
    ).toBe(true)
    expect(
      isStudentSharedThreadId(
        "coach-shared-main",
        agents,
        [],
        "app_test-course_owner"
      )
    ).toBe(true)
    expect(
      isStudentSharedThreadId(
        "agent-coach",
        agents,
        [],
        "app_test-course_owner"
      )
    ).toBe(true)
    // Deep-linked shared thread while directory has not populated yet fails closed.
    expect(
      isStudentSharedThreadId(
        "coach-shared-main",
        [],
        [],
        "app_test-course_owner"
      )
    ).toBe(true)
    expect(
      isStudentSharedThreadId(
        "unknown-thread",
        agents,
        [],
        "app_test-course_owner",
        true
      )
    ).toBe(true)
    // Known private session in the active Space is allowed immediately.
    expect(
      isStudentSharedThreadId(
        "student-priv-1",
        agents,
        [privateSession],
        "app_test-course_owner"
      )
    ).toBe(false)
    // Do not trust private-session matches when active Space kgID is undefined.
    expect(
      isStudentSharedThreadId(
        "other-space-priv-1",
        [],
        [otherSpacePrivateSession],
        undefined,
        true
      )
    ).toBe(true)
    // Nonempty sessions with agents still pending fails closed on unknown IDs.
    expect(
      isStudentSharedThreadId(
        "coach-shared-main",
        [],
        [privateSession],
        "app_test-course_owner",
        true
      )
    ).toBe(true)
    // Redirect helper only redirects root/main or positively identified shared threads,
    // leaving unknown non-root deep links alone while sessions are still loading.
    expect(
      shouldRedirectStudentThread(
        "student-private-deep-link",
        agents,
        [],
        "app_test-course_owner"
      )
    ).toBe(false)
    expect(
      shouldRedirectStudentThread(
        "coach-shared-main",
        agents,
        [],
        "app_test-course_owner"
      )
    ).toBe(true)
    expect(
      shouldRedirectStudentThread(null, agents, [], "app_test-course_owner")
    ).toBe(true)
  })

  it("prefers Course Coach when landing on Space root and matches direct agent IDs", () => {
    expect(pickStudentTargetAgent(null, [mainAgent, coachAgent])?.id).toBe(
      "agent-coach"
    )
    expect(
      pickStudentTargetAgent("coach-shared-main", [mainAgent, coachAgent])?.id
    ).toBe("agent-coach")
  })

  it("scopes private session lookup strictly to the active Space kgID", () => {
    const mixed = [otherSpacePrivateSession, privateSession]
    expect(
      findStudentPrivateSessionForAgent(
        "agent-coach",
        mixed,
        "app_test-course_owner"
      )?.id
    ).toBe("student-priv-1")
    expect(
      findStudentPrivateSessionForAgent(
        "agent-coach",
        mixed,
        "app_other-course_owner"
      )?.id
    ).toBe("other-space-priv-1")
    expect(
      findStudentPrivateSessionForAgent(
        "agent-coach",
        mixed,
        "app_third-course_owner"
      )
    ).toBeUndefined()
    expect(
      findStudentPrivateSessionForAgent("agent-coach", mixed, undefined)
    ).toBeUndefined()
    expect(
      findStudentPrivateSessionForAgent(
        "agent-coach",
        [{ ...privateSession, status: "archived" }],
        "app_test-course_owner"
      )
    ).toBeUndefined()
  })

  it("deduplicates and caches createChatAgentThread per (kgID, agentId)", async () => {
    apiMocks.createChatAgentThread.mockResolvedValue({ ok: privateSession })

    const [a, b] = await Promise.all([
      ensureStudentPrivateThread("app_test-course_owner", "agent-coach"),
      ensureStudentPrivateThread("app_test-course_owner", "agent-coach"),
    ])
    const c = await ensureStudentPrivateThread(
      "app_test-course_owner",
      "agent-coach"
    )

    expect(apiMocks.createChatAgentThread).toHaveBeenCalledTimes(1)
    expect(apiMocks.createChatAgentThread).toHaveBeenCalledWith(
      "agent-coach",
      {},
      "app_test-course_owner"
    )
    expect(a.ok?.id).toBe("student-priv-1")
    expect(b.ok?.id).toBe("student-priv-1")
    expect(c.ok?.id).toBe("student-priv-1")
    expect(
      cachedStudentPrivateThreadId("app_test-course_owner", "agent-coach")
    ).toBe("student-priv-1")
  })

  it("preserves active student Space ID across clearStudentPrivateThreadCache", () => {
    syncActiveStudentSpaceKgID("app_test-course_owner")
    flush()
    expect(isActiveStudentSpaceKg("app_test-course_owner")).toBe(true)
    clearStudentPrivateThreadCache()
    flush()
    expect(isActiveStudentSpaceKg("app_test-course_owner")).toBe(true)
  })
})
