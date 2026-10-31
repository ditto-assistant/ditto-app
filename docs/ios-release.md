# iOS release automation (DITTO-1916)

The workflow is inert until repository variable `IOS_RELEASE_ENABLED` is set to
`true`. It listens for the Firebase merge workflow and builds only a release
tag on that run’s commit when `IOS_RELEASE_AUTO_ENABLED` is also `true`.
Manual dispatch builds a ref, but publishes only when
the ref is exactly a release tag. Signed IPAs are retained for 30 days.

## Activation

1. Create App Store distribution profiles for `ai.heyditto.assistant` and
   `ai.heyditto.assistant.DittoLiveActivities`, matching the certificate and
   entitlements. Export the distribution identity as a password-protected p12.
   Store base64-encoded values as `IOS_DISTRIBUTION_P12_BASE64`,
   `IOS_APP_PROFILE_BASE64`, `IOS_EXTENSION_PROFILE_BASE64` and the password
   as `IOS_DISTRIBUTION_P12_PASSWORD`.
2. Create an appropriately scoped App Store Connect API key and set
   `APP_STORE_CONNECT_API_KEY_BASE64` (base64 of the p8),
   `APP_STORE_CONNECT_KEY_ID` and `APP_STORE_CONNECT_ISSUER_ID`. Never commit
   credentials; restrict and rotate them according to organization policy.
3. Check the latest App Store Connect version and build number against
   `ios/App/scripts/app-version.sh`. Confirm both profiles and the certificate
   are current. Enable the gate, then run an artifact-only dispatch first.
4. Dispatch the exact current release tag with publish enabled and verify the
   build and processing in App Store Connect. This uploads to TestFlight; it
   does not submit or release an App Store version. Record the result in Jira.
5. After verifying the manual upload, set `IOS_RELEASE_AUTO_ENABLED` to `true`
   to enable automatic uploads on future releases.

## Recovery

An `ios/vX.Y.Z` tag is an upload claim, not proof Apple accepted the build.
The workflow creates it immediately before upload and retains it on failure or
cancellation. Check App Store Connect for the exact version and build before
deciding what happened. If accepted, retain the claim. If confirmed absent, a
maintainer may remove that exact claim and retry the tag. Never retry an
uncertain upload. Newer claims prevent older versions from publishing. If
signing fails before the claim, renew the affected secret and rerun. Set
`IOS_RELEASE_ENABLED` to `false` to deactivate; a running upload is not stopped.
