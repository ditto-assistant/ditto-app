# Ditto V2 Product Design Context

## Register

Product UI. Design serves repeated task work: messaging Ditto, reviewing
threads, searching memory, managing friends and files, changing settings, and
using native iOS, Android, and PWA surfaces.

## Source Of Truth

- Brand assets, typography, palettes, and wavegrids: `docs/brand/brand-kit-integration-2026-09-14.md`
  (brand-kit commit `a22d0d4ba1cd3e06836be4a720fd71e2f8953db9`).
- `docs/design/ditto-v2-onboarding-screen-review-live.html`
- `docs/design/v2-onboarding-flow.md`
- `docs/ditto-v2-product-spec.md`
- `pattern-demo.html` and `src/components/brand/PatternDemo.tsx`

The September 14 brand-kit integration supersedes older branding in the V2
references. Their interaction and layout contracts continue to apply.

## Users

Neurodivergent knowledge workers in survival mode. They are often overloaded,
skeptical of loud AI product styling, and sensitive to interfaces that feel
visually noisy. The app should lower cognitive load and feel like a precise,
calm instrument that remembers.

## Personality

Calm. Direct. Alive.

The product is prompt-first, dense without feeling crowded, and confident
without decoration. Motion explains state. Familiar controls disappear into
the task.

## Visual System

- Use the kit's Carbon, Parchment, Signal, Vermilion, or Tide light/dark palette.
- Use Ditto Brand Local: body 400, controls 600, headings 800. Preserve a user's
  explicit chat font preference and monospace code. System fonts are fallbacks.
- Hierarchy comes from lightness, weight, spacing, and one-pixel boundaries.
- Pair each palette's action with action-ink, paper with paper-ink, and island
  with island-ink. Retain semantic destructive, warning, and success feedback.
- Rounded containers are allowed when they clarify ownership. Avoid nested
  cards and excessive interior padding.

## Legacy Dark Tokens

These historical values remain reference only. Current brand palettes use the
170 exact roles in `src/styles/brand-kit-themes.css`; accessibility and custom
themes retain their own settings.

- Ground: `oklch(13.5% 0.006 265)`
- Raised ground: `oklch(17.5% 0.006 265)`
- Panel: `oklch(20.5% 0.006 265)`
- Strong panel: `oklch(24% 0.006 265)`
- Line: `oklch(32% 0.006 265)`
- Strong line: `oklch(46% 0.006 265)`
- Text: `oklch(94% 0.006 265)`
- Muted text: `oklch(69% 0.006 265)`
- Quiet text: `oklch(54% 0.006 265)`

Light and high-contrast modes invert the same neutral hierarchy. They do not
switch to a separate material or brand language.

## Brand And Icons

- App identity: the kit's sculptural D through `V2AppMark`; favicon, PWA, and
  native launchers are generated from `public/assets/brand-kit/svg/ditto-app-icon-dark.svg`.
- Assistant identity: the Live Mode face through `DittoGlyph` and `DITTO_AVATAR`.
  Never use the avatar as the app icon or logo.
- Full name: the hybrid `DittoLogo` / `V2Wordmark`, with opt-in `ss20` text and
  the exact `public/assets/brand-kit/svg/DITTO.svg` outline as a font-load fallback.
  Do not pair the full wordmark with another D or avatar. The sidebar remains
  D + the destination title “Chats.”
- Wave backgrounds use the kit's eight-second loop, with the matching poster
  for reduced motion or static exports. Brand marks themselves stay still.
- Product icons use the square-dot Ditto vocabulary documented by the pattern
  demo. Lucide icons may be used where no product icon exists, but must inherit
  the current monochrome foreground.

## Interaction Rules

- Preserve real authentication, routing, state, streaming, history, files,
  friends, permissions, and native capability boundaries.
- Do not simulate camera or sensor hardware.
- The Activity Island is software activity UI and appears only where runtime
  and device detection support it.
- Desktop uses one contextual sidebar. Mobile uses a drawer and safe-area-aware
  bottom navigation.
- Minimum touch target: 44 by 44 CSS pixels.
- Motion lasts 150 to 250 milliseconds, uses exponential ease-out curves, and
  respects reduced motion.

## Accessibility

- WCAG AA contrast minimum for text and interactive labels.
- Visible focus rings in every mode.
- Semantic elements before ARIA workarounds.
- Every interactive icon has an accessible name.
- Decorative images use empty alternative text only when adjacent visible copy
  already supplies the meaning.

## Anti-References

- Gradient text or decorative color gradients
- Decorative glass effects or neon glows
- Colored selection stripes
- Decorative display type in product controls
- Multiple independent sidebar owners
- Fake native hardware, contacts, files, or account state
- Generic card grids and repeated explanatory copy
