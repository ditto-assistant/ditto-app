# Cloudflare Pages

This app uses Bun as its package manager and commits `bun.lock` as the canonical lockfile.

Cloudflare Pages currently auto-installs dependencies before running the build command. If Pages does not skip that automatic install, it can fall back to `npm install`, which ignores `bun.lock` and can fail on dependency trees Bun resolves correctly.

Use these Pages build settings:

- Build command: `npm install -g bun && bun install --frozen-lockfile && bun run build:staging`
- Build output directory: `build`
- Environment variable: `SKIP_DEPENDENCY_INSTALL=true`

The build command follows the workaround described in [Using Bun on Cloudflare Pages](https://dt.in.th/BunCloudflarePages): skip Cloudflare's automatic dependency install, then install and run Bun explicitly inside the build command. Cloudflare Pages build system v3 currently includes Bun `1.2.15`, so the build command installs Bun with npm to use the current release. This repo uses `--frozen-lockfile` so Cloudflare deploys from the checked-in `bun.lock` instead of resolving with npm.

For an isolated community-testing build, use `bun run build:staging:backend <alias>` where `<alias>` is `prod`, `staging`, or `staging-1` through `staging-16`. Without an alias the helper pins the staging frontend to production. Passing an alias compiles that backend into the staging bundle via `VITE_DITTO_BACKEND_ALIAS`; pinned builds keep the Dev tab visible for inspection but disable backend switching.

Do not commit a `wrangler.toml` for this Pages project unless every environment-specific value is moved into that file. When Pages reads a Wrangler configuration file with `pages_build_output_dir`, Cloudflare treats the file as the project configuration source of truth. That can hide or replace dashboard-managed build variables such as `VITE_FIREBASE_*`, leaving the staging build without the Firebase config it expects.

Keep the Pages build output directory and build variables in the Cloudflare dashboard so staging and production can continue to use their existing environment-specific values.
