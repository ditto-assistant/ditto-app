# DITTO-3065: space switch latency at 20k and 50k memories

Follow-up to [DITTO-2802](ditto-2802-budgets.md). That work left clicks held
for about 1.8 s after a throttled space switch. This ledger declares the
switch budgets, records the baseline on `main` before any product change, and
records each change's before/after.

## Instrument

`scripts/tests/simulator-chrome-interactivity.ts` with `CI_SWITCH_MODE=user`:

1. Load the starting space in a fresh context and wait until every query has
   been idle for 1 s.
2. Click the header memory trigger, then the target space in the drawer, with
   trusted CDP clicks. Every time below is measured from that click.
3. From the moment one chrome control is hit-testable, click it every 100 ms
   until a click produces its visible result, as in DITTO-2802. The agent
   control only clicks rows the switch put on screen, never a row of the space
   being left.
4. Sample after paint (rAF, then MessageChannel) the header's space name, the
   first sidebar agent rows and any skeleton/busy state.

Each switch context reports:

| Field | Meaning |
| --- | --- |
| Header names target | First painted frame whose header names a space other than the one left |
| Target agent rows | First painted frame whose sidebar shows agent rows that were not on screen before the switch, with no skeleton or busy state |
| First response (per control) | First visible result of a click on that control |
| Held clicks | Clicks dispatched promptly on the control with no visible result (DITTO-2802 classification) |
| All queries idle | Every query idle for 1 s |
| Long tasks to idle | Count, longest and total blocking time (sum over 50 ms) from the click to idle |
| Requests to idle | Mocked API requests started in that window, by path |

Scenarios, fixture `large-space-20k` or `large-space-50k`:

- `switch-to-company-20k` / `-50k`: start in the personal space and switch to
  the company space, which this context has never opened (nothing cached).
- `switch-to-personal`: start in the 20k company space and switch to the
  personal space (nothing cached).
- `return-to-company-20k` / `-50k`: start in the company space, switch to the
  personal space and settle, then switch back (the target is cached, as when
  someone goes back and forth).

Profiles are DITTO-2802's: native (CPU 1x, no throttle, 0 ms Scenario Sim
latency) and 4x/6x (CPU 4x/6x, CDP 400 ms latency and 50,000 B/s on assets,
1,500 ms Scenario Sim latency and 50,000 B/s virtual body transfer). Production
Solid simulator build (`SIMULATOR_SOLID_BUILD=production`), viewport
1440x900, dedicated Boat `large` sandboxes (8 vCPU, Linux 6.8), one per
profile set, three fresh contexts per scenario, profile and control.

Summaries: `bun scripts/tests/summarize-chrome-interactivity.ts <jsonl>...`.

Known simulator costs inside the switch's long task: the mocked API builds
its answers synchronously on the main thread (the chat sidebar handler was
about 126 of 333 ms at 4x in one profiled switch). Production's `fetch` does
not; those milliseconds are not product cost.

## Budgets

Declared before any product change. Every context is gated, not the median.

| Metric | Native | 4x / 6x |
| --- | --- | --- |
| Header names the target space | <= 100 ms | <= 250 ms |
| Target agent rows, target cached (`return-to-*`) | <= 150 ms | <= 350 ms |
| Target agent rows, target not cached | <= 150 ms | <= 2,000 ms (1,500 ms simulated latency + 500 ms) |
| Held clicks after the switch | 0 | 0 |
| First response of every control after the switch | <= 250 ms | <= 500 ms |
| Longest task / TBT / tasks over 50 ms, click to idle | <= 100 ms / <= 100 ms / <= 2 (DITTO-2802) | reported |
| Requests for surfaces that are not on screen | 0 | 0 |

## Baseline: main `e94ac97c9`

