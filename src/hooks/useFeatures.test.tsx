import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useFeatureFlags } from "./useFeatures"

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: vi.fn(),
}))

const mockUseDittoQuery = vi.mocked(useDittoQuery)

describe("useFeatureFlags", () => {
  afterEach(() => {
    cleanup()
    mockUseDittoQuery.mockReset()
  })

  it("fails closed while the feature query re-keys between accounts", async () => {
    const [isPending, setIsPending] = createSignal(false)
    const [data, setData] = createSignal({
      features: { docx: true, slack: true },
    })

    mockUseDittoQuery.mockReturnValue({
      get isPending() {
        return isPending()
      },
      get isError() {
        return false
      },
      get data() {
        return data()
      },
    } as ReturnType<typeof useDittoQuery>)

    let flags!: ReturnType<typeof useFeatureFlags>
    const Harness = () => {
      flags = useFeatureFlags()
      return null
    }
    render(() => <Harness />)

    await waitFor(() => expect(flags()).toEqual({ docx: true, slack: true }))

    setIsPending(true)
    await waitFor(() => expect(flags()).toEqual({}))

    setData({ features: { docx: false, slack: false } })
    setIsPending(false)
    await waitFor(() => expect(flags()).toEqual({ docx: false, slack: false }))
  })
})
