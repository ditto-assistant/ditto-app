# DITTO-2802 source-55 calibration evidence

No product performance fix is included. These fixed-three-attempt records show failures, but do not satisfy the refined CPU/event-duration attribution contract. Current product behavior is unchanged from this baseline. Source: `55e2bca88b754f1186f88e4918f87ff741e22816`.

Each column is the min–max across measured attempts, not a median-only pass. Missing observations are marked with their count. Conditions: production simulator, seed 2802, Chrome 151.0.7922.108, Bun 1.3.14, installed Node 24.22.1, default Boat 4 vCPU / 8 GB; native = 1x/0 ms; throttled = CDP slow 3G + 1,500 ms and 50,000 B/s Scenario Sim transfer. Each interaction phase is 6 s. The legacy config field `runtime.node` reports Bun compatibility version, not the installed Node executable. The corrected matrix uses the repo-pinned Node 22.23.4.

| Metric                             | Budget    | 20k native  | 20k 4x           | 20k 6x        | 50k native  |
| ---------------------------------- | --------- | ----------- | ---------------- | ------------- | ----------- |
| Sampled heap peak, MiB             | 256       | 209.5–290.9 | 289.3–385.3      | 117.9–215.8   | 183.6–209.4 |
| Settled heap, MiB                  | 160       | 66.1–66.8   | 68.2–110.0 (2/3) | Missing (0/3) | 66.0–66.9   |
| Renderer RSS kernel HWM, MiB       | 512       | 568.8–639.8 | 622.5–738.8      | 462.6–571.1   | 488.7–574.3 |
| Cold usable, ms                    | 30,000    | 1,964–2,801 | 85,840–86,218    | 86,574–87,613 | 2,037–2,882 |
| Cold longest task, ms              | 100       | 307.0–315.0 | 896.0–1,018      | 1,302–1,486   | 297.0–339.0 |
| Cold TBT, ms                       | 250       | 297.0–355.0 | 1,741–1,865      | 2,478–2,772   | 321.0–470.0 |
| Warm switch maximum, ms            | 3,000     | 645.1–687.6 | 4,160–4,637      | Missing (0/3) | 564.2–605.6 |
| Switch longest task, ms            | 100       | 168.0–182.0 | 435.0–1,320      | Missing (0/3) | 160.0–175.0 |
| Switch TBT maximum, ms             | 100       | 142.0–195.0 | 2,180–2,766      | Missing (0/3) | 156.0–176.0 |
| Hardware input delay p95 upper, ms | 50        | 22.1–25.9   | 16.0–31.8        | 16.0          | 22.3–27.0   |
| Hardware input delay max upper, ms | 100       | 276.3–285.5 | 928.9–1,282      | 1,265–1,449   | 292.9–379.6 |
| Minimum chat FPS                   | 55        | 56.5–57.0   | 38.3–44.2        | Missing (0/3) | 56.6–56.9   |
| Minimum sidebar FPS                | 55        | 58.1–58.9   | 47.2–50.0        | Missing (0/3) | 58.4–58.8   |
| Minimum memory FPS                 | 55        | 58.9–59.1   | 54.4–55.4        | Missing (0/3) | 59.1–59.1   |
| Maximum API parse, ms              | 25        | 23.6–25.6   | 28.7–35.5        | 41.4–44.4     | 23.6–26.3   |
| Largest decoded response, B        | 524,288   | 7,612,987   | 7,612,987        | 7,612,987     | 7,612,987   |
| Bootstrap gzip JS, B               | 1,048,576 | 3,470,855   | 3,470,855 (2/3)  | Missing (0/3) | 3,470,855   |
| Retained growth, MiB               | 10        | 3.7–3.7     | 3.4–4.0 (2/3)    | Missing (0/3) | 3.7–3.7     |

All attempts fail measured budgets. 20k/native and 50k/native completed 3/3; 20k/4x completed 2/3, with the other timing out during space switch 6; 20k/6x completed 0/3, timing out while closing the launcher after the Router drill. Partial memory measurements are retained. No renderer crash or OOM was detected in these attempts. The remaining source-55 50k throttled cells are still collecting and will be preserved separately.

The earlier raw event-duration maxima include Pause probes waiting for unrelated paints. They are not typing/click INP. The 4x raw idle CPU includes CDP emulation; its 82–84% is not attributed to app churn. See [the corrected instruments and fixed control](ditto-2802-budgets.md#cpu-and-event-duration-attribution-correction). No app improvement is claimed from correcting either instrument.

## Measured hot paths before product changes

- A five-turn page at cursor 30 contains the giant Router turn and is 7,612,987 decoded bytes; five-row pagination does not bound its tool-body payload. The committed simulator probe measures its real decode and validation separately. Generator and serialization cost belongs to the simulator, not production backend evidence.
- Source-55 CPU profiles and the persister diagnostic show repeated serialization of the whole query cache after those pages load. The separate local diagnostic (Chrome 157, native CPU/network, one context, case-exact resolver override) records 128 serializations, up to 10,250,591 characters and 27.9 ms each. These are attribution data, not acceptance or Linux before/after timings.
- 3,470,855 gzip JavaScript bytes are loaded before cold usability. Heavy static imports and editor/connected-chat dependencies are candidates for a narrow loading fix; inspect actual chunk contents rather than attributing by filename.
- A diagnostic focus observer sees the old Home composer replaced during delayed thread navigation. The initiating boundary and the intermittent space-switch failure remain unproven; they need an isolated negative control before a product fix.

Raw per-attempt metrics and configurations are in [the calibration JSON](data/ditto-2802-source-55-calibration.json). Synthetic snapshots, allocation timeline, traces and diagnostic profiles are in Jira attachment 10206; its downloaded SHA-256 was verified. The manifest marks legacy captures whose source revision was not embedded as unknown.

No backend fix, merge, deployment or production verification is claimed.
