# Native iOS notification contract

This document is the server contract consumed by the v2 iOS notification and
Live Activity clients. The app-side implementation is complete in this repo;
the corresponding `/api/v5/notifications/devices` handlers and APNs/FCM sender
belong in the backend repo.

## Delivery split

- One-off events such as `file_shared` use the registered Firebase Cloud
  Messaging token. iOS shows the system notification while the app is in the
  background; while it is foregrounded, the app suppresses the duplicate iOS
  banner and renders one shared liquid alert below the phone's physical
  Dynamic Island or Ditto's software island.
- Ongoing agent jobs use ActivityKit. The app may start an activity while it is
  open and register that activity's APNs update token. On iOS 17.2+, the backend
  may also start an activity while the app is closed using the registered
  push-to-start token.
- ActivityKit tokens are APNs tokens, not FCM tokens. They must be sent directly
  to APNs with `apns-push-type: liveactivity`.

## Foreground island presentation

The foreground liquid alert is WebView UI and is independent of ActivityKit.
The native `DittoLiveActivity` bridge reports whether the current iPhone model
has a physical Dynamic Island. The v2 shell then selects exactly one anchor:

- Physical Dynamic Island: ActivityKit owns the job presentation while Ditto is
  not in use. While Ditto is foregrounded, an in-app black surface underlaps the
  system pill and grows downward from it. Running tasks use a compact `Working`
  state that expands to task details and an `Open tasks` action. One-off liquid
  alerts such as file shares use the same attachment and temporarily take
  priority over the persistent task state. Ditto never draws a second capsule.
- No physical Dynamic Island: keep Ditto's compact floating capsule below the
  device safe area. The same black surface grows downward to contain the alert,
  while the capsule continues to show job and generative card attention state.

Capability resolution happens before the software capsule is shown so a
Dynamic Island phone never flashes a second pill during startup. ActivityKit
authorization does not affect this choice: disabling Live Activities stops job
content in Apple's island, but it does not create a fake island around the
physical cutout.

The native foreground limitation is intentional platform ownership, not a
Capacitor limitation. ActivityKit can start and update the standard job Live
Activity while Ditto is open, but SpringBoard suppresses that activity's alert
and compact Dynamic Island content over its own foreground host application.
The same activity becomes visible as soon as Ditto leaves the foreground. A
WKWebView cannot draw into or over the hardware cutout because the Dynamic
Island is system UI outside Ditto's view hierarchy.

We also evaluated the iOS 18 transient ActivityKit request style intended for a
momentary foreground expansion. The system accepted and resolved the request,
but did not present it on the supported simulator runtimes or physical-device
testing; system diagnostics continued to report that alerts on the foreground
host app were disallowed. Because that path is not reliable for Ditto's
supported environments, the client does not request a second transient
activity. The in-app attached surface is the deterministic foreground
presentation; the standard push-enabled Live Activity remains the background,
Lock Screen, and cross-app presentation.

In iPhone landscape, the software capsule and shared alert remain top-centred.
Physical-island alerts omit their liquid neck in landscape. These custom
animations are foreground-only; background delivery continues through ordinary
system notifications and native job Live Activities.

## Authenticated device endpoints

All endpoints resolve ownership from the authenticated user. A caller must not
be allowed to supply or replace the owning user id.

### Register a regular notification token

`PUT /api/v5/notifications/devices/{deviceID}`

```json
{
  "token": "FCM_TOKEN",
  "platform": "ios",
  "appVersion": "0.42.0"
}
```

Upsert by `(user_id, device_id)`, rotate the token atomically, and record a
`last_seen_at` timestamp. FCM tokens must also be globally unique: registering a
token for a new authenticated account atomically revokes its association with
the previous account. Return `{ "ok": true }`.

### Unregister a device

`DELETE /api/v5/notifications/devices/{deviceID}`

Delete or revoke only the authenticated user's matching device and every Live
Activity token owned by it. The operation is idempotent.

### Register an ActivityKit token

`PUT /api/v5/notifications/devices/{deviceID}/live-activity-tokens`

Push-to-start token:

```json
{
  "token": "APNS_PUSH_TO_START_TOKEN",
  "tokenKind": "push-to-start",
  "environment": "development"
}
```

Per-activity update token:

```json
{
  "token": "APNS_ACTIVITY_UPDATE_TOKEN",
  "tokenKind": "activity-update",
  "activityID": "ACTIVITY_ID",
  "jobID": "JOB_ID",
  "environment": "production"
}
```

