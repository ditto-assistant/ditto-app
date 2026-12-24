# DITTO-586 — Voice mode demo

## Brief

One short V2 clip for all users: start a live voice conversation, ask Ditto a question from memory out loud, and show the Paper Ditto face responding. Record in a quiet room with an external microphone. Source: [DITTO-586](https://omniaura-team.atlassian.net/browse/DITTO-586).

## Safe demo setup

- Use a disposable preview account with synthetic memory. On October 13, 2026, the `hero` account for [ditto-app PR #3197](https://github.com/ditto-assistant/ditto-app/pull/3197) was signed in on its hosted V2 preview. The sticky account comment identified the shared QA backend at commit `1e0de4f79798ac87a72762a67eed0f473a16cc71`. Recheck that comment and the served preview before recording because this lane can be redeployed.
- The fictional fact is: the project codename is **Blue Kite** and its review is **Friday at 2 p.m.** It was submitted in the preview account and recalled correctly in a separate chat. Keep this fact synthetic and avoid personal memory in the captured frame or audio.
- Start from Chats with an empty composer. Open **Add context or action → Live mode**. The hosted preview exposes this action and begins connecting.

## Existing material checked

- The [demo tracker](https://docs.google.com/spreadsheets/d/1EB1YCmggUgMXhZtA_kFB5sELVSMZonczcGAVfOF2wqo/edit#gid=1275933909&range=A21:U21) still listed this clip as **Recording** on October 13, 2026, with no script or video link. DITTO-586 remained **In Progress** with no acceptance comment or linked deliverable before this preparation pass.
- [PR #2797](https://github.com/ditto-assistant/ditto-app/pull/2797) is an older, open simulator recording workflow. Its documentation says the prompt and reply use synthetic prerecorded speech, with no microphone or realtime backend. The PR reports a 17-second portrait recording, but its intended `.tmp/live-mode-demo/Ditto-Live-Mode-Portrait.mp4` output is not committed. No copy was found in the connected Drive video search or the likely local media folders. It may help with framing, but it does not satisfy the live conversation brief.

## Take script (about 20–30 seconds)

1. Show the V2 Chats view for 2 seconds, then open the composer action menu and select **Live mode**.
2. Wait for the live session to show **Listening**. Speak clearly: “What is the fictional project codename, and when is its review?”
3. Keep the face and transcript in frame while Ditto answers. The answer should identify **Blue Kite** and **Friday at 2 p.m.** The face should visibly enter its speaking state and move with the reply audio.
4. Let the reply finish, hold the face for 1 second, then end live mode. Trim only dead air at the start and end; retain the original prompt, reply audio, and face motion in one continuous exchange.

## Acceptance check

- [x] Hosted V2 preview and synthetic account identified; Live mode entry point located.
- [x] Controlled fact recalled from a separate text chat, so the question has a known answer.
- [ ] Real microphone capture works in the recording browser.
- [ ] A fresh live session shows the spoken user question and an audible Ditto answer.
- [ ] The Paper Ditto face visibly responds during the answer.
- [ ] Final short clip is exported, played back with sound, and linked from DITTO-586.

## Current evidence and limit

In the isolated browser, selecting Live mode displayed **Connecting…** and the live face briefly appeared, then the overlay closed before a spoken prompt or answer. The simulator has a scripted transcript and no microphone or realtime backend, so simulator footage cannot satisfy this demo. Automatic approval review blocked the direct microphone check because accepting browser microphone access was not specifically authorized. Do not label a scripted or silent capture as the final voice demo.
