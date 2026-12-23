# Heatmap frames

The [heatmap plugin](heatmapPlugin.js) takes the grid from `heatmap.config()`. The plot takes the cell data. [`adaptHeatmapFrame()`](heatmapFrameAdapters.js) converts Grafana data to a sparse frame. The [aggregation demo](../heatmap-aggregation.js) produces the same format directly.

Create one plugin per mode-2 plot. Before you construct the plot, stage the grid for the initial frame. Pass `frame.data` to the plot constructor:

```js
import { adaptHeatmapFrame } from './lib/heatmapFrameAdapters.js';
import { heatmapPlugin } from './lib/heatmapPlugin.js';

const frame = adaptHeatmapFrame(source, true);
const heatmap = heatmapPlugin({ colors: ['steelblue', 'gold'] });
heatmap.config({grid: frame.grid});
const plot = new uPlot({
  mode: 2, ms: 1, width: 600, height: 320, scales: { x: { time: frame.grid.x.time } },
  cursor: { x: false, y: false, points: { fill: 'transparent', stroke: 'white', width: 1 } },
  legend: { show: false }, series: [{}, {}], plugins: [heatmap],
}, frame.data, host);
```

For a time axis in Unix milliseconds, the plot uses `ms: 1`. This option belongs to the plot, not the frame or plugin. With this option, a custom `tzDate` receives Unix milliseconds. For UTC, the cells demo uses `tzDate: ms => uPlot.tzDate(ms, 'Etc/UTC')` without a unit conversion.

You can also construct the plot with `null` data. `heatmap.config({grid})` stages only the grid. It does not change the plot data or draw cells. The next plot data update applies the staged config.

To replace a frame on an existing plot:

```js
heatmap.config({grid: frame.grid});
plot.setData(frame.data);
```

Without a new config, the plugin compares the heatmap facet tuple (`frame.data[1]`) by reference. If the tuple is the same object, the plugin reuses the prepared heatmap. A new tuple triggers preparation, even with the original columns. A new `config()` call forces preparation at the next data update, even with the original tuple.

For a label-only change, stage the updated grid before you call `plot.setData(frame.data)`. If you use `plot.batch()`, keep hook deferral off.

