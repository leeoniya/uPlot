# Property consolidation: redraw, layout, and resize cost

**No repeatable resize regression from the five axis edits.** The trials do not rule out a small cost. The combined build adds 67 raw bytes, 13 gzip bytes, and 31 Brotli bytes. Do not combine these edits to reduce bundle size.

**Keep `_pointsSpan`.** This was the one removal with a repeatable cost in a test that isolated the extra work. The cost did not stand out on charts that also drew the series paths.

These timings describe prototypes at `f7f3d9f4`. The subsequent [production cleanup](instance-props-since-1.6.32.md#resolved) adopted `values`, `lines`, and `result` with nine private renames. It kept the point span as `_ptSpan`. The [final consolidations](instance-props.md#consolidation-trials) use a horizontal-only null hint and a series index for band ownership. The timings below do not measure that combination.

The [runner](instance-props-draw.mjs) reads the original sources and bundles from Git. The [browser cases](instance-props-cases.js) use real canvas contexts and mounted charts. The validation page also compares the current `dist/uPlot.iife.min.js` with the original. Timings still use the original variants only.

## What runs on each update

A separate counter build ran the five axis changes together. The counters exclude initialization. The table shows one update, not a sum across the trials.

| Operation | Ticks | `expLog` calls | Classifier calls | Label slots in size and overflow loops | Line-style checks | Line passes | Scale updates |
|---|---:|---:|---:|---:|---:|---:|---:|
| Fixed axes, redraw only | 22 | 0 | 0 | 0 | 2 | 4 | 0 |
| Font emphasis only, redraw | 24 | 0 | 0 | 0 | 2 | 4 | 0 |
| Two `logExp` axes, resize | 20 | 4 | 0 | 11 | 2 | 4 | 0 |
| Time chart, redraw only | 18 | 0 | 0 | 0 | 2 | 8 | 0 |
| Time chart, resize | 18–22 | 1 | 18–22 | 30–34 | 2 | 8 | 0 |
| Six mixed axes, redraw only | 242 | 0 | 0 | 0 | 6 | 23 | 0 |
| Six mixed axes, resize | 242 | 8 | 242 | 371 | 6 | 23 | 0 |

**None of these edits adds a pass over the ticks.** The classifier calls and label slots in the table already exist in the baseline.

- `log`: replace `_log` with a shared function. Select the log function once for increment selection and once for each log split calculation. The exponent loop does not call the selector. The time chart uses an automatic Y grid, so only X needs increment selection.
- `lines`: remove `ticks._emph` and `grid._emph`. Test line overrides once per drawn axis. Pass the flags to the tick and grid calls only. Read the axis style on the second pass. The border stays independent. Font-only emphasis still uses one pass per line set.
- `mark`: assign the same classifier to `_roll` or `_mark` instead of storing `_timed` and `_mark`. The dispatch changes once per axis during layout. The time formatter still reuses its date. A custom filter can still require the existing split copy.
- `values`: read `_values` instead of `_labelValues` in two measurement consumers. Both versions read an array slot in the same loops. Keep `_labelValues` as the measurement validity marker.
- `hint`: use a null `_sizeHint` for dynamic sizes. Check orientation and the hint during layout instead of reading `_early`. A null hint still reserves 50 pixels when necessary. `axis.size` stays callable.

Source inspection found no new per-update allocations in these five edits. The benchmark measures elapsed time, not heap allocations. Live reads of `logExp`, the scale, or the emphasis style can differ from initialization-time caches after a plugin mutates those options.

## Combined axis results

Each cell shows **baseline µs / paired change in µs (paired % change)**. Positive means slower. The last column gives the median absolute percentage difference between two identical builds. This control describes block-to-block variation, not a threshold for statistical significance.

These results use fresh browser processes per case, eight warmup blocks, and 48 measured blocks. For short operations the table uses the longer batches from the repeat runs.

| Case | Chrome | Firefox | A/A variation, Chrome / Firefox |
|---|---:|---:|---:|
| Fixed axes, resize | 1,393 / −16 (−1.2%) | 2,139 / −35 (−1.5%) | 4.0% / 6.2% |
| Six mixed axes, resize | 2,049 / −45 (−2.1%) | 4,498 / −34 (−0.8%) | 8.4% / 6.0% |
| Full time chart, resize | 2,154 / −55 (−2.6%) | 4,140 / −21 (−0.6%) | 12.0% / 7.6% |
| Full time chart, redraw only | 36.7 / −0.81 (−2.3%) | 682.5 / +7.5 (+1.1%) | 8.5% / 6.2% |
| Full time chart, layout and draw | 58.6 / +1.22 (+2.0%) | 735 / +21.25 (+3.0%) | 9.0% / 5.4% |
| Time chart, layout without paint | 9.35 / +0.77 (+8.5%) | 46.1 / +0.61 (+1.2%) | 8.8% / 3.4% |
| Two log axes, layout without paint | 8.02 / +0.72 (+9.6%) | 45.9 / +1.88 (+3.9%) | 15.5% / 6.2% |
| Six mixed axes, layout without paint | 66.2 / +2.06 (+2.9%) | 110.4 / −2.92 (−2.7%) | 5.7% / 5.5% |

Do not interpret the negative resize numbers as speedups. In the two shared-process runs, full-chart resize changed by +0.08% and +5.25% in Chrome. Firefox gave +0.76% and +1.14%. Both browsers changed direction in isolation.

For a spread check, sort the 48 paired percentage changes and take entries 17 and 32, with indices starting at 1. For full-chart resize these were **−8.8% to +3.4%** in Chrome and **−5.3% to +8.6%** in Firefox. All individual and combined resize trials in isolation straddled zero by this check. Blocks share a browser process, so this is a descriptive range, not an independent-sample guarantee.

The small layout-only cases warrant care. The combined build cost less than 1 µs extra in both Chrome cases with two axes. Its paired difference from the *second* baseline crossed zero in both cases. The time-chart layout-and-draw result also crossed zero in both browsers. These data do not establish that the edits cost nothing.

### Individual edits

These cells show the paired median change in microseconds per update. The first two columns isolate the affected operation. The last two use the same six-axis resize, with real canvas dimensions and axis paint.

| Edit | Isolated operation | Chrome / Firefox, µs | Mixed resize, Chrome / Firefox, µs | Bundle change, raw / gzip / Brotli bytes |
|---|---|---:|---:|---:|
| `log` | Two log axes, layout only | −0.20 / +1.02 | +60 / +26 | +51 / +7 / +69 |
| `lines` | Six axes, draw only | +1.13 / −27.50 | +15 / −25 | −4 / +2 / +5 |
| `mark` | Six axes, layout only | +0.79 / −2.60 | +97 / +52 | +3 / +4 / +6 |
| `values` | Six axes, layout only | −0.08 / +0.26 | +93 / +61 | −10 / −1 / −4 |
| `hint` | Six axes, layout only | +1.92 / −1.30 | −46 / −50 | +27 / 0 / +57 |

On redraw without emphasis, `lines` changed time by −0.11 µs in Chrome and +0.73 µs in Firefox. With font-only emphasis, the changes were +0.12 and −2.81 µs. With the full time chart, they were +0.15 and +0.31 µs. No line case showed a consistent penalty.

**Decision:** `values` keeps the measurement marker. `lines` removes two references per axis with line overrides. The reason for the change is less state, not speed or compressed size. The later hint change affects horizontal callbacks only.

## Resize at frame intervals

The paced cases start one resize per `requestAnimationFrame`. They include the queued commit and a forced DOM geometry read. They exclude the wait for the next frame. These are not screen-presentation or GPU completion times.

| Case | Chrome baseline, ms | Chrome change | Firefox baseline, ms | Firefox change |
|---|---:|---:|---:|---:|
| Full time chart, forward / reverse | 3.11 / 3.71 | −5.5% / +4.9% | 4.71 / 6.21 | −1.4% / +3.9% |
| Mixed axes, forward / reverse | 3.07 / 3.87 | +0.5% / −6.2% | 5.59 / 5.84 | +2.8% / +0.6% |

Each build had 288 measured frame intervals per case and browser. No full-chart interval exceeded 25 ms. One mixed-axis interval reached 33.4 ms in the first Firefox run with the combined build. It did not recur. Headless frame cadence cannot establish smoothness on a physical display.

## Other hot paths

- **`span`:** removing `_pointsSpan` changes two endpoint conversions to 128 for 64 eligible series. The test used default point visibility, no series paths, and no axes. It isolated the series loop. The three Chrome runs added 0.51, 2.39, and 1.47 µs per draw. Firefox added 4.10, 2.60, and 3.97 µs. With 24 real line paths the two engines disagreed on direction. Keep the cache despite the potential 15 gzip and 23 Brotli bytes saved.
- **`result`:** skip the empty result object only for fully implicit tick-aware scans. Keep the copy of the raw bounds because a scanner can reuse its array. A resize skipped `setScales()` entirely. A data replacement took this branch once on the time chart and five times on the multi-scale chart. In isolation, the full-chart change was −0.63 µs in Chrome and +30 µs in Firefox. The five-scale change without paint was −1.09 and +2.34 µs. This removes one object literal per eligible scan. The timing results did not show a consistent benefit.
- **`policy`:** replace `_axisY` with a nullable policy and a temporary initialization dictionary. Full-chart data updates changed by −1.5% and −2.0% in isolation. The large apparent Chrome gains for both scale edits in the shared runs disappeared in isolation. Do not attribute those gains to fewer allocations.
- **`cutoff`:** use `_minAbs === undefined` for disabled scans. Two explicit asinh range requests shared one commit. The two runs changed time by −6.0% and −4.2% in Chrome, and −5.7% and +1.6% in Firefox. This is not resize work.

## Method and reproduction

Revision `f7f3d9f4`, Linux x64, AMD Ryzen 7 PRO 5850U, four logical CPUs. Node 26.15.1, Rolldown 1.6.0, Chrome Headless Shell 159.0.8154.112, Firefox 162.0.1. Tests ran sequentially with UTC and chart pixel ratio 1. The baseline matched `dist/uPlot.iife.min.js` byte for byte: 78,858 raw, 34,730 gzip, and 31,663 Brotli bytes. Bundle changes refer to the exact prototypes in this runner.

- The time chart has three lines of 2,048 points, automatic sizing, overflow padding, and time and zero emphasis. The mixed case has six axes, both log bases, rotation, custom selectors, a custom time formatter, and filters that edit split arrays.
- `draw` uses `redraw(false, false)`. `layout` uses `redraw(false, true)`. `resize` and `paced` alternate 800 × 400 and 864 × 456. `none` uses `drawOrder: []` but still includes the commit and canvas clear. `axes` omits series paint. `full` includes it.
- Each update waits for its own queued commit. Batch times exclude setup, frame waits, and explicit pixel reads. Only paced trials force DOM layout. The runner rotates and reverses variant order. It computes the median of per-block differences and ratios separately.
- The full matrix uses four warmup and 24 measured blocks. `--reverse` reverses case, load, mount, and timing order. A single `--case` uses a fresh process, eight warmup blocks, and 48 measured blocks. This avoids unequal histories across variants in the full matrix.
- Before timing, a separate document compared two updates per build against the baseline. It checked draw counts, bounds, ticks, labels, emphasis flags, widths, geometry, and every canvas pixel for painted cases. All 40 browser runs passed this check. A separate document timed 2,334,912 updates without probes or draw hooks. The checks cover these fixtures, not every plugin or option mutation.

Use the locked dependencies. Run these commands separately from the project root. Set `CHROME_BIN` to the Chrome Headless Shell executable to repeat them in Chrome. Otherwise the runner uses `FIREFOX_BIN` or `firefox`.

```sh
node docs/investigations/instance-props-draw.mjs
node docs/investigations/instance-props-draw.mjs --reverse
node docs/investigations/instance-props-draw.mjs --case=time/resize/full
node docs/investigations/instance-props-draw.mjs --case=time/layout/full --updates=256
```

The runner writes raw block samples, frame intervals, counters, and summaries to `test/output/instance-props-*.json`. `--quick` checks the harness only. If the local Rolldown version differs, copy the runner, `package.json`, and `package-lock.json` to an empty temporary directory. Install the locked dependencies there with `npm ci --ignore-scripts`. Invoke the copied runner from the project root.

For the isolated runs, pass each case name to `--case`. Use the default count for `fixed/resize/axes`, `mixed/resize/axes`, `time/resize/full`, `time/data/full`, `multi/data/none`, and `cheap/draw/series`. We also ran `time/layout/full`, `time/draw/full`, `time/layout/none`, and `mixed/layout/none` at their default counts before the longer batches.

| Longer batches | `--updates` Chrome | `--updates` Firefox |
|---|---:|---:|
| `time/layout/full`, `time/draw/full` | 256 | 32 |
| `time/layout/none`, `log/layout/none` | 1,024 | 512 |
| `mixed/layout/none` | 256 | 192 |
| `fixed/draw/axes`, `font/draw/axes` | 512 | 96 |
| `mixed/draw/axes` | 64 | 16 |
