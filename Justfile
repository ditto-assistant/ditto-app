set windows-shell := ["powershell.exe", "-NoLogo", "-Command"]

# Run dev server connected to staging infrastructure (default for contributors)
start:
	bun run vite --mode staging

# Run dev server connected to local backend
start-local:
	bun run start
alias sl := start-local

# Alias for staging (default behavior)
alias ss := start

build:
	bun run build

serve:
	bun run serve

build-dev:
	bun run build:dev

build-staging backend="prod":
	bun run build:staging:backend {{backend}}

# build and serve the development version
bs: build-dev serve
bss:
	bun run build:staging && bun run serve

# Format all files
format:
	bun run format
alias fmt := format

# Check formatting without writing
format-check:
	bun run format:check
alias fmtc := format-check

# push a new tag to the remote repository
tag-latest:
	#!/bin/sh
	VERSION=$(cat package.json | jq -r .version)
	git tag -a v$VERSION -m "Release $VERSION"
	git push origin --tags

# print the command to push a new tag to the remote repository
tag-latest-dry:
	#!/bin/sh
	VERSION=$(cat package.json | jq -r .version)
	echo "git tag -a v$VERSION -m \"Release $VERSION\""
	echo "git push origin --tags"

install-stripe:
	brew install stripe/stripe-cli/stripe

# create a github release for the latest tag with auto-generated release notes
gh-release:
	#!/bin/sh
	VERSION=$(cat package.json | jq -r .version)
	gh release create v$VERSION --generate-notes

# create a new release for the latest tag with auto-generated release notes
create-release: tag-latest gh-release
alias cr := create-release

lint:
	bun lint
alias l := lint

lint-fix:
	bun lint-fix

test:
	bun test --preload ./src/test-setup.ts
alias t := test

test-watch:
	bun test --watch --preload ./src/test-setup.ts
alias tw := test-watch

test-coverage:
	bun test --coverage --preload ./src/test-setup.ts
alias tc := test-coverage

merge-dependabot:
	./scripts/github/merge_dependabot.sh

generate:
	bun generate:icons

# Firebase Configuration Management
# =================================

# Check if user is authenticated with gcloud and project is set
check-gcloud:
	#!/usr/bin/env bash
	# Load Firebase config
	if [ ! -f ".env.firebase" ]; then
		if ! ./scripts/sync-dev-env-secret.sh; then
			echo "⚠️  Secret Manager sync failed; continuing if .env.firebase already exists."
		fi
	fi

	if [ ! -f ".env.firebase" ]; then
		echo "❌ .env.firebase not found after Secret Manager sync!"
		echo ""
		echo "For external setup, copy .env.firebase.example to .env.firebase"
		exit 1
	fi

	source .env.firebase

	if ! gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
		echo "❌ Not authenticated with gcloud. Run: gcloud auth login"
		exit 1
	fi
	CURRENT_PROJECT=$(gcloud config get-value project 2>/dev/null)
	if [ "$CURRENT_PROJECT" != "$FIREBASE_PROJECT_ID" ]; then
		echo "⚠️  Current project is '$CURRENT_PROJECT', switching to $FIREBASE_PROJECT_ID..."
		gcloud config set project "$FIREBASE_PROJECT_ID"
	fi
	echo "✅ Authenticated as: $(gcloud auth list --filter=status:ACTIVE --format='value(account)')"
	echo "✅ Project: $FIREBASE_PROJECT_ID"

# Pull Firebase config and create .env.development.local for local development
setup-dev-env:
	./scripts/setup-firebase-dev.sh

# Pull the dedicated local-QA Firebase key with your Omniaura gcloud login
setup-local-qa:
	./scripts/setup-local-qa.sh

# Show current Firebase configuration
show-firebase-config: check-gcloud
	#!/usr/bin/env bash
	source .env.firebase
	echo "🔍 Current Firebase Configuration:"
	echo ""
	echo "Project ID: $FIREBASE_PROJECT_ID"
	echo ""
	echo "Production API Key:"
	gcloud services api-keys describe "$FIREBASE_PROD_API_KEY_ID" \
		--location=global \
		--format="table(keyString,restrictions.browserKeyRestrictions.allowedReferrers)"
	echo ""
	echo "Development API Key (localhost only):"
	gcloud services api-keys list \
		--filter="displayName:'${FIREBASE_DEV_API_KEY_NAME}'" \
		--format="table(keyString,restrictions.browserKeyRestrictions.allowedReferrers)" \
		--project="$FIREBASE_PROJECT_ID"

# List Firebase Auth authorized domains (API key referrers)
list-auth-domains: check-gcloud
	./scripts/list-auth-domains.sh prod

# List Firebase Auth authorized domains for dev environment
list-auth-domains-dev: check-gcloud
	./scripts/list-auth-domains.sh dev

# Clean up malformed and path-specific API key referrers
cleanup-auth-domains: check-gcloud
	./scripts/cleanup-auth-domains.sh prod

# Clean up malformed and path-specific API key referrers (dev)
cleanup-auth-domains-dev: check-gcloud
	./scripts/cleanup-auth-domains.sh dev

# Complete setup for new developers
dev-setup: setup-dev-env
	#!/usr/bin/env bash
	echo ""
	echo "🎉 Development environment ready!"
	echo ""
	echo "Next steps:"
	echo "  1. Install dependencies: bun install"
	echo "  2. Start dev server: just start"
	echo ""

depcheck:
    bun run depcheck

# Show PR diff lines of code (excluding docs). Use -c for cumulative mode.
pr-loc *args="":
    ./scripts/pr-loc.sh {{args}}

# ================================
# Maestro UI Tests (iOS Simulator)
# ================================

# Run all Maestro UI tests
maestro-test:
    ./scripts/tests/maestro-runner.sh

# Run Maestro smoke test
maestro-smoke:
    ./scripts/tests/maestro-runner.sh smoke-test
alias ms := maestro-smoke

# Run Maestro scroll tests
maestro-scroll:
    ./scripts/tests/maestro-runner.sh chatfeed-scroll

# Run Maestro keyboard test
maestro-keyboard:
    ./scripts/tests/maestro-runner.sh keyboard-scroll

# Run Maestro with custom URL (e.g., staging)
maestro-url url:
    ./scripts/tests/maestro-runner.sh --url {{url}}

# Boot iOS Simulator for testing
sim-boot:
    xcrun simctl boot "iPhone 15 Pro" 2>/dev/null || true
    open -a Simulator

# Shutdown iOS Simulator
sim-shutdown:
    xcrun simctl shutdown all

# Open Maestro Studio (interactive test builder)
maestro-studio:
    export PATH="$$PATH:$$HOME/.maestro/bin" && maestro studio
