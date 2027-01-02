# Security Policy

We take the security of Ditto and our users seriously. Thank you for helping keep Ditto safe.

## Supported Versions

Security fixes are applied to `main` and shipped continuously across Web, signed macOS Desktop releases ([`ditto-desktop-releases`](https://github.com/ditto-assistant/ditto-desktop-releases/releases/latest)), iOS, and Android. Please verify you are testing against the latest release.

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Please [report a vulnerability privately on GitHub](https://github.com/ditto-assistant/ditto-app/security/advisories/new).

If you can't use GitHub, email [support@heyditto.ai](mailto:support@heyditto.ai) with `[SECURITY]` in the subject line.

For either method, please include the following.

- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a minimal proof of concept
- Affected platform(s) (Web, macOS Desktop, Windows Desktop, iOS, Android, Browser Companion, or SSR Auth) and version/commit SHA
- Any suggested remediation, if you have one

We will acknowledge receipt and work with you to investigate, fix, and coordinate disclosure responsibly.

## Security Architecture Notes

- **Packaged Desktop origin isolation**: Packaged Ditto Desktop builds serve signed local renderer assets over a privileged `ditto-desktop://app` scheme rather than loading remote code into the Electron main window. See [docs/desktop-release.md](docs/desktop-release.md).
- **Local-first messaging vaults**: Native Desktop chat connectors (Discord, Telegram, Google Messages) store session material locally under Electron `userData` and the OS Keychain rather than uploading raw login sessions to the cloud.
- **Server-side authorization**: Firebase browser API keys in client config identify the Firebase project only; access control is enforced server-side via Firebase Auth, Firebase Security Rules, and Ditto backend authorization.
- **Release verification**: Official macOS Desktop installers are signed with Omni Aura's Apple Developer ID, notarized by Apple, and published with `SHA256SUMS.txt` at [`ditto-assistant/ditto-desktop-releases`](https://github.com/ditto-assistant/ditto-desktop-releases/releases/latest).
- **Privacy & Terms**: See [heyditto.ai/privacy](https://heyditto.ai/privacy) and [heyditto.ai/terms](https://heyditto.ai/terms).
