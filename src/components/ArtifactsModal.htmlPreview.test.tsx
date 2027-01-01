import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { getAPIBaseURL } from "@/lib/apiBase"
import {
  CROSS_ORIGIN_HTML_FRAME_SANDBOX,
  legacyHtmlFrameSandbox,
} from "@/lib/artifactTypes"
import { htmlFrameDocument } from "@/lib/artifactHtmlFrame"
import { ArtifactBody } from "./ArtifactsModal"

// The live frame loads whatever address watchDeployedAppUrl resolves
// (DITTO-818). By default it resolves as a public app does, to the URL
// itself; a test can make it resolve to a Space member's session URL.
const live = vi.hoisted(() => ({ resolveTo: undefined as string | undefined }))
vi.mock("@/lib/deployedAppUrl", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deployedAppUrl")>()),
  watchDeployedAppUrl: (url: string, onUrl: (url: string | null) => void) => {
    onUrl(live.resolveTo ?? url)
    return () => {}
  },
}))

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  mintStreamToken: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  mintAgentArtifactStreamToken: mocks.mintStreamToken,
}))

vi.mock("@/firebaseConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/firebaseConfig")>()),
  getAPIBaseURL: () => "https://api.example.test",
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => [], sidebarAgents: () => [] }),
}))

vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))

vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: mocks.download,
    downloading: () => false,
  }),
}))

vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => "",
}))

beforeEach(() => {
  mocks.download.mockReset()
  mocks.mintStreamToken.mockReset()
})

afterEach(() => {
  cleanup()
  live.resolveTo = undefined
})

// What a Space member can plant: an HTML file whose script reaches for the
// viewer's storage (kept inert here), optionally with a forged serviceUrl.
const PAYLOAD = "<script>void parent.localStorage.length</script>"
const LIVE_APP = "https://ditto-app-0123456789ab-uc.a.run.app"

const htmlArtifact = (metadata: Record<string, unknown> = {}) =>
  ({
    id: "page-1",
    agentId: "main",
    userId: "space-member",
    path: "apps/page/index.html",
    title: "index.html",
    artifactType: "html",
    fileType: "html",
    contentType: "text/html",
    revision: 1,
    createdAt: "2026-10-15T00:00:00Z",
    updatedAt: "2026-10-15T00:00:00Z",
    metadata,
  }) as unknown as AgentArtifact

function renderBody(artifact: () => AgentArtifact, edit = false) {
  render(() => (
    <ArtifactBody
      artifact={artifact()}
      readLoading={false}
      readError={null}
      viewMode={edit ? "edit" : "preview"}
      content={PAYLOAD}
      setContent={vi.fn()}
      onSave={vi.fn()}
      canEdit={edit}
      editorRestoreToken={0}
      imageHydrationToken={0}
      editorFocusToken={0}
      onRedeployProject={vi.fn()}
      onUnpublishProject={vi.fn()}
      twoPane={false}
    />
  ))
}

const frames = () => Array.from(document.querySelectorAll("iframe"))
const onlyFrame = () => {
  const all = frames()
  expect(all).toHaveLength(1)
  return all[0]!
}
const sandboxTokens = (frame: HTMLIFrameElement) =>
  (frame.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean)

const expectOpaqueSandbox = (frame: HTMLIFrameElement) => {
  expect(frame.hasAttribute("sandbox")).toBe(true)
  expect(sandboxTokens(frame)).toContain("allow-scripts")
  expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
  expect(sandboxTokens(frame)).not.toContain("allow-popups-to-escape-sandbox")
  expect(sandboxTokens(frame)).toContain("allow-downloads")
}

// A deployed app is on its own run.app origin. Its relative fetch("/api/...")
// calls, storage and cookies need that origin, and allow-same-origin cannot
// give it the app's, so the live frame uses the same sandbox as V2.
const expectLiveAppSandbox = (frame: HTMLIFrameElement) => {
  expect(frame.getAttribute("sandbox")).toBe(legacyHtmlFrameSandbox(LIVE_APP))
  expect(frame.getAttribute("sandbox")).toBe(
    `${CROSS_ORIGIN_HTML_FRAME_SANDBOX} allow-downloads`
  )
  expect(sandboxTokens(frame)).toContain("allow-same-origin")
  expect(sandboxTokens(frame)).not.toContain("allow-popups-to-escape-sandbox")
  expect(sandboxTokens(frame)).toContain("allow-downloads")
}

function expectOpaqueInlineFrame(frame: HTMLIFrameElement) {
  expectOpaqueSandbox(frame)
  expect(frame.getAttribute("srcdoc")).toBe(htmlFrameDocument(PAYLOAD))
  expect(frame.hasAttribute("src")).toBe(false)
}

