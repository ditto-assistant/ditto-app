import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { Project } from "@/api/projects"
import type { ProjectsController } from "@/hooks/useProjects"
import { CodeProjectEditor } from "./CodeProjectEditor"

const api = vi.hoisted(() => ({ updateProject: vi.fn() }))

vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  updateProject: api.updateProject,
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentMentionArtifacts: () => ({ status: "pending" }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ status: "pending" }),
}))

const project: Project = {
  id: "p1",
  kgId: "",
  name: "backend",
  description: "",
  repos: [],
  resources: [],
  agents: [],
  taskCount: 0,
}

describe("CodeProjectEditor", () => {
  it("shows a missing name and a failed save in the window", async () => {
    const onClose = vi.fn()
    const applyProject = vi.fn()
    render(() => (
      <CodeProjectEditor
        projectId="p1"
        projects={
          {
            byId: () => new Map([["p1", project]]),
            applyProject,
          } as unknown as ProjectsController
        }
        onClose={onClose}
      />
    ))
    const name = screen.getByLabelText("Name")
    const save = screen.getByTestId("code-project-save")

    await fireEvent.input(name, { target: { value: " " } })
    await fireEvent.click(save)
    await screen.findByText("Give the project a name.")
    expect(api.updateProject).not.toHaveBeenCalled()

    api.updateProject.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await fireEvent.input(name, { target: { value: "api" } })
    await fireEvent.click(save)
    await screen.findByText("Couldn't save the project")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Check your connection and try again."
    )
    expect(screen.queryByText("Give the project a name.")).toBeNull()
    expect(name).toHaveValue("api")
    expect(onClose).not.toHaveBeenCalled()

    api.updateProject.mockResolvedValueOnce({ ...project, name: "api" })
    await fireEvent.click(save)
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  })
})
