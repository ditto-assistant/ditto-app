# Impeccable Design Context - Ditto App

This file is the app-facing companion to the landing design context:

- Golden reference: `/Users/peyton/code/ditto/landing-astro/.impeccable.md`
- GitHub issue: `https://github.com/ditto-assistant/ditto-app/issues/1123`
- Installed skill: `npx skills add pbakaus/impeccable`

## Register

Product UI. Design serves repeated task work: writing to Ditto, searching memory, changing settings, reviewing threads, and using native iOS/Android/PWA surfaces.

## Users

Neurodivergent knowledge workers in survival mode. They are often overloaded, skeptical of loud AI product styling, and sensitive to interfaces that feel visually noisy. The app should lower cognitive load and feel like an instrument that remembers.

## Personality

Warm. Archival. Tuned.

The app is quieter and denser than the landing page, but it shares the same material language: warm paper, graphite ink, brass emphasis, and careful spacing. It should never look like a generic purple/blue AI SaaS product.

## Palette

Source colors come from the landing golden file. The app maps them into CSS variables in `src/styles/variables.css`.

- Paper Light:
  - `--paper`: `oklch(97% 0.008 85)`
  - `--ink`: `oklch(22% 0.015 60)`
  - `--brass`: `oklch(62% 0.13 75)`
  - `--plum`: `oklch(32% 0.08 340)`
  - Use warm paper surfaces, graphite text, and restrained brass/plum accents.
- Paper Night:
  - Ground: `oklch(18% 0.03 260)`
  - Text: bone paper
  - Accent: brass lamp glow
  - Use night blue as the dark theme ground. Do not use neon blue, generic slate, glassmorphism, or glow effects.

Important mapping: the parchment/tan palette is light mode. The night blue palette is dark mode.

## Theming Rules

- Text colors must be theme-aware. Prefer `text-foreground`, `text-muted-foreground`, `text-primary`, `text-destructive`, or CSS variables such as `var(--foreground)`.
- Do not hardcode white, black, gray, slate, zinc, or blue for text in regular UI.
- Overlay-only camera/image controls may use high-contrast overlay colors, but app chrome, modals, headings, cards, menus, and settings must use tokens.
- No gradient text. Existing `.gradient-title` and `.gradient-header` class names are legacy compatibility shims and must render solid theme text.
- No left or right colored side-stripe accents on cards, threads, tabs, alerts, or callouts. Use full borders, subtle rings, background tint, or icon emphasis.
- Primary actions use restrained brass, not the retired `#3684c9` blue.
- Light mode must be first-class. Modal titles, What's New headings, dialog headers, and muted text must remain readable on Paper Light.

## Logo And Icons

Use the existing Paper Ditto SVG. Do not redraw, reinterpret, or restyle the logo.

- Canonical mark: `public/assets/originals/paperditto.svg`
- App icons and favicons should be generated from the Paper Ditto mark.

## Accessibility

Accessibility is part of the visual direction, not a final pass.

- WCAG AA contrast minimum for all text and interactive labels.
- Focus rings must remain visible in both themes.
- Button foreground colors must be paired tokens such as `text-primary-foreground` or `text-destructive-foreground`.
- Alt text must describe content, not styling. Decorative images use empty alt text only when another visible label already names the object.

## Anti-References

- Purple-to-blue gradient UI
- Dark glassmorphism
- Neon edge glows
- Gradient text
- White-on-paper or near-invisible modal headers
- Hardcoded `text-white` for normal UI labels
- Blue left stripes for selected items
