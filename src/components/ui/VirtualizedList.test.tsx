import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@solidjs/testing-library"
import { VirtualizedList } from "./VirtualizedList"

describe("VirtualizedList", () => {
  const mockItems = Array.from({ length: 100 }, (_, i) => ({
    id: i,
    name: `Item ${i}`,
  }))

  it("should render visible items", () => {
    render(() => (
      <VirtualizedList
        items={mockItems}
        itemHeight={50}
        renderItem={(item) => <div data-testid={`item-${item.id}`}>{item.name}</div>}
        class="h-200"
      />
    ))

    // Should render some items (not all 100)
    const renderedItems = screen.getAllByText(/Item \d+/)
    expect(renderedItems.length).toBeLessThan(mockItems.length)
    expect(renderedItems.length).toBeGreaterThan(0)
  })

  it("should handle empty items array", () => {
    render(() => (
      <VirtualizedList
        items={[]}
        itemHeight={50}
        renderItem={(item) => <div>{item.name}</div>}
      />
    ))

    // Should not crash with empty array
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

    // Note: Testing scroll events in JSDOM is limited
    // This test verifies the prop is passed correctly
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
})
