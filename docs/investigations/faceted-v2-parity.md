# uPlot 2.0: time-series parity with facet tuples

**Design proposal, not an approved API.** Mode 2 already supports X-only zoom. The proposed changes add native hover for ordered X and fit automatic Y ranges to the X window without a join.

[Data modes](../data-modes.md) describes the current API. The [earlier investigation](faceted-mode-migration.md) describes the general proposal.

## Mixed fixture: current mode 2

Two lines share an X column. A third line samples the same scale at different times. An unordered scatter series draws over all three. The first line also carries a quality column. Only the X and Y facets participate in the scans.

This JavaScript example uses the current source with `uPlot` in scope. The `rawRange` callback returns the extrema without padding so that the displayed bounds match the scan results.

```js
const xs = [0, 10, 20, 30, 40];
const data = [
	null,
	[xs, [900, 3, 4, 5, 6], ['bad', 'ok', 'ok', 'ok', 'ok']],
	[xs, [1, 6, 7, 8, 9]],
	[[0, 20, 30, 40], [-5, 11, 10, 1000]],
	[[25, 5], [12, 800]],
];

const line = stroke => ({stroke, facets: [{scale: 'x', sorted: 1}, {scale: 'y'}]});
const rawRange = (u, min, max) => [min, max];
const opts = {
	mode: 2,
	width: 600, height: 300,
	scales: {
		x: {time: false, auto: true, scan: true, range: rawRange},
		y: {auto: true, scan: true, range: rawRange},
	},
	cursor: {drag: {x: true, y: false}},
	series: [{}, line('red'), line('blue'), line('green'), {
		facets: [{scale: 'x', sorted: 0}, {scale: 'y'}],
		paths: () => null, points: {show: true, fill: 'black'},
		dataIdx: () => null, // No scatter hit.
	}],
};
const u = new uPlot(opts, data, document.body);
```

## Current results

The in-memory checks used [`src/uPlot.js`](../../src/uPlot.js) and the [test DOM and canvas](../../scripts/instrument.mjs) at `638e5ae5`. Each range or visibility change ran in a separate `batch()` after the initial draw.

**Mixed fixture.** The initial bounds are X = `[0, 40]` and Y = `[-5, 1000]`. After `u.setRange('x', 10, 30)`, Y stays at `[-5, 1000]`. At X = 20, `u.cursor.idx` is `null` and `u.cursor.idxs` is `[null, null, null, null, null]`. Mode 2 does not calculate a nearest-X candidate, even for shared columns with `sorted: 1`.

The constructor and `u.setData(data)` keep both references to `xs` and the extra quality column. This example passes `data` separately. The constructor copies `opts`, so `opts.data` does not give the same reference guarantee.

### First two lines only

These charts use the same X and Y columns, scale options, and X-only drag. Mode 1 uses the shared X column at index 0. Mode 2 reserves index 0 as a placeholder. In the comparison, `plot` refers to each chart in turn.

```js
const aligned = new uPlot({
	...opts, mode: 1, series: [{}, {stroke: 'red'}, {stroke: 'blue'}],
}, [xs, data[1][1], data[2][1]]);
const faceted = new uPlot({...opts, series: opts.series.slice(0, 3)}, data.slice(0, 3));
```

| Operation, in order | Aligned (mode 1) | Faceted (mode 2) |
| --- | --- | --- |
| Initial draw | X = `[0, 40]`, Y = `[1, 900]` | X = `[0, 40]`, Y = `[1, 900]` |
| `setRange('x', 10, 30)` | Y = `[3, 8]` | Y = `[1, 900]` |
| `setCursor({left: plot.valToPos(20, 'x'), top: 50})` | `cursor.idxs` = `[2, 2, 2]` | `cursor.idxs` = `[null, null, null]` |
| `setSeries(2, {show: false})` | X = `[10, 30]`, Y = `[3, 5]` | X = `[10, 30]`, Y = `[3, 900]` |
| `setSeries(2, {show: true})` | X = `[10, 30]`, Y = `[3, 8]` | X = `[10, 30]`, Y = `[1, 900]` |
| `setRange('x', 12, 18)` | Y = `[3, 7]` | Y = `[1, 900]` |

The Y range callback ran on the first X zoom in **both** modes. A separate trace replaced `scan: true` on Y with a callback that returned `uPlot.scan(plot, key, i0, i1, true)`. The scanner received `[1, 3]` in mode 1 and `[null, null]` in mode 2. Both the scanner and the range callback still saw the previous X bounds `[0, 40]` in `plot.scales.x`.

