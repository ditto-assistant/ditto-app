# TLA-ts Formal Verification Suite

Committed formal specifications checked with [`tla-ts`](https://tla-ts.com/docs) (`bun run verify:tla`).

## Layout

- **Shared formal environment (`src/tla/env/`)**: reusable bounded models for browser/runtime effects that TLC cannot execute directly (`async` I/O, timers, DOM, Solid 2 reactivity):
  - `timers.ts`: bounded timer table with explicit wall-clock jitter.
  - `network.ts`: bounded out-of-order / droppable / abortable request bag and online/offline state.
  - `dom.ts`: abstract mount/unmount, focus, IME composition, and scroll anchor surface.
  - `solid.ts`: Solid 2 / Solid Query v6 transition, `flush()`, and `<Suspense>` detach semantics.
  - `serviceWorker.ts`: bounded Service Worker registration slots (`installing`, `waiting`, `active`), redundancy transitions, and outgoing fetch abandonment.
- **Co-located module specs (`src/**/\*.tla.ts`)**: live next to the module they verify (for example, `src/lib/onboardingQueue.tla.ts`next to`src/lib/onboardingQueue.ts`).

## Conventions

1. **Import real synchronous production code directly when possible** (using explicit `.ts` relative imports so `tla-ts` resolves them via Node ESM). See `src/lib/chat/composerMachines.tla.ts`.
2. **Keep every spec compositional and bounded.** Bound queues, sequence numbers, and clocks to 2 to 4 so each spec finishes in under a second and the full suite stays fast.
3. **Never let a spec pass vacuously.** `bun run verify:tla` fails any spec that generates 0 distinct states or exits with an invariant/runtime error.
4. **Run locally:**
   - All specs: `bun run verify:tla`
   - Single spec: `bun run verify:tla src/lib/onboardingQueue.tla.ts`
