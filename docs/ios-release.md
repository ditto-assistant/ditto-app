# iOS release artifact (DITTO-1916)

This draft only prepares an IPA. It has no TestFlight upload step or automatic
release trigger. The manual workflow is disabled unless repository variable
`IOS_RELEASE_ENABLED` is `true`; it builds the selected branch commit and saves
the signed IPA as a GitHub Actions artifact for 30 days. Do not activate a
release or upload without the owner’s explicit instruction.

## Prerequisites for an artifact-only run

1. Create App Store distribution profiles for `ai.heyditto.assistant` and
   `ai.heyditto.assistant.DittoLiveActivities`, matching the certificate and
   entitlements. Export the distribution identity as a password-protected p12.
   Store base64-encoded values as `IOS_DISTRIBUTION_P12_BASE64`,
   `IOS_APP_PROFILE_BASE64`, `IOS_EXTENSION_PROFILE_BASE64`, and the password
   as `IOS_DISTRIBUTION_P12_PASSWORD`. Never commit credentials.
2. Confirm the selected ref, version, profiles and certificate, then enable
   `IOS_RELEASE_ENABLED` and dispatch the workflow for an artifact-only run.
   Inspect the resulting archive, signatures, entitlements and versions.
3. Disable the variable after testing if further runs are not intended.

The signed export and profiles have not yet been tested with real signing
assets. Running an older release tag requires a separate checkout strategy
because older commits do not contain this workflow’s signing settings. A
future TestFlight upload requires explicit owner instruction, App Store
Connect access, a checked version/build number, and separate implementation
and review of upload and retry behavior.
