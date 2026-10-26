# Mockups

A picker for comparing versions of a UI idea with the app's real components.
Used by the `mockup-picker` skill (heyditto-stack); Jira DITTO-1043.

```sh
bun run mockups            # http://127.0.0.1:3013/mockups
MOCKUPS_PORT=3014 bun run mockups
```

Runs in simulator mode with the catalog's provider stack: local data only, no
live account.

## Layout

```text
src/mockups/sets/<slug>/index.tsx   committed on the mockup's draft PR
src/mockups/tmp/<slug>/index.tsx    gitignored scratch
```

Both are discovered automatically. Each version is at
`/mockups/<slug>/<version-id>`, so reloading stays on it; `←`/`→` move between
versions and Space plays or pauses.

## A set

```tsx
import { defineMockupSet, usePlayback } from "../../define"
import { createTimeline, streamText } from "../../timeline"

function Today() {
  const [text, setText] = createSignal("")
  usePlayback(
    createTimeline({
      reset: () => setText(""),
      steps: streamText(200, "Hello", (c) => setText((t) => t + c)),
    })
  )
  return <RealComponent text={text()} />
}

export default defineMockupSet({
  title: "Greeting",
  issue: "DITTO-123",
  versions: [{ id: "today", label: "Today", idea: "…", component: Today }],
})
```

- `usePlayback(timeline)` hands the version's timeline to the bar (Play,
  Restart, scrub, speed) and auto-plays once.
- `createTimeline({ reset, steps })`: `reset` returns your store to its
  pre-Play state; steps run in `at` order. Scrubbing replays from reset.
- Share one scenario module between versions so only the design differs.
- Put mockup-only components in `sets/<slug>/components/`. They move into
  `src/components/` only in the implementation PR.

Sets are not merged: they ship on a draft `mockup/<slug>` PR that closes when
the chosen version is implemented. `sets/example` is the one committed set.