Collected 2026-11-22 on main `e94ac97c9` (it includes ditto-app#4321 and
#4318). Times are from the switch click: median (range). Native ran 7
controls, throttled 4 (agent, composer, sidebar, switcher); every context made
the same switch, so the switch columns count every context. Sidebar-toggle
contexts collapse the sidebar, so their target rows cannot be read (`none`).
"Held clicks" are 0 because with `CI_SWITCH_MODE=user` the agent control only
clicks the target space's rows, and those appear only when the hold ends; the
1.8 s of held agent clicks DITTO-2802 measured is now the "Target rows" wait.

| Scenario | Profile | Contexts (valid) | Header names target ms | Target rows ms | Held clicks | Longest task ms | TBT ms | Requests | All idle ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| switch-to-company-20k | native | 21 (21) | 90 (73-161) | 90 (73-161) | 0 | 82 (67-145) | 32 (17-165) | 20 | 1,170 (1,111-1,390) |
| switch-to-company-20k | 4x | 12 (12) | 1,856 (1,766-2,182) | 1,929 (1,843-2,614) [3 none] | 0 | 216 (150-469) | 238 (112-696) | 21 | 4,470 (4,295-6,679) |
| switch-to-company-20k | 6x | 12 (12) | 1,903 (1,861-1,977) | 2,091 (2,040-2,134) [3 none] | 0 | 303 (269-381) | 309 (282-924) | 20 | 4,498 (4,398-6,748) |
| switch-to-company-50k | native | 21 (21) | 90 (75-118) | 90 (75-118) | 0 | 83 (70-117) | 34 (20-104) | 20 | 1,161 (1,114-1,303) |
| switch-to-company-50k | 4x | 12 (12) | 1,892 (1,782-2,106) | 2,040 (1,869-2,470) [3 none] | 0 | 222 (164-371) | 276 (133-762) | 21 | 4,474 (4,322-6,661) |
| switch-to-company-50k | 6x | 12 (12) | 1,920 (1,840-2,022) | 2,139 (2,010-2,262) [3 none] | 0 | 300 (247-384) | 364 (245-766) | 20 | 4,544 (4,407-6,657) |
| switch-to-personal | native | 21 (21) | 201 (159-289) | 201 (159-289) | 0 | 188 (146-274) | 145 (96-224) | 21 | 1,320 (1,262-1,500) |
| switch-to-personal | 4x | 12 (12) | 2,222 (1,966-2,639) | 2,329 (2,035-2,639) [3 none] | 0 | 506 (341-742) | 722 (366-1,529) | 22 | 5,052 (4,617-5,821) |
| switch-to-personal | 6x | 12 (12) | 2,168 (2,108-2,321) | 2,178 (2,108-2,269) [3 none] | 0 | 458 (426-576) | 634 (506-879) | 22 | 4,952 (4,700-5,365) |
| return-to-company-20k | native | 21 (21) | 77 (52-115) | 77 (52-115) | 0 | 72 (0-115) | 22 (0-81) | 3 | 1,173 (1,102-1,372) |
| return-to-company-20k | 4x | 12 (12) | 1,782 (1,738-1,844) | 1,770 (1,738-1,844) [3 none] | 0 | 169 (143-312) | 180 (128-624) | 5 | 4,437 (4,367-6,393) |
| return-to-company-20k | 6x | 12 (12) | 1,906 (1,859-2,076) | 1,895 (1,859-2,076) [3 none] | 0 | 244 (199-389) | 348 (254-811) | 5 | 4,571 (4,476-6,528) |
| return-to-company-50k | native | 21 (21) | 56 (42-83) | 56 (42-83) | 0 | 51 (0-162) | 1 (0-118) | 3 | 1,114 (1,084-1,334) |
| return-to-company-50k | 4x | 12 (12) | 1,774 (1,742-1,841) | 1,771 (1,742-1,841) [3 none] | 0 | 152 (132-269) | 166 (116-484) | 5 | 4,427 (4,362-6,266) |
| return-to-company-50k | 6x | 12 (12) | 1,984 (1,885-2,142) | 1,947 (1,885-2,142) [3 none] | 0 | 325 (209-566) | 455 (229-1,344) | 5 | 4,706 (4,487-6,940) |

First visible response after the switch, ms: median (range); `b1` is one
blocked attempt (input delay over 50 ms).

| Scenario | Profile | agent | composer | sidebar | switcher | notifications | search | settings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| switch-to-company-20k | native | 124 (122-174) | 130 (122-136) | 119 (110-143) | 106 (103-113) | 141 (92-216) | 140 (108-198) | 157 (133-183) |
| switch-to-company-20k | 4x | 2,031 (1,937-2,214) | 426 (255-784) | 349 (291-414) | 310 (263-583) |  |  |  |
| switch-to-company-20k | 6x | 2,210 (2,210-2,286) | 517 (468-546) | 496 (440-580) | 465 (452-467) |  |  |  |
| switch-to-company-50k | native | 126 (91-128) | 120 (118-121) | 125 (121-128) | 131 (97-135) | 106 (94-119) | 133 (126-140) | 175 (149-224) |
| switch-to-company-50k | 4x | 1,979 (1,969-2,256) | 474 (302-804) b1 | 420 (307-520) | 376 (296-556) |  |  |  |
| switch-to-company-50k | 6x | 2,215 (2,143-2,219) | 463 (438-582) | 517 (465-589) | 554 (510-567) |  |  |  |
| switch-to-personal | native | 251 (238-280) | 276 (230-402) | 236 (234-369) | 313 (244-367) | 236 (225-328) | 252 (252-353) | 288 (280-291) |
| switch-to-personal | 4x | 2,297 (2,206-2,949) | 814 (548-885) | 592 (552-1,168) | 773 (515-960) |  |  |  |
| switch-to-personal | 6x | 2,418 (2,390-2,565) | 648 (645-762) | 686 (598-826) | 626 (613-705) |  |  |  |
| return-to-company-20k | native | 99 (86-105) | 94 (86-98) | 163 (129-194) | 76 (70-159) | 122 (99-154) | 120 (87-122) | 169 (155-179) |
| return-to-company-20k | 4x | 1,803 (1,794-1,895) | 295 (294-574) | 324 (280-364) | 250 (217-302) |  |  |  |
| return-to-company-20k | 6x | 1,942 (1,932-1,971) | 397 (384-480) | 463 (405-561) | 357 (352-567) |  |  |  |
| return-to-company-50k | native | 71 (57-106) | 235 (85-277) | 110 (83-134) | 76 (75-87) | 71 (69-77) | 73 (70-89) | 97 (95-97) |
| return-to-company-50k | 4x | 1,784 (1,780-1,832) | 286 (282-498) | 316 (316-317) | 274 (209-315) |  |  |  |
| return-to-company-50k | 6x | 2,032 (1,988-2,132) | 477 (413-592) | 586 (416-729) | 546 (360-570) |  |  |  |

Requests in the switch window, per cold switch (native, 20 to 22 in all):
three chat-sidebar lanes (55-71 KB decoded), three agent-jobs reads, two
`artifacts/recent`, the conversation feed, Home links, top subjects, Main's
artifacts and Google status. A return switch makes 3 (top subjects, Google
status, the selected sidebar item), plus 2 at 4x/6x (agent jobs). Every one
belongs to Home or the sidebar, which the switch shows; none is for a surface
off screen.

Budget status at baseline:

| Metric | Native | 4x / 6x |
| --- | --- | --- |
| Header names target | FAIL: personal 159-289 ms, company up to 161 ms | FAIL: 1,738-2,639 ms |
| Target rows, cached | PASS: 42-115 ms | FAIL: 1,738-2,142 ms |
| Target rows, not cached | FAIL: personal up to 289 ms | FAIL: 1,843-2,639 ms |
| Held clicks | PASS: 0 | PASS: 0 (see above) |
| First response of every control | FAIL: personal up to 402 ms | FAIL: agent 1,780-2,949 ms |
| Longest task / TBT / count | FAIL: personal 146-274 ms / 96-224 ms | reported: 132-742 ms / 112-1,529 ms |
| Off-screen requests | PASS: 0 | PASS: 0 |

## Root causes

1. **Refetches hold the whole switch.** solid-query v6 serves `.data` from a
   projection that, once it has a value, waits on every later fetch. A tracked read of it, through
   `queryData` too, holds the Solid transaction that made the read until that
   fetch lands. The switch made three such reads:
   - `ContinueHome` keys Home's content by uid and graph, so Home remounts on
     every switch and `HomeConnectedApps` mounts fresh observers in the
     switch's flush. Google status (`staleTime: 0`) and native apps (15 s)
     refetch on mount.
   - `useChatSections` seeds every new key with `initialData` stamped 0, so
     the re-keyed query refetches at once while BotSidebar's recent threads
     read it.
   - The header switcher's `useWorkspaceDirectory` reads the access list. A
     switch mounts readers that refetch it once it is older than
     `ACCESS_REMOUNT_FRESH_MS` (10 s), which is nearly always after a while
     in a space, and after the 65 s throttled cold load here.

   Attribution (Solid observe build, `attribution.history("hold")`, native CPU
   with 1,500 ms simulated latency): company 20k to personal held 225 writes,
   including the header label, for 1,600 ms behind `HomeConnectedApps`, then
   the sidebar's rows for 3,134 ms behind `RecentThreads`/`CollapseToggle`
   (`useChatSections`). Personal to company: the same two, 1,564 ms and
   3,084 ms. At 4x CPU with slow 3G, company 20k to personal also held 283
   writes for 2,264 ms behind `WorkspaceStrip` (the access refetch); at native
   speed the probe switched within 10 s of loading, so it never saw it.
2. **The switch's own flush (open).** With the hold gone the first long task
   after the click is what remains: 221-360 ms at 4x in a profiled fixed
   build, of which about a third is the simulator's mock. The product part is
   Home's remount, the sidebar's rows (each with its own dropdown menu) and
   new query observers.
