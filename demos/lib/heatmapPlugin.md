# Update a heatmap with `setFrame(frame)`

Create one plugin instance per mode-2 plot. `fields` lists the distinct column names in `frame.data[1]`, in source order. The names stay fixed for that instance. The initial plot data can be `null`. Call `setFrame(frame)` only while the plot is mounted.

```js
import { heatmapPlugin } from './lib/heatmapPlugin.js';

const fields = ['xMax', 'yMin', 'yMax', 'count'];
const colors = ['steelblue', 'gold'];
const heatmap = heatmapPlugin({ fields, colors });
const u = new uPlot({
  mode: 2, width: 600, height: 320,
  legend: { show: false }, series: [{}, {}], plugins: [heatmap],
}, null, host);

const frame = {
  data: [null, [[12, 16], [0, 1], [1, 2], [3, 8]]],
  grid: { x: { step: 2, extent: [10, 18] }, y: { extent: [0, 4] } },
};
heatmap.setFrame(frame);
```

With `fields`, use `setFrame` for every update, even if the column arrays stay the same. The constructor accepts initial columns with inferred geometry. To supply grid metadata, use `setFrame`. It calls `u.setData(frame.data)` once, synchronously. No separate redraw is necessary. Without `fields`, update the legacy plot directly with `u.setData(data)`.

`u.data` keeps the original columns in field order. `onHover(u, i)` receives the source index, or `null` for no hit.

The plugin and adapters trust the producer to meet the contracts below. Validate untrusted input before passing it to either one. Malformed input has no guaranteed result: the plugin need not throw or keep the previous frame on screen.

## Grafana frame adapters

`heatmapRows()` and `heatmapCells()` take raw Grafana columns as ordinary JSON arrays of equal length. Time columns use one time grid. A timestamp can skip empty intervals. If the producer supplies `config.interval`, the adapters use that positive interval in milliseconds. Otherwise, they need at least two distinct timestamps and use the smallest observed gap between them. A gap can hide empty intervals, so producers that know the interval must supply it.

