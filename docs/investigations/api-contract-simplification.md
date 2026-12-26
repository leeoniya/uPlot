# API simplification audit at `53febdb9`

**All four changes and the data-cache cleanup are complete.** The legend changes saved 367 minified bytes (130 with gzip-9). The range changes saved another 422 bytes (159 with gzip-9). Removing the redundant disposal checks saved 19 more bytes (10 with gzip-9). The rebuilt bundle is 79,753 bytes minified and 33,472 bytes with gzip-9. The table records the original trial builds.

## Scope and measurements

The review covers shipped `src/` changes in the 238 commits from `d0b7ec8f` through `53febdb9`, inclusive. The start is the first GitHub-verified commit found with Leon Sorokin as committer. GitHub also verified an earlier contributor commit, `607786e3` (2019). This is a review of the recent development period, not an attribution of code to AI.

Each trial used an in-memory production Rolldown IIFE build. The unchanged build matched `dist/uPlot.iife.min.js` byte for byte: 80,561 bytes minified and 33,771 bytes with gzip level 9. The table shows **bytes saved** against that baseline. The combined rows use separate builds. No trial changed the shipped files.

| Change | Minified bytes saved | Gzip-9 bytes saved |
|---|---:|---:|
| 1. Bind legend row events once | 88 | 30 |
| 2. Remove the private row selector and wrapper cache | 234 | 82 |
| **Both legend changes (40 fewer source lines)** | **328** | **116** |
| 3. Read tick-aware range options directly | 230 | 90 |
| 4. Shorten partial range rollback | 79 | 33 |
| **Both range changes** | **309** | **123** |

The original trials did not include a four-change build. With the data-cache cleanup, the final build saves 808 minified bytes and 299 gzip-9 bytes against `53febdb9`.

## 1. Bind legend row events once

