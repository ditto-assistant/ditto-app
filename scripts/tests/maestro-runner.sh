#!/bin/bash
# Maestro UI Test Runner for HeyDitto
# Usage: ./scripts/tests/maestro-runner.sh [flow] [--url URL]
#
# Examples:
#   ./scripts/tests/maestro-runner.sh                    # Run all flows
#   ./scripts/tests/maestro-runner.sh smoke-test         # Run smoke test
#   ./scripts/tests/maestro-runner.sh chatfeed-scroll    # Run scroll test
#   ./scripts/tests/maestro-runner.sh --url https://staging.example.com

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

# Parse arguments
while [[ $# -gt 0 ]]; do
    case $1 in
        --url)
            APP_URL="$2"
            shift 2
            ;;
        --help|-h)
            echo "Usage: $0 [flow-name] [--url URL]"
            echo ""
            echo "Options:"
            echo "  flow-name    Name of flow to run (without .yaml extension)"
            echo "               If not specified, runs all flows"
            echo "  --url URL    Override the app URL (default: http://localhost:3000)"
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

# Export APP_URL for Maestro
export APP_URL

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
    maestro test "$FLOW_FILE"
else
    echo "Running all flows..."
    maestro test "$MAESTRO_DIR/"
fi

echo ""
echo -e "${GREEN}Tests completed!${NC}"
echo "Screenshots saved to: ~/.maestro/tests/"
