import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render, screen, fireEvent, waitFor } from "@solidjs/testing-library"
import { describe, it, expect, vi } from "vitest"
import type { User } from "firebase/auth"
import { availableSkills, writeSkillFolder } from "@/api/agentSkills"
import { SpaceSkills } from "./SpaceSkills"

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useCachedAccessibleKnowledgeGraphs: () => () => [
    { kgID: "here", name: "Home", canWrite: true },
    { kgID: "there", name: "Studio", canWrite: true },
    { kgID: "read", name: "Read only", canWrite: false },
  ],
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: () => Promise.resolve(true),
  }),
}))
vi.mock("@/api/agentSkills", async (orig) => ({
  ...(await orig<typeof import("@/api/agentSkills")>()),
  writeSkillFolder: vi.fn(async () => ({ ok: true })),
}))
const skill = {
  name: "report",
  description: "Report",
  markdown: "A",
  enabled: true,
  requiredApps: [],
}
const folder = {
  id: "one",
  home: "here",
  owner: "person",
  revision: 2,
  skill,
  files: { "SKILL.md": "A" },
}
function mount(kg: string, uid: string) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <SpaceSkills
        folders={[folder]}
        kg={kg}
        principal={() => ({ uid }) as User}
        sameScope={() => true}
        refresh={async () => {}}
      />
    </QueryClientProvider>
  ))
  fireEvent.click(screen.getByText(/\/report/))
}
describe("space skill folders", () => {
  it("shares only with a writable destination and pins the current revision", async () => {
    mount("here", "person")
    expect(screen.queryByText("Read only")).toBeNull()
    fireEvent.change(screen.getByLabelText("Destination space"), {
      target: { value: "there" },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Share" }))
    await waitFor(() =>
      expect(writeSkillFolder).toHaveBeenCalledWith(
        "here",
        { uid: "person" },
        { action: "share", id: "one", revision: 2, target: "there" }
      )
    )
  })
  it("lets a receiving editor disconnect without editing the source", () => {
    mount("there", "recipient")
    expect(screen.queryByText("Edit files")).toBeNull()
    expect(screen.getByText("Disconnect")).toBeTruthy()
  })
  it("never re-enables a disabled local name", () => {
    const disabled = { ...skill, enabled: false }
    expect(
      availableSkills({
        scope: { userId: "u", agentId: "a", kgId: "here" },
        revision: 1,
        skills: [disabled],
        folders: [folder],
      })
    ).toEqual([disabled])
  })
})
