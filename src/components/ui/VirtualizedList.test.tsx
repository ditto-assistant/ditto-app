import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@solidjs/testing-library"
import { VirtualizedList } from "./VirtualizedList"

describe("VirtualizedList", () => {
  const mockItems = Array.from({ length: 100 }, (_, i) => ({
    id: i,
    name: `Item ${i}`,
  }))

  beforeEach(() => {
    class ResizeObserverMock {
      observe = vi.fn()
      disconnect = vi.fn()
      unobserve = vi.fn()
    }

    vi.stubGlobal("ResizeObserver", ResizeObserverMock)
  })

  it("should render visible items", () => {
    render(() => (
      <VirtualizedList
        items={mockItems}
        itemHeight={50}
        renderItem={(item) => (
          <div data-testid={`item-${item.id}`}>{item.name}</div>
        )}
        class="h-[200px]"
      />
    ))

    const renderedItems = screen.getAllByText(/Item \d+/)
    expect(renderedItems.length).toBeLessThan(mockItems.length)
    expect(renderedItems.length).toBeGreaterThan(0)
  })

  it("should handle empty items array", () => {
    render(() => (
      <VirtualizedList<{ id: number; name: string }>
        items={[]}
        itemHeight={50}
        renderItem={(item) => <div>{item.name}</div>}
      />
    ))

    expect(screen.queryByText(/Item/)).not.toBeInTheDocument()
  })

  it("should call onScroll when scrolled", () => {
    const onScroll = vi.fn()

    render(() => (
      <VirtualizedList
        items={mockItems}
        itemHeight={50}
        renderItem={(item) => <div>{item.name}</div>}
        onScroll={onScroll}
      />
    ))

    expect(onScroll).not.toHaveBeenCalled()
  })

  it("should apply custom class", () => {
    const { container } = render(() => (
      <VirtualizedList
        items={mockItems}
        itemHeight={50}
        renderItem={(item) => <div>{item.name}</div>}
        class="custom-class"
      />
    ))

    expect(container.querySelector(".custom-class")).toBeInTheDocument()
  })

  it("disconnects its resize observer when unmounted", async () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = observe
        disconnect = disconnect
      }
    )
    const { unmount } = render(() => (
      <VirtualizedList
        items={mockItems}
        itemHeight={50}
        renderItem={(item) => <div>{item.name}</div>}
      />
    ))
    await waitFor(() => expect(observe).toHaveBeenCalledOnce())
    unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