`uPlot.scan(faceted, 'y', 1, 3)` returns `[3, 8]`. The same call on the mixed chart, `uPlot.scan(u, 'y', 1, 3)`, returns `[3, 1000]`. The scanner applies one inclusive index interval to all participating columns. It limits the end index to the last index in each column. Index 3 of the third line is at X = 40. These calls omit the cache flag because the cached extrema can cover a different interval.

An application can calculate the indices for the shared grid and set both ranges in one batch. Two explicit Y bounds lock Y. This workaround does not make Y follow subsequent X zooms.

### Current range and cursor rules

- **Range requests.** A primary X request can schedule automatic Y through `scale.auto`. `scale.range` calculates bounds, not sample indices. `scale.from` derives bounds from another scale.
- **Y scans.** The built-in scanner uses visible series with `series.scan` enabled. Mode 1 scans the aligned index window. Mode 2 scans each full facet that matches the scale and has `facet.scan` enabled. A custom `scale.scan` replaces the scanner for the whole scale.
- **Visibility.** In mode 2, `setSeriesShow()` calls `invalidateScale()` for both positional facets. It does not override a manual zoom or a pending range request. An unlocked X range can change because the scanner excludes hidden series. With only the scatter series visible, an X reset gives `[5, 25]`.
- **Locks.** Two explicit bounds bypass the range callback and lock the scale. An accepted partial request keeps the supplied bound for that request and releases the lock. An X zoom preserves locked Y.
- **Reset.** If `scale.auto` permits it, a full X reset can refit Y. A double-click calls `autoScaleX()` and passes `true` as `viaAutoScaleX` to the Y `auto` callback. A separate `setRange('x', null, null)` also resets X but passes `false`.
- **Hover.** `series.dataIdx` takes precedence over `cursor.dataIdx`. A `null` result means no hit, with no fallback. In mode 2, the callback receives `undefined` for both `closestIdx` and `xValue`. The callback can use the cursor position instead.

Related tests: [scan inputs and participation](../../test/scale-scan.mjs), [range locks](../../test/scale-range-policy.mjs), [tuple identity](../../test/plugin-options.mjs), and [hover overrides](../../test/legend-selection.mjs).

## Proposal: native hover and X-window scans

**`scan.window` is not a current option.** The [public declarations](../../dist/uPlot.d.ts) list only `minAbs` in `Scale.Scan.Config`. The current JavaScript code ignores `window` and uses the built-in scanner.

The proposed `y: {auto: true, scan: {window: 'x'}}` fits automatic Y to the new X window after a drag, `setRange`, or reset. Here `'x'` means the logical X facet of each series, not a scale named `x`. The scanner selects samples against each series’ X scale and combines their Y extrema. Shared, ordered X columns can reuse one index window. The proposal keeps full-facet scans as the migration default. The v2 default remains open.

**Expected results for the mixed fixture, not current results:**

- At X = 20, two native searches give the three lines indices `2, 2, 1`. The scatter callback returns `null`. At its hit, a formatter for the first line can read `u.data[1][2][2]` (`'ok'`).
- For X = `[10, 30]`, the lines contribute `[3, 11]`. The scatter point at X = 25 raises the maximum to 12. The scanner excludes 800 at X = 5. The raw Y extrema are `[3, 12]` before padding.
- With all series visible, an X reset restores `[-5, 1000]`.

### Existing options to retain

- **Order.** The proposal uses `series[i].facets[0].sorted` for X, not `series[i].sorted`. The default stays `0` (unordered). Today `1` and `-1` let `getMinMax()` use the first and last valid values. They declare ascending or descending order, not uniqueness. The proposal needs no `sharedX` flag or group IDs.
- **Gesture.** Mode 1 defaults to X-only drag. Mode 2 defaults to XY drag. The proposed v2 default is X-only drag, with `cursor.drag.y: true` for XY drag. The gesture stays independent of sample selection and data replacement.
- **Range policy.** Preserve the current range controls and custom scanners. Do not infer a reciprocal Y-to-X dependency.

## Proposed internal changes, in dependency order

