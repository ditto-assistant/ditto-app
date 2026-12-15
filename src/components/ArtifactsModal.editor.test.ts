import { describe, expect, it, vi } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import type {
  HippiusStorageObject,
  HippiusStorageObjectRead,
} from "@/api/hippiusStorage"
import {
  artifactAssistantApplyMessage,
  artifactAssistantApplyResolution,
  artifactAssistantComposerDisabled,
  artifactForStableViewerMount,
  artifactPathExistsForAgent,
  artifactProjectActionAvailability,
  artifactRenameControlVisible,
  buildArtifactTree,
  canBeginHippiusPublish,
  classifyArtifactEditPlanRecovery,
  deployableArtifactProjectTarget,
  groupArtifactsByProject,
  hippiusBucketItemsForRender,
  hippiusBucketViewerRead,
  loadedQueryDataOrNull,
  nextImageEditVersionsForSelection,
  organizeHippiusBucketItemsByPrefix,
  reconcileArtifactEditorRead,
  resolvedArtifactReadKG,
  runArtifactAssistantSubmission,
  selectedDocxTaskID,
  selectProjectEntrypoint,
  shouldIncludeArtifactInSavedList,
  shouldShowArtifactInDocsTab,
  shouldShowHippiusObjectOpenAction,
  shouldUseFlatArtifactList,
  shouldWaitForHippiusNativeRead,
} from "./ArtifactsModal"
import {
  artifactImageLinksFromMarkdown,
  artifactImageSelector,
  beginArtifactImageRequest,
  clipboardHTMLHasImage,
  editableElementToMarkdown,
  editorDittoLinkButtonFromTarget,
  getEditableMarkdownBlock,
  handleArtifactSaveShortcut,
  insertMarkdownPaste,
  isValidArtifactID,
  markdownEditorFocusClasses,
  markdownToEditableHtml,
  normalizeEditableMarkdownDOM,
  orderedListStartFromMarker,
  splitListAroundItem,
} from "./artifacts/MarkdownWysiwygEditor"

describe("DOCX task isolation", () => {
  it("binds activity to the selected document's own task", () => {
    const first = artifact("docx-a", {
      path: "reports/a.docx",
      artifactType: "attachment",
      fileType: "docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      jobID: "job-a",
    })
    const second = artifact("docx-b", {
      path: "reports/b.docx",
      artifactType: "attachment",
      fileType: "docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      jobID: "job-b",
    })

    expect(selectedDocxTaskID(first.id, first)).toBe("job-a")
    expect(selectedDocxTaskID(second.id, second)).toBe("job-b")
    expect(selectedDocxTaskID(second.id, first)).toBeUndefined()
  })

  it("clears a previous task while the newly selected document hydrates", () => {
    expect(selectedDocxTaskID("docx-b", null)).toBeUndefined()
    expect(
      selectedDocxTaskID(
        "markdown-a",
        artifact("markdown-a", {
          path: "notes/a.md",
          artifactType: "markdown",
          fileType: "markdown",
          contentType: "text/markdown",
          jobID: "job-a",
        })
      )
    ).toBeUndefined()
  })
})

describe("artifact assistant immutable submission scope", () => {
  it("does not submit A's uploaded attachment after an A→B→A scope cycle", async () => {
    const captured = {
      artifactID: "artifact-a",
      accountVersion: 1,
      graph: "graph-a",
    }
    let active = captured
    let resolveUpload!: (attachments: string[]) => void
    const upload = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolveUpload = resolve
        })
    )
    const submit = vi.fn(async () => undefined)

    const result = runArtifactAssistantSubmission({
      captureContext: () => captured,
      upload,
      contextStillActive: (context) =>
        context.accountVersion === active.accountVersion &&
        context.graph === active.graph,
      submit,
    })

    active = { ...captured, graph: "graph-b", accountVersion: 2 }
    active = { ...captured, accountVersion: 3 }
    resolveUpload(["attachment-from-a"])

    await expect(result).resolves.toBe("stale")
    expect(upload).toHaveBeenCalledWith(captured)
    expect(submit).not.toHaveBeenCalled()
  })

  it("submits uploaded attachments with the exact captured context", async () => {
    const captured = {
      artifactID: "artifact-a",
      accountVersion: 4,
      graph: "graph-a",
    }
    const submit = vi.fn(async () => undefined)

    await expect(
      runArtifactAssistantSubmission({
        captureContext: () => captured,
        upload: async (context) => [`attachment-for-${context.artifactID}`],
        contextStillActive: (context) => context === captured,
        submit,
      })
    ).resolves.toBe("submitted")

    expect(submit).toHaveBeenCalledWith(captured, ["attachment-for-artifact-a"])
  })
})

describe("artifact assistant revision outcomes", () => {
  it("fails a retried plan closed when it no longer matches the submitted revision", () => {
    expect(
      classifyArtifactEditPlanRecovery(
        [
          '{"ok":false,"error":{"code":"revision_conflict","message":"expected revision 11 but current revision is 12"}}',
          '{"ok":true,"type":"artifact.edit_plan","baseRevision":12}',
        ],
        11,
        12
      )
    ).toBe("unsafe-stale")
  })

  it("distinguishes a bounded recovered conflict from a clean proposal", () => {
    expect(
      classifyArtifactEditPlanRecovery(
        ['{"error":{"code":"revision_conflict"}}'],
        12,
        12
      )
    ).toBe("recovered")
    expect(classifyArtifactEditPlanRecovery([], 12, 12)).toBe("clean")
  })

  it("reports success only with authoritative old and new revisions", () => {
    expect(
      artifactAssistantApplyMessage(
        {
          status: "applied",
          artifactId: "artifact-1",
          kgID: "app_company_owner",
          previousRevision: 12,
          revision: 13,
        },
        false
      )
    ).toContain("revision 12 → 13")
    expect(
      artifactAssistantApplyMessage(
        {
          status: "conflict",
          artifactId: "artifact-1",
          kgID: "app_company_owner",
          revision: 12,
        },
        false
      )
    ).not.toContain("Applied")
  })

  it("keeps the proposal recoverable when the authoritative save conflicts", () => {
    expect(
      artifactAssistantApplyResolution(
        {
          status: "conflict",
          artifactId: "artifact-1",
          kgID: "app_company_owner",
          revision: 12,
        },
        false
      )
    ).toMatchObject({ clearPending: false })
    expect(
      artifactAssistantApplyResolution(
        {
          status: "applied",
          artifactId: "artifact-1",
          kgID: "app_company_owner",
          previousRevision: 12,
          revision: 13,
        },
        false
      )
    ).toMatchObject({ clearPending: true })
  })
})

describe("artifact project workspace gate", () => {
  it("never turns an unresolved workspace into a Personal Main read", () => {
    expect(() => resolvedArtifactReadKG(undefined)).toThrow(
      "Wait for the active workspace to load"
    )
    expect(resolvedArtifactReadKG("")).toBe("")
    expect(resolvedArtifactReadKG("app_company_owner")).toBe(
      "app_company_owner"
    )
  })

  it("disables publish and take-offline for an unresolved alias", () => {
    expect(
      artifactProjectActionAvailability({ ready: false, canWrite: false })
    ).toEqual({
      newDocument: false,
      rename: false,
      delete: false,
      publish: false,
      takeOffline: false,
      localEditor: false,
      fileAssistant: false,
    })
  })

  it("keeps every mutation surface disabled for viewers and enabled for editors", () => {
    const viewer = artifactProjectActionAvailability({
      ready: true,
      canWrite: false,
    })
    const editor = artifactProjectActionAvailability({
      ready: true,
      canWrite: true,
    })

    expect(Object.values(viewer)).toEqual(Array(7).fill(false))
    expect(artifactRenameControlVisible(viewer)).toBe(false)
    expect(artifactAssistantComposerDisabled(viewer, false)).toBe(true)

    expect(Object.values(editor)).toEqual(Array(7).fill(true))
    expect(artifactRenameControlVisible(editor)).toBe(true)
    expect(artifactAssistantComposerDisabled(editor, false)).toBe(false)
    expect(artifactAssistantComposerDisabled(editor, true)).toBe(true)
  })
})

