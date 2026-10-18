import { createSignal } from "solid-js"
import { Button } from "@/components/ui/button"
import { defineMockupSet, usePlayback } from "../../define"
import { createTimeline, streamEnd, streamText } from "../../timeline"

// Smallest working set: two versions replay one scripted message so the
// picker, URL routing and playback bar can be checked without app data.
const MESSAGE =
  "Each version replays the same scenario, so differences are the design's."

function useScenario() {
  const [text, setText] = createSignal("")
  const [done, setDone] = createSignal(false)
  const timeline = createTimeline({
    reset: () => {
      setText("")
      setDone(false)
    },
    steps: [
      ...streamText(200, MESSAGE, (chunk) => setText((t) => t + chunk)),
      { at: streamEnd(200, MESSAGE) + 200, run: () => setDone(true) },
    ],
  })
  usePlayback(timeline)
  return { text, done }
}

function Plain() {
  const { text, done } = useScenario()
  return (
    <div class="mx-auto max-w-xl p-8">
      <p>{text()}</p>
      <Button class="mt-4" disabled={!done()}>
        Continue
      </Button>
    </div>
  )
}

function Card() {
  const { text, done } = useScenario()
  return (
    <div class="mx-auto max-w-xl p-8">
      <div class="rounded-xl border p-4">
        <p class="text-muted-foreground text-sm">Agent</p>
        <p>{text()}</p>
      </div>
      <Button class="mt-4" variant="outline" disabled={!done()}>
        Continue
      </Button>
    </div>
  )
}

export default defineMockupSet({
  title: "Example",
  issue: "DITTO-1043",
  versions: [
    {
      id: "plain",
      label: "Plain",
      idea: "Text streams straight onto the page.",
      component: Plain,
    },
    {
      id: "card",
      label: "Card",
      idea: "Text streams into a bordered card.",
      component: Card,
    },
  ],
})
