import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRunningWorkflowCount } from "./useAgentWorkflows"

const mocks = vi.hoisted(() => {
  const queryState = {
    data: undefined as unknown,
    isLoading: false,
    isPending: true,
    throwOnDataRead: false,
  }

  return {
    queryState,
    workflowsQuery: {
      get data() {
        if (queryState.throwOnDataRead) {
          throw new Error("pending data read")
        }
        return queryState.data
      },
      get isLoading() {
        return queryState.isLoading
      },
      get isPending() {
        return queryState.isPending
      },
    },
  }
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => "",
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => mocks.workflowsQuery,
}))

describe("useRunningWorkflowCount", () => {
  beforeEach(() => {
    mocks.queryState.data = undefined
    mocks.queryState.isLoading = false
    mocks.queryState.isPending = true
    mocks.queryState.throwOnDataRead = false
  })

  afterEach(() => {
    cleanup()
  })

  function renderCount() {
    let workflowCount!: ReturnType<typeof useRunningWorkflowCount>

    const Harness = () => {
      workflowCount = useRunningWorkflowCount()
      return null
    }

    render(() => <Harness />)

    return () => workflowCount
  }

  it("returns zero without reading idle-pending workflow data", () => {
    mocks.queryState.throwOnDataRead = true

    const workflowCount = renderCount()

    expect(workflowCount().count()).toBe(0)
    expect(workflowCount().isLoading()).toBe(true)
  })
})
