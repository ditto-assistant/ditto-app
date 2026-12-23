# Oracle tests

ditto-app tests the design of some client modules with `@tanstack/oracles`.
`AGENTS.md` has the summary; this file holds the package's agent
instructions in full. They live here rather than in `AGENTS.md`, which this
repository keeps short: on an upgrade, the `oracles-setup` skill's new block
replaces everything between the markers below.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint each oracle file and each changed production file after you edit it.
  Fix every report. Do not disable a rule.
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `src/**/*.oracle.test.ts`. Gap check: `bun run gaps:oracles`.

<!-- END @tanstack/oracles -->

## Oracles in this repository

The block above is the `@tanstack/oracles` template (template 4), verbatim.
What it means here:

- Oracle work goes through `bun run gaps:oracles`, the gap check over every
  owned module, as the block says; list a new oracle's module in its
  `--source`. `bun run test:oracles` is the quick run of every oracle file
  with `vitest.oracle.config.ts` (Node, none of the app's Vite plugins), and
  `bun run test` includes them. Run them on Boat when you have a seat and put
  the counts in the PR: CI's fast gate formats, lints and typechecks oracle
  files but runs no tests (DITTO-843).
- Lint is oxlint (`bun run lint`), which covers oracle files; the package's
  ESLint preset is not installed.
- Current oracles: `messageRenderKeys` (turn row identity),
  `connectorReactionReconciliation` (connected-chat reactions under
  out-of-order responses) and `persistedCacheSerializer` (Dates through the
  persisted cache). Each file's header states its laws, their authority and
  their limits, including known defects that keep a law out until it is fixed.
- How Ditto evaluated and adopted Oracles, with the defects they found and the
  gap-check numbers: `docs/tanstack-oracles-eval.md` in heyditto-stack
  (DITTO-3874).
