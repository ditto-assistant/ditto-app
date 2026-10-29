# Grok Bot avatar comparison

Research captured October 26, 2026, in a separate Chrome research session. No application source files were changed. This compares visual design against inspected references; it is not a legal clearance.

## Finding

**Update:** the final revision review appended below supersedes this baseline shape finding. The original analysis is retained to explain which overlap the revision addressed.

The relevant product is the customizable **Grok Bot** avatar system. The baseline Ditto proposal shares five basic silhouette families with the official Grok reference: Round, Pebble, Squircle, Capsule, and Cloud. The existing Paper Ditto face has a clearer separate identity. Strengthen the body design before treating the family as visually distinct.

## Primary evidence

[Designing Grok Bot](https://x.ai/news/designing-grok-bot), September 3, 2026, shows an exploration board followed by the selected eight-body system. The selected characters have borderless colored bodies and two slanted pill eyes. The interactive lifecycle examples cover Idle, Working, Waiting, Blocked, Thinking, and Done. Thinking becomes three dots. No hands or arms were visible in those six examples or their inspected SVG structure.

The [official changelog](https://x.ai/changelog/bot) records a September 30 refresh with larger eyes and square, sparkle, clover, flower, heart, house, and star shapes. Its October 23 entry adds pumpkin. The eight-body article is therefore an incomplete current catalog.

The [official settings documentation](https://docs.x.ai/grok-bot/settings-and-notifications) confirms that a Bot's avatar can be edited from its conversation details. We did not access an authenticated editor or exhaustively inventory current accessories.

## Baseline Ditto comparison

Compared against `PaperCharacter.tsx` in the ongoing mockup workspace. These findings describe the inspected baseline, not any subsequent implementation.

| Ditto baseline body | Visual overlap assessment                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Paper               | Authored lumpy crown/chat silhouette; strongest existing silhouette distinction.                             |
| Round               | Same elementary circle family.                                                                               |
| Pebble              | Same asymmetric rounded family.                                                                              |
| Squircle            | Same rounded-square family.                                                                                  |
| Capsule             | Same capsule family; Ditto is vertical and the reference horizontal. Proportion alone is a weak distinction. |
| Cloud               | Same lobed silhouette family.                                                                                |
| Diamond             | Not in the inspected eight-body grid; a generic polygon is still weak evidence of a separate identity.       |

Ditto's outlined construction, large circular eyes, catchlights, eyebrows, mouth, and folded shading give it useful visual distance. Keep that face grammar consistent across bodies. Hats, eyewear, and palette swaps should support the character rather than carry the entire distinction.

## Recommended direction

1. Replace generic primitives with an authored construction rule: each body should have a meaningful fold, turned corner, overlapping layer, cut edge, or seam that affects its silhouette. Merely renaming Round or changing a color will not resolve the overlap.
2. Explore paper-specific forms such as an offset stack, folded ticket, crumpled pouch, turned-corner tile, or asymmetric folded disc. Give them individual contour proportions and keep the same Ditto face. These are proposed directions to draw and review, not claims of unique forms.
3. Use detached paper hands to operate tangible props: alternating keystrokes on a keyboard, holding and turning a page, moving a magnifier over a result, pressing a send button, or passing a folded message into a destination. Make the hand-to-prop action large enough to read at the actual avatar size.
4. Prefer stable character identity during work. Convey the task through contact, timing, and object changes. A message can leave the hand, travel, and receive a delivery check. A blocked action can pause the hand before contact. These actions make the work legible while avoiding reliance on body morphs and dots.
5. Review the final set at 24, 40, and 64 pixels with color removed, accessories removed, and the face temporarily hidden. This is a useful design check for silhouette independence, not a legal test.

## Screenshots

All are actual browser screenshots, saved locally without external publication.

| File                                                                               | What it proves                                                                |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [02-official-final-family.png](02-official-final-family.png)                       | Primary selected body family and facial treatment. Best comparison reference. |
| [01-official-explorations.png](01-official-explorations.png)                       | Early exploration board. Do not label every concept as shipped.               |
| [motion-working.png](motion-working.png)                                           | Representative frame of official Working state.                               |
| [motion-thinking.png](motion-thinking.png)                                         | Official Thinking state shown as three dots.                                  |
| [07-official-refreshed-avatar-shapes.png](07-official-refreshed-avatar-shapes.png) | September 30 catalog additions, with date and version.                        |
| [06-official-current-changelog.png](06-official-current-changelog.png)             | October 23 pumpkin addition, with date and version.                           |
| [05-community-shape-catalog.png](05-community-shape-catalog.png)                   | Secondary named shape thumbnails and expressions.                             |

Additional captures: `motion-idle.png`, `motion-waiting.png`, `motion-blocked.png`, `motion-done.png`, plus duplicate initial Working/Thinking captures `03`/`04`. `official-state-dom.json` records the selected lifecycle SVG states. Static screenshots document representative frames rather than full motion timing.

The [community avatar catalog](https://www.grokbotexplained.app/avatar-system) labels the original eight bodies Circle, Pebble, Squircle, Capsule, Triangle, Hexagon, Cloud, and Droplet. It explicitly describes itself as independent and includes approximate/generated previews. Its screenshot is supplemental naming context, not evidence that every expression or motion is shipped by Grok.

## Limits

The current authenticated Grok Bot editor, every seasonal shape, and the full accessory catalog were not inspected. No uniqueness claim is made for floating hands across all Grok releases. The supported statement is narrower: detached hands operating props differ from the official lifecycle examples inspected here. Compare the finished Ditto drawings against this evidence before claiming the shape issue is resolved.

## Final revision review

Reviewed the revised source and live mockup in a separate Chrome tab on October 26, 2026. The revised body options are Paper, Turned corner, Bookmark, Concertina, Scroll, Ticket, and Paper stack. **These are actual drawing changes, not renamed primitives.**

| Revised body  | Visible construction change                                       |
| ------------- | ----------------------------------------------------------------- |
| Turned corner | A clipped upper corner and a separately filled folded flap.       |
| Bookmark      | A tall sheet ending in a deep centered bottom notch.              |
| Concertina    | Alternating angular top/bottom edges and vertical fold lines.     |
| Scroll        | Rolled top and bottom cylinders extending beyond the sheet.       |
| Ticket        | Opposed semicircular side cutouts and perforation-like rules.     |
| Paper stack   | Two offset, differently rotated sheets with exposed rear corners. |

The old direct circle, pebble, rounded square, capsule, and cloud bodies are gone. The face retains Ditto's outline, circular eyes, catchlights, brows, and mouth. In this inspected set, paper construction now carries the body identity; it no longer depends mainly on accessories or color. I found no close matched silhouette among the saved primary references. This is a comparison with those references, not a claim of universal originality.

The live keyboard scene visibly has two detached hands at a keyboard and a separate monitor. The mail scene puts the character in a truck with an envelope handoff and a Slack destination. These read as concrete actions in the screenshot. Source inspection also confirms separate hand-and-prop drawings for conductor, ground crew, notebook, scholar, surveyor, and teacher. I did not audit every animation cycle or all activity/appearance combinations.

Two small design watch items remain. Ticket's side cutouts nearly meet the studio-frame outer rims at eye height; that pairing could use slightly more breathing room. Concertina's interior crease lines are subtle in the thumbnail strip, although its angular outside contour still distinguishes it. Neither observation establishes a functional defect.

- [Revised body family and keyboard scene](08-revised-ditto-paper-bodies.png)
- [Ticket and eyewear fit](09-revised-ticket-fit.png)
- [Paper stack with message delivery scene](10-revised-stack-mail-scene.png)

No application files were changed during this review. Existing limits on the current authenticated Grok editor and exhaustive accessory coverage still apply.

After the final visual review, the Ticket side cutouts were made shallower to leave space around the studio-frame rims. The original research captures remain timestamped evidence of the inspected versions.
