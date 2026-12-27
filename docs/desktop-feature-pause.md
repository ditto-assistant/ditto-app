# Pausing a Desktop feature

If one feature of Ditto Desktop has a serious problem, a small signed file can pause that feature in older versions until the person updates. **It is switched off:** no public key is built in, so the app never requests the file.

- It names a feature, a platform and the oldest safe version. Only features listed in `desktop/featurePause.ts` can be paused, and the whole app is not one of them.
- Ditto carries on as normal without a connection, or when the file is missing, badly signed, expired, or older than one already seen.
- It only applies while the safe version is the published one or older, so there is always an update to install.
- A pause already received still applies offline. It ends by itself after at most 30 days.
- Mac only. Windows has no working in-app update yet.
- Versions released before this feature do not know about it.

## Before it can be used

Each of these needs the owner's yes.

1. Create an Ed25519 key pair. Store the private key (PKCS8 DER, base64) only as the `FEATURE_PAUSE_PRIVATE_KEY` secret of the `desktop-feature-pause` GitHub environment, never as a repository secret.
2. Protect that environment: required reviewers, no self-review, no administrator bypass, and only the `main` branch.
3. Put the public key (SPKI DER, base64) in `FEATURE_PAUSE_PUBLIC_KEY` and release a Desktop version.
4. Set the `DESKTOP_FEATURE_PAUSE_ENABLED` repository variable to `true`.

## Pausing and withdrawing

Release the fixed version first. Then run **Pause a desktop feature** from `main`; a second person approves it. Run it again with `withdraw` to end a pause early. Deleting the file does not end a pause that computers already received.

If the private key may have leaked, release a version with a new public key. Until people update, the most someone could do with the old key is pause the listed features, up to 30 days at a time.
