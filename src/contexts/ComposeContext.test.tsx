import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ComposeProvider, useComposeContext } from "./ComposeContext"

const promptStorageMock = vi.hoisted(() => ({
  agentId: "main",
  promptData: undefined as { prompt?: string } | undefined,
  savePrompt: vi.fn(),
}))

vi.mock("@/hooks/usePromptStorage", () => ({
  usePromptStorage: () => ({
    agentId: () => promptStorageMock.agentId,
    get promptData() {
      return promptStorageMock.promptData
    },
    savePrompt: promptStorageMock.savePrompt,
  }),
}))

type ComposeContextValue = ReturnType<typeof useComposeContext>

function ComposeContextProbe(props: {
  onContext: (compose: ComposeContextValue) => void
}) {
  props.onContext(useComposeContext())
  return null
}

function renderComposeProvider() {
  let compose!: ComposeContextValue

  render(() => (
    <ComposeProvider>
      <ComposeContextProbe onContext={(value) => (compose = value)} />
    </ComposeProvider>
  ))

  return () => compose
}

beforeEach(() => {
  promptStorageMock.agentId = "main"
  promptStorageMock.promptData = undefined
  promptStorageMock.savePrompt.mockClear()
})

afterEach(() => {
  cleanup()
})

describe("ComposeProvider callback registration", () => {
  it("only lets the current submit registration handle submit", async () => {
    const compose = renderComposeProvider()
    const firstSubmit = vi.fn(() => ({ status: "completed" as const }))
    const secondSubmit = vi.fn(() => ({ status: "queued" as const }))

    const disposeFirst = compose().registerSubmitCallback(firstSubmit)
    const disposeSecond = compose().registerSubmitCallback(secondSubmit)

    disposeFirst()
    const receipt = await compose().handleSubmit()

    expect(firstSubmit).not.toHaveBeenCalled()
    expect(secondSubmit).toHaveBeenCalledTimes(1)
    expect(receipt).toEqual({ status: "queued" })

    disposeSecond()
    await compose().handleSubmit()

    expect(secondSubmit).toHaveBeenCalledTimes(1)
  })

  it("reports an unavailable composer instead of silently dropping submit", async () => {
    const compose = renderComposeProvider()

    await expect(compose().handleSubmit()).resolves.toMatchObject({
      status: "unavailable",
    })
  })

  it("only lets the current return-focus registration receive focus requests", () => {
    const compose = renderComposeProvider()
    const firstFocus = vi.fn()
    const secondFocus = vi.fn()

    const disposeFirst = compose().registerReturnFocusCallback(firstFocus)
    const disposeSecond = compose().registerReturnFocusCallback(secondFocus)

    disposeFirst()
    compose().focusMainInput()

    expect(firstFocus).not.toHaveBeenCalled()
    expect(secondFocus).toHaveBeenCalledTimes(1)

    disposeSecond()
    compose().focusMainInput()

    expect(secondFocus).toHaveBeenCalledTimes(1)
  })

  it("ignores stale before-submit disposers", () => {
    const compose = renderComposeProvider()
    const disposeFirst = compose().registerBeforeSubmitCallback(() => "old")
    const disposeSecond = compose().registerBeforeSubmitCallback(() => "new")

    disposeFirst()

    expect(compose().beforeSubmit()).toBe("new")

    disposeSecond()

    expect(compose().beforeSubmit()).toBeUndefined()
  })
})

describe("ComposeProvider message editing", () => {
  it("restores the prior draft and attachments when an edit is canceled", () => {
    const compose = renderComposeProvider()
    const image = new File(["image"], "draft.png", { type: "image/png" })
    const document = new File(["document"], "draft.pdf", {
      type: "application/pdf",
    })

    compose().setMessage("unfinished draft")
    compose().setImages([image])
    compose().setDocuments([document])

    compose().beginMessageEdit("pair-1", "original message")

    expect(compose().editingMessage()).toEqual({
      pairID: "pair-1",
      originalText: "original message",
      agentID: "main",
    })
    expect(compose().message()).toBe("original message")
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])

    compose().setMessage("revised message")
    compose().cancelMessageEdit()

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("unfinished draft")
    expect(compose().images()).toEqual([image])
    expect(compose().documents()).toEqual([document])
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "revised message"
    )
    expect(promptStorageMock.savePrompt).toHaveBeenLastCalledWith(
      "unfinished draft"
    )
  })

  it("finishes an edit without restoring the previous composer state", () => {
    const compose = renderComposeProvider()

    compose().setMessage("draft")
    compose().beginMessageEdit("pair-2", "old text")
    compose().setMessage("new text")
    compose().finishMessageEdit()

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("new text")
  })

  it("ignores empty message edit requests", () => {
    const compose = renderComposeProvider()

    compose().beginMessageEdit("pair-3", "   ")

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("")
  })
})
