# Mobile PWA sign-in: clear Chrome cache

If **Continue with Google** appears broken in the installed Ditto PWA on Android,
first close and reopen the app. A stale Chrome cache can keep an older copy of
the site loaded, even after the current app has been deployed. In this case,
clearing Chrome's cached files resolved the sign-in problem; no Firebase or
Google account setting needed to change.

To clear Chrome's cached files:

1. Open Chrome and tap **More** (⋮) → **Delete browsing data**.
2. Choose a time range that includes when the issue started.
3. Under **More options**, select **Cached images and files**.
4. Tap **Delete data**, then reopen the installed Ditto PWA and try sign-in again.

Chrome may take longer to load sites the first time after clearing its cache.
This procedure clears cached files across Chrome, so other sites may also reload
assets. See [Google Chrome Help](https://support.google.com/chrome/answer/2392709?co=GENIE.Platform%3DAndroid) for current steps and options.