describe("legacy ArtifactBody HTML preview sandbox (DITTO-400)", () => {
  it("runs inline artifact HTML in an opaque origin, not the app's", () => {
    renderBody(() => htmlArtifact())
    expectOpaqueInlineFrame(onlyFrame())
  })

  it.each([
    ["a javascript: URL", "javascript:parent.localStorage.clear()"],
    ["a data: URL", "data:text/html,<script>parent.document.title=1</script>"],
    ["a blob: URL", "blob:https://attacker.example/0b3c5f1e"],
    ["a relative path", "/__/auth/handler"],
    ["an app-origin URL", `${window.location.origin}/files/page.html`],
    ["a page that is not a deployed app", "https://attacker.example/app"],
    ["a look-alike host", "https://ditto-app-0123456789ab.run.app.example"],
    ["plain http", "http://ditto-app-0123456789ab-uc.a.run.app"],
  ])(
    "never loads %s from metadata.serviceUrl as a live app",
    (_label, serviceUrl) => {
      renderBody(() => htmlArtifact({ serviceUrl }))
      expectOpaqueInlineFrame(onlyFrame())
    }
  )

  it("explains missing project files and restores actions when metadata loads", () => {
    const [artifact, setArtifact] = createSignal(
      htmlArtifact({ serviceUrl: LIVE_APP })
    )
    renderBody(artifact)
    expect(screen.getByText(/Project folder missing/)).toBeTruthy()
    setArtifact(htmlArtifact({ serviceUrl: LIVE_APP, projectDir: "page" }))
    flush()
    expect(screen.queryByText(/Project folder missing/)).toBeNull()
    expect(onlyFrame().src.replace(/\/$/, "")).toBe(LIVE_APP)
  })

  it("loads a deployed app on its own origin, never the app's", () => {
    renderBody(() => htmlArtifact({ serviceUrl: LIVE_APP }))
    const frame = onlyFrame()
    expect(frame.getAttribute("src")?.replace(/\/$/, "")).toBe(LIVE_APP)
    expect(new URL(frame.getAttribute("src")!).origin).not.toBe(
      window.location.origin
    )
    expect(frame.hasAttribute("srcdoc")).toBe(false)
    expectLiveAppSandbox(frame)
  })

  it("loads a Space-only app's session URL without the API's origin", () => {
    const session =
      new URL(getAPIBaseURL()).origin +
      "/api/v2/apps/ditto-app-0123456789ab/~s." +
      "a".repeat(64) +
      "/"
    live.resolveTo = session
    renderBody(() => htmlArtifact({ serviceUrl: LIVE_APP }))
    const frame = onlyFrame()
    expect(frame.getAttribute("src")).toBe(session)
    expect(sandboxTokens(frame)).toContain("allow-scripts")
    expect(sandboxTokens(frame)).not.toContain("allow-same-origin")
  })

  it("keeps inline HTML opaque while a deployed app keeps its origin", () => {
    renderBody(() => htmlArtifact())
    const inline = onlyFrame()
    expect(inline.getAttribute("sandbox")).toBe(legacyHtmlFrameSandbox())
    cleanup()

    renderBody(() => htmlArtifact({ serviceUrl: LIVE_APP }))
    expect(legacyHtmlFrameSandbox(LIVE_APP)).not.toBe(legacyHtmlFrameSandbox())
    expect(onlyFrame().getAttribute("sandbox")).toBe(
      legacyHtmlFrameSandbox(LIVE_APP)
    )
  })

  it.each([
    "https://attacker.example/app",
    "javascript:alert(1)",
    "/files/page.html",
    `${window.location.origin}/app/`,
    42,
    { url: LIVE_APP },
  ])(
    "keeps HTML source editable when serviceUrl is rejected: %s",
    (serviceUrl) => {
      renderBody(() => htmlArtifact({ serviceUrl }), true)
      const editor = document.querySelector(".cm-editor")
      expect(editor).not.toBeNull()
      expect(editor?.textContent).toContain(PAYLOAD)
      expect(frames()).toHaveLength(0)
    }
  )

  it("shares the validated live-app decision between edit mode and preview", () => {
    const [artifact, setArtifact] = createSignal(
      htmlArtifact({ serviceUrl: LIVE_APP })
    )
    renderBody(artifact, true)
    expect(document.querySelector(".cm-editor")).toBeNull()
    expectLiveAppSandbox(onlyFrame())

    setArtifact(htmlArtifact({ serviceUrl: "https://attacker.example/app" }))
    flush()
    expect(document.querySelector(".cm-editor")).not.toBeNull()
    expect(frames()).toHaveLength(0)

    setArtifact(htmlArtifact({ serviceUrl: LIVE_APP }))
    flush()
    expect(document.querySelector(".cm-editor")).toBeNull()
    expectLiveAppSandbox(onlyFrame())
  })

  // One frame per mode: a frame that kept its element across a publish or a
  // take-offline could carry a stale srcdoc over the live URL, or the reverse.
  it("mounts a fresh frame whenever the frame switches between inline and live", () => {
    const [artifact, setArtifact] = createSignal(htmlArtifact())
    renderBody(artifact)
    const inline = onlyFrame()

    setArtifact(htmlArtifact({ serviceUrl: LIVE_APP }))
    flush()
    const live = onlyFrame()
    expect(live).not.toBe(inline)
    expect(inline.isConnected).toBe(false)
    expect(live.hasAttribute("srcdoc")).toBe(false)
    expectLiveAppSandbox(live)

    setArtifact(htmlArtifact())
    flush()
    const inlineAgain = onlyFrame()
    expect(inlineAgain).not.toBe(live)
    expect(live.isConnected).toBe(false)
    expectOpaqueInlineFrame(inlineAgain)
  })
})

