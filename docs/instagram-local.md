# Instagram on Ditto Desktop

Status: **flagged off** (`instagram_local`).

Instagram uses the same Ditto-owned Chrome profile as the local browser
(`BrowserRuntime`, `--user-data-dir` under Ditto, CDP over
`--remote-debugging-pipe`). The person signs in to instagram.com themselves
in that window. Ditto does not create accounts and does not read, copy, or
log cookies, passwords, or session tokens.

X's merged local session (`x_local_auth`) seals `x.com` cookies in the OS
keychain and calls X from the main process. Instagram does not follow that
cookie-export path. The profile holds the session. A page script calls
Instagram with `credentials: "include"`, then returns only a post id, a
permalink, and a status code.

## What the person can ask for

From chat, with the flag on, in a personal chat on Ditto Desktop:

- One photo and a caption
- A carousel of 2–10 photos and a caption
- Either of those scheduled at least 10 minutes ahead and within 75 days

The cloud tool (`instagram_create_post`, `instagram_schedule_post`) returns
an approval card. It does not upload photos and it does not call Instagram.
The person attaches the photos on the card. Paths must sit in Pictures,
Downloads, Desktop, or Ditto's own files. The main process shows a native
confirm dialog before anything is published.

## Scheduling

Desktop first asks Instagram to hold the post (`scheduled_publish_time` on
the signed-in configure request). If Instagram refuses, because the account
cannot schedule, Desktop stores the caption and file paths locally
(`instagram-local-schedule.json`, mode `0600`) and publishes when that time
arrives and Ditto Desktop is running. The file has no cookies. Signing out
of Ditto cancels pending local schedules. It does not wipe the Chrome
profile. The person signs out of Instagram in the browser if they want that
session gone.

No backend job is required. A cloud scheduler would have to hold the
session, which this design refuses.

## Flag

`instagram_local` ships off, with no overrides. The Settings row, the chat
card, and the chat tools stay hidden while it is off.