describe("artifact save keyboard shortcut", () => {
  it.each([
    { metaKey: true, ctrlKey: false },
    { metaKey: false, ctrlKey: true },
  ])("dispatches one scoped save after synchronizing the draft", (modifier) => {
    const calls: string[] = []
    const preventDefault = vi.fn()
    const handled = handleArtifactSaveShortcut(
      {
        key: "s",
        altKey: false,
        preventDefault,
        ...modifier,
      },
      () => {
        calls.push("sync")
      },
      () => {
        calls.push("save")
      }
    )

    expect(handled).toBe(true)
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(calls).toEqual(["sync", "save"])
  })

  it("does not intercept an unrelated or Alt-modified key", () => {
    const save = vi.fn()
    const sync = vi.fn()
    expect(
      handleArtifactSaveShortcut(
        {
          key: "s",
          metaKey: true,
          ctrlKey: false,
          altKey: true,
          preventDefault: vi.fn(),
        },
        sync,
        save
      )
    ).toBe(false)
    expect(sync).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })
})

describe("artifact editor revision reconciliation", () => {
  it("advances the base revision when the server acknowledges this draft", () => {
    expect(
      reconcileArtifactEditorRead({
        artifactChanged: false,
        draftSourceSignature: "v1",
        currentDraftSignature: "v2",
        nextSourceSignature: "v2",
        currentBaseRevision: 1,
        nextRevision: 2,
      })
    ).toEqual({
      hasLocalDraftChanges: true,
      preserveLocalDraft: false,
      baseRevision: 2,
    })
  })

  it("keeps the original CAS revision when an external save arrives during a dirty edit", () => {
    expect(
      reconcileArtifactEditorRead({
        artifactChanged: false,
        draftSourceSignature: "v1",
        currentDraftSignature: "my-v2",
        nextSourceSignature: "agent-v2",
        currentBaseRevision: 1,
        nextRevision: 2,
      })
    ).toEqual({
      hasLocalDraftChanges: true,
      preserveLocalDraft: true,
      baseRevision: 1,
    })
  })

  it("adopts a newer external revision safely while clean", () => {
    expect(
      reconcileArtifactEditorRead({
        artifactChanged: false,
        draftSourceSignature: "v1",
        currentDraftSignature: "v1",
        nextSourceSignature: "editor-v2",
        currentBaseRevision: 1,
        nextRevision: 2,
      })
    ).toMatchObject({ preserveLocalDraft: false, baseRevision: 2 })
  })
})

describe("artifactForStableViewerMount", () => {
  it("keeps the mount stable while passing live same-id DOCX revisions", () => {
    const mounted = artifact("docx-1", {
      path: "docs/report.docx",
      fileType: "docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      revision: 1,
    })
    const live = { ...mounted, revision: 2 }
    expect(artifactForStableViewerMount(mounted, live)).toBe(live)
  })
})

