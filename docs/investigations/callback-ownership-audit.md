# Callback ownership and API sequencing audit

Baseline: `a2b97228`. The audit separates support for callback mutation from other behavior that tests cover.

## Decision: the same reference means no change

- Callback inputs are borrowed and read-only unless the API specifies a writable destination.
- A callback can return the same object or array for unchanged contents. For changed contents, it must return a new reference.
- A new reference does **not** imply a change. Two calls to `splits.map()` can produce equal arrays.
- Core can retain a result by reference. It does not need a copy, a snapshot for later comparison, or a runtime mutation check.

This rule concerns the result, not the callback function. A stable function can read new application state and return a different result. A stable result alone does not tell core whether it can skip the next call.

The [public contract](../README.md#hooks-and-option-callbacks) does not require callers to memoize results. It also does not change explicit update notifications such as `setData(u.data)`.

## Changes in this pass

| Area | Removed | What remains |
| --- | --- | --- |
| Axis label filter | The conditional `splits.slice()` in [`axesCalc()`](../../src/helpers.js) | Emphasis sees the original ticks. A filter can return its input or a different array of the same length. |
| Tick-aware scale scan | The extra `[minMax[0], minMax[1]]` pair in [`scanRange()`](../../src/uPlot.js) | `sc._raw` retains the result for later layouts. A resize without a new scan still uses the same extrema. |
| Live legend and tooltip | `legendValuesPrev`, its reset, and per-column snapshot writes | `updateLegendValues()` skips comparison for identical references. It compares only displayed columns for different records. |
| Stats and tooltip values | `assign({}, vals)` on formatter results | Each component retains its own result reference. [`columnKeys()`](../../src/legend-dom.js) preserves enumerable columns without a record copy. |
| Cursor bounds | Four field copies per winning box in `updateCursor()` | The marker keeps the returned box. `resizeOverlays()` derives a new position without writes to that box. |
| Cursor coordinates | One mutable, module-wide `moveTuple` in [`src/opts.js`](../../src/opts.js) | The default callback and [snap demo](../../demos/cursor-snap.html) return a fresh coordinate pair. |

### Why the axis and scanner copies existed

**Axis filter.** `4a28e019` added the copy with `axis.emph`. No demo in the audit edited the filter input. The old behavior depended on emphasis:

| Input `[0, 50, 100]`, filter sets `splits[1] = null` | Input after a pixel-ratio change, before this pass |
| --- | --- |
| No emphasis | `[0, null, 100]` |
| Emphasis enabled | `[0, 50, 100]` |

The copy protected only one branch. Both branches now use the same contract. The ordinal conversion in `drawAxesGrid()` has a separate purpose. Positions use indices, but tick and grid filters receive the original data values and their spacing.

**Scale scan.** `9e6b2953` added the copy, the shared scratch-tuple test, and the reuse guarantee in the declarations. The [previous investigation](callback-identity.md#existing-problems-in-the-same-code-paths) described two scales that returned different extrema through one array. The second scan overwrote the first result. The new contract excludes this case. It still permits the same tuple for unchanged extrema.

### Test and demo audit

| Evidence | Disposition |
| --- | --- |
| [`date-format.mjs`](../../test/date-format.mjs), [`layout.mjs`](../../test/layout.mjs) | Replace in-place label filters. Retain sub-millisecond emphasis, hidden labels, and ordinal line-filter coverage. |
| [`precision-fixed-dec.mjs`](../../test/precision-fixed-dec.mjs), [`timeline-discrete.html`](../../demos/timeline-discrete.html) | Replace changed increments and Y splits. The timeline keeps its private midpoint buffer. |
| [`range-y-multi.mjs`](../../test/range-y-multi.mjs), [`asinh-scan.mjs`](../../test/asinh-scan.mjs) | Remove the shared scratch-pair test. Replace changed asinh triples. Keep stable results and explicit extrema cache writes. |
| [`legend-contracts.mjs`](../../test/legend-contracts.mjs), [`legend.mjs`](../../test/legend.mjs), [`tooltip.mjs`](../../test/tooltip.mjs) | Replace mutable formatter records. Retain placeholders, separate stats and live schemas, and updates to later series. Hooks still see a fresh record with unchanged displayed columns. |
| [`legend-selection.mjs`](../../test/legend-selection.mjs) | Remove the `.sort` override on the borrowed candidate list. Check both sort directions and visible row order instead. |
| [`cache.mjs`](../../test/cache.mjs), [`callback-identity.mjs`](../../test/callback-identity.mjs), [waterfall](../../demos/schottky-spectrum/schottky-waterfall.js) | Replace changed point selections. The waterfall reuses each one-element array until its peak moves. |
| [Bar chart](../../demos/lib/barChartPlugin.js) | Recalculate offsets for changes to counts, widths, or distribution. Members of a stack share the same slot array. |
| [Bar](../../demos/lib/barHover.js), [heatmap](../../demos/lib/heatmapPlugin.js), [scatter](../../demos/lib/scatterPlugin.js), and [timeline](../../demos/timeline-discrete.html) hover | Replace changed boxes. Keep private search buffers and unchanged boxes. Scatter projects only the winning candidate. |
| [`cursor-points.mjs`](../../test/cursor-points.mjs) and [plugin tests](../../test/plugins) | Retain shared-marker ownership, same-index geometry changes, and stationary resize coverage. Earlier boxes remain intact after later hits. |

The first cursor change exposed a core write. Two resize tests failed because `resizeOverlays()` scaled `left` and `top` on the returned box. The fix projects a box only on the resize path. The tests now use frozen bounds. Core does not freeze results.

## API sequencing

### 1. Publication filters without a sync group — resolved

**Decision:** `cursor.sync.filters.pub` filters outgoing messages for a named group. Without a sync key, [`pubSync()`](../../src/uPlot.js) skips both the filter and delivery. For local notifications, use `setCursor` and `setSeries` hooks.

Commit `8c1f1254` kept the filter active without a group. Only tests used that behavior. The [declaration](../../dist/uPlot.d.ts#L748) requires a key. The [sync demo](../../demos/sync-cursor.html#L87) uses one.

[`set-series.mjs`](../../test/set-series.mjs#L21) and [`legend-contracts.mjs`](../../test/legend-contracts.mjs#L824) now use named groups. The legend test sends real cursor moves and filters out focus messages. [`dom-options.mjs`](../../test/dom-options.mjs#L430) checks that local updates skip the filter without a key.

### 2. Deferred batch hooks — resolved

**Decision:** Remove `deferHooks`. Keep `batch(fn)` synchronous. The [scheduler](#k6-queued-commits) checks only for pending work. The [React investigation](react-deferred-batch-hooks.md) covers the original use case, the Firefox comparison, and the empty-queue and data-disposal defects.

### 3. Stale publisher events during cursor sync — resolved

**Decision:** Snap at the source, never at the subscriber. [`cacheMouse()`](../../src/uPlot.js) applies `snapEdge()` only to local mouse coordinates. A projected position can fall within one pixel of an edge without touching it. An unmatched scale uses `-10` to hide its cursor line. A second snap changes `-10` to `0` and shows the line at the edge.

[Issue #921](https://github.com/leeoniya/uPlot/issues/921) first requested a `setCursor` notification on lock (`b0fd072e`). The follow-up reports describe [incorrect positions on unlock](https://github.com/leeoniya/uPlot/issues/921#issuecomment-1931495351) and [a visible Y line on TCP after a RAM click](https://github.com/leeoniya/uPlot/issues/921#issuecomment-1931512798). RAM and TCP share X but use different Y keys (`y` and `mb`).

Firefox 162.0.1 ran the [sync demo](../../demos/sync-cursor.html) with five bundles. The probe locked on RAM, unlocked on RAM, locked on RAM again, then unlocked on TCP. All five called `setCursor` on lock.

| Bundle | Unmatched Y line | X on both unlocks |
| --- | --- | --- |
| Parent of `23c8bbab` | Visible at `0` | Incorrect |
| `23c8bbab` (publisher event check) | Hidden at `-10` | Incorrect |
| `5bba0d71` (publish current cursor values on unlock) | Hidden at `-10` | Correct |
| Before this change | Hidden at `-10` | Correct |
| Source-only edge snapping | Hidden at `-10` | Correct |

The old code already skipped edge snapping on synced moves. Only a synced `mouseup` consulted `src.cursor.event.type`. A direct `group.pub('mouseup', ...)` threw without a previous event. After a `mousemove`, the same call snapped a projected `0.5` pixel to `0`. Both probes now preserve `0.5` on horizontal and rotated subscribers.

The [regression test](../../test/cursor-sync-scales.mjs) uses DOM clicks, unequal X ranges, and different Y keys. The serial core and plugin run passed 5,189 tests with zero failures, 12 skips, and 12 existing DST TODOs. Rolldown 1.6.0 produced 79,030 minified bytes and 34,888 gzip bytes at level 9, down 54 and 22 bytes respectively.

## 4. Private state and live chart writes

### 4a. Copied live series — resolved

**Decision:** Keep the unconditional initialization in [`initSeries()`](../../src/uPlot.js#L1329). It prevents stale band links from pointing to themselves (`54ef0b96`) and keeps series shapes stable (`1db06235`). The [regression test](../../test/band-drawing.mjs#L543) still covers copied series. The [add and delete test](../../test/band-drawing.mjs#L798) now reuses only the path builders.

### 4b. Axis visibility — resolved

**Decision:** Keep `axis.show` for the configured value and `axis._show` for actual visibility. The [padding test](../../test/plugins/bar-chart-plugin-demo.mjs#L1222) now hides and restores the series with `setSeries()` instead of changing `axis.show`. This exercises automatic axis collapse (`4097e8d6`, #264). Both versions produced the same left padding (8 → 60 → 8 pixels) and 14 X-label measurements.

### 4c. Isolated fills — resolved

**Decision:** The [line builders](../../src/paths/utils.js#L125) add isolated strips to the fill before they return it. The baseline stays local. Core no longer writes `paths._area` or copies the fill on the first paint. Only bands between two series need both sets of isolated indices at paint time.

The [path tests](../../test/isolated-samples.mjs) cover separate clips, mixed bands, pixel ratio changes, and a custom builder with a frozen result. A shared clip exposed strokes across gaps. The optional `fillClip` keeps those strokes hidden.

Band endpoints and directions determine which contours the builders need. [`setBands()`](../README.md#highlow-bands) replaces the full list and clears the cached paths. A cached redraw then uses the new contours. Native stacks still own their generated bands.

### 4d. Bar path invalidation — resolved

**Decision:** The [bar plugin](../../demos/lib/barChartPlugin.js#L288) sets `cache.paths: false` for the chart. It leaves `cache.data` unchanged. The native bar builder and `clearCache()` need no changes.

The plugin resets hover bounds and value labels at `drawClear`. Cached paths skip `each()`, which supplies both sets of rectangles. Visibility changes can also move bars without a scale change. Removing `s._paths = null` alone caused 29 test failures. The demos lost hover and labels, and grouped stacks overlapped after visibility changes.

An in-memory `clearCache({ paths: si })` prototype kept unrelated line and point paths. It required a new public selector and an exception to the [hook rules](../README.md#hooks-and-option-callbacks). The [multi-bars demo](../../demos/multi-bars.js#L81) uses the same small set of categories for its line and bars. Rebuilding the line avoids both API changes.

The plugin now identifies the last visible bar series during slot assignment. The [hover helper](../../demos/lib/barHover.js) no longer scans series or compares path builders at `drawClear`. The [mixed-chart tests](../../test/plugins/bar-chart-plugin.mjs) inspect paths during `draw` and check that `redraw(false)` rebuilds the ignored line.

Changes to bar width and spacing now request `redraw(false)`. Changes to group width and spacing need only `setScale()` on X. A two-series probe produced identical rectangles and one draw per change. The Y range callback ran once per group change and no longer ran for bar changes.

### 4e. Focus demo — resolved

**Decision:** The read-only [focus index](../data-modes.md#series-focus) `u.focus.idx` replaces the `_focus` flags and the separate reference to the focused series. With `focus.alpha: 1`, a focus change skips the loop that updates series opacity.

On a cursor move, uPlot sets `u.focus.idx` before it selects tooltip rows. The [closest tooltip filter](../../demos/tooltips-closest.html#L62) compares each series index with `u.focus.idx`. The `setSeries` hook runs after selection, too late to supply the current index.

Each run in the [focus demo](../../demos/focus-cursor.html) forms one band group. With `focus.promote: true`, uPlot visits the groups once. If the focused series is visible, uPlot paints its group last. Stroke and fill callbacks dim the other run. Cursor markers keep their original colors.

The demo labels changes to `series.width` as an unsupported trick. A width change can leave cached paths out of alignment.

## Keep

After the audit, we extended the [point cache](#k4-filtered-point-paths) and simplified [queued commits](#k6-queued-commits). The [deferred extrema invalidation](#k7-deferred-extrema-invalidation) experiments did not change the runtime.

### K1. Equal replacement arrays and records

The same result reference means unchanged contents. A new reference does not imply a change. For example, `splits: () => [0, 10, 20, 30]` returns a new array of identical ticks on every call.

- [Equal splits](../../src/helpers.js#L298) can avoid label formatting and measurement.
- [Equal gap boundaries](../../src/paths/utils.js#L200) preserve the indices of isolated samples.
- [Equal visible columns](../../src/uPlot.js#L3076) avoid a legend DOM update even if a formatter changes a hidden field.

**Recommendation:** Compare references first. For different references, keep these content comparisons. Benchmark each comparison against the work it saves before removing it.

### K2. Dynamic increments and wrapped axis sizing

The same [increment callback](../../test/layout.mjs#L690) can return different tick intervals at identical bounds and dimensions. A [size callback](../../test/axis-autosize.mjs#L589) can also switch between automatic and fixed sizing:

```js
size: (u, values, i) => fit ? uPlot.axisSize(u, values, i) : 40
```

With a fixed size, overflow padding can still require fresh widths for rotated labels.

**Recommendation:** Keep both behaviors. Do not infer the result or the need for measurement from the callback’s identity.

### K3. Ordinal data replacement and explicit notifications

Replacing `['A', 'B', 'C']` with `['January', 'February', 'March']` leaves the [ordinal bounds](../../test/layout.mjs#L1224) at `[0, 2]`. The labels change, and the chart can need more padding.

After an in-place edit, [`u.setData(u.data)`](../../test/redraw-scan.mjs#L203) tells uPlot that the data changed. The heatmap plugin’s [`config()`](../../demos/lib/heatmapPlugin.js#L141) likewise supplies the grid for the next data update.

**Recommendation:** Keep explicit invalidation. The rule for callback results does not apply to update notifications.

### K4. Filtered point paths

**Adopted: prefer full.** The [native point builder](../../src/paths/points.js#L180) keeps one path per series. It [preserves an unfiltered path](../../test/cache.mjs#L139) across temporary selections. Otherwise, it can [reuse a filtered path](../../test/callback-identity.mjs#L106) for the same index bounds and array reference. The filter still runs on each draw.

We compared two policies against the previous builder, which always rebuilt filtered geometry:

- **Last selection:** Cache the most recent path, filtered or not.
- **Prefer full:** Once the cache holds an unfiltered path, filtered draws bypass it until invalidation. Otherwise, cache the last filtered selection.

Firefox 162 ran two sessions with 10,000 samples on a 1,200 × 400 canvas at DPR 1. Each `redraw(false)` included a pixel readback. The table shows the median time change across 24 paired measurements against the previous builder. Negative values mean less time. The alternating cases include both draws. Full-canvas hashes matched for all tested selections.

| Selection | Last selection | Prefer full |
| --- | ---: | ---: |
| Same 100 indices | −20.0% | −17.8% |
| Same 5,000 indices | −16.8% | −14.1% |
| 5,000 [isolated samples](../../src/helpers.js#L31) | −20.4% | −17.1% |
| New array with the same 5,000 indices | −1.0% | +1.9% |
| Alternate even and odd indices | −0.2% | +0.8% |
| Alternate all points and one highlight | +26.8% | +0.7% |
| Alternate all points and 5,000 indices | +23.7% | +4.2% |

**Tradeoff:** A single highlight does not evict 10,000 points. The default filter can [reuse isolated markers](../../test/isolated-samples.mjs#L146) without a custom callback. A filtered-only chart now retains the last path, its clip and the filter array until replacement or invalidation. The [other cache exclusions](../README.md#point-colors-and-path-reuse) still apply. This change adds 50 minified bytes and 23 gzip bytes.

### K5. Explicit writable APIs

The [read-only rule](../README.md#hooks-and-option-callbacks) applies to borrowed inputs. Some APIs explicitly permit writes:

- Plugin `opts` callbacks can change the options before initialization.
- `batch(fn)` lets application code update the chart in one synchronous commit.
- Draw hooks can paint on `u.ctx` and must restore its state.
- APIs can designate writable output buffers or allow scanners to populate extrema caches.

**Recommendation:** Keep each permission specific to its API. Permission to write to a destination does not extend to other callback inputs.

### K6. Queued commits

Ordinary setters share one [queued commit](../../src/uPlot.js#L2455). For example, the [Schottky zoom plugins](../../demos/schottky-spectrum/zoom-ranges.js#L24) update both axes in one draw without `batch()`.

A synchronous `batch()` can finish the pending work before the microtask runs. Without new work, the microtask [skips the second draw](../../test/layout.mjs#L1001). If another setter queues work after the batch, the earlier microtask can commit it.

**Recommendation:** Keep the boolean flag. Do not guarantee the order of that later update relative to unrelated microtasks.

### K7. Deferred extrema invalidation

On an aligned chart, a zoom on X can change the visible Y extrema. A [manual Y range](../../test/redraw-scan.mjs#L238) or [`scale.auto()` returning false](../../test/redraw-scan.mjs#L276) can postpone the scan. Intermediate redraws must not force it. When automatic ranging resumes, Y must fit the current X window, not the old one.

[`redrawDirty`](../../src/uPlot.js#L1745) records which scales still need a refresh. The chart must invalidate all affected series, including hidden ones, before the first range callback. A callback can read extrema from another scale.

- **Forget the invalidation:** After an X zoom to `[1, 3]`, a Y-only refit returned `[10, 200]` instead of `[10, 30]` without a data read.
- **Clear immediately:** The refit worked, but the [candlestick volume filter](../../demos/candlestick.js#L206) lost its maximum. In the [TradingView fixture](../../test/plugins/candlestick-demo.mjs#L467), a volume drag followed by an X zoom left the volume range at `[0, 31500]`. The maximum changed from `3000` to `null`, so the `4K` tick disappeared. The [full-domain scanner for #823](../../test/scale-range-issues.mjs#L20) also expects its cached extrema to survive X zoom.

Five alternatives preserved the deferred scan. Each passed 1,234 focused tests. Each matched the current bounds, callback observations, 6,447 Y scanner calls and 70,851 Y data reads across 6,000 commits. The cases covered aligned, stacked, full-domain, asinh, ordinal and faceted charts.

| Alternative | Minified / gzip bytes vs. current | Tradeoff |
| --- | ---: | --- |
| One temporary `Set` instead of `resetKey` plus `resetKeys` | −44 / −19 | Allocates a `Set` even for one Y scale. |
| Stale flag per series | −50 / −35 | Repeats the decision for every series and visits all series on Y-only updates. |
| Same flag plus a chart flag | −43 / −26 | Skips some visits but tracks the same state twice. |
| Deferred and reset flags per scale | +25 / −1 | Requires cleanup on data and stack changes. |
| Reset flag per scale plus `redrawDirty` | −3 / 0 | Adds a field and keeps the set. |

**Recommendation:** Keep the single-key fast path. The temporary `Set` is the simplest alternative, but added about 120–190 bytes per single-series X zoom in Node 26.15.1. The current code allocates that set only for a second scale.

### K8. Cursor lock reconciliation

A plot can leave a sync group, miss a lock, and rejoin before the publisher unlocks. If both plots toggle their local state, the subscriber locks as the publisher unlocks. Each subsequent click leaves them out of sync.

**Recommendation:** When both plots support cursor lock, [copy the publisher’s current lock state](../../src/uPlot.js#L3647) instead of toggling the subscriber. Unlike a previous mouse event, that state describes the result the subscriber needs. See the [resubscription test](../../test/cursor-drag.mjs#L346), [issue #1120](https://github.com/leeoniya/uPlot/issues/1120), and [PR #1166](https://github.com/leeoniya/uPlot/pull/1166).

## Test infrastructure — resolved

Core shares measurement contexts by font. The [layout](../../test/layout.mjs) and [horizontal range](../../test/range-y-horizontal.mjs) suites used local `OffscreenCanvas` mocks. When later tests reused those contexts, the bar chart tests missed measurement events.

Both suites now use the [shared mock](../../scripts/instrument.mjs#L81). It calls the current test’s observer on each measurement. The [regression test](../../test/tooling/instrument-dom.mjs#L48) uses separate axes with the same font to share the context without sharing cached widths.

## Validation

These results cover the ownership and sync changes. The [React investigation](react-deferred-batch-hooks.md#verification-after-removal) records the separate results for hook removal.

| `dist/uPlot.iife.min.js` | Baseline | After ownership changes | After sync change | Total saved |
| --- | ---: | ---: | ---: | ---: |
| Minified bytes | 79,365 | 79,246 | 79,230 | 135 |
| Gzip bytes, level 9 | 35,023 | 34,959 | 34,959 | 64 |

Rolldown 1.6.0 built all four JS bundles. The standard serial core and plugin run passed 5,188 tests with zero failures, 15 skips, and 12 existing DST TODOs. The ownership pass removed one scanner fixture. The sync pass added one test for charts without a key. The two axis demo integration suites passed 42 tests. TypeScript 5.9.3 passed all four strict consumer fixtures after the ownership changes.
