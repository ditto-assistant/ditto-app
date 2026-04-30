import { render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import MarkdownMonacoEditor from "./MarkdownMonacoEditor"

const mockActionDisposer = vi.fn()
const mockModelDisposer = vi.fn()
const mockEditorDisposer = vi.fn()
const mockUpdateOptions = vi.fn()
const mockSetValue = vi.fn()
const mockGetValue = vi.fn(() => "# Test")
type MonacoAction = {
  id: string
  keybindings: number[]
  label: string
  run: () => void
}

const mockAddAction = vi.fn((action: MonacoAction) => {
  void action
  return { dispose: mockActionDisposer }
})
const mockOnDidChangeContent = vi.fn(() => ({ dispose: mockModelDisposer }))

vi.mock(
  "monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js",
  () => ({})
)

vi.mock("monaco-editor/esm/vs/editor/editor.api.js", () => ({
  KeyCode: {
    KeyS: 49,
  },
  KeyMod: {
    CtrlCmd: 2048,
  },
  editor: {
    defineTheme: vi.fn(),
    create: vi.fn(() => ({
      addAction: mockAddAction,
      dispose: mockEditorDisposer,
      updateOptions: mockUpdateOptions,
    })),
    createModel: vi.fn(() => ({
      dispose: mockEditorDisposer,
      getValue: mockGetValue,
      onDidChangeContent: mockOnDidChangeContent,
      setValue: mockSetValue,
    })),
  },
}))

afterEach(() => {
  vi.clearAllMocks()
})

describe("MarkdownMonacoEditor", () => {
  it("registers Cmd/Ctrl+S to save the artifact", async () => {
    const onSave = vi.fn()

    render(() => (
      <MarkdownMonacoEditor value="# Test" onChange={vi.fn()} onSave={onSave} />
    ))

    await waitFor(() => expect(mockAddAction).toHaveBeenCalled())

    const action = mockAddAction.mock.calls[0][0]
    expect(action).toMatchObject({
      id: "save-artifact",
      keybindings: [2048 | 49],
      label: "Save artifact",
    })

    action.run()
    expect(onSave).toHaveBeenCalledOnce()
  })
})
