# Ditto App Documentation

This directory holds engineering, architecture, QA, and release documentation for `ditto-app`.

For end-user guides, CLI docs, MCP setup, and downloads, visit **[heyditto.ai/docs](https://heyditto.ai/docs)** and **[heyditto.ai/downloads](https://heyditto.ai/downloads)**.

## Start Here

- [README](../README.md) — Downloads, product overview, quick start, and ecosystem links
- [CONTRIBUTING](../CONTRIBUTING.md) — How to fork, develop, validate, and open pull requests
- [CLA](../CLA.md) — Ditto Contributor License Agreement (v1)
- [SECURITY](../SECURITY.md) — Responsible vulnerability disclosure and security model
- [DESIGN](../DESIGN.md) — Ditto brand tokens, typography, and visual design system
- [AGENTS](../AGENTS.md) — Engineering invariants for developers and coding agents

## Platforms & Releases

- [Desktop Release (macOS & Windows)](desktop-release.md) — Signed bundled Electron architecture, local vaults, and release flow
- [Desktop OAuth Sign-In](desktop-oauth-signin.md) — OAuth popup and system-browser callback security contracts
- [Desktop Chat Sessions](desktop-chat-sessions.md) — Local Discord, Telegram, and Google Messages session storage and update lifecycle
- [iOS Release](ios-release.md) — Capacitor iOS build and App Store release guide
- [Android Release](android-release.md) — Capacitor Android build and Google Play release guide
- [Browser Companion (Chrome Web Store)](ditto-companion-chrome-web-store.md) — Packaging and publishing `extensions/ditto-companion`
- [Auth SSR](auth-ssr.md) & [Auth Release](auth-release.md) — SSR authentication service under `apps/auth/`
- [Versioning & Releases](versioning-and-releases.md) — `semantic-release` tags and derived mobile version numbers
- [Release Notes](release-notes.md) — Automated What's New release note generation

## Frontend Architecture & Testing

- [Solid 2 & Solid Query v6](solid-query.md) — Reactive query contracts, proxy detachment, and `useDittoQuery`
- [Scroll Behavior Best Practices](scroll-behavior-best-practices.md) — ChatFeed scroll anchoring and column-reverse layout invariants
- [Oracle Tests](oracles.md) — `@tanstack/oracles` property/law-based testing
- [UI Stability CI](ui-stability-ci.md) — Simulator stability and scroll regression harnesses
- [Local QA](local-qa.md) — Team local-QA Firebase setup via Secret Manager
- [PR Previews](pr-previews.md) — Unified Firebase + backend PR preview environments
- [Architecture Notes](architecture/) — Chat pagination, live camera mode, native iOS notifications, Suspense boundaries, composer agent-switch focus, and video studio
- [Historical Notes Archive](archive/) — Archived past migration and refactor summaries
