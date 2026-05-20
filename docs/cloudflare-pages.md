# Cloudflare Pages

This app uses Bun as its package manager and commits `bun.lock` as the canonical lockfile.

Cloudflare Pages currently auto-installs dependencies before running the build command. If Pages does not skip that automatic install, it can fall back to `npm install`, which ignores `bun.lock` and can fail on dependency trees Bun resolves correctly.

Use these Pages build settings:

- Build command: `npm install -g bun && bun install --frozen-lockfile && bun run build:staging`
- Build output directory: `build`
- Environment variable: `SKIP_DEPENDENCY_INSTALL=true`

The build command follows the workaround described in [Using Bun on Cloudflare Pages](https://dt.in.th/BunCloudflarePages): skip Cloudflare's automatic dependency install, then install and run Bun explicitly inside the build command. Cloudflare Pages build system v3 currently includes Bun `1.2.15`, so the build command installs Bun with npm to use the current release. This repo uses `--frozen-lockfile` so Cloudflare deploys from the checked-in `bun.lock` instead of resolving with npm.

The checked-in `wrangler.toml` stores the Pages output directory and build variables that Cloudflare can consume from repo config. The Git-connected Pages build command still needs to be configured in the Cloudflare dashboard.
