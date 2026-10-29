Agents have names but lack a general visual identity. This draft adds **Today plus ten clickable avatar studies**, each showing six sample agents, a conversation, 16–48px samples, one-color recognition, bounded customization and the same expression sequence. Peyton requested broad exploration and then a better glasses option; the frames now fit the actual eye centers with smaller eyes behind them.

This is a design-selection artifact. **Do not merge the set.** It depends on the unchanged picker shell from #3358, merged into this task branch. No product avatar storage or production activation is included.

| Direction | Idea | Trade-off |
| --- | --- | --- |
| Paper family | Extend the real Live Mode rig | Continuity; small accessories need restraint |
| ASCII heads | Interpret the retired landing head's character grid | Distinctive; fine texture disappears small |
| Pocket bots | Tiny chassis and screen faces | Recognizable; explicitly robotic |
| Pixel pals | Strict pixel-grid silhouettes | Crisp small; game-like voice |
| Pebble people | Rounded, minimal characters | Warm; requires shape variety |
| Ink faces | Thin-stroke portraits and brows | Quiet; subtle differences |
| Folded notes | Expressive folded paper | Memory connection; can read as a file |
| Orbitals | Central face, orbit and satellite | Abstract; orbit needs simplification small |
| Little totems | Stack geometric shapes | Distinct silhouettes; more mascot-like |
| Living initials | A face tucked into an initial | Restrained; duplicate initials need care |

All address: a distinct identity per sample agent, few immediate personal choices, real-size comparison, calm app grammar, and a shared scenario. Risks remain design trade-offs. The app composition is mockup-local and reuses real V2 marks/icons, buttons and the actual LiveModeFace; it is not a live sidebar/composer.

Run `bun install --frozen-lockfile`, then `MOCKUPS_PORT=3027 bun run mockups`. Open `http://127.0.0.1:3027/mockups/agent-avatars/paper-family`; use the version bar or **See all ten**. Every alternative has its own URL. Today is `/mockups/agent-avatars/today`.

Validation: focused oxlint has no warnings/errors; full `bun run check` passes with five existing warnings elsewhere; `bun run typecheck` and `bun run build:mockups` pass; Impeccable detector has no set findings. Browser reviewed Today plus ten at desktop width, color/reset controls, 16–48px specimens, and all ten narrow layouts. Two narrow cases were recovered using the picker's 390px frame after a Chrome navigation stall. Paper glasses geometry confirms both eyes sit inside their lenses. No authenticated/backend or production QA is claimed. Automatic validation is paused under DITTO-843, so no Depot preflight was launched.

Sources and full handoff: `src/mockups/sets/agent-avatars/README.md`. Comparison screenshot: `src/mockups/sets/agent-avatars/review/contact-sheet.png`. Canonical brand-kit reference: `a7674893a7b5`, read only.

Tracks [DITTO-1491](https://omniaura-team.atlassian.net/browse/DITTO-1491). Next: Peyton chooses or combines directions; file a separate implementation issue.