1. **Keep the raw tuples and original indices.** After plugin options run, group series by `(X column identity, X scale, declared order)`. Do not group distinct arrays or typed-array views by value. Refresh membership on `setData`, `addSeries`, and `delSeries`, not on cursor moves. Invalidate results even for an in-place update with the same references. Release old references on replacement, data cache disposal, and `destroy()`.
2. **Share the candidate, not the hit.** Convert the cursor position once per relevant X scale. Search once per ordered group that needs native lookup. Apply `cursor.hover.skip`, `prox`, and `bias` to each series’ own Y values and index window. Distinguish a null Y at a valid index from a missing index. Preserve the current callback precedence.

   Do not scan unordered data on every cursor move. Let a custom callback request the group candidate through a proposed series-specific `posToIdx`. For aligned callbacks that expect candidate arguments, provide an adapter or document the signature change.
3. **Resolve X bounds before dependent Y scans.** Today `setScales()` computes `i0` and `i1` only for aligned input. Give each ordered group a window on its own X scale. On a secondary X change, schedule the affected Y scales too. Combine contributions to one Y scale across all its X groups. Preserve explicit bounds, range locks, and the distinction between a full reset and the `viaAutoScaleX` flag.
4. **Select Y values per series.** For ordered X, use binary search with the endpoint rules below. For unordered scatter, filter points by X at scan time. Do not add full-scatter extrema to windowed line extrema. Use the same indices for extra facets that contribute to the target scale. Do not add dependencies for unrelated color or metadata columns.

   Cache `min`, `max`, and `minAbs` per facet and window separately from full-data extrema. Invalidate affected statistics before reuse, even for hidden series. One `i0` and `i1` pair cannot describe several windows. Give custom scanners access to the new windows before the scale commit. Retain an explicit full-data scan.
5. **Separate the draw window from the scan window.** Include valid neighbors beyond both edges for connected lines. Keep the full input for custom renderers unless they support narrower windows. Account for bars, cells, and bubbles that overlap the plot despite an anchor outside it. Preserve isolated samples and gaps.

### Endpoint parity

**Current mode 1.** `closestIdx()` favors the lower index at a midpoint between distinct ascending samples. `setScales()` finds the nearest index at each bound. If the indices differ by more than one, it moves each out-of-window endpoint inward by one. Otherwise it keeps both indices.

For X = `[12, 18]`, the first two lines therefore contribute samples at 10 and 20. Their raw Y extrema are `[3, 7]`.

**Proposal.** For strictly ascending, unique X, match mode 1 even between samples or outside the data domain. Define a tie rule for repeated X values. Include the entire run of equal values at a window boundary. Test descending storage order separately from a reversed display axis. Do not let an empty group suppress hits or extrema from other groups.

## Proposed rules for mixed charts

The current `paths` and `points` options already let each series select its renderer. These rules concern interaction, not a new chart mode.

1. **Hover lookup.** Ordered lines on one grid share a candidate search. An unordered scatter series supplies a spatial hit test or returns no hit. A custom `series.dataIdx` still takes precedence for ordered X. For example, the [heatmap plugin](../../demos/lib/heatmapPlugin.js) declares `sorted: 1` but selects a cell, not a timestamp, with hover enabled.
2. **Public indices and labels.** `cursor.idxs[si]` still identifies each series’ hit. With one ordered line grid, `cursor.idx` holds its unrefined candidate, even with an unordered overlay. With several ordered grids, `cursor.idx` is `null` unless the chart designates a primary grid. The choice of a primary grid remains open.

   Unqualified `valToIdx`, `posToIdx`, and the shared timestamp header follow the same primary-grid rule. Series-specific lookups use that series’ grid.

   Today both lookup helpers assume shared X in `data[0]`. `setLegend({idx})` fills all active indices without a grid check. The proposal restricts the scalar form to a common grid. Other charts use `setLegend({idxs})`.
3. **Visibility and reset.** An explicit X zoom still survives hide/show. On X reset, the proposal includes participating X facets **even for hidden series**. With only the scatter series visible, the proposed reset gives `[0, 40]` instead of `[5, 25]`. An overlay can exclude its X facet with `scan: false`. Automatic Y still excludes hidden series.
4. **Renderer bounds.** For ordinary scatter, use the X anchor to select Y values. For interval marks, the rule for contributions from shape extents alongside line extrema remains open. The draw window need not determine the range.

## Remaining release decisions