describe("legacy ArtifactBody audio loading and error states (DITTO-3138)", () => {
  const audioArtifact = () =>
    ({
      id: "audio-1",
      agentId: "main",
      userId: "space-member",
      path: "course/lecture-1.mp3",
      title: "Lecture 1",
      artifactType: "attachment",
      fileType: "mp3",
      contentType: "audio/mpeg",
      revision: 1,
      createdAt: "2026-10-15T00:00:00Z",
      updatedAt: "2026-10-15T00:00:00Z",
    }) as unknown as AgentArtifact

  it("renders the audio loading state instead of shadowing it with ArtifactAudioPlayer", () => {
    render(() => (
      <ArtifactBody
        artifact={audioArtifact()}
        readLoading={true}
        readError={null}
        viewMode="preview"
        content=""
        setContent={vi.fn()}
        onSave={vi.fn()}
        canEdit={false}
        canDownloadAudio={false}
        editorRestoreToken={0}
        imageHydrationToken={0}
        editorFocusToken={0}
        twoPane={false}
      />
    ))

    expect(screen.getByText(/loading audio attachment/i)).toBeVisible()
    expect(document.querySelector("audio")).toBeNull()
  })

  it("renders the audio read-error state instead of shadowing it with ArtifactAudioPlayer", () => {
    render(() => (
      <ArtifactBody
        artifact={audioArtifact()}
        readLoading={false}
        readError={new Error("failed to load metadata")}
        viewMode="preview"
        content=""
        setContent={vi.fn()}
        onSave={vi.fn()}
        canEdit={false}
        canDownloadAudio={false}
        editorRestoreToken={0}
        imageHydrationToken={0}
        editorFocusToken={0}
        twoPane={false}
      />
    ))

    expect(screen.getByText(/audio did not load/i)).toBeVisible()
    expect(document.querySelector("audio")).toBeNull()
  })

  // DITTO-972: a file's address comes from the server, whatever its scheme.
  it("offers Open file for a web address only", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const archive = (downloadURL: string) =>
      ({
        ...htmlArtifact(),
        path: "files/data.bin",
        title: "data.bin",
        artifactType: "file",
        fileType: "bin",
        contentType: "application/octet-stream",
        downloadURL,
      }) as unknown as AgentArtifact

    renderBody(() => archive("javascript:alert(1)"))
    expect(screen.queryByRole("button", { name: "Open file" })).toBeNull()
    cleanup()

    renderBody(() => archive("https://files.example.com/data.bin"))
    await fireEvent.click(screen.getByRole("button", { name: "Open file" }))
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "https://files.example.com/data.bin",
      "_blank",
      "noopener,noreferrer"
    )
    open.mockRestore()
  })

  it("lets the Download button work when stale client canDownloadAudio is false but the server returns canDownload true", async () => {
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "/api/v5/artifact-streams/admin-modal-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: true,
      contentType: "audio/mpeg",
      sizeBytes: 10_000,
    })
    const artifact = audioArtifact()
    const onVerdict = vi.fn()

    render(() => (
      <ArtifactBody
        artifact={artifact}
        readLoading={false}
        readError={null}
        viewMode="preview"
        content=""
        setContent={vi.fn()}
        onSave={vi.fn()}
        canEdit={false}
        canDownloadAudio={false}
        onAudioCanDownloadChange={onVerdict}
        editorRestoreToken={0}
        imageHydrationToken={0}
        editorFocusToken={0}
        twoPane={false}
      />
    ))

    const downloadBtn = await screen.findByRole("button", {
      name: /download/i,
    })
    expect(onVerdict).toHaveBeenLastCalledWith(true)
    await fireEvent.click(downloadBtn)
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(artifact)
  })

  it("hides Download when the server returns canDownload false even if client canDownloadAudio is true", async () => {
    mocks.mintStreamToken.mockResolvedValue({
      streamURL: "/api/v5/artifact-streams/viewer-modal-tok",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      canDownload: false,
      contentType: "audio/mpeg",
      sizeBytes: 10_000,
    })
    const onVerdict = vi.fn()

    render(() => (
      <ArtifactBody
        artifact={audioArtifact()}
        readLoading={false}
        readError={null}
        viewMode="preview"
        content=""
        setContent={vi.fn()}
        onSave={vi.fn()}
        canEdit={false}
        canDownloadAudio={true}
        onAudioCanDownloadChange={onVerdict}
        editorRestoreToken={0}
        imageHydrationToken={0}
        editorFocusToken={0}
        twoPane={false}
      />
    ))

    await waitFor(() =>
      expect(document.querySelector("audio")).toHaveAttribute(
        "src",
        "https://api.example.test/api/v5/artifact-streams/viewer-modal-tok"
      )
    )
    expect(onVerdict).toHaveBeenLastCalledWith(false)
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull()
  })
})
