import { describe, expect, it } from "vitest"
import { buildCodeTaskPayload, codeTaskRepos } from "./codeTaskPayload"

describe("codeTaskRepos", () => {
  it("merges the workspace with mentioned repositories, each once", () => {
    expect(
      codeTaskRepos(
        ["https://github.com/omniaura/backend", "omniaura/Ditto-App"],
        [
          { type: "github_repo", id: "omniaura/ditto-app", token: "@repo:x" },
          { type: "github_repo", id: "omniaura/infra", token: "@repo:y" },
          { type: "app", id: "gmail", token: "@app:gmail" },
        ]
      )
    ).toEqual([
      "https://github.com/omniaura/backend",
      "https://github.com/omniaura/Ditto-App",
      "https://github.com/omniaura/infra",
    ])
  })

  it("is empty for a scratch task", () => {
    expect(codeTaskRepos([], [])).toEqual([])
    expect(codeTaskRepos([""], [])).toEqual([])
  })
})

describe("buildCodeTaskPayload", () => {
  const mentions = [
    { type: "app" as const, id: "googledrive", token: "@app:googledrive" },
  ]

  it("starts a scratch task without repositories", () => {
    expect(
      buildCodeTaskPayload({
        prompt: "Summarize @app:googledrive",
        contextMentions: mentions,
        workspace: [],
        kgID: "",
      })
    ).toEqual({
      prompt: "Summarize @app:googledrive",
      billingMode: "ditto_tokens",
      repoUrl: undefined,
      repoUrls: undefined,
      contextMentions: mentions,
      kgID: "",
    })
  })

  it("sends one repository as repoUrl and repoUrls, prompt untouched", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Fix the build",
      contextMentions: [],
      workspace: ["https://github.com/omniaura/backend"],
      kgID: "kg-1",
    })
    expect(payload.prompt).toBe("Fix the build")
    expect(payload.repoUrl).toBe("https://github.com/omniaura/backend")
    expect(payload.repoUrls).toEqual(["https://github.com/omniaura/backend"])
    expect(payload.contextMentions).toBeUndefined()
    expect(payload.kgID).toBe("kg-1")
  })

  it("names every repository in the prompt for backends without repoUrls", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Wire the API",
      contextMentions: [],
      workspace: [
        "https://github.com/omniaura/backend",
        "https://github.com/omniaura/ditto-app",
      ],
      kgID: "",
    })
    expect(payload.prompt).toBe(
      "Wire the API\n\nRepositories: https://github.com/omniaura/backend, https://github.com/omniaura/ditto-app"
    )
    expect(payload.repoUrl).toBe("https://github.com/omniaura/backend")
  })

  it("leaves the prompt alone once the backend reads repoUrls", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Wire the API",
      contextMentions: [],
      workspace: ["a/b", "c/d"],
      kgID: "",
      repoUrlsSupported: true,
    })
    expect(payload.prompt).toBe("Wire the API")
    expect(payload.repoUrls).toEqual([
      "https://github.com/a/b",
      "https://github.com/c/d",
    ])
  })
})

describe("buildCodeTaskPayload projects", () => {
  it("sends the picked project with its own repositories", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Ship it",
      contextMentions: [],
      workspace: ["a/b", "c/d"],
      projectId: "p1",
      kgID: "",
      repoUrlsSupported: true,
    })
    expect(payload.projectId).toBe("p1")
  })

  it("drops the project when a mention adds a repository", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Ship it",
      contextMentions: [{ type: "github_repo", id: "e/f", token: "@repo:e/f" }],
      workspace: ["a/b"],
      projectId: "p1",
      kgID: "",
      repoUrlsSupported: true,
    })
    expect(payload.projectId).toBeUndefined()
    expect(payload.repoUrls).toEqual([
      "https://github.com/a/b",
      "https://github.com/e/f",
    ])
  })
})

describe("buildCodeTaskPayload runtime overrides", () => {
  it("forwards explicit harness and model for the platform harness", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Refactor auth",
      contextMentions: [],
      workspace: ["a/b"],
      harness: "ditto-code",
      model: "openrouter::anthropic/claude-opus-4.8",
      kgID: "",
    })
    expect(payload.harness).toBe("ditto-code")
    expect(payload.model).toBe("openrouter::anthropic/claude-opus-4.8")
  })

  it("drops platform model overrides when a BYO harness is selected", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Run codex pass",
      contextMentions: [],
      workspace: ["a/b"],
      harness: "codex",
      model: "openrouter::anthropic/claude-opus-4.8",
      kgID: "",
    })
    expect(payload.harness).toBe("codex")
    expect(payload.model).toBeUndefined()
  })

  it("omits blank harness and model values so backend defaults apply", () => {
    const payload = buildCodeTaskPayload({
      prompt: "Default run",
      contextMentions: [],
      workspace: [],
      harness: "   ",
      model: "",
      kgID: "",
    })
    expect(payload.harness).toBeUndefined()
    expect(payload.model).toBeUndefined()
  })
})
