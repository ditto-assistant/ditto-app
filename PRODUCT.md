# Ditto V2 Product Design Context

## Register

Product UI. Design serves repeated task work: messaging Ditto, reviewing
threads, searching memory, managing friends and files, changing settings, and
using native iOS, Android, and PWA surfaces.

## Source Of Truth

- `docs/design/ditto-v2-onboarding-screen-review-live.html`
- `docs/design/v2-onboarding-flow.md`
- `docs/ditto-v2-product-spec.md`
- `pattern-demo.html` and `src/components/brand/PatternDemo.tsx`

When an older screen, theme, or asset conflicts with these references, the V2
references win.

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

- Dark-first monochrome surfaces with a near-neutral blue-violet tint.
- System UI typography only: `-apple-system`, `BlinkMacSystemFont`,
  `SF Pro Text`, `Segoe UI`, `sans-serif`.
- Hierarchy comes from lightness, weight, spacing, and one-pixel boundaries.
- Primary controls invert the current surface. They do not introduce a brand
  color.
- Semantic color is reserved for states that require it, such as destructive,
  warning, or success feedback.
- Rounded containers are allowed when they clarify ownership. Avoid nested
  cards and excessive interior padding.

## Core Dark Tokens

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

- Canonical glyph: `public/assets/v2-onboarding/ditto-glyph.svg`
- Thinking glyph: `public/assets/v2-onboarding/ditto-thinking.svg`
- Wordmark: `public/assets/v2-onboarding/ditto-wordmark.svg`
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
