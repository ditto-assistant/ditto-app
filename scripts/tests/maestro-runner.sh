#!/bin/bash
# Maestro UI Test Runner for HeyDitto
# Usage: ./scripts/tests/maestro-runner.sh [flow] [--url URL] [--pr N|URL [--handle H]]
#
# Examples:
#   ./scripts/tests/maestro-runner.sh                    # Run all flows
#   ./scripts/tests/maestro-runner.sh smoke-test         # Run smoke test
#   ./scripts/tests/maestro-runner.sh chatfeed-scroll    # Run scroll test
#   ./scripts/tests/maestro-runner.sh --url https://staging.example.com
#   ./scripts/tests/maestro-runner.sh smoke-test --pr 3419   # PR preview + its minted login

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Default values
FLOW=""
APP_URL="${APP_URL:-http://localhost:3000}"
MAESTRO_DIR=".maestro/flows"
PR=""
HANDLE="hero"

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --url)
            APP_URL="$2"
            shift 2
            ;;
        --pr)
            PR="$2"
            shift 2
            ;;
        --handle)
            HANDLE="$2"
            shift 2
            ;;
        --help|-h)
            echo "Usage: $0 [flow-name] [--url URL] [--pr N|URL [--handle H]]"
            echo ""
            echo "Options:"
            echo "  flow-name    Name of flow to run (without .yaml extension)"
            echo "               If not specified, runs all flows"
            echo "  --url URL    Override the app URL (default: http://localhost:3000)"
            echo "  --pr N|URL   Use that PR's preview and a login from its test-accounts comment"
            echo "  --handle H   Which minted account to use with --pr (default: hero)"
            echo ""
            echo "Available flows:"
            ls -1 "$MAESTRO_DIR"/*.yaml 2>/dev/null | grep -v "^_" | xargs -I {} basename {} .yaml | sed 's/^/  /'
            exit 0
            ;;
        *)
            FLOW="$1"
            shift
            ;;
    esac
done

# Ensure Maestro is in PATH
export PATH="$PATH:$HOME/.maestro/bin"

# Check if Maestro is installed
if ! command -v maestro &> /dev/null; then
    echo -e "${RED}Error: Maestro is not installed${NC}"
    echo "Install with: curl -fsSL 'https://get.maestro.mobile.dev' | bash"
    exit 1
fi

# Check if simulator is running
if ! xcrun simctl list devices | grep -q "Booted"; then
    echo -e "${YELLOW}Warning: No iOS Simulator is running${NC}"
    echo "Starting iPhone 15 Pro simulator..."
    xcrun simctl boot "iPhone 15 Pro" 2>/dev/null || true
    open -a Simulator
    sleep 5
fi

# Test credentials come from the environment or a PR's preview test-accounts
# comment; nothing is stored in .maestro/
if [ -n "$PR" ]; then
    if ! CREDS=$(bun scripts/tests/maestro-pr-credentials.ts "$PR" --handle "$HANDLE"); then
        echo -e "${RED}Error: could not read test accounts from PR $PR${NC}"
        exit 1
    fi
    eval "$CREDS"
    echo "Using PR $PR preview at $APP_URL as $DITTO_TEST_EMAIL"
fi
if [ -z "${DITTO_TEST_EMAIL:-}" ] || [ -z "${DITTO_TEST_PASSWORD:-}" ]; then
    echo -e "${RED}Error: DITTO_TEST_EMAIL and DITTO_TEST_PASSWORD must be set${NC}"
    echo "Pass --pr <number|url> to use a PR preview's minted login, or create a local one with: bun run test-accounts:local"
    exit 1
fi

# Export APP_URL for Maestro
export APP_URL
MAESTRO_ENV=(-e "APP_URL=$APP_URL" -e "DITTO_TEST_EMAIL=$DITTO_TEST_EMAIL" -e "DITTO_TEST_PASSWORD=$DITTO_TEST_PASSWORD")

echo -e "${GREEN}Running Maestro tests${NC}"
echo "  App URL: $APP_URL"
echo "  Simulator: $(xcrun simctl list devices | grep Booted | head -1 | sed 's/.*(\(.*\)) (Booted)/\1/')"
echo ""

# Run the test(s)
if [ -n "$FLOW" ]; then
    FLOW_FILE="$MAESTRO_DIR/${FLOW}.yaml"
    if [ ! -f "$FLOW_FILE" ]; then
        echo -e "${RED}Error: Flow not found: $FLOW_FILE${NC}"
        echo "Available flows:"
        ls -1 "$MAESTRO_DIR"/*.yaml 2>/dev/null | grep -v "^_" | xargs -I {} basename {} .yaml | sed 's/^/  /'
        exit 1
    fi
    echo "Running: $FLOW"
    maestro test "${MAESTRO_ENV[@]}" "$FLOW_FILE"
else
    echo "Running all flows..."
    maestro test "${MAESTRO_ENV[@]}" "$MAESTRO_DIR/"
fi

echo ""
echo -e "${GREEN}Tests completed!${NC}"
echo "Screenshots saved to: ~/.maestro/tests/"