The `setData` hook prepares the frame before scale calculation. If labels or log ticks change, the hook calls [`plot.redraw(false, true)`](../../docs/README.md#hooks-and-option-callbacks) to refresh the axes in the same commit. Count-only updates do not request axis layout.

`heatmap.scanY()` returns the outer Y edges of the prepared grid. The plugin uses this function as the default `scales.y.scan`. A custom scan can call `heatmap.scanY()` to adjust the bounds.

## Painting and hover

The plugin paints cells from `series[1].points.paths`. Custom builds need `FEAT_POINTS`. With focus disabled, native points in `series[2]` paint over the cells. The plot takes both series in one call: `plot.setData([null, frame.data[1], [xs, ys]])`. The [mode-2 example](../../docs/data-modes.md#facets-and-ordering) shows both facet tuples.

The plugin uses `series[1].dataIdx` to find the cell and `series[1].points.bbox` to outline it. It leaves `cursor.dataIdx`, `cursor.points.bbox`, and other series unchanged. If a point overlaps a cell, both series can report a hit in `u.cursor.idxs`.

With hover enabled, `heatmapPlugin({tooltip: true})` prepends a transposed tooltip to `opts.tooltips` for series 1 only. You can pass a [tooltip configuration](../../docs/tooltip.md) instead of `true`. The plugin sets `tooltip.series`. By default, the plugin adds no tooltip.

In the [cells demo](../heatmap-cells.js), the heatmap plugin runs first. The [scatter plugin](scatterPlugin.md) then prepends its tooltip, so an exemplar takes priority over a cell. The demo supplies `series.values` for each series.

By default, the plugin enables hover. With `heatmapPlugin({hover: false})`, the plugin omits the hit test, the outline, and the `onHover` callback. `heatmap.cellAt(i)` still returns the source bounds and count. Without cell gaps, the plugin can reuse the image buffer for the winning indices.

A heatmap repaint does not request a cursor update or call `onHover`. If a repaint changes the cell under a stationary pointer, the next cursor update uses the new cell geometry.

The raster stores a source index for each group of pixels with the same coverage. If several cells cover a pixel, the highest raw count wins. Equal counts keep the first source index. The pixel color, hover count, and source bounds refer to that winner. Empty pixels stay transparent.

With an active cell gap, the occupied fraction of each pixel scales the winner’s opacity. Fractional gaps can therefore show even between pixel-aligned cells. A fully transparent gutter still permits geometric hover. The raster does not blend neighboring cell colors. If the smallest visible bin would retain less than 90% of its area, the plugin suppresses the gap.

Both dimensions can change on any draw. Resizing or zooming rebuilds the pixel mapping. A redraw reads the current counts for painting but reuses the cached color domain. The raster does not allocate a dense array the size of the source grid. Its memory use depends on the visible plot in device pixels.

If the palette uses `currentColor`, a redraw picks up changes to the canvas `color`. You can keep the same palette array.

[Try the heatmap demo](../heatmap-cells.html) or see the [two-axis resize measurements and bundle sizes](../../docs/investigations/heatmap-raster-strips.md).

## Renderer contract

[HeatmapFrame.types.ts](HeatmapFrame.types.ts) defines the complete frame shape and documents the adapter guarantees.

`frame.data` is `[null, [xs, ys, counts]]`: three equal-length numeric columns, one entry per occupied cell. Each pair `xs[i], ys[i]` gives the finite anchors of one bin on the declared grid. X increases between runs of equal X anchors. Y increases strictly within each run. Counts must be finite and positive. Fractions are valid.

If you edit counts in place, pass a new facet tuple to refresh the automatic color limits: `plot.setData([null, [xs, ys, counts]])`. To reuse the tuple, call `heatmap.config({grid})` before `plot.setData(frame.data)`.

`frame.grid.x` and `frame.grid.y` each describe one axis:

| Property | Meaning |
| --- | --- |
| `start` | Source anchor of the first bin, empty or occupied. |
| `bins` | Number of source bins, including empty bins. Display spacers do not count. |
| `align` | `-1`: upper edge. `0`: center. `1`: lower edge. Geometric centers lie halfway between edges in log space. |
| `step` or `factor` | Positive width for an arithmetic grid, or a ratio greater than one for a geometric grid. |
| `nearZero` | Signed edges of the regular geometric bins nearest zero: `[negativeEdge, positiveEdge]`. A `null` entry means that side has no regular bins. An uninterrupted run or a lone zero bucket omits this pair. |
| `zeroBucket` | Source bounds `[lo, hi]` of the bucket that straddles zero. |
| `ordinal` | `true` for integer ranks on a unit grid. Omit it for numeric coordinates, even when the numeric step is one. |
| `time` | The adapters set `grid.x.time` to `true` for Unix timestamps in milliseconds. On a time axis, `start` is a timestamp and `step` is a duration in milliseconds. Numeric and ordinal X axes use `time: false`. |

| `labels` | Source strings in order. Centered categories have one label per rank. Histograms have one label per source edge, including any open ends. |

For example, `{start: 10, bins: 4, align: -1, step: 10}` has anchors `10, 20, 30, 40`. If only the second bin contains data, the outer edges are still `0` and `40`.

The renderer derives display edges from the grid. Empty bins do not compete for a pixel. `onHover(u, i)` reports an index into the adapted columns, or `null` for no hit.

`heatmap.cellAt(i)` returns `{x0, x1, y0, y1, count}`. The pairs give the lower and upper bounds on each axis in data coordinates. On a time axis, `x0` and `x1` are Unix timestamps in milliseconds. For a miss, `cellAt(null)` returns `null`.

Each plugin instance reuses one result object. The next successful `cellAt()` call overwrites all five fields. If you need a snapshot, copy the result with `{...cell}` before the next call.

For hover text, [`bucketLabel(frame.grid.y, u.data[1][1][i])`](heatmapBuckets.js) uses the source anchor. It returns a category, a source interval, or `undefined` for an unlabeled axis. Log clipping does not change the interval.

The [data-pass audit](../../docs/investigations/heatmap-data-passes.md) lists the cell scans, borrowed columns, and allocations for adapters and the renderer.

### Log display eligibility

```js
import { canLog } from './lib/heatmapGrid.js';
```

`canLog(axis)` checks only the supplied axis in O(1) time. It never looks for a numeric alternative to an ordinal axis. The demo ignores the former `grid.y.canLog` override on hand-built frames.

The first matching row determines the result:

| Axis | `canLog(axis)` returns `true` when |
| --- | --- |
| No bins or ordinal coordinates | Never. |
| `zeroBucket` or `nearZero` | No regular bins lie on the negative side (`axis.nearZero?.[0] == null`). |
| Geometric | `axis.start > 0`. |
| Arithmetic with labels | The first upper edge is positive. Log display can clip the first lower edge without changing the source anchor or label. |
| Arithmetic without labels | The first lower edge is positive. |

## Automatic adapter

In [`heatmapFrameAdapters.js`](heatmapFrameAdapters.js), both `adaptHeatmapFrame(source)` and `adaptHeatmapFrame(source, false)` return the ordinary representation. For an ordinal histogram, the Y coordinates are ranks. `adaptHeatmapFrame(source, true)` requests numeric coordinates. If the histogram does not support numeric coordinates, it stays ordinal. An already numeric grid stays numeric.

Each call returns one frame. The adapter does not keep an alternate representation. To change representation, call the adapter again on the original source. The [cells demo](../heatmap-cells.js) does this for a representation change, not for paint.

**Sparse cells (`heatmap-cells`).** The adapter finds `count` and both axes by field name. X accepts `x`, `xMin`, `xMax`, or the `xMin` and `xMax` pair. Y follows the same rule. Regular pairs use the lower edge as the anchor.

Time and untyped X fields supply Unix timestamps in milliseconds. The adapter keeps those timestamps on a time axis. Numeric X and Y keep their source units.

A positive finite `config.interval` sets the width in source units and bypasses spacing inference. The adapter accepts it on the anchor field or either paired edge. Otherwise, the adapter samples pairs or distinct anchors for a common step or factor.

Without an interval, a single distinct unpaired anchor becomes one category. A single pair gives a width, not a bucket factor. Irregular unpaired anchors become categories. On an ordinal X fallback, the adapter emits ranks instead of timestamps or numeric anchors. Input cells must follow ascending X order and strictly ascending Y order within each X. The adapter neither checks nor repairs cell order.

The adapter determines both axes before it omits null and nonpositive counts. Empty end bins retain their extent. An all-empty grid needs no placeholder cells. If all counts are positive, the adapter reuses each unchanged column. On a time axis with these counts, it neither converts timestamps nor allocates another X column.

**Dense histogram rows (`heatmap-rows`).** Only histograms with `le` or `ge` bucket labels qualify for this type. The automatic adapter requires `schema.meta.type: 'heatmap-rows'` to select the histogram row adapter. Bucket labels alone do not select it.

The first field supplies X for all buckets. On a time axis, each timestamp gives the upper edge in Unix milliseconds. Other X columns use category centers in source order, even for numeric category codes. Each subsequent field supplies one bucket, with one value per X.

The fields list every bucket in ascending order, even buckets with no positive counts. Either all bucket fields use `labels.le` for upper bounds or all use `labels.ge` for lower bounds. Consecutive fields describe adjacent buckets. The row format has no Y field `config.interval`. A time X field can still specify its interval.

By default, histogram rows use ordinal ranks. On a numeric request, the adapter uses every boundary to decide whether the spacing is arithmetic or geometric. Exactly two distinct finite boundaries give an arithmetic step rather than a factor. Regular bounds give one numeric bin per field. Irregular bounds or fewer than two finite boundaries keep the ordinal grid.


For example, `le` fields `1`, `3`, and `+Inf` give a step of `2`. The first bin extends from `-1` to `1` on a linear scale. A log scale clips its lower display edge to a positive value. The upper anchor stays `1`, and hover still shows `(-Inf, 1]`.

**Categorical frames.** A categorical frame omits `schema.meta.type`. Its first field supplies the shared X column. The remaining fields have no bucket bounds. Their names label centered Y categories in field order, even on a numeric request.

**Time series (`timeseries-wide`).** If the series come from separate frames, align their timestamps first. Then merge the series into one `timeseries-wide` frame before you call the adapter.

The first column holds the shared timestamps. Each series has one field in `schema.fields` and one corresponding value column in `data.values`. Each field name labels one centered Y category in field order, even with `preferNumericY` set to `true`. The adapter retains positive sample values without resampling.

**Bucket labels.** Ascending `le` rows use `(lo, hi]` with a `-Inf` lower end. Ascending `ge` rows use `[lo, hi)` with a `+Inf` upper end. Irregular paired Y edges use `(lo, hi]`. A null edge marks an open end. In either representation, `grid.y.labels` contains the source strings.

The plugin sets axis defaults in `opts`, before uPlot normalizes the options. Explicit `axis.splits` and `axis.values` take precedence independently. The plugin leaves time axes unchanged.

Ordinal ticks show the original strings at integer ranks. Numeric ticks use `opts.fmtNum` or, by default, `uPlot.fmtNum` with the precision of the visible ticks. The plugin option `formatY(value)` overrides this formatter for numeric Y ticks.

At a finite grid edge that represents an open end, the label stays `-Inf` or `+Inf` even with `formatY`. Zoom does not move that label to another tick.

If a linear display ends at an open grid edge, the default splits include a tick at that edge. The endpoint replaces the nearest numeric tick only if the two ticks are closer than the axis’s minimum spacing. Log and asinh displays keep their native split positions.

For example, `ge` labels `['0.0', '3.00', '12', '48', '+Inf']` give the last source interval `[48, +Inf)`. The numeric grid extends each open end by one step or factor. Here, the last bin ends at `192`. A selected tick at `192` reads `+Inf`. An interior tick at `3` uses numeric formatting, not `3.00`. Hover uses the source labels directly.

**Grid without cells.** `inferHeatmapGrid(source, preferNumericY = false)` takes the same single frame and optional boolean as `adaptHeatmapFrame`. It returns the same `{x, y}` grid. It reads coordinates and field metadata, but no counts or series values. It does not emit cells.

- **Cells:** Inference samples spacing rather than checking every pair. Short X runs can require a full scan of Y anchors. Rank fallback can require all distinct edges.
- **Dense histograms, categorical frames, and time series:** Inference reads the shared X column and the remaining fields. Dense histogram inference uses every bucket boundary, not a sample. A categorical X axis needs every X label.

**Y scales in the cells demo.** Each dataset selection resets the Y scale from the default grid. Ordinal grids start on Ordinal. Numeric grids with arithmetic spacing start on Linear. Geometric grids that cannot use log start on Asinh. Other geometric grids start on Log₂ if `factorInfo(y.factor)` identifies base 2, or Log₁₀ otherwise.

For a raw histogram, `inferHeatmapGrid(source, true).y` determines which numeric scales the selector offers. A dense histogram can start on Ordinal and still offer numeric scales. Categorical frames and wide time series have no numeric Y coordinates. A switch between ordinal and numeric coordinates adapts the source once. A switch between numeric scales reuses the cells.

The demo checks `y = numericY ?? currentY`, where `currentY` is the active frame’s `grid.y`. With only a prepared frame, the demo uses `currentY` and cannot change the coordinate representation. Numeric Y requires `!y.ordinal`. Log Y requires [`canLog(y)`](#log-display-eligibility).

`grid.y.unit` describes the source Y coordinates. `valueUnit` describes cell values.

## Zero and log ticks

`heatmap.asinhThreshold` returns the smallest nonzero absolute edge of a regular Y bin. If no such edge exists, it returns `1`. The plugin updates this read-only value during preparation for every display scale. It needs neither `onPrepare` nor a scan of the occupied rows.

A lower-anchored geometric bucket that starts at zero is an ordinary bucket. Its grid has `nearZero: [null, positiveEdge]`. Log display clips its lower edge to `positiveEdge / factor`. Its source anchor stays zero.

A `zeroBucket: [lo, hi]` straddles zero. Its edges need not touch the nearest regular bins. For example, with `zeroBucket: [-0.125, 0.25]` and `nearZero: [-2, 3]`, the negative bins end at `-2` and the positive bins start at `3`. Regular negative bins rule out log display. On linear and asinh scales, `zeroHeight` expands a small marker around zero or inward from a one-sided zero endpoint. On log scales, the marker starts one geometric step below the first positive bin and occupies at most `zeroHeight` pixels. A lone zero bucket uses its upper edge and the display base instead. A height of zero hides the log marker. Hover retains the source bounds and count.

The [heatmap demo](../heatmap-cells.js) uses `logExp: true`. uPlot chooses the exponent increment from the available space. `heatmap.filterLogSplits` hides native ticks but never moves or adds them.

The filter uses bucket edges only when `factorInfo(y.factor)` identifies the same base as the log scale. For example, decade buckets on Log₂ keep native Log₂ ticks, even between bucket edges. Linear scales also keep native ticks between edges.

For matching bases, a tick increment smaller than a bucket keeps only ticks on bucket edges. At equal or wider spacing, whole powers of the display base also qualify. On either log base, the filter hides ticks below the top of a leading zero marker. Labels, ticks, and grid lines share the same result.

## Display options

- `cellGap` and `zeroHeight` accept finite, nonnegative sizes in CSS pixels, or functions of the plot that return those sizes.
- `colors` accepts a nonempty array of CSS colors. `colorScale` accepts `linear` (default), `sqrt`, `cbrt`, or `log`. Both accept functions of the plot. For a palette change, return a new array.
- `colorDomain: [min, max]` defaults to `[null, null]`. Each `null` requests an automatic limit. Fixed limits must be finite and ordered. With two fixed limits, the plugin skips the count scan.
- For automatic limits, the `setData` hook scans the counts during preparation. It skips this scan for a static one-color palette without `onColorScale`. A `colors` function can return multiple colors, so it needs the scan even for an initial palette of one color.
- A nonconstant log scale with multiple colors requires a positive minimum. See the [lookup limits](../../docs/investigations/heatmap-color-luts.md#definitions-and-existing-exact-modes).
- `onColorScale({min, max, scale, stops})` supplies legend stops. Equal endpoints or one color give a solid legend.
- The plugin supplies the cell marker bounds. The panel controls crosshair visibility and marker appearance. The example above hides both crosshairs and uses a white outline with a transparent fill.


## Synthetic exemplar frames

The [exemplar generators](heatmapExemplarData.js) take an adapted heatmap frame. Each returns one Grafana annotation frame, not a uPlot scatter tuple.

```js
const classic = generateClassicExemplarFrame(ordinalHeatmap, {seed: 7, count: 160});
const native = generateNativeExemplarFrame(numericHeatmap, {seed: 7, count: 160});
```

Both generators require a regular time axis in Unix milliseconds. The classic generator needs an ordinal `le` or `ge` histogram. It copies the exact upper label for `le` or the exact lower label for `ge`. It samples a finite raw `Value` in `(lower, upper]` for `le` or `[lower, upper)` for `ge`.

The native generator needs a numeric Y grid. It samples the numeric bucket directly, including signed and zero buckets. Values use source coordinates, not clipped display coordinates.

The defaults are `seed: 1`, `count: 40`, and `recentFraction: 0.25`. This fraction selects the last quarter of the declared time range. Set it to `1` for the full range. The generators select occupied cells in proportion to their counts and distribute timestamps within those cells. Hot bands receive more events than sparse tails. Empty windows produce an empty frame with the same schema. Change the unsigned 32-bit seed to generate another sample.

In the [heatmap demo](../heatmap-cells.html), **Generate exemplars** is off by default. On compatible datasets, it adds magenta squares from a fixed seed. On an ordinal axis, the native point builder centers each square in its bucket. On a numeric axis, it centers each square at the raw `Value`.

Each plot keeps the heatmap in series 1 and the exemplars in series 2. Without exemplars, the demo passes `null` for series 2. uPlot supplies empty X and Y columns for that series.

**Heatmap hover** controls only the cell outline and tooltip. It is on by default. Exemplars always have an outline and a tooltip on hover. If the cursor hits both a cell and an exemplar, `cursor.idxs` retains both hits. The shared marker outlines the exemplar, and the exemplar tooltip takes precedence.

With **Heatmap hover** on, **Generate exemplars** changes only the exemplar data. With **Heatmap hover** off, the demo recreates the plot to add or remove the exemplar tooltip and hit test. Both controls preserve zoom. With both controls off, the demo skips hover and tooltip setup. Drag and double-click still work.

The scatter plugin supplies the bounds of the painted exemplar through `series[2].points.bbox`. After a redraw, the next cursor update uses the new bounds.

To write fixtures from the repository root:

```sh
node scripts/generate-heatmap-exemplars.mjs classic demos/data/heatmap-caddy.json --seed 7 > exemplars-classic.json
node scripts/generate-heatmap-exemplars.mjs classic demos/data/heatmap-classic-log.json --seed 7 > exemplars-ge.json
node scripts/generate-heatmap-exemplars.mjs native demos/data/heatmap-parity.json --count 160 > exemplars-native.json
```

## Demo fixtures

- [Snapshot 1](../data/heatmap-snapshot1.json) and [Snapshot 2](../data/heatmap-snapshot2.json) come from [this Grafana pull request](https://github.com/grafana/grafana/pull/127647#issuecomment-4855406920). Both list cells in order of `xMax` (Unix milliseconds), then `yMin`.
- The numeric XY fixtures come from [three Grafana examples](https://github.com/grafana/grafana/issues/126213#issuecomment-4808887049): [dense](../data/heatmap-xy-dense.json), [sparse](../data/heatmap-xy-sparse.json), and [explicit bounds](../data/heatmap-xy-bounds.json). Zeros replace null counts.
- [Classic latency](../data/heatmap-classic-log.json) keeps one column per consecutive run of identical counts from `classic-heatmap-log.json`. Its 399 one-minute columns extend the final half-minute changes to full minutes.
- [Task memory](../data/heatmap-classic-memory.json) keeps four `ge` bounds from `another.json`. Each minute uses its identical five-second samples. Only the partial first and last minutes extend beyond the source range.
- [Caddy](../data/heatmap-caddy.json) uses five-minute rates from the [public Prometheus server](https://prometheus.demo.prometheus.io/) at 15-second intervals. The fixture subtracts adjacent cumulative rates. Each cell gives requests per second for one duration interval. The frame metadata includes the exact query URL. Its irregular bounds stay ordinal.
- [OTel classic](../data/heatmap-otel-classic.json) and [OTel NHCB](../data/heatmap-otel-nhcb.json) give the same intervals as rows and cells. Their numeric grids extend the open ends to `0.1` and `1000000`. Hover keeps the open labels.
