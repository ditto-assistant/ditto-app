import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  ArtifactTreeList,
  type ArtifactTreeNode,
  type SavedItem,
  SavedItemFlatList,
} from "./ArtifactsModal"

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
