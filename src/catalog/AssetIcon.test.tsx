import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import AssetIcon from "./AssetIcon"

afterEach(cleanup)

describe("AssetIcon", () => {
  it("uses the requested preview size for the Ditto wordmark", async () => {
    const source = "src/components/brand/DittoLogo.tsx#DittoLogo"
    const { container } = render(() => (
      <div>
        <AssetIcon source={source} size={24} />
        <AssetIcon source={source} size={32} />
        <AssetIcon source={source} size={64} />
      </div>
    ))

    await waitFor(() =>
      expect(
        container.querySelectorAll("svg[data-ditto-wordmark]")
      ).toHaveLength(3)
    )
    expect(
      [...container.querySelectorAll("svg[data-ditto-wordmark]")].map((logo) =>
        logo.getAttribute("height")
      )
    ).toEqual(["24", "32", "48"])
  })
})