The [former row event helper](https://github.com/leeoniya/uPlot/blob/53febdb9/src/legend-dom-template.js#L80-L109) tracked whether each header had click and focus listeners. Its only changing input was `index > 0`. A Y series can move from index 2 to index 3 without a change to either listener.

The original [null-listener test](https://github.com/leeoniya/uPlot/blob/53febdb9/test/legend-contracts.mjs#L1575-L1602) and [rebinding test](https://github.com/leeoniya/uPlot/blob/53febdb9/test/legend-contracts.mjs#L1630-L1688) both ran this statement against the renderer fixture:

```js
[series[0], series[1]] = [series[1], series[0]];
```

The swap changed a mounted inline row from Y to X. The test expected its header to stop accepting clicks. In contrast, the [chart-level test](../../test/legend-selection.mjs#L586-L636) inserts and deletes at index 1. The retained row still controls the same series after both operations.

**Decision:** index 0 is reserved for [`addSeries()` and `delSeries()`](../../dist/uPlot.d.ts#L101-L105). Each interactive Y row binds listeners at creation and removes them at destruction. The [filter and sort regression](../../test/legend-selection.mjs#L114-L135) clicks the same series after a move and after a remount. Neither operation requires a listener update on a retained row.

`6a34c822` introduced the helper. `bf0dc38d` added the swap fixtures. The isolated trial removed 21 net source lines. Of 299 tests in that run, only the two inline swap cases failed. The null-listener test still checks that row updates do not call the factories again.

## 2. Give the DOM renderer the order that core already selected

[Core selection](../../src/uPlot.js#L815-L876) writes the filtered, sorted page of Y indices to `order`. Both [production callers](../../src/uPlot.js#L4350-L4374) supply the view and its order. Neither passes a fourth argument to `createLegend()`.

`6a34c822` introduced the private `selectRows` callback to prototype sorting, filtering, and paging before core supported them. A `WeakMap` reused `{series, index}` wrappers across renders. `1e176339` added selection to core. Only [private fixtures](https://github.com/leeoniya/uPlot/blob/53febdb9/test/legend-dom.mjs#L129-L142) still needed the callback and wrapper identity.

**Decision:** the [DOM adapter](../../src/legend-dom.js) now passes the selected indices to the [keyed list](../../src/keyed-list.js). When the X row belongs before the selected page, the adapter prepends index 0 in one reusable array. The row key remains the series object. Labels and markers retain their separate metadata cache. Removing the selector saves another 251 minified bytes (88 with gzip-9) against the listener-only build.

**Performance check.** Both versions used the same [browser benchmark](../../scripts/bench-legend-browser.js) with an explicit Y order. Four runs per version used Chrome Headless Shell 158, 300 Y series plus X, and 300 iterations per workload. The host was hidden, so the timings exclude layout and paint.

The separate browser runs showed slower row replacement, so a second comparison timed both versions in the same browser. Four runs alternated execution order across 40 measured block pairs per workload after 12 warmup pairs. Median paired render time fell 7.7% for changed values, 3.5% for unchanged values, and 4.8% for focus updates. For keyed reordering it fell 0.7%.

Row replacement and page changes had greater variation. Two longer runs alternated replacement of 30 out of 300 Y series, with 160 renders per block. Total measured time changed by +0.6% and −1.4%. For two overlapping 30-row pages in opposite orders, 400 renders per block gave −0.4% and −0.7%. These local checks did not find a repeatable regression.

## 3. Read valid range options directly

**Decision:** malformed range options are unsupported. Both numeric rangers require finite, nonnegative numbers for `pad` and `zeroIf`. If both hard limits are present, the minimum must be less than the maximum. The tests no longer require a particular result for strings or invalid numeric options.

The [tick-aware calculator](../../src/rangeY.js#L40-L52) reads the current options directly instead of allocating two validation objects. The [padding demo](../../demos/axis-range-aligned.js#L105-L112) can still change padding before redraw. The tick count calculation no longer validates the caller’s `ramp` or `space`. It still rejects unusable geometry and unsafe calculated counts.

A comparison of 25,536 results from `rangeY()` and `rangeNum()` matched the previous policy implementation for supported options. It included missing limits, hard clipping, zero and flat data, and very small and very large finite inputs. The finite-span and tick precision safeguards remain unchanged.

## 4. Shorten partial range rollback, but keep its behavior

The [partial range test](../../test/scale-range-policy.mjs#L281-L305) sets an explicit X minimum of 10 against data from 0 to 2. This can happen on a live chart before new data arrives. Swapping the bounds changes the side the caller pinned. Keeping the previous range is useful here.

The [implementation](../../src/uPlot.js#L728-L737) now uses `??` to merge each explicit endpoint with its calculated endpoint. If exactly one endpoint is explicit and the endpoints cross, it keeps the previous pair. It assigns the resulting bounds once. The original behavior dates to `b63f56d9` and `4b5c9d49`.

## Similar-looking code to keep

- **Scheduling:** at the time of this audit, the [bar chart plugin demo](../../demos/bar-chart-plugin.js) resized the chart from `ready`. It now measures the legend and calls `setSize()` in [legend.mount](../../demos/lib/barControls.js) before the first layout. [Touch zoom](../../demos/zoom-touch.html#L92-L105) batches two scale changes. The [throwing and nested batch tests](../../test/master-scheduler-bugs.mjs) are skipped.
- **Extrema on zoom:** the [issue #823 example](../../demos/issues/issue-823-full-domain-scan.html#L65-L84) explicitly keeps the Y range during an X zoom. Eagerly clearing the cached extrema changes what callbacks can read between scans.
- **Out-of-order X in `join()`:** `a395be33` added a presort for different X columns. The order probe and matching-X repair date to `a25b4fe2` (2023). The [data guide](../README.md#L74) documents best-effort sorting, not full input validation.
- **Pending renders without a data cache:** cursor focus can require a repaint after the data draw. The [disposal check](../../src/uPlot.js) retains the data for that repaint. The [hook contract](../README.md#hooks-and-option-callbacks) excludes the former test case that called `redraw()` from `draw`.
- **Axis range eligibility:** the [candlestick demo](../../demos/candlestick.js#L166-L173) sets both `volume.axis` and a range callback. Removing the eligibility check can change which range policy runs on a real chart.

## Hook review at `84fe0736`

The review found no hook in the updated demos or Grafana that needed a second commit after layout or drawing.
The [hook contract](../README.md#hooks-and-option-callbacks) permits two synchronous requests: `legend.mount` can call `setSize()`, and `setData` can request `redraw(false, true)`.
Both requests precede layout.

Grafana’s [TooltipPlugin2](https://github.com/grafana/grafana/blob/d0af4adcee29c8d2022eab47582aa56bebd5ce75/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx) calls setters on the same chart in two other cases:

- On mouse release, `setSelect` sets the Y bounds and clears the selection without another notification.
- Before the data draw, `setData` dismisses a pinned tooltip with `setCursor({left: -10, top: -10})`.

Isolated Happy DOM tests reproduced both sequences on `84fe0736` and the revised code. Each action required one draw in both versions.
These results do not extend the hook contract.