- **Rows:** X can contain increasing timestamps or category names. The Y fields define the row order, including empty rows. For numeric bounds, use `le` throughout for upper edges or `ge` throughout for lower edges. Both use increasing numeric order. By default, `le` adds `-Inf` before the first label, and `ge` adds `+Inf` after the last. Without bound labels, the adapter uses field names as centered categories.
- **Time cells:** Cells with the same timestamp form one run. Timestamps increase between runs. Within a run, Y buckets increase strictly, without duplicates or overlap. A run can omit buckets. Unranked sparse cells contain only finite, positive counts.
- **Numeric XY cells:** For a numeric X field, `heatmapCells()` uses uniform linear buckets and keeps both axes in their original units. A dense frame uses zero counts for empty cells. The adapter measures the full grid before it omits those cells. For a single X anchor, `config.interval` specifies the width in X units. Without it, the adapter uses the smallest observed X gap. An explicit `xMin`/`xMax` pair gives the width directly. The [demo fixture](../data/heatmap-numeric-xy.json) contains the three [Grafana examples](https://github.com/grafana/grafana/issues/126213#issuecomment-4808887049), with zeros in place of null counts.
- **Time series:** `heatmapTimeSeries(frame)` accepts a `timeseries-wide` frame with one time field followed by numeric fields. `heatmapTimeSeries(...frames)` also accepts `timeseries-multi` frames with identical timestamp columns. Each series name labels a centered row. Each positive sample supplies the cell color. Null and nonpositive samples leave gaps. The adapter does not resample the series or count observations.
- **Ordinal cells:** Each bucket spans adjacent edges from a common set. Bounds represent `(lo, hi]`, with `null` for an open end. This requires `yLayout` 0, or 3 with an open lower end, if the frame includes `yLayout`. The adapter collects distinct edges across all timestamps, even from empty cells, before it assigns row indices.

The [classic latency fixture](../data/heatmap-classic-log.json) uses ten ordinal rows. Each `ge` label marks the lower edge of a row. The fixture keeps one column per consecutive run of identical counts from `classic-heatmap-log.json`, in chronological order. It uses a one-minute grid for all 399 columns, so the final half-minute changes span a full minute each.

The [Caddy fixture](../data/heatmap-caddy.json) contains HTTP request duration buckets from the [public Prometheus server](https://prometheus.demo.prometheus.io/). The query evaluates a five-minute rate every 15 seconds, matching the Caddy scrape interval. At each timestamp, the fixture subtracts adjacent cumulative rates in ascending `le` order. Each cell gives requests per second for one duration interval, not a cumulative rate or a request count. The frame metadata includes the query URL with the exact capture window.

The [task memory fixture](../data/heatmap-classic-memory.json) keeps the four `ge` bounds from `another.json`. Each minute uses the counts from its identical five-second samples. Consecutive minutes with identical counts remain separate. Only the partial first and last minutes extend beyond the source time range.

For time-based `le` or `ge` rows, `heatmapRows(frame, {y: {drawBounds: [min, max]}})` uses numeric Y coordinates instead of row indices. Supply two finite drawing limits. The adapter takes each interior edge from its field label. The `yBucketLabels` map gives the original interval for each numeric lower edge.

The demo extends open ends by one geometric step for the classic and OTel NHCB datasets. Both OTel fixtures use `0.1` and `1000000` as drawing limits. Hover shows the original open intervals. Linear and asinh keep latency’s lower edge at zero. Log clips it to `0.25`. Hover still shows `[0.000000, 1.000000)` and the full count.

For classic and OTel NHCB buckets, the linear Y axis ends at the upper edge of the highest occupied bucket in the loaded frame. If all buckets are empty, the axis uses the full drawing range. The ordinal, log, and asinh views keep all bucket edges.

In raw row and ordinal-cell frames, only positive counts produce cells. Zero and `null` counts leave gaps. Neither the adapters nor `setFrame()` sort cells or check each cell for order and alignment.

Row and ordinal-cell adapters return `time` for the X scale, not a `scales` object. After `setFrame()`, the plot's scale scanners return the outer bucket bounds. A raw `grid.x.extent` can describe anchors rather than outer bounds.

## Fields and grid metadata

Each axis takes a center (`x` or `y`), a lower edge (`xMin` or `yMin`), an upper edge (`xMax` or `yMax`), or both edges. The axes can use different forms. For example, `['count', 'yMax', 'xMin']` supplies counts, upper Y edges, and lower X edges in that order. `count` is mandatory. Supply `frame.data` as `[null, columns]`. All columns must have the same length. Cells in one X run have exactly equal X anchors. X increases between runs, and Y increases strictly within each run. Each grid location has at most one cell. Missing rows and empty columns are valid. Every coordinate and count must be a finite JavaScript number. Counts must be positive. Both ordinary arrays of numbers and number-valued typed arrays are valid. To represent a gap, omit the cell instead of supplying `null`, `undefined`, `NaN`, or an array hole.

With `fields`, supply grid geometry on the frame, not in the plugin options. Unless the frame supplies `grid.y.edges`, both axes use uniform, positive steps with finite reciprocals and distinct, finite outer edges. Extents must align to the grid and contain the occupied cells. The full grid, including empty bins, must fit within `2**24` cells.

`grid.x` and `grid.y` describe **this frame only**. Omitted metadata never carries over from the previous frame. Without an extent, categories, or explicit edges, the plugin uses the occupied range. It reads the X endpoints and the first and last Y bucket in each X run. An empty axis without an extent returns `[null, null]`. For uniform buckets, the scale ranges use outer cell edges:

| Fields on one axis | Cell width | Meaning of `extent` |
| --- | --- | --- |
| One anchor (center, lower edge, or upper edge) | Explicit `step`, or the smallest positive gap between distinct anchors | First and last **anchors**, inclusive. The scan extends each endpoint to its outer cell edge. |
| Both edges (`Min` and `Max`) | Width from the edge pair. All widths must match. Do not supply `step`. | Outer **edges**. The scan does not add a cell. |

In the example, the first possible `xMax` is `10`, so the X scan returns `[8, 18]`. The Y scan returns `[0, 4]`. The plot’s range policy can expand these bounds.

On a numeric axis, a single distinct anchor needs an explicit `step`, even with an extent. Without a Y step, the plugin must combine anchors from different X runs to find the smallest observed gap. Sparse anchors can hide a smaller step, and observations cannot reveal missing bins at either end. For a known sparse grid, supply `step` for each single-anchor axis and `extent` for missing end bins. For a centered category axis, `categories` supplies the ordered string labels instead of an extent. Coordinates are zero-based label indices with unit width. The plugin places ticks at these indices and updates their labels. Explicit axis splits and label formatters take precedence.

For rows of unequal height, supply `grid.y.edges` in strictly increasing order. Each cell must supply `yMin` and `yMax` from adjacent entries in that array. The first and last edges set the Y range, even when outer rows are empty. The plot projects these edges on its chosen display scale. The [legacy plugin options](../heatmap-cells.js) also support inferred log, asinh, and signed exponential grids. The [aggregation example](../heatmap-aggregation.js) passes the result of `aggregateHeatmap()` directly to `setFrame()`.

The [heatmap demo](../heatmap-cells.js) sets `axis.logExp: true` on its log₂ and log₁₀ Y axes. uPlot chooses candidate positions and spacing. The demo uses `heatmap.filterLogSplits` for the labels, tick marks, and grid lines.

For numeric rows, the adapter needs at least three finite positive edges with equal log spacing. It ignores zero and open ends before it measures the spacing. `grid.y.logGrid` stores the natural log of the first positive edge (`origin`) and the log spacing (`step`). Legacy log grids already supply this information through their cell geometry.

On a geometric grid, the filter keeps only candidates on the progression, even between empty rows. For example, cells at 2–4 and 16–32 permit a tick at 8. The filter never adds a tick. A zoom inside one bucket or an incompatible log base can leave no visible ticks. Irregular buckets, such as Caddy’s, keep all native candidates.

## Display options

- `cellGap` and `zeroHeight` take finite, nonnegative sizes in CSS pixels. Each accepts a number or a function of the plot that returns a number.
- `colors` takes a nonempty array of CSS color strings. `colorScale` takes `linear`, `sqrt`, `cbrt`, or `log`. Both options also accept a function of the plot. Return a new array when the colors change.
- `colorDomain` takes `[min, max]`. Use finite endpoints in ascending order, or `null` to infer an endpoint from the counts. Equal endpoints or a single color produce a solid legend.
  - For a nonconstant log domain with multiple colors, `min` must be positive. The relative span `r = (max - min) / min` and `Math.expm1(Math.log1p(r))` must both be finite.
  - For nonconstant linear, square-root, and cube-root scales with multiple colors, both `max - min` and the [lookup multiplier](../../docs/investigations/heatmap-color-luts.md#definitions-and-existing-exact-modes) must be finite.