const artifact = (
  id: string,
  overrides: Partial<AgentArtifact> = {}
): AgentArtifact => ({
  id,
  userId: "user-1",
  agentId: "agent-1",
  path: `${id}.png`,
  title: id,
  artifactType: "image_generation",
  fileType: "png",
  contentType: "image/png",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: false,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

const loadIntoDom = (markdown: string) => {
  const host = document.createElement("div")
  host.innerHTML = markdownToEditableHtml(markdown)
  return host
}

const roundTrip = (markdown: string) =>
  editableElementToMarkdown(loadIntoDom(markdown))

describe("Markdown editor paste", () => {
  it("detects rich image paste so native HTML cannot insert an unserializable image", () => {
    expect(clipboardHTMLHasImage('<p>Chart<img src="chart.png"></p>')).toBe(
      true
    )
    expect(clipboardHTMLHasImage("<p>Plain rich text</p>")).toBe(false)
  })

  it("normalizes a native rich-link paste before serializing it", () => {
    const host = loadIntoDom("Before")
    const paragraph = host.firstElementChild
    if (!paragraph) throw new Error("Expected a paragraph")
    paragraph.innerHTML =
      'Before <a href="https://example.com/docs"><strong>Docs</strong></a>'

    normalizeEditableMarkdownDOM(host)

    const anchor = host.querySelector("a")
    expect(anchor?.dataset.markdownLink).toBe(
      "[**Docs**](https://example.com/docs)"
    )
    expect(editableElementToMarkdown(host)).toBe(
      "Before [**Docs**](https://example.com/docs)"
    )
  })

  it("preserves root-level one-line paste after structured content", () => {
    const host = loadIntoDom("# Existing heading")
    host.append(document.createTextNode("Pasted line"))

    normalizeEditableMarkdownDOM(host)

    expect(Array.from(host.children, (child) => child.tagName)).toEqual([
      "H1",
      "P",
    ])
    expect(editableElementToMarkdown(host)).toBe(
      "# Existing heading\nPasted line"
    )
  })

  it("keeps a visible keyboard focus treatment on the editor", () => {
    expect(markdownEditorFocusClasses).toContain("outline-none")
    expect(markdownEditorFocusClasses).toContain("focus-visible:ring-2")
    expect(markdownEditorFocusClasses).toContain("focus-visible:ring-ring")
  })

  it("strips active content from pasted Markdown before it reaches the DOM", () => {
    const host = loadIntoDom("Start")
    document.body.append(host)
    const text = host.firstElementChild?.firstChild
    if (!text) throw new Error("Expected editable text node")
    const range = document.createRange()
    range.setStart(text, text.textContent?.length ?? 0)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    expect(
      insertMarkdownPaste(
        host,
        '<span onclick="alert(1)">hi</span>\n\n<img src=x onerror="alert(1)">\n\n<script>alert(1)</script>'
      )
    ).toBe(true)
    // Raw HTML in the Markdown is either escaped to text or allowlisted;
    // nothing executable survives into the editor DOM.
    expect(host.querySelector("script")).toBeNull()
    expect(host.querySelector("img")).toBeNull()
    expect(host.querySelector("[onclick],[onerror]")).toBeNull()
    expect(host.textContent).toContain("hi")
    host.remove()
  })

  it("replaces a Cmd+A selection with parsed Markdown blocks", () => {
    const host = loadIntoDom("# Old title\n\nOld body")
    document.body.append(host)
    const firstText = host.firstElementChild?.firstChild
    const lastText = host.lastElementChild?.firstChild
    if (!firstText || !lastText) throw new Error("Expected editable text nodes")

    const range = document.createRange()
    range.setStart(firstText, 0)
    range.setEnd(lastText, lastText.textContent?.length ?? 0)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    const pasted = [
      "# New title",
      "",
      "Plain paragraph with **bold** text.",
      "",
      "## Next section",
      "",
      "- first",
      "- second",
    ].join("\n")

    expect(insertMarkdownPaste(host, pasted)).toBe(true)
    expect(Array.from(host.children, (child) => child.tagName)).toEqual([
      "H1",
      "P",
      "P",
      "P",
      "H2",
      "P",
      "UL",
    ])
    expect(editableElementToMarkdown(host)).toBe(pasted)
    host.remove()
  })

  it("inserts Markdown blocks at the caret without losing surrounding text", () => {
    const host = loadIntoDom("Intro tail")
    document.body.append(host)
    const text = host.firstElementChild?.firstChild
    if (!text) throw new Error("Expected editable text node")

    const range = document.createRange()
    range.setStart(text, 6)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    expect(insertMarkdownPaste(host, "## Inserted\n\n- one\n- two")).toBe(true)
    expect(Array.from(host.children, (child) => child.tagName)).toEqual([
      "P",
      "H2",
      "P",
      "UL",
      "P",
    ])
    expect(host.firstElementChild?.textContent).toBe("Intro ")
    expect(host.lastElementChild?.textContent).toBe("tail")
    host.remove()
  })

  it("handles selections with an endpoint on the editor root", () => {
    const host = loadIntoDom("First\nSecond")
    document.body.append(host)
    const secondText = host.lastElementChild?.firstChild
    if (!secondText) throw new Error("Expected second paragraph text")

    const range = document.createRange()
    range.setStart(host, 0)
    range.setEnd(secondText, 3)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    expect(insertMarkdownPaste(host, "## Inserted\n\n- one")).toBe(true)
    expect(editableElementToMarkdown(host)).toBe("## Inserted\n\n- one\nond")
    host.remove()
  })
})

const hippiusObject = (
  key: string,
  overrides: Partial<HippiusStorageObject> = {}
): HippiusStorageObject => ({
  kind: "file",
  name: key.split("/").filter(Boolean).at(-1) || key,
  key,
  prefix: "",
  size: 0,
  etag: "",
  contentType: "",
  contentBytes: 0,
  totalLines: 0,
  artifact: null,
  ...overrides,
})

const hippiusFolder = (
  prefix: string,
  overrides: Partial<HippiusStorageObject> = {}
): HippiusStorageObject => ({
  kind: "folder",
  name: prefix.replace(/\/+$/, "").split("/").filter(Boolean).at(-1) || prefix,
  key: "",
  prefix,
  size: 0,
  etag: "",
  contentType: "",
  contentBytes: 0,
  totalLines: 0,
  artifact: null,
  ...overrides,
})

const hippiusRead = (
  overrides: Partial<HippiusStorageObjectRead> = {}
): HippiusStorageObjectRead => ({
  bucketID: "bucket-1",
  key: "docs/readme.md",
  name: "readme.md",
  contentType: "text/markdown",
  modelReadable: true,
  startLine: 1,
  endLine: 1,
  totalLines: 1,
  totalBytes: 10,
  truncated: false,
  maxDisplayLineBytes: 0,
  content: "preview",
  downloadURL: "",
  hint: "",
  ...overrides,
})

describe("hippiusBucketViewerRead", () => {
  it("preserves loose bucket read truncation before native read hydration", () => {
    const read = hippiusBucketViewerRead(null, hippiusRead({ truncated: true }))

    expect(read?.content).toBe("preview")
    expect(read?.truncated).toBe(true)
  })

  it("prefers the native artifact read once it is available", () => {
    const nativeRead = {
      content: "full native content",
      truncated: false,
    } as AgentArtifactReadResult

    expect(
      hippiusBucketViewerRead(nativeRead, hippiusRead({ truncated: true }))
    ).toBe(nativeRead)
  })
})

describe("loose Hippius bucket file actions", () => {
  it("does not read query data while a Hippius bucket query is loading", () => {
    const loadingQuery = {
      isLoading: true,
      isPending: false,
      get data(): string {
        throw new Error("data read should suspend")
      },
    }

    expect(loadedQueryDataOrNull(loadingQuery)).toBeNull()
  })

  it("does not read query data while a Hippius bucket query is pending", () => {
    const pendingQuery = {
      isLoading: false,
      isPending: true,
      get data(): string {
        throw new Error("data read should suspend")
      },
    }

    expect(loadedQueryDataOrNull(pendingQuery)).toBeNull()
  })

  it("keeps a first-read failure out of the surrounding modal boundary", () => {
    const unavailableQuery = {
      isLoading: false,
      isPending: false,
      isError: true,
      isRefetchError: false,
      get data(): string {
        throw new Error("HTTP 404")
      },
    }

    expect(loadedQueryDataOrNull(unavailableQuery)).toBeNull()
    expect(
      loadedQueryDataOrNull({
        isLoading: false,
        isPending: false,
        isError: true,
        isRefetchError: true,
        data: "Previously loaded file",
      })
    ).toBe("Previously loaded file")
  })

  it("keeps Open hidden for loose bucket objects", () => {
    expect(
      shouldShowHippiusObjectOpenAction(hippiusObject("docs/readme.md"))
    ).toBe(false)
    expect(
      shouldShowHippiusObjectOpenAction(
        hippiusObject("ditto/artifacts/readme.md")
      )
    ).toBe(true)
    expect(shouldShowHippiusObjectOpenAction(null)).toBe(false)
  })

  it("does not abort publish after adoption starts native read loading", () => {
    expect(
      canBeginHippiusPublish({ loading: true, hasNativeArtifact: false })
    ).toBe(false)
    expect(
      canBeginHippiusPublish({ loading: true, hasNativeArtifact: true })
    ).toBe(true)
    expect(
      canBeginHippiusPublish({ loading: false, hasNativeArtifact: false })
    ).toBe(true)
  })

  it("does not blank the viewer while native read hydrates over a bucket read", () => {
    expect(
      shouldWaitForHippiusNativeRead({
        hasNativeArtifact: true,
        hasNativeRead: false,
        hasBucketRead: true,
        nativeReadLoading: true,
      })
    ).toBe(false)
    expect(
      shouldWaitForHippiusNativeRead({
        hasNativeArtifact: true,
        hasNativeRead: false,
        hasBucketRead: false,
        nativeReadLoading: true,
      })
    ).toBe(true)
  })
})

describe("nextImageEditVersionsForSelection", () => {
  it("preserves versions while a selected image edit is still refetching", () => {
    const original = artifact("original")
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })
    const versions = [original, edited]

    expect(
      nextImageEditVersionsForSelection(versions, "edited-again", null)
    ).toBe(versions)
  })

  it("clears versions once the selected artifact resolves as non-image", () => {
    const versions = [artifact("original")]
    const document = artifact("document", {
      path: "note.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
    })

    expect(
      nextImageEditVersionsForSelection(versions, "document", document)
    ).toEqual([])
  })
})

describe("shouldIncludeArtifactInSavedList", () => {
  it("keeps the selected image edit version visible to the saved list", () => {
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })

    expect(shouldIncludeArtifactInSavedList(edited, "edited")).toBe(true)
  })

  it("hides unselected image edit versions from the saved list", () => {
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })

    expect(shouldIncludeArtifactInSavedList(edited, "original")).toBe(false)
  })

  it("keeps source image artifacts visible in the saved list", () => {
    expect(shouldIncludeArtifactInSavedList(artifact("original"), null)).toBe(
      true
    )
  })
})

