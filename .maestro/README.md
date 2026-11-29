# Maestro UI Tests for HeyDitto

Automated UI tests using [Maestro](https://maestro.mobile.dev/) for testing the HeyDitto PWA on iOS Simulator.

## Prerequisites

1. **Maestro CLI installed**:

   ```bash
   curl -fsSL "https://get.maestro.mobile.dev" | bash
   ```

2. **iOS Simulator running**:

   ```bash
   # List available simulators
   xcrun simctl list devices

   # Boot a simulator (e.g., iPhone 15 Pro)
   xcrun simctl boot "iPhone 15 Pro"

   # Open Simulator app
   open -a Simulator
   ```

3. **Dev server running**:
   ```bash
   cd /path/to/ditto-app
   bun run start
   ```

## Test credentials

The login flows read `DITTO_TEST_EMAIL` and `DITTO_TEST_PASSWORD` from the
environment. No account is stored in this directory.

The easiest way is to point the runner at a PR. It reads that PR's
`<!-- preview-test-accounts -->` comment through your `gh` login for the
preview URL and the handle's email. This repository is public, so the comment
has no password: copy it from Backroom → Preview logins
(`https://backroom.heyditto.ai/preview-logins?scope=pr3419`, linked from the
comment) or the Backroom MCP tool `get_preview_login`, and pass it in
`DITTO_TEST_PASSWORD`:

```bash
DITTO_TEST_PASSWORD=... ./scripts/tests/maestro-runner.sh smoke-test --pr 3419
DITTO_TEST_PASSWORD=... ./scripts/tests/maestro-runner.sh --pr https://github.com/ditto-assistant/ditto-app/pull/3419 --handle free
```

For a local backend, create an account with `bun run test-accounts:local` and
export both variables (or pass `maestro test -e DITTO_TEST_EMAIL=... -e
DITTO_TEST_PASSWORD=...`). `scripts/tests/maestro-runner.sh` refuses to start
without credentials.

## Running Tests

### Run all tests

```bash
maestro test .maestro/flows/
```

### Run specific test

```bash
maestro test .maestro/flows/smoke-test.yaml
```

### Run tests by tag

```bash
# Smoke tests only
maestro test .maestro/flows/ --include-tags smoke

# Scroll tests
maestro test .maestro/flows/ --include-tags scroll
```

### Run with custom URL (for staging/production)

```bash
APP_URL="https://staging.heyditto.com" maestro test .maestro/flows/smoke-test.yaml
```

### Native iOS / Android keyboard test

Build and install the Capacitor app, then run the native keyboard focus flow on
either iOS Simulator or Android Emulator:

```bash
bun run cap:run:ios:fresh
maestro test .maestro/flows/native-keyboard-agent-thread.yaml

bun run cap:run:android:fresh
maestro test .maestro/flows/native-keyboard-agent-thread.yaml
```

This flow verifies the closest thing to a real mobile keyboard in automation:
text input lands in the composer immediately after app open, then still lands
after jumping from the welcome screen into the main agent thread.

## Test Flows

| Flow                                | Description                                                              | Tags                           |
| ----------------------------------- | ------------------------------------------------------------------------ | ------------------------------ |
| `smoke-test.yaml`                   | Quick sanity check that app loads                                        | smoke                          |
| `chatfeed-scroll.yaml`              | Tests ChatFeed scrolling behavior                                        | scroll, smoke                  |
| `keyboard-scroll.yaml`              | Tests scrolling with keyboard open/closed                                | keyboard, scroll               |
| `native-keyboard-agent-thread.yaml` | Tests native iOS/Android launch autofocus and agent-thread focus handoff | keyboard, native, ios, android |
| `personality-modal.yaml`            | Tests Personality modal and "Explore More" button                        | ui, modal                      |

## Debugging

### Interactive mode (step through test)

```bash
maestro test .maestro/flows/smoke-test.yaml --debug-output ./debug
```

### Studio (visual editor)

```bash
maestro studio
```

### View screenshots

Screenshots are saved to `~/.maestro/tests/` after each run.

## Writing New Tests

1. Create a new `.yaml` file in `.maestro/flows/`
2. Use the helper flow `_navigate-to-app.yaml` to navigate to the app
3. Add appropriate tags for filtering
4. Test locally before committing

### Example flow structure:

```yaml
appId: com.apple.mobilesafari
tags:
  - my-tag

---
- launchApp:
    appId: com.apple.mobilesafari

- runFlow:
    file: _navigate-to-app.yaml

# Your test steps here
- tapOn:
    text: "Button Text"

- assertVisible:
    text: "Expected Text"

- takeScreenshot: "descriptive-name"
```

## CI Integration

For CI, you'll need:

1. A deployed URL (staging) instead of localhost
2. macOS runner with Xcode installed
3. iOS Simulator available

Example GitHub Actions step:

```yaml
- name: Run Maestro tests
  env:
    APP_URL: ${{ secrets.STAGING_URL }}
    DITTO_TEST_EMAIL: ${{ secrets.DITTO_TEST_EMAIL }}
    DITTO_TEST_PASSWORD: ${{ secrets.DITTO_TEST_PASSWORD }}
  run: |
    xcrun simctl boot "iPhone 15 Pro"
    maestro test .maestro/flows/ --include-tags smoke
```
