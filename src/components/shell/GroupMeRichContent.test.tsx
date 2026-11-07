import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { ConnectorAttachmentSchema } from "@/api/connectors"
import GroupMeRichContent from "./GroupMeRichContent"
afterEach(cleanup)
it.each(["poll", "event", "album"] as const)(
  "preserves and opens the exact %s reference",
  (kind) => {
    const attachment = ConnectorAttachmentSchema.parse({
      type: kind,
      sourceId: "native/resource",
      name: "Synthetic title",
    })
    expect(attachment.type).toBe(kind)
    const onOpen = vi.fn()
    render(() => <GroupMeRichContent attachment={attachment} onOpen={onOpen} />)
    fireEvent.click(
      screen.getByRole("button", { name: /Open .*Synthetic title/ })
    )
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({
      kind,
      id: "native/resource",
      title: "Synthetic title",
    })
  }
)
it.each(["unsupported", "poll"] as const)(
  "does not invent a detail link for %s without an id",
  (type) => {
    render(() => (
      <GroupMeRichContent
        attachment={ConnectorAttachmentSchema.parse({
          type,
          name: "Synthetic unavailable content",
        })}
        onOpen={vi.fn()}
      />
    ))
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByText("Synthetic unavailable content")).toBeVisible()
  }
)