describe("all-conversations artifact grouping", () => {
  const savedItem = (artifact: AgentArtifact) => ({
    id: artifact.id,
    artifact,
    timestamp: 1,
  })

  it("merges same-path folders across agents into one super folder", () => {
    const tree = buildArtifactTree(
      [
        savedItem(
          artifact("agent-1-spec", {
            agentId: "agent-1",
            path: "shared/spec.md",
          })
        ),
        savedItem(
          artifact("agent-2-spec", {
            agentId: "agent-2",
            path: "shared/notes.md",
          })
        ),
      ],
      "",
      { namespaceByAgent: true }
    )

    const folders = tree.filter((node) => node.type === "folder") as Array<
      Extract<(typeof tree)[number], { type: "folder" }>
    >
    expect(folders.map((folder) => folder.name)).toEqual(["shared"])
    const folder = folders[0]
    expect(folder.id).toBe("folder:shared")
    expect(folder.agentId).toBeUndefined()
    expect(new Set(folder.agentIds)).toEqual(new Set(["agent-1", "agent-2"]))
    expect(folder.count).toBe(2)
    // Children are the merged file contents, not nested per-agent copies.
    expect(folder.children.map((child) => child.type)).toEqual(["file", "file"])
    expect(
      new Set(
        folder.children.map(
          (child) =>
            (child as Extract<(typeof tree)[number], { type: "file" }>).item
              .artifact.agentId
        )
      )
    ).toEqual(new Set(["agent-1", "agent-2"]))
  })

  it("resolves nested solo-file folder chains to the file itself", () => {
    const tree = buildArtifactTree(
      [
        savedItem(
          artifact("grant-pdf", {
            agentId: "main",
            path: "messages/07785b3c-850/input-1/eGrant.pdf",
          })
        ),
        savedItem(
          artifact("other-pdf", {
            agentId: "main",
            path: "messages/0053120a-b99/input-1/report.pdf",
          })
        ),
        savedItem(
          artifact("kept-a", {
            agentId: "main",
            path: "messages/4993ad6a-f2e/a.md",
          })
        ),
        savedItem(
          artifact("kept-b", {
            agentId: "main",
            path: "messages/4993ad6a-f2e/b.md",
          })
        ),
      ],
      "",
      { namespaceByAgent: true }
    )

    const messages = tree.find(
      (node) => node.type === "folder" && node.name === "messages"
    ) as Extract<(typeof tree)[number], { type: "folder" }>
    expect(messages).toBeDefined()

    // The two single-file id/input-1 chains collapse to the files directly;
    // the multi-file folder is kept as a folder.
    const childFiles = messages.children.filter((c) => c.type === "file")
    const childFolders = messages.children.filter((c) => c.type === "folder")
    expect(childFiles.map((c) => c.id).sort()).toEqual([
      "grant-pdf",
      "other-pdf",
    ])
    expect(
      childFolders.map(
        (c) => (c as Extract<(typeof tree)[number], { type: "folder" }>).name
      )
    ).toEqual(["4993ad6a-f2e"])
    expect(messages.count).toBe(4)
  })

  it("keeps a top-level folder holding a single file", () => {
    const tree = buildArtifactTree(
      [
        savedItem(
          artifact("solo", { agentId: "main", path: "recipes/pasta.md" })
        ),
      ],
      "",
      { namespaceByAgent: true }
    )
    expect(tree).toHaveLength(1)
    expect(tree[0].type).toBe("folder")
  })

  it("keeps a single-agent folder attributed to that agent", () => {
    const tree = buildArtifactTree(
      [
        savedItem(
          artifact("agent-1-spec", {
            agentId: "agent-1",
            path: "solo/spec.md",
          })
        ),
        savedItem(
          artifact("agent-1-notes", {
            agentId: "agent-1",
            path: "solo/notes.md",
          })
        ),
      ],
      "",
      { namespaceByAgent: true }
    )

    const folder = tree.find((node) => node.type === "folder") as Extract<
      (typeof tree)[number],
      { type: "folder" }
    >
    expect(folder.agentId).toBe("agent-1")
    expect(folder.agentIds).toEqual(["agent-1"])
  })

  it("keeps canonical folder paths after hiding the docs root", () => {
    const tree = buildArtifactTree(
      [
        savedItem(
          artifact("agent-1-spec", {
            path: "docs/shared/spec.md",
          })
        ),
      ],
      "docs"
    )

    const folder = tree.find((node) => node.type === "folder") as Extract<
      (typeof tree)[number],
      { type: "folder" }
    >

    expect(folder.name).toBe("shared")
    expect(folder.path).toBe("shared")
    expect(folder.canonicalPath).toBe("docs/shared")
  })

  it("keeps same-project folders separate by hidden agent namespace", () => {
    const projects = groupArtifactsByProject(
      [
        artifact("agent-1-index", {
          agentId: "agent-1",
          path: "shared/index.html.md",
          metadata: { projectDir: "shared", entrypoint: "index.html" },
        }),
        artifact("agent-1-readme", {
          agentId: "agent-1",
          path: "shared/README.md",
          metadata: { projectDir: "shared" },
        }),
        artifact("agent-2-index", {
          agentId: "agent-2",
          path: "shared/index.html.md",
          metadata: { projectDir: "shared", entrypoint: "index.html" },
        }),
        artifact("agent-2-readme", {
          agentId: "agent-2",
          path: "shared/README.md",
          metadata: { projectDir: "shared" },
        }),
      ],
      { namespaceByAgent: true }
    )

    expect(projects.map((project) => project.name)).toEqual([
      "shared",
      "shared",
    ])
    expect(new Set(projects.map((project) => project.key)).size).toBe(2)
    expect(new Set(projects.map((project) => project.agentId))).toEqual(
      new Set(["agent-1", "agent-2"])
    )
  })

  it.each(["isRepoArchive", "isRepoPlaceholder"])(
    "retains a repository represented by one %s resource",
    (kind) => {
      const groups = groupArtifactsByProject([
        artifact("managed-repository", {
          path: "code-repositories/job/repo.zip",
          metadata: {
            projectDir: "repository",
            projectType: "code",
            [kind]: true,
          },
        }),
        artifact("ordinary-note", {
          path: "notes/note.md",
          metadata: { projectDir: "notes" },
        }),
      ])
      expect(groups).toHaveLength(1)
      expect(groups[0]).toMatchObject({
        projectDir: "repository",
        fileCount: 1,
      })
    }
  )

  it("scopes duplicate path checks to the target agent", () => {
    const artifacts = [
      artifact("agent-2-doc", {
        agentId: "agent-2",
        path: "docs/new-document.md",
      }),
    ]

    expect(
      artifactPathExistsForAgent(artifacts, "docs/new-document.md", "agent-1")
    ).toBe(false)
    expect(
      artifactPathExistsForAgent(artifacts, "docs/new-document.md", "agent-2")
    ).toBe(true)
  })
})

describe("deployableArtifactProjectTarget", () => {
  it("does not route regular foldered markdown artifacts through app deployment", () => {
    const document = artifact("research-doc", {
      path: "research/ditto-code-cloud-agent-stack.md",
      title: "ditto-code-cloud-agent-stack.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
      metadata: {},
    })

    expect(deployableArtifactProjectTarget(document)).toBeNull()
  })

  it("keeps metadata-backed app projects deployable", () => {
    const appFile = artifact("app-file", {
      path: "spark-app/index.html.md",
      title: "index.html.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
      metadata: {
        projectDir: "spark-app",
        projectType: "app",
        serviceUrl: "https://spark.example.com",
      },
    })

    expect(deployableArtifactProjectTarget(appFile)).toEqual({
      projectDir: "spark-app",
      serviceUrl: "https://spark.example.com",
    })
  })

  it("keeps Ditto Code project files on the file-share publish path", () => {
    const codeFile = artifact("code-file", {
      path: "ditto-code/README.md",
      title: "README.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
      metadata: {
        projectDir: "ditto-code",
        projectType: "code",
      },
    })

    expect(deployableArtifactProjectTarget(codeFile)).toBeNull()
  })
})

describe("selectProjectEntrypoint", () => {
  it("matches a nested configured entrypoint by its normalized basename after path drift", () => {
    const driftedEntrypoint = artifact("drifted-entrypoint", {
      path: "apps/moved/deep/main.tsx.md",
    })

    expect(
      selectProjectEntrypoint(
        [
          artifact("unrelated", { path: "apps/index.html.md" }),
          driftedEntrypoint,
        ],
        "src/client/main.tsx"
      )
    ).toBe(driftedEntrypoint)
  })

  it("falls back to a wrapped index.html when the configured entrypoint is absent", () => {
    const fallback = artifact("fallback", {
      path: "moved/index.html.md",
    })

    expect(
      selectProjectEntrypoint(
        [artifact("readme", { path: "moved/README.md" }), fallback],
        "src/missing.ts"
      )
    ).toBe(fallback)
  })

  it("returns null when no configured or default entrypoint exists", () => {
    expect(
      selectProjectEntrypoint(
        [artifact("readme", { path: "moved/README.md" })],
        "src/missing.ts"
      )
    ).toBeNull()
  })
})

