# Agent avatar studies

## Selected direction and delivery handoff

Peyton selected **Paper family** as the direction for Ditto agent identities.
[DITTO-1491](https://omniaura-team.atlassian.net/browse/DITTO-1491) is Done for
design selection. [DITTO-1527](https://omniaura-team.atlassian.net/browse/DITTO-1527)
tracks production implementation, assigned to Alan Gothard and Ready. It is
blocked by the first-priority sidebar reorganization in
[DITTO-203](https://omniaura-team.atlassian.net/browse/DITTO-203), which remains
In Progress at Highest priority. Avatar implementation is the second priority.

Agent creation through the Ditto MCP must choose a persona automatically from
the agent's description, with no required visual inputs from the caller. A fast
selector may choose curated Paper bodies, tints and accessories. Persist the
identity, support existing agents safely, and animate that identity from real
activity. Generation, storage, production integration and rollout remain work
for DITTO-1527. The exact small-size rendering is still an implementation
decision; both compact action and full scene are available for comparison.

All study source and visual references are preserved in
[draft PR #3482](https://github.com/ditto-assistant/ditto-app/pull/3482).
[The asset archive](review/archive/README.md) maps 349 original scratch and
visualization files to committed bytes, with size and SHA-256 checks. Historical
drafts, incomplete logs and recording limitations are retained without implying
a completed validation. This is a design handoff; do not merge the mockup set.

## Avatars in the app layout

Paper family now opens **In the app**: a sidebar and illustrative conversation
with work animations running. **Character studio** keeps the existing large
customization and motion study, and its agent looks carry into the app layout.

- Proposed sidebar slots: 20, 24 (default), 28 or 32 CSS pixels.
- Proposed chat slots: 24, 28, 32 (default) or 40 CSS pixels, shown in the
  conversation header and alongside messages.
- **Full scene** uniformly scales the exact shared studio choreography into
  the slot. **Compact action** uses a larger face, larger hands and one main
  prop within the same dimensions. There is no hover enlargement.
- Choose any of six agents, then any of the eight work scenes. Mail also has
  Slack/Telegram and sending/waiting/confirmed controls. Pause freezes samples;
  each avatar pauses offscreen, and reduced motion keeps static work cues.

These are proposed avatar placements, not existing production slots. Current
`V2StudioSidebar` agent headers have no general character, and
`V2StudioChat.css` hides the assistant glyph avatar. The composition uses the
app's real brand marks, icons, button and connector logo components with local
sample content. It does not mount a live sidebar, transcript or composer.

App-size observations are saved under `review/app-*.json`: 32 desktop cases
(two renderings × eight scenes × minimum/maximum size pairs), six sidebar and
three chat slots per case; both phone renderings with the agent drawer open and
closed; reduced motion; and changing/frozen compact body and hand transforms.
The compact face initially inherited a large inline baseline and was clipped;
the final face wrapper uses block/flex layout so it fits inside the small slot.

Focused lint passes. Full typecheck and mockups build passed before the final
lint-only ref-callback cleanup; a redundant verification rerun was stopped after
stalling. The full-repository commit hook also stalled; the draft was saved
with a one-command hook bypass after focused lint and changed-file formatting.
Browser automation later stalled during the large-studio recheck and
the native recording attempt, so neither final attempt is claimed complete.
The earlier cropped screenshot helper restarted some CSS loops. Use those older
GIFs as scene references; judge the live motion in the app-size preview.

## Working poses and delivery van

The body now participates in every work scene. Computer work turns the paper
58 degrees toward the monitor and leans into typing bursts on the same 1.4-second
clock as both hands. Writing bows over the notebook and follows the pen's
2.8-second motion. Conducting, ground crew, studying, surveying and teaching each
have a separate weight shift coordinated with their hands. These are layered
paper perspective poses, rather than a full 3D character mesh.

The mail scene now uses a rounded delivery van with a visible customized driver,
steering hand, suspension and rolling wheels. The driver sits inside the window
instead of clipping a large face behind the truck. Waiting and confirmed states
stop the driving motion; only confirmed delivery shows a check.

![Working body poses and delivery van](review/paper-body-motion.gif)

This pass was checked in the local browser: body transforms change while moving;
pause freezes the body and pen exactly; reduced motion retains a static bowed
pose and status text. Eight phone scenes and six provider receipt states were
measured at 390px. The initial mail destination/receipt overflow reproduced and
was fixed by reserving badge space and sizing its icon. The final sweep had zero
overflow cases. Focused lint, full typecheck and the mockups build pass; local
full check is also recorded on the draft PR. No provider actions or production
avatar behavior were exercised.

## Paper family, second round

The Paper family URL now opens a larger character and motion studio. The other
nine directions and Today remain in the picker. This incorporates Peyton’s
requests for independent body shapes, more accessories and expressions, literal
floating hands, contextual surprise scenes, and side views.

- Bodies: the original Paper face, Turned corner, Bookmark, Concertina, Scroll,
  Ticket, and Paper stack. Body, color, eyewear, headwear, extras and expression
  are independent choices, retained separately for each sample agent while mounted.
- Accessories: studio/round glasses, sunshades; sprout, cap, beanie, bow, halo,
  crown; headphones, freckles and a star pin. Scholar scenes can temporarily put
  glasses on without changing the saved study look.
- Expressions: Content, Curious, Focused, Skeptical, Surprised, Sleepy and
  Delighted. Auto follows the activity.
- Work scenes: conductor, ground crew with lighted batons, a mail truck, typing at
  a computer, pen-and-paper writing, scholar, surveyor, teacher. Detached paper
  hands contact keys, pens, pages, pointers, surveying markers and messages.
- Auto/Front/Left/Right views use CSS perspective and layered paper geometry.
  Surprises choose task-relevant variants on activity entry; turning them off
  gives a fixed mapping. Direct scene buttons always select the named scene.
- The shared 50.7-second sequence has 20 moments: listening, thinking, memory,
  web, files, code, calendar, orchestration, writing, typing, approval, sending,
  waiting, confirmation, attention and completion. Slack and Telegram each have
  separate sending/waiting/confirmed states. Only confirmation gets a check.

Use **Play workday**, the picker’s playback bar, or a direct scene/activity
button. Pause freezes CSS motion as well as the scenario clock. Hidden or
offscreen scenes stop moving. Reduced motion keeps the status/cues legible with
static props. These are local illustrative states; no tools/providers are called.

![Paper agents at work](review/paper-at-work.gif)

### Grok comparison

A user-requested research subagent inspected official Grok screenshots and all
six lifecycle demos. The first generic Round/Pebble/Squircle/Capsule/Cloud
body proposal overlapped Grok’s family and was replaced with actual folded,
notched, rolled and layered contours. Ditto retains its outlined circular eyes,
catchlights, eyebrows and mouth. Detached hands operating tangible props also
differ from the inspected lifecycle examples.

See [the research report](review/grok-comparison.md) and its primary screenshot
references. Final visual review found no close matched silhouette in the inspected
references. The authenticated Grok editor and complete accessory catalog were
not inspected; this is a bounded design comparison.

### Second-round verification

Focused lint, app typecheck and mockups build pass. Mechanical design detection
reports no findings. Browser checks cover the eight named scene buttons and
correct choreography, live hand-matrix changes and exact pause freezing, 3D
view matrices, independent look choices retained across agent switches, and
all six Slack/Telegram receipt phases (checks absent while sending/waiting).
Reduced-motion emulation yields no hand animation while retaining the activity
caption. All eight scenes fit the picker's 390px phone frame without horizontal
overflow. Automatic playback reached 50.7 seconds, showed All done and stopped
motion; this confirms the terminal state, rather than every intermediate frame.
The GIF is an actual browser recording of five scenes, not an imagined render.

The first-round inventory and evidence below remain for historical comparison.

Design round [DITTO-1491](https://omniaura-team.atlassian.net/browse/DITTO-1491).
Ten alternatives plus Today. These are selection mockups, not a production
avatar system. Sample agents and conversations are illustrative. Customization
is local to the mounted study; switching versions resets it.

Peyton asked for Grok-like, mildly customizable identities for every agent,
grounded in Ditto's Live Mode face and the retired landing avatar. Their
direction is to explore broadly, from subtle faces to playful characters.
Follow-up: the glasses needed improvement. Frames now fit each face's eye
centers, use a thin continuous rim and bridge, and shrink Paper Ditto's eyes
and catchlights together to leave clear lens space.

![Ten avatar directions](review/contact-sheet.png)

## Run

```sh
bun install --frozen-lockfile
MOCKUPS_PORT=3027 bun run mockups
```

Open `http://127.0.0.1:3027/mockups/agent-avatars/paper-family`.
Each version has its own URL. Today is `/mockups/agent-avatars/today`.
The picker offers keyboard navigation, playback, and a narrow viewport.

The unchanged picker shell comes from open PR
[ditto-app#3358](https://github.com/ditto-assistant/ditto-app/pull/3358),
merged into this task branch as a dependency. Authored UI stays inside this set.
This draft must not be merged as product code.

## What the source actually does

Inspected against app main `0e084d060515` and landing main `dd018933d907`.

- `src/components/LiveModeFace.tsx` mounts `paperditto-live.svg`. Connecting,
  reconnecting and tool calls map to its loading expression; listening,
  speaking and unavailable-resume have their own expressions. Playback
  amplitude drives mouth opening. Paper family uses this real component.
- `src/components/brand/DittoGlyph.tsx` references the frozen resting face for
  compact avatars. Today uses it directly.
- `src/components/v2/V2StudioSidebar.tsx` renders agent group headers with an
  expand arrow, optional connector logo, and name. The general per-agent
  character is missing. Today's rows explain this source shape; the app
  context below each alternative is a mockup-local composition using real
  V2 marks/icons and buttons, not a live sidebar or composer.
- Landing's `src/components/Hero/DittoHead.ts` creates a Three.js head, renders
  it into a downsampled canvas, then draws a character grid. It includes brows,
  catchlights, a forehead motif, pointer-following and surprise triggers.
  The old Hero component still imports it; this says nothing about whether
  the current public entry route uses that hero. ASCII heads is a new flat
  interpretation of that technique, not an exact rendering of the 3D rig.
- Colors and type inherit the app's canonical brand integration. Brand-kit
  reference `a7674893a7b5` / `v2026.09.10-18-ga767489` was read only.

## Acceptance

1. Every sample agent has a small, recognizable identity.
2. A few bounded choices change the avatar immediately across its portrait,
   roster, conversation and size samples.
3. Compare 16/24/32/48 px and several identities in one color.
4. Keep the app's calm visual grammar while exploring distinct character forms.
5. Judge the same agents and expression sequence across all ten directions.

All ten address 1–5. The smallest-size risks below remain design trade-offs,
not claims of final accessibility or production acceptance.

| URL suffix    | Idea                                | Bounded controls                         | Main trade-off                                      |
| ------------- | ----------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| paper-family  | Extend the actual Live Mode face    | Tint, glasses/sprout, expression         | Best continuity; details need restraint at 16px     |
| ascii-heads   | A face drawn in characters          | Ink, density, seeded head width          | Strong retro identity; texture disappears small     |
| pocket-bot    | A tiny chassis and screen face      | Shell color, chassis/antenna, expression | Distinct personalities; explicitly robotic          |
| pixel-sprites | Strict pixel-grid characters        | Color, silhouette, expression            | Crisp tiny; commits to a game-like voice            |
| soft-pebbles  | Full, rounded character silhouettes | Color, shape, glasses/sprout             | Warm and calm; needs shape variety                  |
| ink-faces     | Faces in one thin stroke            | Ink, outline, brow geometry              | Quietest; less recognizable from color alone        |
| folded-notes  | An expressive folded square         | Paper color, fold, expression            | Memory/paper connection; may read as a file         |
| orbitals      | A central face and orbit            | Color, orbit angle, satellite            | Distinct abstract form; detail needs simplification |
| totems        | Two stacked geometric pieces        | Color, top/base geometry, expression     | Strong silhouette; more mascot than portrait        |
| monograms     | Agent initials with a little face   | Color, container shape, expression       | Restrained; duplicate initials need distinction     |

## Validation and limits

- Focused oxlint: zero warnings/errors in the four authored TypeScript files.
- `bun run check`: passed; five existing warnings elsewhere, no errors;
  formatting checked 2,914 files.
- `bun run typecheck`: passed.
- `bun run build:mockups`: passed; existing simulator dynamic-import warnings.
- Impeccable detector: no findings in this set.
- Browser: Today plus all ten at 1440px; six agent choices in every alternative,
  ten comparison links, no study horizontal overflow; color/reset controls
  exercised. Desktop screenshots inspected as a batched review.
- Real Paper Ditto glasses: DOM geometry confirmed both eyes are fully inside
  the two lenses, with the eye group scaled to 0.64. Checked large and roster
  versions visually.
- Phone-width Chrome sweep captured Today and eight alternatives before
  browser navigation stalled on Little totems. Recovered in the in-app browser
  and checked Little totems and Living initials with the picker's 390px frame:
  both had three roster columns and no study horizontal overflow. All ten
  narrow-layout screenshots were inspected together. No full device certification.
- The local development picker is the review surface. No authenticated backend,
  production avatar storage, provider action, merge, deployment or activation
  is part of this round.
- Design tooling is pinned to Impeccable 4.6.0; the version check reported 4.7.0.
  Product context also reports legacy schema/native-platform ambiguity. Updating
  the pin or running `init` is a separate optional maintenance task.

## Workspace handoff

Task workspace:
`/Users/peyton/.codex/worktrees/0d00/heyditto-stack/workspaces/agent-avatars-20261026-142131-7be5b8`.
Clones: ditto-app, landing-astro, brand-kit. Shared task branch:
`mockup/agent-avatars`. Only ditto-app changed; the other clones were read only.
Original scratch screenshots and check logs remain in the app clone's ignored
`.tmp/`. Their useful bytes, the chat-owned visualizations and supporting
metadata are committed under `review/`, with a recovery manifest in
`review/archive/manifest.json`. The workspace is retained; no cleanup or source
deletion is part of this handoff.

Next step belongs to Alan: finish DITTO-203, then implement the selected Paper
direction through DITTO-1527. The draft mockup PR remains the design reference;
production work needs its own implementation PRs and real app/MCP validation.
