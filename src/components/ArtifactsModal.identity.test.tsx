import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { DittoHTTPError } from "@/types/errors"
import {
  artifactSelectionIsGone,
  ArtifactTreeList,
  type ArtifactTreeNode,
  artifactWorkspaceOptions,
  getBookmarkTitle,
  type SavedItem,
  SavedItemFlatList,
} from "./ArtifactsModal"

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => [],
    sidebarAgents: () => [
      { id: "research", mainThreadId: "research-main", name: "Research agent" },
    ],
  }),
}))

afterEach(cleanup)

const artifact = (
  id: string,
  title: string,
  revision: number,
  agentId = "main"
) =>
  ({
    id,
    agentId,
    path: `${title}.md`,
    title,
    fileType: "md",
    contentType: "text/markdown",
    artifactType: "document",
    revision,
    updatedAt: "2026-09-07T12:00:00Z",
    metadata: { revision },
  }) as unknown as AgentArtifact

const item = (
  id: string,
  title: string,
  revision: number,
  agentId = "main"
): SavedItem => ({
  id,
  artifact: artifact(id, title, revision, agentId),
  timestamp: revision,
})

const treeProps = {
  selectedId: null,
  isExpanded: () => true,
  onToggle: vi.fn(),
}

describe("artifact list identity", () => {
  it("keeps loaded chats and cached agent main threads selectable without enumeration", () => {
    expect(
      artifactWorkspaceOptions(
        [{ id: "child", title: "Loaded chat" }],
        [
          {
            id: "research",
            mainThreadId: "research-main",
            name: "Research agent",
          },
          { id: "main", mainThreadId: "main", name: "Main Ditto" },
        ]
      )
    ).toEqual([
      { id: "child", title: "Loaded chat" },
      { id: "research-main", title: "Research agent" },
    ])
    expect(artifactWorkspaceOptions([], [])).toEqual([])
  })
  it.each([
    ["research", "Research agent"],
    ["research-main", "Research agent"],
    ["unknown", "Agent"],
    ["main", "Ditto"],
  ])(
    "uses cached identity for %s provenance without Recents",
    (agentId, label) => {
      render(() => (
        <SavedItemFlatList
          items={[item("file-1", "Brief", 1, agentId)]}
          selectedId={null}
          onSelect={vi.fn()}
          showAgentBadge
        />
      ))
      expect(screen.getByTitle(`From ${label}`)).toBeInTheDocument()
    }
  )
  it("retains a flat row and sends current metadata after a same-id refresh", async () => {
    const [items, setItems] = createSignal([item("file-1", "First", 1)])
    const onSelect = vi.fn()
    render(() => (
      <SavedItemFlatList
        items={items()}
        selectedId={null}
        onSelect={onSelect}
      />
    ))

    const row = screen.getByRole("button", { name: /First/ })
    setItems([item("file-1", "Updated", 2)])
    flush()

    const updatedRow = screen.getByRole("button", { name: /Updated/ })
    expect(updatedRow).toBe(row)
    await fireEvent.click(updatedRow)
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        artifact: expect.objectContaining({ revision: 2 }),
      })
    )
  })

  it("removes a retained keyed row without reading a missing object", () => {
    const [items, setItems] = createSignal([item("file-1", "First", 1)])
    render(() => (
      <SavedItemFlatList items={items()} selectedId={null} onSelect={vi.fn()} />
    ))

    setItems([])
    flush()
    expect(screen.queryByRole("button", { name: /First/ })).toBeNull()
  })

  it("keeps folder and nested file rows stable with collision-safe keys", async () => {
    const makeTree = (revision: number): ArtifactTreeNode[] => [
      {
        type: "folder",
        id: "shared",
        name: revision === 1 ? "Folder" : "Folder updated",
        path: "folder",
        canonicalPath: "folder",
        count: 1,
        children: [
          {
            type: "file",
            id: "shared",
            item: item(
              "shared",
              revision === 1 ? "Nested" : "Nested updated",
              revision
            ),
          },
        ],
      },
    ]
    const [nodes, setNodes] = createSignal(makeTree(1))
    const onSelect = vi.fn()
    render(() => (
      <ArtifactTreeList {...treeProps} nodes={nodes()} onSelect={onSelect} />
    ))

    const folderRow = screen.getByRole("button", { name: /Folder/ })
    const fileRow = screen.getByRole("button", { name: /Nested/ })
    expect(folderRow).not.toBe(fileRow)

    setNodes(makeTree(2))
    flush()

    const updatedFolderRow = screen.getByRole("button", {
      name: /Folder updated/,
    })
    const updatedFileRow = screen.getByRole("button", {
      name: /Nested updated/,
    })
    expect(updatedFolderRow).toBe(folderRow)
    expect(updatedFileRow).toBe(fileRow)
    await fireEvent.click(updatedFileRow)
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        artifact: expect.objectContaining({ revision: 2 }),
      })
    )
  })
})

describe("bookmarks in the Files list", () => {
  const bookmark = (title: string, metadata: Record<string, unknown>) =>
    ({
      ...artifact("bookmark", title, 1),
      metadata: { conversationId: "pair-1", ...metadata },
    }) as AgentArtifact

  it("shows a renamed bookmark's new name, not its message", () => {
    expect(
      getBookmarkTitle(bookmark("Trip plan", { userMessage: "Plan my trip" }))
    ).toBe("Trip plan")
  })

  it("shows the message when the title is only the conversation id", () => {
    expect(
      getBookmarkTitle(bookmark("pair-1", { assistantMessage: "Here you go" }))
    ).toBe("Here you go")
    expect(getBookmarkTitle(bookmark("  ", {}))).toBe("Saved conversation")
  })
})

describe("a remembered file that was deleted", () => {
  const settled = { isFetching: false, hasContent: false }

  it("is given up only on a settled 404 with nothing on screen", () => {
    const missing = new DittoHTTPError(404, "missing")
    expect(artifactSelectionIsGone({ ...settled, error: missing })).toBe(true)
    expect(
      artifactSelectionIsGone({ ...settled, error: missing, isFetching: true })
    ).toBe(false)
    expect(
      artifactSelectionIsGone({ ...settled, error: missing, hasContent: true })
    ).toBe(false)
    expect(
      artifactSelectionIsGone({ ...settled, error: new Error("offline") })
    ).toBe(false)
    expect(artifactSelectionIsGone({ ...settled, error: null })).toBe(false)
  })
})