describe("shouldShowArtifactInDocsTab", () => {
  it("hides files inside metadata-backed project folders", () => {
    const projectDocument = artifact("project-readme", {
      path: "spark-app/README.md",
      title: "README.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
      metadata: {
        projectDir: "spark-app",
        projectType: "app",
      },
    })

    expect(shouldShowArtifactInDocsTab(projectDocument)).toBe(false)
  })

  it("keeps standalone documents visible in Docs", () => {
    const document = artifact("standalone-doc", {
      path: "docs/meeting-notes.md",
      title: "meeting-notes.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
      metadata: {},
    })

    expect(shouldShowArtifactInDocsTab(document)).toBe(true)
  })

  it("keeps PDF attachments visible when detected by content type", () => {
    const document = artifact("message-pdf", {
      path: "messages/input-1/resume",
      title: "Professional Resume.pdf",
      artifactType: "attachment",
      fileType: "document",
      contentType: "application/pdf",
      originalFilename: "Professional Resume.pdf",
      metadata: {},
    })

    expect(shouldShowArtifactInDocsTab(document)).toBe(true)
  })

  it("keeps PDF attachments visible when detected by filename extension", () => {
    const document = artifact("memory-pdf", {
      path: "memories/course-guide.pdf",
      title: "Course Guide",
      artifactType: "attachment",
      fileType: "document",
      contentType: "application/octet-stream",
      metadata: {},
    })

    expect(shouldShowArtifactInDocsTab(document)).toBe(true)
  })

  it("hides whole project folders from the Docs tree by excluding their files", () => {
    const projectFiles = [
      artifact("project-index", {
        path: "spark-app/index.html.md",
        title: "index.html.md",
        artifactType: "markdown",
        fileType: "markdown",
        contentType: "text/markdown",
        editable: true,
        metadata: {
          projectDir: "spark-app",
          projectType: "app",
        },
      }),
      artifact("project-readme", {
        path: "spark-app/README.md",
        title: "README.md",
        artifactType: "markdown",
        fileType: "markdown",
        contentType: "text/markdown",
        editable: true,
        metadata: {
          projectDir: "spark-app",
          projectType: "app",
        },
      }),
    ]

    const tree = buildArtifactTree(
      projectFiles.filter(shouldShowArtifactInDocsTab).map((item) => ({
        id: item.id,
        artifact: item,
        timestamp: 1,
      })),
      "docs"
    )

    expect(tree).toEqual([])
  })
})

describe("artifact list layout", () => {
  it("shows Docs in the grouped tree layout so folder hierarchy is preserved", () => {
    expect(shouldUseFlatArtifactList("markdown")).toBe(false)
  })

  it("keeps Bookmarks in the grouped tree layout", () => {
    expect(shouldUseFlatArtifactList("bookmark")).toBe(false)
  })
})

describe("organizeHippiusBucketItemsByPrefix", () => {
  it("groups flat root bucket keys into native folder rows", () => {
    const organized = organizeHippiusBucketItemsByPrefix([
      hippiusObject("reports/2026/summary.md"),
      hippiusObject("testFile.txt"),
      hippiusObject("photos/cat.png"),
    ])

    expect(
      organized.map((item) => ({
        kind: item.kind,
        name: item.name,
        path: item.kind === "folder" ? item.prefix : item.key,
      }))
    ).toEqual([
      { kind: "folder", name: "photos", path: "photos/" },
      { kind: "folder", name: "reports", path: "reports/" },
      { kind: "file", name: "testFile.txt", path: "testFile.txt" },
    ])
  })

  it("keeps only immediate files visible for an expanded bucket folder", () => {
    const organized = organizeHippiusBucketItemsByPrefix(
      [
        hippiusObject("reports/2026/summary.md"),
        hippiusObject("reports/readme.md"),
        hippiusObject("reports/archive/raw.csv"),
      ],
      "reports/"
    )

    expect(
      organized.map((item) => ({
        kind: item.kind,
        name: item.name,
        path: item.kind === "folder" ? item.prefix : item.key,
      }))
    ).toEqual([
      { kind: "folder", name: "2026", path: "reports/2026/" },
      { kind: "folder", name: "archive", path: "reports/archive/" },
      { kind: "file", name: "readme.md", path: "reports/readme.md" },
    ])
  })

  it("keeps loose root files when backend also returns native folder rows", () => {
    const organized = organizeHippiusBucketItemsByPrefix([
      hippiusFolder("reports/"),
      hippiusFolder("photos/"),
      hippiusObject("loose-note.md"),
    ])

    expect(
      organized.map((item) => ({
        kind: item.kind,
        name: item.name,
        path: item.kind === "folder" ? item.prefix : item.key,
      }))
    ).toEqual([
      { kind: "folder", name: "photos", path: "photos/" },
      { kind: "folder", name: "reports", path: "reports/" },
      { kind: "file", name: "loose-note.md", path: "loose-note.md" },
    ])
  })
})

describe("hippiusBucketItemsForRender", () => {
  it("keeps cached empty bucket data from rendering the empty state while refetching", () => {
    const items = hippiusBucketItemsForRender(
      {
        bucketID: "bucket-1",
        bucket: "private-bucket",
        prefix: "",
        items: [],
        nextCursor: "",
        isTruncated: false,
      },
      "",
      { isLoading: false, isPending: false, isFetching: true },
      null
    )

    expect(items).toBeNull()
  })

  it("renders the empty state after an empty bucket fetch settles", () => {
    const items = hippiusBucketItemsForRender(
      {
        bucketID: "bucket-1",
        bucket: "private-bucket",
        prefix: "",
        items: [],
        nextCursor: "",
        isTruncated: false,
      },
      "",
      { isLoading: false, isPending: false, isFetching: false },
      null
    )

    expect(items).toEqual([])
  })

  it("renders loose bucket files returned by a settled fetch", () => {
    const items = hippiusBucketItemsForRender(
      {
        bucketID: "bucket-1",
        bucket: "private-bucket",
        prefix: "",
        items: [hippiusObject("loose-note.md")],
        nextCursor: "",
        isTruncated: false,
      },
      "",
      { isLoading: false, isPending: false, isFetching: false },
      null
    )

    expect(items?.map((item) => item.name)).toEqual(["loose-note.md"])
  })
})

describe("markdownToEditableHtml — blank line handling", () => {
  it("tags each blank source line with data-markdown-blank so CSS can hide it", () => {
    const html = markdownToEditableHtml("A\n\nB")
    expect(html).toContain('<p data-markdown-blank="true">')
    expect(html).toContain("<p>A</p>")
    expect(html).toContain("<p>B</p>")
  })

  it("emits one placeholder per blank source line (multiple consecutive blanks)", () => {
    const html = markdownToEditableHtml("A\n\n\n\nB")
    const matches = html.match(/data-markdown-blank="true"/g) ?? []
    // "A\n\n\n\nB" splits into ["A","","","","B"] → three blank lines.
    expect(matches).toHaveLength(3)
  })

  it("preserves blank lines exactly on round-trip", () => {
    const source = "# Heading\n\nParagraph one\n\n\nParagraph two"
    // Round-trip joins blocks with \n then collapses 3+ newlines to 2.
    // The "\n\n\n" between paragraphs is structurally one blank line in
    // CommonMark, so the canonical form is "\n\n".
    expect(roundTrip(source)).toBe(
      "# Heading\n\nParagraph one\n\nParagraph two"
    )
  })

  it("does not introduce visible empty paragraphs (sanity)", () => {
    const host = loadIntoDom("# H\n\n## H2\n\n- item")
    // Every blank-line placeholder must carry the attribute so the CSS rule
    // .artifact-markdown-preview p[data-markdown-blank]:has(>br:only-child)
    // { display: none } can target it.
    const placeholders = host.querySelectorAll("p[data-markdown-blank]")
    expect(placeholders.length).toBeGreaterThan(0)
    for (const p of Array.from(placeholders)) {
      expect(p.children).toHaveLength(1)
      expect(p.firstElementChild?.tagName).toBe("BR")
    }
  })
})

