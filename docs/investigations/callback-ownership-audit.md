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

**Decision:** Remove `deferHooks`. Keep synchronous `batch(fn)` and the queued commit identity check. The [React investigation](react-deferred-batch-hooks.md) covers the original use case, the Firefox comparison, and the empty-queue and data-disposal defects.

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

| Behavior | Reason |
| --- | --- |
| Equal replacement arrays and records | Split and gap comparisons avoid unnecessary work. Hidden legend fields can change without a DOM update. |
| Dynamic increments and [wrapped axis sizing](../../test/axis-autosize.mjs#L589) | A callback can select different increments or delegate to `axisSize()` on some layouts only. |
| [Ordinal data replacement](../../test/layout.mjs#L1263) and [same-array notifications](../../test/redraw-scan.mjs) | The same indices can refer to different data. `setData()` explicitly invalidates affected caches. Heatmap `config()` is also an explicit notification. |
| Filtered point geometry bypass | The geometry cache does not include the selected indices. A different array can select different points at the same bounds. |
| Explicit writable APIs | Plugin `opts`, batch transactions, drawing targets, output buffers, and scanner extrema caches have separate write contracts. |
| [Queued commit identity](../../test/layout.mjs#L1048) | An obsolete microtask must not consume work that a later call scheduled after a synchronous batch. |
| Deferred extrema invalidation | Manual ranges and suppressed updates can postpone a scan. See [candlesticks](../../demos/candlestick.js) and [issue 823](../../demos/issues/issue-823-full-domain-scan.html). |
| [Cursor lock reconciliation](../../test/cursor-drag.mjs#L346) | A plot can miss a lock while unsubscribed. The sync demo permits this sequence. See issue #1120 and PR #1166. |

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