| Area | Current source | Proposal |
| --- | --- | --- |
| Scales and axes | Mode 2 reads the primary X key from `series[1].facets[0]`. It does not initialize every scale from facet keys. Default axes use `x` and `y`. | Initialize scales from facet keys. Derive default axis keys from positional facets. Handle charts without a first data series. |
| Markers, focus, sync | Mode 2 projects markers with each series’ X and Y scales. Focus bias uses its Y scale. Sync defaults to the first data series’ X and Y facet keys. | Preserve these mappings. Resolve native hits on the receiving chart. |
| Drag | X drag targets primary X. Y drag can also target independent secondary X or color scales. | Select drag targets by positional role. |
| Slot zero and types | Mode 2 reserves slot zero. `DataInput` accepts tuples and missing columns, but the declarations still type `u.data` as `AlignedData`. | Keep the placeholder during the prototype for stable hook, band, and plugin indices. Type normalized output separately from input. Decide final numbering separately from removal of `Options.mode` and the `Mode` enum. |
| Ordinal X | Mode 1 uses raw X labels for ticks and synthetic indices for paths. Mode 2 does not build that shared index column. | Use one label domain per ordinal scale. Require an explicit mapping for unrelated label arrays. |
| Paths and points | `orient()` supplies X and Y from each tuple. Mode 2 passes the full X index span to path and point builders. It supports isolated points and gap clips. | Use local draw windows where safe. Adapt the aligned point density rule to each ordered group. |
| Dense lines | Both modes can reduce dense lines. The loop compares X with a directional limit. Only forward mode 1 uses the optional skip-ahead probe. | Check the order assumptions of the entire loop, not just the probe. |
| Fills and bands | `seriesFillTo()` uses the Y facet in mode 2. Line bands clip paths in pixels, but `drawPath()` checks the lower tuple instead of its Y column. | Check the lower Y column in its own window. Keep baselines in logical Y. |
| Index pairing | Bar bands read the lower series as a flat column. Isolated strips between two series and native stacks require mode 1. | Require a compatible grid for these operations, not just equal lengths. Preserve raw Y and extra facets in stacks. |

### Source and test references

- [`uPlot.js`](../../src/uPlot.js): `fillData`, `initScale`, `setScales`, `scanRange`, `scanScale`, `invalidateScale`, `setSeriesShow`, `updateCursor`, `drawSeries`, and `drawSeriesPart`.
- [`opts.js`](../../src/opts.js): `xySeriesOpts` and `seriesPointsShow`. [`utils.js`](../../src/utils.js): `closestIdx` and `getMinMax`. Tests cover [endpoint ties](../../test/scale-x-range.mjs) and [sorted scans](../../test/scale-scan-cost.mjs).
- [Cursor tests](../../test/cursor-points.mjs) cover focus bias per Y facet. [Sync tests](../../test/cursor-sync-scales.mjs) cover custom facet keys.
- [`paths/utils.js`](../../src/paths/utils.js): `orient`, `seriesFillTo`, and `resolveGaps`. [`helpers.js`](../../src/helpers.js): `initSeriesPaths`, `ordinalTicks`, and `stackData`. The [bar builder](../../src/paths/bars.js) reads baselines by index.
- [Dense-line tests](../../test/dense-linear.mjs) cover gap clips and an out-of-order X value in the [linear builder](../../src/paths/linear.js). [Isolated-sample tests](../../test/isolated-samples.mjs) cover faceted lines and area fills.

## Proposed prototype and acceptance checks

1. Add grouped hover to the current faceted input. Keep current zoom defaults for this step. Use the heatmap to check that custom hit tests still take precedence.
2. Add opt-in X-window scans, local draw windows, and the proposed reset rule. Run the mixed fixture through drag, `setRange`, double-click reset, hide/show, and `setData(data, false)` followed by `redraw()`. Include an empty grid, two X scales that share one Y scale, and a locked Y range.
3. Compare an aligned chart with tuples that wrap the **same** columns. For migration, wrap `[xs, ...ys]` as `[null, ...ys.map(y => [xs, y])]`. Keep the public aligned data shape during a 1.x transition. Retain `uPlot.join()` for callers that need alignment. After the parity checks pass, remove the internal mode branches.

**Overlay acceptance case.** Hide the scatter series. Zoom X to `[10, 30]`. Move the cursor to X = 20. Show the scatter series without a new zoom.

The three line hits must stay `2, 2, 1`, with two native candidate searches per move. Only the point at X = 25 changes the raw Y extrema, from `[3, 11]` to `[3, 12]`.

**Performance targets, not measurements.** Fifty lines on one ordered grid must need one native candidate search per move, not fifty. A second eligible grid adds one search. A group with only custom callbacks needs none unless a callback requests a native candidate. Each series still refines its own hit around missing Y values.

Count searches and sample reads. Compare cursor latency, zoom and redraw time, allocations, and retained column memory on the same shared columns in both modes.
