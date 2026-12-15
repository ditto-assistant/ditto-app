import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  activeGraphIsStudent,
  clearStudentPrivateThreadCache,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  isStudentSharedThreadId,
  pickStudentTargetAgent,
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

describe("studentPrivateThread", () => {
  beforeEach(() => {
    clearStudentPrivateThreadCache()
    apiMocks.createChatAgentThread.mockReset()
  })

  it("identifies student Spaces via isStudent or role", () => {
    expect(activeGraphIsStudent({ isStudent: true })).toBe(true)
    expect(activeGraphIsStudent({ role: "student" })).toBe(true)
    expect(activeGraphIsStudent({ role: "owner" })).toBe(false)
    expect(activeGraphIsStudent(undefined)).toBe(false)
  })

  it("classifies null, main, and shared agent mainThreadId as shared targets, but never a student private thread", () => {
    const agents = [mainAgent, coachAgent]
    expect(isStudentSharedThreadId(null, agents, [])).toBe(true)
    expect(isStudentSharedThreadId("main", agents, [])).toBe(true)
    expect(
      isStudentSharedThreadId("main:app_test-course_owner", agents, [])
    ).toBe(true)
    expect(isStudentSharedThreadId("coach-shared-main", agents, [])).toBe(true)
    expect(isStudentSharedThreadId("agent-coach", agents, [])).toBe(true)
    expect(
      isStudentSharedThreadId("student-priv-1", agents, [privateSession])
    ).toBe(false)
    expect(isStudentSharedThreadId("student-priv-1", agents, [])).toBe(false)
  })

  it("prefers Course Coach when landing on Space root and matches direct agent IDs", () => {
    expect(pickStudentTargetAgent(null, [mainAgent, coachAgent])?.id).toBe(
      "agent-coach"
    )
    expect(
      pickStudentTargetAgent("coach-shared-main", [mainAgent, coachAgent])?.id
    ).toBe("agent-coach")
  })

  it("finds an existing active private session for an agent", () => {
    expect(
      findStudentPrivateSessionForAgent("agent-coach", [privateSession])?.id
    ).toBe("student-priv-1")
    expect(
      findStudentPrivateSessionForAgent("agent-coach", [
        { ...privateSession, status: "archived" },
      ])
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
  })
})
