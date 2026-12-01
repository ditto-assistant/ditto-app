# iOS releases (DITTO-1916)

Like Android, this workflow runs after the Firebase merge workflow and uploads
only when that exact main merge commit received a new release tag. It also
supports manual builds of a ref with publishing opt-in. A PR-only test is
limited to an explicitly selected head SHA. Both `IOS_RELEASE_ENABLED` and
`IOS_TESTFLIGHT_UPLOAD_ENABLED` are normally unset. Automatic releases also
require `IOS_AUTOMATIC_RELEASE_ENABLED=true`, which must remain unset during a
one-time manual test. A manual artifact-only build requires the first, and a
manual upload requires the first two and `publish=true`. Do not enable or
attempt upload until the owner explicitly authorizes it. Disable the two
manual-test variables after the run and before enabling automatic releases.

## Xcode and SDK

The build and upload jobs run on GitHub's `xcode-27` runner image with
`DEVELOPER_DIR` pinned to `Xcode_27.2.app` (iOS 27.2 SDK). App Store Connect
warns with ITMS-90725 when a build uses an older SDK, and from April 2027 it
refuses iOS uploads not built with the iOS 27 SDK or later. `verify.sh` reads
`DTSDKName` from the exported app and extension and fails the build below
`iphoneos27` (override with `DITTO_MIN_IOS_SDK_MAJOR`). When Apple raises the
floor again, move the runner label, the `DEVELOPER_DIR` pin in this workflow
and `native-mobile.yml`, and that minimum together.

## Signing and artifact validation

The repository secrets `IOS_DISTRIBUTION_P12_BASE64`,
`IOS_DISTRIBUTION_P12_PASSWORD`, `IOS_APP_PROFILE_BASE64`,
`IOS_EXTENSION_PROFILE_BASE64` and `IOS_SHARE_EXTENSION_PROFILE_BASE64` contain
the distribution identity and matching profiles for the app, the Live
Activities extension and the Share extension (`ai.heyditto.assistant.DittoShare`,
DITTO-3110). The app and Share extension profiles must both include the
`group.ai.heyditto.assistant` App Group, which is how a share reaches the app;
`verify.sh` fails an IPA whose profiles lack it. The workflow imports them
into the ephemeral runner and verifies the exported IPA’s signatures, bundle
identifiers, profile identifiers and versions. The IPA is retained as a GitHub
Actions artifact for 30 days. The November 4 artifact-only run produced version
3.38.0 build 3038000 with both signatures verified; Apple has not accepted it.

## Upload prerequisites

An authorized administrator must create an appropriately scoped App Store
Connect API key and securely configure `APP_STORE_CONNECT_API_KEY_BASE64`
(base64 of the p8 file), `APP_STORE_CONNECT_KEY_ID`, and
`APP_STORE_CONNECT_ISSUER_ID`. Never commit or print credentials. Check the
current Apple version/build and any builds still processing before a dispatch.
The candidate must be a `vX.Y.Z` tag whose commit is on main and which includes
this workflow and signing settings. The owner-authorized v3.41.4 catch-up
uses the historical tag plus the checked-in signing-only patch and tooling;
it is constrained to a single exact task-branch SHA by `IOS_CATCHUP_TEST_SHA`.
Remove that temporary gate immediately after the job starts. Other older tags
need a separately reviewed catch-up procedure. The packed build number must be acceptable to
App Store Connect and greater than the previous build for that version.

Once the owner authorizes a specific upload and after this workflow is merged
with separate merge authorization, enable the two variables, dispatch the
exact release tag with `publish=true`, and remove both variables afterward.
The build is signed and checked before the upload job receives the IPA from
the same workflow run. The upload command sends the IPA to App Store Connect
for TestFlight processing; it does not submit an App Store release. Confirm
processing and availability in App Store Connect; command success alone does
not prove a usable TestFlight build.

## Duplicate protection and recovery

The upload job serializes uploads and creates `ios/vX.Y.Z` on the release
commit immediately before invoking Apple. This tag is an **attempt claim**,
not evidence of Apple acceptance. A failed, cancelled, timed-out or
otherwise uncertain upload retains the claim. Never retry automatically.

Check the exact version and build in App Store Connect, including builds still
processing and Apple delivery errors. If Apple accepted it, retain the claim and
follow processing through to completion. If Apple definitively did not accept
it, an authorized maintainer can remove the exact `ios/vX.Y.Z` claim after
recording the evidence and obtain explicit owner authorization for a retry.
If acceptance remains uncertain, leave the claim in place and investigate;
absence from the visible build list immediately after upload is not proof of
rejection. A newer claim blocks an older version; a rejected build that Apple
has already registered may require a new build number rather than a retry.

A failed claim push also requires checking the remote tag before retrying: the
server may have accepted the push even if the client lost its response.
Disabling the variables prevents new jobs; it does not stop an in-flight upload.
