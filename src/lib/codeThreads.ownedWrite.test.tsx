import { cleanup, render } from "@solidjs/testing-library"
import {
  createRenderEffect,
  createSignal,
  flush,
  onCleanup,
  Show,
} from "solid-js"
import { afterEach, expect, it } from "vitest"
import { activeCodeThreadId, setActiveCodeThreadId } from "./codeThreads"

afterEach(() => {
  cleanup()
  setActiveCodeThreadId(null)
  flush()
})

it("projects the active code thread when the feed mounts after navigation", () => {
  const [visible, setVisible] = createSignal(false)
  const Feed = () => {
    createRenderEffect(
      () => "code-thread",
      (id) => {
        setActiveCodeThreadId(id)
      }
    )
    onCleanup(() => {
      setActiveCodeThreadId(null)
    })
    return <div>Feed</div>
  }
  render(() => (
    <Show when={visible()}>
      <Feed />
    </Show>
  ))
  setVisible(true)
  flush()
  expect(activeCodeThreadId()).toBe("code-thread")
  setVisible(false)
  flush()
  expect(activeCodeThreadId()).toBeNull()
})
