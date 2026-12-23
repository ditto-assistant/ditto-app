# Contributing to Ditto App

Thank you for your interest in contributing to [Ditto App](https://github.com/ditto-assistant/ditto-app)! This repository contains the open-source client for [Hey Ditto](https://heyditto.ai) across macOS/Windows Desktop (Electron), Web (PWA), iOS, and Android (Capacitor).

## Contributor License Agreement (CLA)

Before a pull request from an external contributor can be merged, you must accept the [Ditto Contributor License Agreement (v1)](CLA.md) by posting the following exact comment from the GitHub account that opened the PR:

> I agree to the Ditto Contributor License Agreement (v1).

The `cla/accepted` status check verifies acceptance automatically.

## Code of Conduct

All contributors and community members are expected to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/)
- Node.js `22+`
- [Just](https://github.com/casey/just) (optional)

### Local Development (No Credentials Required)

The fastest way to develop and test UI changes is the built-in mock simulator:

```bash
git clone https://github.com/ditto-assistant/ditto-app.git
cd ditto-app
bun install --frozen-lockfile
bun run simulator
```

To run against your own Firebase project instead of the simulator, copy `.env.example` to `.env.development.local` and `.env.firebase.example` to `.env.firebase`, fill in your Firebase project settings, and run `bun run start` (or `bun run desktop:dev` for Electron).

For Omni Aura team members with `ditto-app-dev` Secret Manager access, see [docs/local-qa.md](docs/local-qa.md).

## Validation Before Opening a PR

Run the core validation suite locally before pushing:

```bash
bun run format:check          # formatting via oxfmt (`bun run format` to fix)
bun run lint                  # linting via oxlint (`bun run lint:fix` to fix)
bun run typecheck             # TypeScript checks (`tsgo -p . && tsgo -p apps/auth`)
bun run test                  # Vitest unit tests
```

For Desktop changes, also run:

```bash
bun run desktop:typecheck
```

For changes affecting Settings tabs or app capabilities, also run:

```bash
bun run capabilities:check
```

## Pull Request Guidelines

- **Use conventional PR titles**: PR titles become the squash-merge commit headers on `main` and drive `semantic-release` versioning:
  - `feat(scope): add ...` (minor release)
  - `fix(scope): resolve ...` (patch release)
  - `docs: update ...` (no release)
  - `chore: ...`, `refactor: ...`, `perf: ...`
- **Keep PRs focused**: One logical change per PR makes review fast and safe.
- **Read engineering invariants**: Before editing SolidJS 2 / Solid Query v6 / ChatFeed code, read [AGENTS.md](AGENTS.md) and [docs/solid-query.md](docs/solid-query.md).
- **Never hand-edit native version numbers**: Android and iOS version numbers are derived automatically from git tags and `package.json` ([docs/versioning-and-releases.md](docs/versioning-and-releases.md)).

## Questions & Support

- Product documentation: [heyditto.ai/docs](https://heyditto.ai/docs)
- Bug reports & feature requests: [GitHub Issues](https://github.com/ditto-assistant/ditto-app/issues)
- Community discussions: [GitHub Discussions](https://github.com/ditto-assistant/ditto-app/discussions)
- Email support: [support@heyditto.ai](mailto:support@heyditto.ai)
