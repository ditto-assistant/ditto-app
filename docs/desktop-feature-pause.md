# Pausing a Desktop feature

If one feature of Ditto Desktop has a serious problem, a small signed file can pause that feature in older versions until the person updates. **It is switched off:** no public key is built in, so the app never requests the file.

- It names a feature, a platform and the oldest safe version. Only features listed in `desktop/featurePause.ts` can be paused, and the whole app is not one of them.
- Ditto carries on as normal without a connection, or when the file is missing, badly signed, expired, or older than one already seen.
- It only applies while the safe version is the published one or older, so there is always an update to install.
- A pause already received still applies offline. It ends by itself after at most 30 days.
- Mac only. Windows has no working in-app update yet.
- Versions released before this feature do not know about it.

## What "cloud engines in offline chat" covers

Messages sent from offline chat to any engine that does not run on the computer. The main process refuses them right before sending. It is a safety stop for a known problem, not a barrier against hostile page code: signed-in chat, coding tools, terminals and the payment key's own requests are separate features and keep working.

## Before it can be used

Each of these needs the owner's yes.

1. Create an Ed25519 key pair. Store the private key (PKCS8 DER, base64) only as the `FEATURE_PAUSE_PRIVATE_KEY` secret of the `desktop-feature-pause` GitHub environment, never as a repository secret.
2. In the same environment, add `FEATURE_PAUSE_RELEASES_TOKEN`: a token that can only write contents in `ditto-desktop-releases`. Do not reuse the release token.
3. Protect that environment: required reviewers, no self-review, no administrator bypass, and only the `main` branch, no tags. The workflow checks these and stops if one is missing. Reviewers must be separate people, not shared or bot accounts.
4. Protect `main` in ditto-app: pull requests with a review by someone else, also for administrators, and code owners for `.github/workflows/desktop-feature-pause.yml`, `scripts/desktop-feature-pause*` and `desktop/featurePause.ts`.
5. Protect `main` in `ditto-desktop-releases`, so that only this workflow changes `feature-pause.json`.
6. Put the public key (SPKI DER, base64) in `FEATURE_PAUSE_PUBLIC_KEY` and release a Desktop version.
7. Set the `DESKTOP_FEATURE_PAUSE_ENABLED` repository variable to `true`.

**What this cannot stop:** a repository administrator can change these settings, and so could remove the second approval. Keep that list short, and look at the audit log after each use.

## Pausing and withdrawing

Release the fixed version first. Then run **Pause a desktop feature** from `main`; a second person approves it. Run it again with `withdraw` to end a pause early. Deleting the file does not end a pause that computers already received.

If the private key may have leaked, release a version with a new public key. Until people update, the most someone could do with the old key is pause the listed features, up to 30 days at a time.

If someone puts an earlier file back, computers that saw a newer one ignore it. A new computer cannot tell, and would follow it until its end date.
