import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GitHubRepo } from "@/api/github"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"

const repo: GitHubRepo = {
  id: 1,
  name: "backend",
  fullName: "ditto-assistant/backend",
  private: true,
  description: "",
  htmlUrl: "https://github.com/ditto-assistant/backend",
  cloneUrl: "https://github.com/ditto-assistant/backend.git",
  language: "Go",
  defaultBranch: "main",
}

afterEach(() => cleanup())

describe("RepoMentionPopover", () => {
  it("keeps option rows out of the tab order", () => {
    render(() => (
      <RepoMentionPopover
        query=""
        repos={[repo]}
        isLoading={false}
        visible={true}
        selectedIndex={0}
        onSelect={vi.fn()}
        onDismiss={vi.fn()}
      />
    ))

    const option = screen.getByRole("button", {
      name: /backend.*ditto-assistant/i,
    })
    expect(option).toHaveAttribute("tabindex", "-1")
  })

  it("prevents mouse selection from stealing textarea focus", () => {
    const onSelect = vi.fn()
    render(() => (
      <>
        <textarea aria-label="Message Ditto" />
        <RepoMentionPopover
          query=""
          repos={[repo]}
          isLoading={false}
          visible={true}
          selectedIndex={0}
          onSelect={onSelect}
          onDismiss={vi.fn()}
        />
      </>
    ))

    const textarea = screen.getByLabelText("Message Ditto")
    const option = screen.getByRole("button", {
      name: /backend.*ditto-assistant/i,
    })
    textarea.focus()

    expect(fireEvent.mouseDown(option)).toBe(false)

    expect(onSelect).toHaveBeenCalledWith(repo)
    expect(document.activeElement).toBe(textarea)
  })
})
