# Heatmap simplicity audit

This audit covers the uPlot sparse cells demo, its Grafana adapters, and the point aggregation demo. It excludes third-party comparison renderers and the separate latency heatmap.

The [audit results](#audit-results) cover changes to the adapters, scale controls, paint, and frame preparation. Point aggregation did not change.

## One frame for cells, rows, and time series

The [frame type](../../demos/lib/HeatmapFrame.types.ts) defines the producer contract. The [plugin](../../demos/lib/heatmapPlugin.md) accepts `setFrame({data: [null, [xs, ys, counts]], grid})`. Each axis can supply source strings in `grid.*.labels`. Only rank grids set `ordinal: true`. Each occupied cell supplies two anchors and one finite positive count. X increases between runs of equal anchors. Y increases strictly within each run. The renderer neither infers spacing nor repairs order.

`grid.x` and `grid.y` each give the first bin’s anchor (`start`), the number of bins, and an arithmetic `step` or geometric `factor`. `align` identifies the anchor: `-1` for the upper edge, `0` for the center, `1` for the lower edge. The grid sets the full extent even if no cell occupies the first or last bin.

Only the [adapters](../../demos/lib/heatmapFrameAdapters.js) interpret source field names. The cell adapter derives the extent before it omits nonpositive counts. A declared interval sets the width. Otherwise, the adapter samples spacing without validating every cell. A [repeated pair](../../test/integration/heatmap-frame-adapters.mjs) such as `[2, 4]` gives a width, not a log progression. The [aggregation demo](../../demos/heatmap-aggregation.js) produces the grid and sparse columns directly.

The [grid compiler](../../demos/lib/heatmapGrid.js) maps anchors to bins and derives display edges. Categories label centers. [Histogram labels](../../demos/lib/heatmapBuckets.js) identify edges: ordinal `le` uses upper-edge ranks and ordinal `ge` uses lower-edge ranks. Hover uses the source anchor, so it retains open ends and interval closure.

On a dataset cache miss or a raw `setFrame()` update, the demo uses `numericY = inferHeatmapGrid(source, true).y`. Grid inference reads coordinates and field metadata, not counts or series values. Even with a numeric request, irregular sparse bounds can give an ordinal Y grid. A dataset cache hit reuses the prepared numeric or centered-category grid without inference or adaptation. With only a prepared frame, the demo uses `frame.grid.y` and cannot change the coordinate representation.

For time series in separate frames, the caller aligns the timestamps and merges the series before the adapter call. The `timeseries-wide` frame has one shared time column. Each series has one field and one value column. The field names label centered Y categories in field order, even on a numeric request.

On a representation change, the demo rebuilds cells from the current raw source. A numeric request uses the returned `grid.y`, even if the adapter falls back to ordinal. A switch back to ordinal needs independent inference because the ordinal grid alone cannot tell the demo whether numeric Y is available.

## Grid geometry in the demos

| [Cells demo datasets](../../demos/heatmap-cells.html) | Geometry that the renderer uses |
| --- | --- |
| Synthetic, both snapshots, both parity frames | Arithmetic time and geometric Y. Both snapshots and parity-zero specify a straddling zero bucket. Snapshot 2 also has a negative run. |
| Classic, classic latency, classic memory, OTel classic, OTel NHCB | Ordinal intervals or a numeric grid. Their numeric Y factors are 2, 4, approximately 1.259, 10, and 10, respectively. The adapter keeps the open ends in the labels. |
| Caddy | Its finite bounds include `0.005, 0.01, 0.025, 0.05`. They have no common difference or ratio. The demo shows 12 equal-height rows with the source interval labels. A numeric request still returns an ordinal grid. |
| All three numeric XY frames | Arithmetic X and Y. For `xyBounds`, a step of 20 on each axis reproduces every supplied edge of every occupied cell exactly. |
| Categorical (untyped) | Method names label X centers. Status field names label Y centers. |
| Time series (`timeseries-wide`) | X uses time. Series field names label Y centers. |

All 16 menu datasets use three cell columns regardless of representation. No fixture requires a per-cell edge list in the renderer. Asinh projects the grid without changing the source bin widths. The aggregation demo uses arithmetic bins for all its point distributions.

A working-tree probe compared both compiled Y edges of every occupied synthetic, snapshot, and parity cell with its source bounds. The largest relative error was about `2.971e-14` (synthetic, seed 1, `xGapProbability: 0.02`). This is a fixture result, not a tolerance for arbitrary inputs.

## Zero bounds, ticks, and zoom

`nearZero` describes the nearest regular geometric edges in `[negativeEdge, positiveEdge]` order. A missing side is `null`. Uninterrupted runs and lone zero buckets omit it. `zeroBucket` describes the straddling source interval, not either regular edge. The [asymmetric fixture](../../test/integration/heatmap-frame-adapters.mjs) has `nearZero: [-2, 3]` even when the marker is `[-0.125, 0.25]`. Empty regular bins still count. Neither occupied anchors nor a single minimum magnitude determine both edges.

- **Ordinary leading zero:** On log display, a geometric bucket that starts at zero draws from `nearZero[1] / factor` to `nearZero[1]`. It is a full row, not a marker.
- **Straddling zero:** A `zeroBucket` has independent marker edges. On a one-sided geometric grid, the demo puts the linear or asinh range endpoint at zero. A small marker expands inward there, or around zero between negative and positive bins. Its neighbors limit its expansion. Negative regular bins rule out log display.
- **Log marker:** A leading marker reserves `[nearZero[1] / factor, nearZero[1]]` but occupies at most `zeroHeight` CSS pixels at the display floor. A lone marker reserves `[hi / logBase, hi]`, where `hi` is its source upper edge.
- **Tick spacing:** The [cells demo](../../demos/heatmap-cells.js) filters native `logExp` splits. If the native spacing is finer than a geometric bucket, only ticks on the bucket progression remain. Both the first positive regular edge and the factor determine that progression. At equal or wider spacing, whole powers of the display base also qualify. Without a progression, only whole powers qualify.
- **Tick floor:** For a leading marker, the filter rejects ticks below the upper edge of its reserved log interval, independent of its pixel height. Labels, ticks, and grid lines share this mask. The filter never adds or moves a tick.
- **Zoom:** Drag limits use the full auto display range, not the current zoom or source marker bounds. On geometric grids with linear display, `rangeY` uses the current plot height. Zoom above the reserved log interval hides the marker. The [demo tests](../../test/plugins/heatmap-cells-demo.mjs) check the floor through drag and reset.
- **Hover:** Hit testing uses projected edges. `cellAt(i)` returns `{x0, x1, y0, y1, count}`. The coordinate pairs are data-space bounds, not the two input anchors. For a zero marker they include the source Y bounds. For a histogram label the demo looks up the adapted Y anchor, not a reconstructed edge.

## Frame commits and redraws

Both demos mount with `null` data. At mount, the plugin does not prepare cells, call the palette getter, or publish a color domain. `setFrame()` compiles edges, prepares row IDs and X offsets, and collects any required count extrema. It then calls `plot.setData(frame.data)` once, synchronously. There is no plugin `setData` hook.

- **Axis layout:** A change to category labels, edge labels, or the active log mask can require layout even at unchanged bounds. The conditional `plot.redraw(false, true)` requests layout in the commit that `setData` already scheduled. The [frame update tests](../../test/plugins/heatmap-frame-updates.mjs) count one data update and one paint per call on the mounted plot.
- **Callbacks:** After data installation and before paint, the plugin updates the color scale and calls `onPrepare` if supplied. Callbacks can read the new cells. A redraw reuses the prepared rows, offsets, and count domain.
- **Stationary cursor:** Each draw checks the hit and outline. A changed hit or outline under an active cursor triggers `setCursor(u.cursor, false, false)`. This updates the cursor without a `setCursor` hook, sync message, or heatmap paint. A [palette change alone](../../test/plugins/heatmap-plugin.mjs) skips that update.

## Labels and display metadata

Ordinal ticks show source strings directly. Numeric histogram ticks use numeric formatting, including units. Only a tick at the full grid edge of an open interval takes the `-Inf` or `+Inf` label. When a linear range ends at that edge, the default splits include the endpoint. If a neighboring numeric tick is too close, the default splits omit it. Log and asinh keep their native splits.

Hover uses `align` and the source labels for interval closure and spelling. A sparse cell grid can have unlisted bins. A dense row histogram has one bin per field after X.

The Grafana adapters always set `grid.x.time` to identify a time axis. A hand-built frame can omit this flag. The demo sets the top-level uPlot option `ms: 1` and passes Unix milliseconds directly to its custom `tzDate`.

The demo checks `y = numericY ?? currentY`. Numeric Y requires `!y.ordinal`. Log Y requires [`canLog(y)`](../../demos/lib/heatmapPlugin.md#log-display-eligibility), not a flag on the frame. `yUnit` and `valueUnit` still belong to the frame: one describes coordinates and the other describes counts.

## Audit results

### Bucket geometry and the frame contract

Only dense histograms with `le` or `ge` bucket labels use `schema.meta.type: 'heatmap-rows'`. The automatic adapter requires this type for histogram rows. The fields after the shared X column list every bucket in sequence, even empty buckets. No Y field interval sets a width or adds an unlisted bin.

Categorical frames omit `schema.meta.type`. Their fields after X name centered Y categories, not bucket bounds.

On a numeric request, the row adapter checks every boundary for regular spacing. Two distinct finite edges give an arithmetic step. Regular bounds give numeric bins. Irregular bounds or fewer than two finite edges give ordinal ranks with `step: 1`.

For arithmetic histogram rows, a positive first upper edge permits log Y even if the first lower edge needs clipping. The source anchor and label stay unchanged. The [sparse cell adapter](../../demos/lib/heatmapFrameAdapters.js) still uses field intervals and sampled spacing.

### Indexed X writes on long runs (earlier adapter)

The earlier adapter converted milliseconds to seconds once per long X run on all-positive input. Indexed writes replaced one `Array.fill` call per run in the new X column. Neither version in this comparison reused the timestamp column.

The current [`positiveCells`](../../demos/lib/heatmapFrameAdapters.js) reuses that column on a time axis with all-positive counts. Ordinal X can still need indexed writes for ranks. The timings below do not measure either current path.

The benchmarks timed full `adaptHeatmapFrame(source, true)` calls on the raw millisecond input, not isolated writes. The synthetic source contained 246,053 cells in 2,516 occupied X runs.

| Fresh Node process (batch means) | Per-run fill median / p95 | Indexed writes median / p95 |
| --- | ---: | ---: |
| A | 1.82 / 3.86 ms | 1.44 / 3.10 ms |
| B, opposite initial arm order | 2.31 / 3.98 ms | 2.00 / 4.21 ms |

The Node medians fell by 13–21%. The p95 did not consistently improve.

| Headless Chrome 158.0.8127.88 (individual calls) | Median | p95 |
| --- | ---: | ---: |
| Per-run fill | 1.420 ms | 3.155 ms |
| Indexed writes | 1.395 ms | 3.005 ms |

Across two Chrome sessions, each arm ran 1,536 individually timed calls. The grids and all three cell columns matched. Each version had the lower median in one session. The indexed loop did not give a consistent browser speedup.

### Scale changes and grid-only inference

On a switch between ordinal and numeric coordinates, the [demo](../../demos/heatmap-cells.js) checks the available scales and adapts the raw source once. The new cells reflect edits to the source. Numeric scale changes and the same-frame button reuse the cells. The synthetic dataset has no ordinal switch.

On a rank fallback, [`inferHeatmapGrid`](../../demos/lib/heatmapFrameAdapters.js) still collects distinct edges and preserves their order and open labels. It skips the rank assignments and lookup function that only cell emission needs. Skipping the assignments in the Node probe reduced the OTel NHCB median from 5.30 to 5.15 µs. A one-column control with 4,096 bins and open ends fell from 609 to 490 µs.

### Row paint heights and occupied bounds

With a positive gap, paint subtracts the vertical inset once per row in the existing height buffer. On the [zoom fixture](heatmap-hot-path-audit.md#draw-operation-counts), 11,339 rectangles use at most 169 row heights. Rectangle and projection counts do not change. Raw projected edges determine visibility and hover hits. A clipped row can still receive a hit when its inset leaves nothing to paint. No browser timing isolates this change.

Only a linear numeric histogram installs the demo’s `onPrepare` callback: its upper range uses the highest occupied row. Other views skip two endpoint row reads per X run (5,032 reads on the synthetic fixture). The mock preparation probe measured 9.26 ms with the callback and 9.21 ms without it. The plugin exposes `heatmap.asinhThreshold` from the compiled grid before `plot.setData()`, independent of the callback. The demo resets its hover index before each frame commit, including same-frame updates.

### Point aggregation (unchanged)

[`aggregateHeatmap`](../../demos/lib/heatmapAggregation.js) counts a bin on its first increment. The candidate used only `dense[id]++` per point, then counted nonzero bins in a separate dense pass before emission. Both arms used the same cached sample bounds and produced identical grids and columns.

| Cluster points / grid | Current median | Count after binning |
| --- | ---: | ---: |
| 100,000 / 128 × 128 (demo default size) | 648 µs | 596 µs |
| 250,000 / 32 × 32 | 1,419 µs | 1,252 µs |
| 5,000 / 128 × 128 | 87 µs | 104 µs |
| 8 / 257 × 33 (sparse control) | 17 µs | 25 µs |

The extra pass visits every bin, including empty bins. These four cases do not establish a crossover threshold. The implementation still counts a bin on its first increment.

## Evidence

At the time of this audit, all 392 tests below passed in one worker. The [demo inference benchmark](../../scripts/bench-heatmap-demo-grid-inference.mjs) found identical grids for grid-only inference and full numeric adaptation on all 16 menu fixtures. The grid-only median was 189 µs for the synthetic dataset and under 11 µs for each other fixture on Node 26.13.1.

The earlier paired Node probes used Node 26.13.1 on an AMD Ryzen 7 PRO 5850U. Each pair used the same input, warm-up, and 61 alternating timed batches. The Node quantiles describe per-call batch means, not individual calls. Adapter trials used four calls per batch, seed 1, and `xGapProbability: 0.02`. Aggregation used cluster seed 73. The timings exclude fixture generation, output comparisons, layout, and paint.

To repeat the regression tests from the repository root:

```sh
node scripts/test.mjs --workers=1 --no-coverage \
  test/integration/heatmap-frame-adapters.mjs test/integration/heatmap-frame.mjs \
  test/integration/heatmap-aggregation.mjs test/integration/heatmap-cells-data.mjs \
  test/plugins/heatmap-color-lut.mjs test/plugins/heatmap-frame-updates.mjs \
  test/plugins/heatmap-plugin.mjs test/plugins/heatmap-cells-demo.mjs
```