describe("markdownToEditableHtml — untouched structure fidelity", () => {
  it("parses plus-prefixed unordered lists", () => {
    const host = loadIntoDom("+ one\n+ two")

    expect(host.querySelectorAll("ul > li")).toHaveLength(2)
    expect(editableElementToMarkdown(host)).toBe("+ one\n+ two")
  })

  it("keeps mismatched table rows as literal Markdown", () => {
    const source = "A | B\n--- | --- | ---"
    const host = loadIntoDom(source)

    expect(host.querySelector("table")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("renders and preserves setext headings before thematic breaks", () => {
    const source = "Release notes\n---"
    const host = loadIntoDom(source)

    expect(host.querySelector("h2")?.textContent).toBe("Release notes")
    expect(host.querySelector("hr")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("preserves an ordered list start number when another block changes", () => {
    const source = ["Intro", "", "7. Seventh", "8. Eighth"].join("\n")
    const host = loadIntoDom(source)
    const intro = host.querySelector("p")
    if (!intro) throw new Error("Expected intro paragraph")
    intro.textContent = "Updated intro"

    expect(editableElementToMarkdown(host)).toBe(
      ["Updated intro", "", "7. Seventh", "8. Eighth"].join("\n")
    )
  })

  it("preserves table alignment markers when another block changes", () => {
    const source = [
      "| Left | Center | Right |",
      "| :--- | :---: | ---: |",
      "| A | B | C |",
      "",
      "Tail",
    ].join("\n")
    const host = loadIntoDom(source)
    const tail = host.querySelector("p:last-child")
    if (!tail) throw new Error("Expected tail paragraph")
    tail.textContent = "Updated tail"

    expect(editableElementToMarkdown(host)).toBe(
      [
        "| Left | Center | Right |",
        "| :--- | :---: | ---: |",
        "| A | B | C |",
        "",
        "Updated tail",
      ].join("\n")
    )
  })

  it("preserves escaped Markdown punctuation in table cells", () => {
    const source = [
      "| Literal | Pipe |",
      "| --- | --- |",
      "| \\*not emphasis\\* | escaped \\| pipe |",
    ].join("\n")
    const host = loadIntoDom(source)

    expect(host.querySelector("tbody td")?.textContent).toBe("*not emphasis*")
    expect(host.querySelector("tbody td strong, tbody td em")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("preserves body cells beyond the original table header width", () => {
    const source = ["| A | B |", "| --- | --- |", "| x | y | z |"].join("\n")
    const host = loadIntoDom(source)

    expect(host.querySelectorAll("thead th")).toHaveLength(3)
    expect(host.querySelectorAll("tbody td")).toHaveLength(3)
    expect(editableElementToMarkdown(host)).toContain("| x | y | z |")
  })

  it("indents continuation lines inside list items", () => {
    const host = document.createElement("div")
    host.innerHTML = "<ul><li>first<br>second</li></ul>"

    expect(editableElementToMarkdown(host)).toBe("- first\n  second")
  })

  it("prefixes every blockquote continuation line", () => {
    const host = document.createElement("div")
    host.innerHTML = "<blockquote>first<br>second</blockquote>"

    expect(editableElementToMarkdown(host)).toBe("> first\n> second")
  })

  it("preserves Markdown hard-break spaces in ordinary paragraphs", () => {
    const source = "first  \nsecond"
    expect(roundTrip(source)).toBe(source)
  })

  it("splits a list around an empty middle item", () => {
    const host = document.createElement("div")
    host.innerHTML = "<ul><li>A</li><li><br></li><li>B</li></ul>"
    const emptyItem = host.querySelectorAll<HTMLElement>("li")[1]
    const paragraph = splitListAroundItem(emptyItem)
    if (!paragraph) throw new Error("Expected the list to split")
    paragraph.textContent = "between"

    expect(Array.from(host.children, (child) => child.tagName)).toEqual([
      "UL",
      "P",
      "UL",
    ])
    expect(editableElementToMarkdown(host)).toBe("- A\nbetween\n- B")
  })

  it("preserves ordered-list numbering when splitting a middle item", () => {
    const host = document.createElement("div")
    host.innerHTML = '<ol start="7"><li>A</li><li><br></li><li>B</li></ol>'
    const emptyItem = host.querySelectorAll<HTMLElement>("li")[1]
    const paragraph = splitListAroundItem(emptyItem)
    if (!paragraph) throw new Error("Expected the list to split")
    paragraph.textContent = "between"

    expect(editableElementToMarkdown(host)).toBe("7. A\nbetween\n9. B")
  })

  it("reads non-default ordered-list shortcut markers", () => {
    expect(orderedListStartFromMarker("7.")).toBe(7)
    expect(orderedListStartFromMarker("7. ")).toBe(7)
    expect(orderedListStartFromMarker("not a list")).toBeNull()
  })

  it("uses caller-provided localized labels in generated editor HTML", () => {
    const html = markdownToEditableHtml(
      [
        "- [ ] Ship it",
        "",
        "![Chart](ditto://artifact/image-agent/image-id)",
      ].join("\n"),
      undefined,
      {
        toggleTask: "Aufgabe umschalten",
        loadingImageArtifact: "Bildartefakt wird geladen",
      }
    )

    expect(html).toContain('aria-label="Aufgabe umschalten"')
    expect(html).toContain("Bildartefakt wird geladen")
    expect(html).not.toContain('aria-label="Toggle task"')
    expect(html).not.toContain("Loading image artifact")
  })
})

describe("markdownToEditableHtml — ditto:// link rendering", () => {
  const subjectId = "2fa8613f-4484-4750-a2e1-290e03a6286d"
  const subjectMd = `[**Spark Plan Subject**](ditto://subject/${subjectId})`

  it("renders a ditto subject link as a button with the correct kind, id, and label markup", () => {
    const host = loadIntoDom(`- ${subjectMd}`)
    const button = host.querySelector<HTMLButtonElement>(".subject-link-button")
    expect(button).not.toBeNull()
    expect(button?.dataset.dittoKind).toBe("subject")
    expect(button?.dataset.dittoId).toBe(subjectId)
    expect(button?.dataset.subjectid).toBe(subjectId)
    // contenteditable=false makes the button atomic inside the editor.
    expect(button?.getAttribute("contenteditable")).toBe("false")
    // Inline **bold** inside the label is rendered by renderLinkText.
    expect(button?.querySelector("strong")?.textContent).toBe(
      "Spark Plan Subject"
    )
    // The original markdown is stashed for round-trip.
    expect(button?.dataset.markdownLink).toBe(subjectMd)
  })

  it("renders ditto memory/artifact links with the matching data attribute", () => {
    const memoryId = "abc123"
    const artifactId = "art-456"
    const memHost = loadIntoDom(`[Note](ditto://memory/${memoryId})`)
    const artHost = loadIntoDom(`[Doc](ditto://artifact/${artifactId})`)
    expect(
      memHost.querySelector<HTMLButtonElement>(".memory-link-button")?.dataset
        .pairid
    ).toBe(memoryId)
    expect(
      artHost.querySelector<HTMLButtonElement>(".artifact-link-button")?.dataset
        .artifactid
    ).toBe(artifactId)
  })

  it("renders non-ditto markdown links as <a target=_blank> with the source markdown stashed for round-trip", () => {
    const host = loadIntoDom("[External](https://example.com)")
    const anchor = host.querySelector<HTMLAnchorElement>(
      "a[data-markdown-link]"
    )
    expect(anchor).not.toBeNull()
    expect(anchor?.getAttribute("href")).toBe("https://example.com")
    expect(anchor?.target).toBe("_blank")
    expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer")
    expect(anchor?.getAttribute("contenteditable")).toBe("false")
    expect(anchor?.textContent).toBe("External")
    expect(anchor?.dataset.markdownLink).toBe("[External](https://example.com)")
    // No ditto button wrapper for non-ditto links.
    expect(host.querySelector(".ditto-link-button")).toBeNull()
  })

  it("renders titled Markdown links atomically and preserves their source", () => {
    const source = '[Docs](https://example.com "Documentation")'
    const host = loadIntoDom(source)
    const anchor = host.querySelector<HTMLAnchorElement>(
      "a[data-markdown-link]"
    )

    expect(anchor?.title).toBe("Documentation")
    expect(anchor?.textContent).toBe("Docs")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("renders unsafe Markdown links as inert text", () => {
    const host = loadIntoDom("[click](javascript:alert(1))")

    expect(host.querySelector("a")).toBeNull()
    expect(host.textContent).toBe("click")
    expect(editableElementToMarkdown(host)).toBe("click")
  })

  it("preserves links with balanced parentheses in the URL", () => {
    const source = "[API](https://example.com/call(foo))"
    const host = loadIntoDom(source)

    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com/call(foo)"
    )
    expect(host.textContent).toBe("API")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("handles a long malformed link without catastrophic backtracking", () => {
    const source = `[x](${"a".repeat(20_000)}`

    expect(loadIntoDom(source).textContent).toBe(source)
  })

  it("does not confuse literal private-use text with protected HTML tokens", () => {
    const literalToken = "\uE0000\uE001"
    const source = `literal ${literalToken} [link](https://example.com)`
    const host = loadIntoDom(source)

    expect(host.textContent).toBe(`literal ${literalToken} link`)
    expect(host.querySelector("a")?.textContent).toBe("link")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("renders escaped tildes literally and preserves their escapes", () => {
    const source = "Keep \\~this\\~ literal"
    const host = loadIntoDom(source)

    expect(host.textContent).toBe("Keep ~this~ literal")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("finds a ditto link button when an SVG path is clicked", () => {
    const button = document.createElement("button")
    button.className = "ditto-link-button"
    button.innerHTML = '<svg><path d="M0 0"></path></svg>'
    const path = button.querySelector("path")

    expect(editorDittoLinkButtonFromTarget(path)).toBe(button)
  })

  it("round-trips a non-ditto link byte-for-byte via data-markdown-link", () => {
    const source =
      "See [the OpenAI page](https://openai.com/index/foo) for details."
    expect(roundTrip(source)).toBe(source)
  })

  it("round-trips ditto links byte-for-byte via data-markdown-link", () => {
    const source = [
      "## Links",
      "",
      `- ${subjectMd}`,
      "- [**Memory Note**](ditto://memory/mem-1)",
      "- [**Artifact Doc**](ditto://artifact/art-1)",
    ].join("\n")
    expect(roundTrip(source)).toBe(source)
  })
})

describe("markdownToEditableHtml — code block handling", () => {
  it("preserves fenced code language and code text on round-trip", () => {
    const source = ["```tsx", "const value = <Thing />", "```"].join("\n")
    const host = loadIntoDom(source)
    const pre = host.querySelector<HTMLPreElement>("pre.editable-code-block")
    const code = host.querySelector("code.language-tsx")

    expect(pre?.dataset.markdownCodeLanguage).toBe("tsx")
    expect(host.querySelector(".code-language-label")?.textContent).toBe("tsx")
    expect(code?.textContent).toBe("const value = <Thing />")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("keeps plain fenced code blocks valid without a language", () => {
    const source = ["```", "plain text", "```"].join("\n")
    const host = loadIntoDom(source)

    expect(
      host.querySelector<HTMLPreElement>("pre")?.dataset.markdownCodeLanguage
    ).toBe(undefined)
    expect(host.querySelector(".code-language-label")?.textContent).toBe("code")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("round-trips an empty fenced code block without adding a blank line", () => {
    const source = ["```", "```"].join("\n")

    expect(roundTrip(source)).toBe(source)
  })

  it("does not close a four-backtick block at an internal triple fence", () => {
    const source = [
      "````javascript",
      "before",
      "``` javascript",
      "after",
      "````",
    ].join("\n")
    const host = loadIntoDom(source)

    expect(host.querySelector("code")?.textContent).toBe(
      "before\n``` javascript\nafter"
    )
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("preserves trailing spaces and blank lines inside fenced code", () => {
    const source = ["```python", "continued  ", "", "", "```"].join("\n")
    expect(roundTrip(source)).toBe(source)
  })

  it("preserves the complete fenced-code info string", () => {
    const source = ["```ruby startline=3", "puts :ok", "```"].join("\n")
    const host = loadIntoDom(source)

    expect(
      host.querySelector<HTMLPreElement>("pre")?.dataset.markdownCodeLanguage
    ).toBe("ruby startline=3")
    expect(host.querySelector("code")?.className).toBe("language-ruby")
    expect(host.querySelector(".code-language-label")?.textContent).toBe(
      "ruby startline=3"
    )
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("preserves literal non-breaking and zero-width spaces in fenced code", () => {
    const source = ["```text", "left\u00a0right\u200b", "```"].join("\n")

    expect(roundTrip(source)).toBe(source)
  })

  it("uses longer matching delimiters for inline code containing backticks", () => {
    const source = "Use ``a`b`` here."
    const host = loadIntoDom(source)

    expect(host.querySelector("code")?.textContent).toBe("a`b")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("does not expand escaped punctuation or links inside inline code", () => {
    const source = "`\\* [x](https://example.com)`"
    const host = loadIntoDom(source)

    expect(host.querySelector("code")?.textContent).toBe(
      "\\* [x](https://example.com)"
    )
    expect(host.querySelector("a")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("keeps escaped backticks literal instead of creating inline code", () => {
    const source = "Use \\`literal\\` here."
    const host = loadIntoDom(source)

    expect(host.querySelector("code")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("keeps escaped link syntax literal", () => {
    const source = "\\[docs](https://example.com)"
    const host = loadIntoDom(source)

    expect(host.querySelector("a")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("keeps safe-looking HTML literal inside inline code", () => {
    const source = "`<span>literal</span>`"
    const host = loadIntoDom(source)

    expect(host.querySelector("code")?.textContent).toBe("<span>literal</span>")
    expect(host.querySelector("[data-markdown-styled-line]")).toBeNull()
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("selects the containing paragraph as the editable inline-code block", () => {
    const host = loadIntoDom("Use `code` here.")
    document.body.append(host)
    const codeText = host.querySelector("code")?.firstChild
    if (!codeText) throw new Error("Expected inline code text")
    const range = document.createRange()
    range.setStart(codeText, 1)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    expect(getEditableMarkdownBlock(host)?.tagName).toBe("P")
    host.remove()
  })
})

describe("markdownToEditableHtml — artifact image hydration", () => {
  it("accepts API-style string artifact IDs while rejecting path fragments", () => {
    expect(isValidArtifactID("artifact-drive-rollout")).toBe(true)
    expect(isValidArtifactID("folder/artifact-drive-rollout")).toBe(false)
    expect(
      artifactImageLinksFromMarkdown(
        "![Chart](ditto://artifact/main/artifact-drive-rollout)"
      )
    ).toEqual([{ id: "artifact-drive-rollout", agentId: "main" }])
  })

  it("recognizes case-insensitive ditto artifact hosts", () => {
    const artifactId = "2fa8613f-4484-4750-a2e1-290e03a6286d"
    const host = loadIntoDom(`![Chart](ditto://ARTIFACT/agent-1/${artifactId})`)

    expect(host.querySelector("figure")?.dataset.artifactImagePending).toBe(
      "true"
    )
    expect(
      host.querySelectorAll('img[data-markdown-src^="ditto://artifact/" i]')
    ).toHaveLength(1)
  })

  it("selects non-hierarchical ditto artifact images for hydration", () => {
    const artifactId = "2fa8613f-4484-4750-a2e1-290e03a6286d"
    const host = loadIntoDom(`![Chart](ditto:artifact/${artifactId})`)

    expect(host.querySelectorAll(artifactImageSelector)).toHaveLength(1)
  })

  it("invalidates stale image requests for the same source", () => {
    const root = document.createElement("div")
    const image = document.createElement("img")
    image.dataset.markdownSrc = "ditto://artifact/agent/artifact"
    root.append(image)

    const firstRequestIsCurrent = beginArtifactImageRequest(
      root,
      image,
      image.dataset.markdownSrc
    )
    const secondRequestIsCurrent = beginArtifactImageRequest(
      root,
      image,
      image.dataset.markdownSrc
    )

    expect(firstRequestIsCurrent()).toBe(false)
    expect(secondRequestIsCurrent()).toBe(true)
    image.dataset.markdownSrc = "ditto://artifact/agent/new-artifact"
    expect(secondRequestIsCurrent()).toBe(false)
  })
})

describe("markdownToEditableHtml — styled HTML handling", () => {
  it("preserves a standalone explicit line break", () => {
    expect(roundTrip("<br>")).toBe("<br>")
  })

  it("keeps trailing text on the same styled HTML line", () => {
    const host = loadIntoDom('<span style="color:red">red</span> tail')
    const serialized = editableElementToMarkdown(host)

    expect(host.querySelector("span")?.textContent).toBe("red")
    expect(serialized).toContain("</span> tail")
    expect(serialized).not.toContain("</span>\ntail")
  })

  it("renders styled HTML that follows plain text on the same line", () => {
    const source = 'text <span style="color: #ff0000">red</span>'
    const host = loadIntoDom(source)

    expect(host.querySelector("span")?.textContent).toBe("red")
    expect(host.textContent).toBe("text red")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("collects and preserves multiline safe HTML blocks", () => {
    const source = ['<div style="color:red">', "text", "</div>"].join("\n")
    const host = loadIntoDom(source)
    const serialized = editableElementToMarkdown(host)

    expect(host.querySelector(".markdown-html-block")?.textContent).toBe(
      "\ntext\n"
    )
    expect(serialized).toContain("<div")
    expect(serialized).toContain("\ntext\n</div>")
  })

  it("renders escaped safe styled HTML instead of leaving literal tags visible", () => {
    const host = loadIntoDom(
      "&lt;div style=&quot;color: #f0d020; font-style: italic;&quot;&gt;&lt;b&gt;Legacy glow&lt;/b&gt;&lt;/div&gt;"
    )
    const block = host.querySelector(".markdown-html-block")

    expect(block?.textContent).toBe("Legacy glow")
    expect(block?.querySelector("b")?.textContent).toBe("Legacy glow")
    expect(block?.getAttribute("style")).toBe(
      "color: #f0d020; font-style: italic"
    )
    const serialized = editableElementToMarkdown(host)
    expect(serialized).toContain("<div")
    expect(serialized).toContain("font-style: italic")
    expect(serialized).toContain("<b>Legacy glow</b>")
    expect(serialized).not.toContain("markdown-html")
  })

  it("keeps safe gradient text styles for editable artifact previews", () => {
    const host = loadIntoDom(
      '<div style="background: linear-gradient(90deg, #f0d020, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-size: 1.2rem; font-weight: bold;">Arcade glow</div>'
    )
    const block = host.querySelector(".markdown-html-block")

    expect(block?.textContent).toBe("Arcade glow")
    expect(block?.getAttribute("style")).toBe(
      "background: linear-gradient(90deg, #f0d020, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-size: 1.2rem; font-weight: bold"
    )
    const serialized = editableElementToMarkdown(host)
    expect(serialized).toContain("<div")
    expect(serialized).toContain("linear-gradient")
    expect(serialized).toContain("background-clip: text")
    expect(serialized).toContain("Arcade glow")
    expect(serialized).not.toContain("markdown-html")
  })
})

describe("markdownToEditableHtml — perf", () => {
  const SECTION = [
    "## Section heading",
    "",
    "Paragraph with **bold** and *italic* and a `code` span.",
    "",
    "- [**Subject Ref**](ditto://subject/uuid-aaaa-bbbb-cccc)",
    "- [**Memory Ref**](ditto://memory/mem-xyz)",
    "- Regular list item",
    "",
    "> Blockquote line.",
    "",
    "---",
    "",
  ].join("\n")

  const parseMs = (source: string): number => {
    const start = performance.now()
    markdownToEditableHtml(source)
    return performance.now() - start
  }

  /**
   * Best-of-N wall time for each of two sources, measured in alternation.
   *
   * The MINIMUM, not the mean: interference (GC, CPU steal, a noisy shared
   * runner) can only ever ADD time, so the fastest of several runs is both the
   * closest estimate of the work itself and the statistic least able to
   * manufacture a false failure.
   *
   * Alternating matters as much as the minimum. Measuring every `large` run
   * and then every `small` run puts the two sides in different time windows,
   * so a burst of load (a sibling file's GC, a CPU-steal spell) can land on
   * the large side alone and inflate the ratio. ditto-app#2672 caught exactly
   * that at best-of-2: 22.48 on one attempt, under 16 on the re-run of the
   * same SHA. Interleaved, each round samples both sides under the same
   * conditions, and five rounds give the large side five chances to find a
   * quiet window instead of two.
   */
  const bestParseMsPair = (
    large: string,
    small: string,
    rounds = 5
  ): { large: number; small: number } => {
    let bestLarge = Infinity
    let bestSmall = Infinity
    for (let i = 0; i < rounds; i++) {
      bestLarge = Math.min(bestLarge, parseMs(large))
      bestSmall = Math.min(bestSmall, parseMs(small))
    }
    return { large: bestLarge, small: bestSmall }
  }

  it("handles long private-use placeholder runs without token collisions", () => {
    const source = "\uE000".repeat(5_000)
    const host = loadIntoDom(source)

    expect(host.textContent).toBe(source)
  })

  it("handles many unmatched safe tags in one forward scan", () => {
    const source = Array.from(
      { length: 1_000 },
      (_, index) => `<span>${index}`
    ).join("\n")
    const html = markdownToEditableHtml(source)

    expect(html.match(/data-markdown-styled-line/g)).toHaveLength(1_000)
  })

  /**
   * Guards the property the parse actually has to keep: it is LINEAR in source
   * length. A polynomial pass — the regression this exists to catch — pushes a
   * large document into multi-second territory.
   *
   * It used to assert `loadMs < 1000` on ONE sample against a ~205ms CI
   * baseline, and it flaked twice in a single day when a runner was slow enough
   * to eat the margin. An absolute threshold conflates two different things —
   * "the algorithm regressed" and "this machine is busy" — and only the first
   * is a bug. No wall-clock number can separate them, so every threshold is
   * either loose enough to miss real regressions or tight enough to flake.
   *
   * Comparing two sizes on the SAME machine cancels machine speed out: a slow
   * runner makes both measurements slow and leaves their ratio alone.
   *
   * Every constant here was measured against the real parser, with an
   * artificial quadratic pass injected to stand in for a regression:
   *
   *   sizes 2x apart:  linear 1.73-2.54    regression (ideal) 4.0
   *   sizes 4x apart:  linear 3.25-4.70    regression 5.03-5.69
   *   sizes 8x apart:  linear 5.92-10.60   regression 11.17-22.78
   *
   * At 2x and 4x the bands touch — the linear term dilutes the ratio, and a
   * bound drawn there passes WITH the regression injected. 8x is the first
   * separation with daylight.
   *
   * The explicit 30s timeout is part of the same fix. The first CI run of this
   * change did not fail its assertion — it TIMED OUT at vitest's 5s default,
   * which is the original flake wearing a different hat. A test whose job is to
   * run a big parse several times has no business being bounded by a default
   * meant for unit tests; that ceiling exists to stop a hang, not to measure.
   *
   * The bound is deliberately set for the catastrophic case this test was
   * always about, not for a mild constant-factor slowdown: the old `< 1000ms`
   * would not have caught one of those either (the injected regression above
   * only reaches ~160ms). What is new is that the verdict no longer depends on
   * how busy the machine is.
   */
  it("stays linear in document length rather than polynomial", () => {
    const base = SECTION.repeat(125)
    const octupled = SECTION.repeat(1000) // ~12k lines
    expect(octupled.split("\n").length).toBeGreaterThan(4000)

    // Warm up V8 so the measurements are steady-state parse time rather than
    // first-run JIT and module-load noise.
    markdownToEditableHtml(octupled)
    markdownToEditableHtml(base)

    const best = bestParseMsPair(octupled, base)
    const ratio = best.large / best.small

    // Linear measured up to 10.60 across trials; a regression starts at
    // 11.17 and a catastrophic one runs far higher. 16 clears the observed
    // noise by ~50% and still fires long before "multi-second territory".
    // The raw times go in the message: a failure with a tiny `base` points at
    // a coarse clock understating it, a failure with a slow `octupled` at load
    // or a real regression, and the ratio alone cannot tell them apart.
    expect(
      ratio,
      `octupled ${best.large.toFixed(2)}ms / base ${best.small.toFixed(2)}ms`
    ).toBeLessThan(16)

    // Output correctness is machine-independent, so it is asserted flatly.
    const html = markdownToEditableHtml(octupled)
    expect(html.length).toBeGreaterThan(octupled.length)
    expect(html).toContain("ditto://subject/uuid-aaaa-bbbb-cccc")
  }, 30_000)
})

describe("Markdown editor tables", () => {
  it("round-trips literal backslashes and escaped pipes in cells", () => {
    const markdown = [
      "| Path | Note |",
      "| --- | --- |",
      "| C:\\dir | a \\| b |",
    ].join("\n")

    const host = loadIntoDom(markdown)
    const cells = Array.from(host.querySelectorAll("td"), (cell) =>
      cell.textContent?.trim()
    )
    expect(cells).toEqual(["C:\\dir", "a | b"])
    expect(editableElementToMarkdown(host)).toBe(markdown)
  })
})