Upsert push-to-start tokens by device and environment. Upsert update tokens by
activity id, then authorize the supplied job id against the authenticated user
before associating it. Token values must be unique per APNs environment and
must transfer away from a previous account on authenticated re-registration.
Never send a development token to production APNs or a production token to the
sandbox endpoint.

## Regular notification payload

The iOS data payload accepts camelCase and legacy snake_case fields. New senders
should use camelCase:

```json
{
  "notification": {
    "title": "Ada shared a file",
    "body": "Project notes"
  },
  "data": {
    "notificationId": "NOTIFICATION_ID",
    "type": "file_shared",
    "actorUid": "ACTOR_UID",
    "actorName": "Ada",
    "title": "Project notes",
    "artifactId": "ARTIFACT_ID",
    "agentId": "AGENT_ID",
    "kgId": "app_123_owner",
    "createdAt": "2026-08-11T18:00:00Z"
  }
}
```

Use the same durable `notificationId` for websocket and FCM delivery. The app
deduplicates those channels using that id. Invalid/unregistered FCM responses
should revoke the stored device token.

### Redacted payload

A notification from an encrypted Space carries no text a person wrote. The
visible notification is generic copy, and `data` keeps identifiers with empty
`title`, `body` and `href`:

```json
{
  "notification": {
    "title": "A file was shared with you",
    "body": "Open Ditto to see it."
  },
  "data": {
    "schemaVersion": "1",
    "notificationId": "NOTIFICATION_ID",
    "type": "file_shared",
    "actorUid": "ACTOR_UID",
    "actorName": "Ditto",
    "title": "",
    "body": "",
    "href": "",
    "artifactId": "ARTIFACT_ID",
    "agentId": "AGENT_ID",
    "kgId": "app_123_owner",
    "createdAt": "2026-08-11T18:00:00Z"
  }
}
```

The app treats that shape, and any `schemaVersion` of 2 or more, as redacted
(`isRedactedPush`). It never reads the sender, title or body from such a push or
from its generic copy. In the foreground it refetches the inbox and presents the
row with the same `notificationId` (`refreshInboxNotification`), falling back
to the generic copy only when that row is not in the newest page or the refetch
fails. The websocket frame for the same id still carries the full text. When
both carry the real text, whichever lands second is dropped by the id dedupe.
The generic fallback is a provisional presentation instead: it does not claim
the id, so the websocket alert still shows and replaces it in place. Its drawer
entry carries the push's `notificationId` as its server id. A later inbox list
then drops it if the row was dismissed elsewhere, and reading it marks the row
read on the person's other devices too.

Generic agent-job notifications may include `jobId` and `kgId`; tapping them
opens the existing Agents task surface.

## Live Activity APNs payload

Use the topic `ai.heyditto.assistant.push-type.liveactivity`, priority `10`, and
an APNs timestamp in seconds. Attribute and state keys must match the Swift
`Codable` names exactly.

Start event (iOS 17.2+ push-to-start token):

```json
{
  "aps": {
    "timestamp": 1786471200,
    "event": "start",
    "attributes-type": "DittoJobActivityAttributes",
    "attributes": {
      "jobID": "JOB_ID",
      "userID": "USER_ID",
      "kgID": "app_123_owner"
    },
    "content-state": {
      "status": "running",
      "title": "Research suppliers",
      "detail": "Working in the background"
    },
    "alert": {
      "title": "Ditto started working",
      "body": "Research suppliers"
    }
  }
}
```

Update events go to the per-activity update token and omit the attributes:

```json
{
  "aps": {
    "timestamp": 1786471260,
    "event": "update",
    "content-state": {
      "status": "awaiting_approval",
      "title": "Research suppliers",
      "detail": "Waiting for your approval"
    },
    "stale-date": 1786472160
  }
}
```

Attributes may also carry an optional `title`. The app sets it to the task's
title when it starts an activity itself, and a push-to-start payload may omit
it. Once pushes are redacted (backend#2833), update events send the placeholder
`"Ditto task"` as `content-state.title`. The widget then shows
`attributes.title` instead, so the real title survives remote updates on the
Lock Screen and in the Dynamic Island.

End events set `event` to `end`, include the final `content-state`, and may set
`dismissal-date`. Supported status values are `awaiting_approval`, `pending`,
`running`, `completed`, `failed`, and `cancelled`.

## Rollout order

1. Deploy the idempotent registration endpoints and token storage.
2. Ship the iOS client; registration failures are non-blocking and retried on a
   later app session.
3. Enable regular FCM sends, keeping the existing websocket delivery.
4. Enable ActivityKit start/update/end sends after token registration metrics
   and APNs invalid-token cleanup are visible.
