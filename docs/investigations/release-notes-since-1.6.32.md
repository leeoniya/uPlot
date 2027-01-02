# uPlot release notes since 1.6.32

This draft describes the changes for users upgrading from `1.6.32` (`e995b061`). It covers [426 commits](https://github.com/leeoniya/uPlot/compare/1.6.32...751593fb) through `master` at `751593fb`.
See the [migration notes](#migration-notes) for upgrade steps and the [review notes](#review-notes) for compatibility checks, evidence, and open questions.

## Highlights

- Native stacking for lines, areas, and bars, with independent groups and percentage stacks.
- [`NaN` gaps](#data-input-and-joins) in `Float32Array` and `Float64Array` Y columns in both data modes.
- Built-in tooltips alongside a statistics legend, with separate layouts and formatters.
- Single-pass axis layout, automatic vertical axis widths, better support for rotated labels, and [axis emphasis](#axis-emphasis).
- More control over scale limits, tick spacing, and which ranges persist across zooms.
- Per-point styling and independent hit tests for plugins that share a plot.
- Fewer path copies and more control over which data and paths uPlot retains.
- Canvas-only charts, per-chart export resolution, and support for [Document Picture-in-Picture (PiP)](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API).
- Faster rounding and a wider usable range of numeric ticks, from tiny decimal steps to values above `1e17`.
- More reliable time-axis ticks across daylight saving time (DST) changes.

## Rendering

### Native stacking

In `1.6.32`, applications had to calculate cumulative values for stacked charts. In aligned mode (`mode: 1`), `stack.groups` specifies which series to stack.
uPlot calculates cumulative values for drawing and scale limits. `u.data` and the default legend retain the original values.
Each group lists its series from zero outward. For example, these bars share an X column and use separate baselines for positive and negative values:

```js
const stack = {groups: [{series: [1, 2, 3], dir: 0}], percent: true};
```

- `dir: 0` splits bars by sign. For lines and areas, use `dir: 1` for positive values and `dir: -1` for negative values.
- `stack.percent` normalizes each group to signed proportions, not values from 0 to 100.
- When you show or hide a stack member, uPlot recalculates the stack and its automatic bounds before the next draw. Locked ranges stay fixed.
  Only visible members contribute. For `dir: 1` or `dir: -1`, uPlot also rebuilds the bands between them.
- Zero-value segments leave other strokes visible and have no hover markers.
- Native stacking requires a fixed series list and controls all chart bands. With nonempty `stack.groups`, uPlot ignores explicit bands and band edits.
  `addSeries()` and `delSeries()` have no effect, even for series outside the stack.

### Points, bars, and bands

- `uPlot.paths.points({disp})` supports per-point fill, stroke, and size. A scale can map data values to bubble diameters.
- `points.shape` supports circles and squares. `each` exposes the final point bounds for hit tests.
- Colors, point sizes, and bar positions share three `disp` formats: a scalar (`kind: 1`), `[values, indices]` (`kind: 2`), or values by original data index (`kind: 3`, the default).
  Bar `disp.size` requires `kind: 1` and one width for the entire series.
- With `disp`, points draw individually by default to preserve overlap order and opacity. `batch: true` groups them by color, like bars.
- Bars and batched points group by `disp.fill`, or by `disp.stroke` without a fill descriptor. The first drawn member supplies the other color.
- Bar gaps accept `[leading, trailing]` in CSS pixels. This lets histograms inset both edges of a bucket.
- One-sided bands use `[seriesIdx, null]` to fill toward either visible scale limit.
- `u.bands` exposes the current explicit or stack-generated bands as a read-only list. `u.setBands()` replaces all explicit bands. Native stacks ignore it.
- Custom `series.paths` builders can return [isolated sample indices](../README.md#isolated-points) in `isolated` for the default point filter and mode-1 band fills.
  `fillClip` overrides `clip` for fills to a baseline. `bandFill` supplies a separate path for fills between two series.
- `focus.promote` draws the focused series or its band group last.

See [bar and point display values](../paths-disp.md) and [high/low bands](../README.md#highlow-bands).

### Rendering fixes

- Within each band group, uPlot draws fills before strokes. This order also applies to the series between the band edges.
- uPlot skips bars whose end value equals the active baseline. A bar from 2 to 0 still draws.
- `series.gaps` accepts a callback or a fixed list of canvas-pixel intervals that replaces the detected gaps.
  `series.alignGaps` controls which side of a gap loses the interpolated segment. The path builder’s `alignGaps` takes precedence.
- Large gap lists no longer exceed the JavaScript call stack. Dense linear paths handle breaks between pixel columns but keep one vertical envelope per column.
- With the default gap settings, linear, stepped, and spline series mark isolated samples. For example, `[2, null, 3, 4]` shows a point at `2` and a line from `3` to `4`.
  With `spanGaps: true`, the line connects all three values. The default point filter marks a lone valid sample for every `alignGaps` and `spanGaps` combination.
  Area fills and aligned band fills use strips one device pixel wide. Custom gaps that change the detected intervals disable isolated-sample handling.
- `uPlot.paths.stepped()` now works without arguments.
- Stepped paths no longer swap `align: 1` and `align: -1` on right-to-left or bottom-to-top X axes ([#1177](https://github.com/leeoniya/uPlot/pull/1177)).
  `align: 1` extends each value toward the next sample. `align: -1` extends it toward the previous sample. Gap clipping follows the same alignment.
  The [comparison demo](../../demos/issues/issue-1177-stepped-align.html) opens on `1.6.32` and can switch to the local build.
- On vertical X axes, `extend: true` now uses the top and bottom of the plot instead of the left and right edges. This fixes misplaced step endpoints and fill artifacts at the plot edge.
- On fill-only series, the default point outline and hover marker use the area color. The default point fill is white with an outline and matches the area color with `points.width: 0`.
- Hover markers align with canvas points at fractional pixel ratios and after a resize or axis layout change.

## Cursor, selection, and zoom

### Hover and synchronization

- A drag can continue outside the plot and across another synchronized chart. The original plot retains control of the drag.
- After a plot rejoins a sync group, the next synchronized click restores matching cursor locks. In mode 2, sync defaults to the first data series’ X and Y facets.
- A `null` scale key on the publisher sends relative positions. A `null` key on the subscriber rejects scale values for that dimension.
- `cursor.points.one: true` now works without focus. The visible Y series with the highest index and a valid hit wins.
  With focus, the closest eligible series wins. Ties favor the higher index.
- If `setData()` changes which series is closest to a stationary cursor, uPlot repaints the focus highlight.
- `u.setSeries()` now ignores index `0` and missing series. These calls no longer trigger hooks or send sync messages.
- `u.focus.idx` replaces the private `series._focus` flags. It holds the index of the focused series or `null` for no focus.
- With `cursor.focus.prox >= 0`, `u.focus.dists` exposes absolute distances before focus filters apply. uPlot updates this array in place and uses `Infinity` for unavailable distances.
  A negative `prox` sets `u.focus.dists` to `null`. To exclude a series from focus, return `Infinity`, not `NaN`, from `cursor.focus.dist`.
- `u.setCursor({left: -1, top: -1})` bypasses `cursor.move`, hides the markers, and clears the cursor indices.

### Zoom and reset

The new `u.setRange(key, min, max)` accepts the same bounds as `u.setScale(key, {min, max})`.
**Two explicit bounds bypass `scale.range()` in both modes, even without data.** This changes mode-1 X zoom and explicit bounds on empty charts.
Two explicit bounds lock the scale, even at the current limits.
A manual Y zoom survives an X zoom, series toggles, redraws, and resizes.

- A `null` bound requests calculation. If uPlot accepts the request, it releases the lock and keeps any supplied bound exact for that request.
  If the calculated bound crosses the supplied bound, uPlot keeps the previous bounds and lock.
- In `1.6.32`, `u.setScale()` swapped reversed bounds. Both setters now leave the view unchanged for equal or reversed bounds.
- A static `range: [min, max]` supplies reset bounds, not a lock. By default, double-click, `u.setData(data)`, and a full X reset restore automatic or static Y ranges.
  A Y scale with `auto: false` needs its own reset. `u.setData(data, false)` preserves zoom.
- Ordinal X bounds (`distr: 2`) are still index coordinates. Both setters preserve fractional indices and bounds outside the data.
  For X values `[10, 20, 30]`, `u.setScale('x', {min: -0.5, max: 2.5})` leaves half a slot on either side. In `1.6.32`, the bounds snapped to `[0, 2]`.
- Drag zoom snaps ordinal X bounds to integer indices by default. The new `cursor.drag.setRange` callback receives ordered bounds before snapping.
  A returned pair sets the final bounds without further snapping. `null` cancels the change for that scale only.
  Each synchronized chart runs its own callback. Programmatic setters skip it.
- Explicit zooms no longer have a `1e-16` minimum span. For example, `u.setRange('x', 1e-20, 3e-20)` works on a linear axis. Transformed endpoints must still be distinct.

To fit a previously zoomed Y scale to a new X window in mode 1, request both changes together:

```js
u.setRange('x', start, end);
u.setRange('y', null, null);
```

Mode 1 scans Y over the current X index window. If the nearest endpoint indices coincide or are adjacent, the window can include samples outside the view.
Mode 2 scans the full participating facets, independent of X zoom.

See [scale and zoom behavior](../README.md#scale-opts) and [differences between data modes](../data-modes.md).

## Legends and tooltips

In `1.6.32`, tooltips required custom code. The new `tooltip: {show: true}` option displays cursor values in a built-in tooltip instead of the legend.
The legend can then show statistics or just labels and markers. Without a tooltip, the legend follows the cursor by default.

Tooltips flip at viewport edges, follow the page color scheme, and allow text selection while the cursor is locked.

### Layout and styling

- The legend reuses DOM rows by series identity. Its 12px text matches the default axes. A background highlight marks the focused series.
- `legend.side` places the legend on any of the four sides of the plot.
- In `1.6.32`, the formatter determined the legend layout. The new `asTable` option selects a table (`true`) or inline layout (`false`) independently of the formatter.
  The legend defaults to a table for `series.values` and inline layout otherwise. Each tooltip has its own `asTable` option and defaults to a table.
- `transpose: true` displays series as columns and named values as rows. Transposed tables use CSS subgrid.
- `legend.mount` now receives a populated legend instead of an empty table. Applications can measure it and call `u.setSize()` before the first plot layout.
  `tooltip.mount` runs after the first draw.
- The legend mounts even at zero initial size. The first draw and `ready` wait for a positive width and height.

### Live values and statistics

- The legend and each tooltip can use different formatters. `useValues: false` selects `series.value` for one value per series.
  With `useValues: true`, each participating Y series supplies `series.values` for named columns.
- As in `1.6.32`, `legend.live: false` shows only labels and markers by default. An enabled tooltip also sets `legend.live` to `false`.
  An explicit `legend.useValues` selects one statistic per series (`false`) or named statistics (`true`).
- Statistics callbacks receive `null` as the data index. Statistics refresh after data, series, or range changes, not on each cursor move.
- `filter`, `sort`, and `limit` support proximity filters, ranking, and pagination. `limit` returns a half-open `[start, end)` range over sorted Y series. It does not reduce statistics calculations.
- `order`, `count`, and `range` expose the selection. `u.setLegend({})` reapplies selection without recalculating statistics.
- Only the live legend or tooltip selection restricts hover markers. A hidden shared marker does not transfer to another series.

### Multiple tooltips

The `tooltips` array lets different series show different fields. It takes precedence over `tooltip`. Only one tooltip appears at a time.

- At initialization and after series additions or deletions, each Y series goes to the first enabled tooltip that accepts it.
- The first tooltip with a hit wins. If its filters remove all rows, uPlot hides the tooltip instead of trying the next one.
- `u.tooltip` refers to `u.tooltips[0]`, not necessarily the visible tooltip.

See [tooltips and statistics legends](../tooltip.md) and [initial size and legend](../README.md#initial-size-and-legend).

## Scales and axes

### Range calculation

In `1.6.32`, `scale.auto` controlled both automatic range updates and data scans. The new `scale.scan` option separates these decisions.

| Option | Role |
| --- | --- |
| `scale.auto` | Determines whether data or X changes trigger a range calculation. Initial and explicit requests do not consult `auto` for that scale. |
| `scale.scan` | Determines how uPlot obtains the data limits. `false` skips the data scan. |
| `scale.range` | Converts the data limits to display bounds. A callback can also supply external bounds without a data scan. |

- In `1.6.32`, a `range` array with two fixed bounds forced `auto: false`. The new defaults for that array are `auto: true` and `scan: false`.
- `uPlot.scan(u, key)` scans the full domain without caches. Custom scanners must populate the extrema caches of participating series or facets.
  `uPlot.scan(u, key, i0, i1, true)` reads and updates these caches. Use it only for the current interval. A cache hit does not compare indices.
- `asinh` scales adapt their linear threshold to the smallest nonzero magnitude. `scan: {minAbs: cutoff}` excludes magnitudes at or below the cutoff from threshold selection, not from the extrema.
  Custom asinh scanners return `[min, max, minAbs]`. An explicit `asinh: 1` restores the `1.6.32` threshold.
  A static `range: [min, max]` or `scan: false` also defaults to 1. Explicit `min` and `max` alone keep the adaptive threshold.

### Tick-aware ranging

- `scale.axis` selects bounds and a tick increment together for linear numeric scales. It excludes primary X in mode 1, derived scales, and their parents.
  Custom `splits` can change tick positions without changing the bounds. Explicit `incrs`, vertical `space`, `range.flat`, or a custom range function select ordinary ranging.
- Tick-aware ranging defaults to `pad: 0` on each side, so data can touch the outer ticks. Ordinary numeric ranging defaults to `pad: 0.1`.
- `axis.ramp` controls the target interval count. With the default `axis.exact: false`, uPlot can adjust the count for a tighter fit.
  On [short Y axes](../../demos/axis-ticks.html), the default splitter can omit alternate ticks but keeps both endpoints and any tick at zero.
- To [align grid lines across Y axes](../../demos/axis-range-aligned.html), use `exact: true` and the same `ramp` on each axis.
  If the exact count conflicts with the range limits, uPlot can return no bounds or ticks.

### Numeric defaults that change the view

Hard limits take precedence over active soft limits, then zero proximity, then padding. A soft limit sets the preferred endpoint until the raw data crosses it.
`range.flat` controls the treatment of nearly constant data.

| Example | `1.6.32` | This release |
| --- | --- | --- |
| `uPlot.rangeNum(10, 30, {min: {}, max: {}})` | `[10, 30]` | `[8, 32]`. Omitted `pad` now defaults to `0.1` on each side. |
| Linear data `[1, 11]`, both pads `0` | `[1, 11]` | `[0, 11]`. `zeroIf` defaults to `0.1` independently of padding. `zeroIf: 0` retains `[1, 11]`. |
| Automatic base-10 log Y, data `[6, 70]` | `[6, 100]` | `[1, 100]`. Automatic bounds use full powers. |

Log scales accept positive soft limits but ignore linear `pad` and `zeroIf`. For partial magnitudes, `uPlot.rangeLog(6, 70, 10, false)` returns `[6, 70]`.
`axis.logExp` supports fractional tick increments in exponent space.

### Layout and padding

- Each layout selects ticks once per axis. Vertical axes fit their labels by default. Horizontal axes opt in with `size: uPlot.axisSize`.
- For unchanged splits and increments, uPlot reuses emphasis and unfiltered axis values. Label filters still run with their formatters.
  If `splits`, `values`, or `emph.show` depends on external state, call `u.redraw(false, true)` after that state changes.
- Each occupied left or right side adds 12 CSS pixels of outer padding. Vertical titles reserve the title font size plus an 8-pixel gap by default.
- Left and right `[min, max]` padding bounds reserve space for labels that extend past the plot. Top and bottom tuples use only `min`.
- Automatic sizing accounts for multiline labels and rotated single-line labels on the bottom axis with the default alignment.
- `batch()` completes pending layout before it returns. Identical size and pixel ratio requests no longer trigger redundant work.

### Axis emphasis

- [`axis.emph`](../../demos/axis-emphasis.html) styles selected labels, ticks, and grid lines without adding ticks ([#1175](https://github.com/leeoniya/uPlot/issues/1175)).
  `font` sets the label font. The base font determines line height. `stroke`, `width`, and `dash` override the tick and grid styles.
- If a numeric axis has a tick at zero, `emph: {show: true, width: 2}` highlights that tick and its grid line.
- On time axes, `show: true` selects ticks at the start of the next larger unit, regardless of the label format. For example, hourly ticks highlight midnight. Daily ticks highlight the first of the month.
- For other rules, `show(u, value, idx, splits)` returns a boolean for each unfiltered split.
  `value` is a number or a `Date` in the chart time zone. `splits[idx]` retains the original numeric value.

### Floating-point rounding and tick selection

- Increment rounding now compares a value with the nearest grid point. This replaces `fixFloat()`, which searched decimal strings for runs of zeros or nines.
- `roundDec()` compares values with the decimal midpoint instead of adding a bias to every calculation. Decimal ties round away from zero.
- Ordinary numeric tick selection no longer rejects intervals that need more than 17 integer and fractional digits combined. It uses pixel spacing and floating-point resolution at the bounds instead.
- For example, both X and Y axes retain ticks near `1e18`. A range of `1e-20` to `1.4e-20` can show five ticks at `1e-21` intervals.
- If the next increment cannot produce a larger number, tick generation stops. JavaScript `Number` precision remains unchanged. `scale.axis` has stricter limits.

See the [rounding investigation](precision-regressions.md#grid-aware-rounding-and-range-policy) and [numeric axis regression tests](../../test/precision-scales.mjs).

### Numeric formatting

- The default formatter uses English separators instead of the browser locale. `uPlot.fmtNum(value)` and default legend values use up to three fractional digits.
- `uPlot.fmtNum(value, fractionDigits)` now accepts a fixed precision of 0–100 fractional digits. Higher values select scientific notation.
  For the same precision as a numeric axis, pass `uPlot.numDec(splits)` as the second argument.
  **Breaking change:** `values.map(uPlot.fmtNum)` now uses the array index as the precision. Replace it with `values.map(v => uPlot.fmtNum(v))`.
- Numeric axis labels use the precision of the visible ticks instead of repeating rounded labels.
  A step of `0.00025` can now show `0.00000`, `0.00025`, `0.00050`, `0.00075`, and `0.00100`.
- `opts.fmtNum(value, fractionDigits?)` sets the chart default. Numeric axes supply the required precision. Above 100 fractional digits, axes use scientific notation instead.
  Legends and tooltips pass only the value. Explicit axis and series formatters take precedence over `opts.fmtNum`.
- `uPlot.numDec`, `uPlot.numSplits`, `uPlot.logSplits`, and `uPlot.asinhSplits` expose the built-in precision and tick helpers.

See [numeric range policy](../README.md#numeric-range-policy), [axis layout and padding](../README.md#axis-layout--padding), and [numeric formatting](../README.md#numeric-formatting).

## Time zones and DST

- `uPlot.tzDate()` accepts a `Date` or milliseconds and **preserves the original instant**. Calendar getters reflect the requested zone. `getTime()` and `toISOString()` retain the original timestamp.
- For example, in `Asia/Tokyo`, `2024-07-15T23:34:56.789Z` shows `08:34` the next day. `getTimezoneOffset()` returns `-540`. The ISO string still ends in `23:34:56.789Z`.
- Local dates avoid unnecessary conversions. Zone formatters initialize on demand.
- By default, `axis.nice.dst` adjusts multi-hour ticks for typical one-hour DST changes. A half-hour change can leave ticks offset by 30 minutes.
  `false` keeps uniform elapsed-time intervals for multi-hour ticks. Daily ticks use a separate local-midnight correction.
- `axis.nice.first` optionally includes month starts in multi-day tick sequences. For whole-year increments, ticks fall in years divisible by the increment.
- `opts.fmtDate` now applies to single time-axis templates as well as tables of templates.

## Data input and joins

- In both modes, `NaN` marks a gap in `Float32Array` and `Float64Array` Y columns. For example, `Float32Array.of(2, NaN, 4)` draws like `[2, null, 4]` and honors `spanGaps`.
  Scale scans and stack totals ignore gaps. Ordinary arrays still use `null` for gaps and `undefined` for alignment holes. In these arrays, `NaN` is not a gap.
- For a typed-array gap, `u.data` retains `NaN`, but `series.value` receives `null`. The default legend and tooltip show a blank value, and the cursor hides the marker.
  In mode 1, `cursor.hover.skip: [null]` and `cursor.hover.skip: [NaN]` both skip these gaps.
- After in-place edits, call `u.setData(data)` with the same arrays. A redraw alone does not signal a data change.
- Plugins can compare `u.dataRev` between draws to detect data changes. Each `setData()` call increments it before the `setData` hook, even with the same arrays or `resetScales: false`.
  Series insertion, series removal, and data disposal also increment it.
- The constructor and `setData()` accept missing or `null` columns and missing series tuples in mode 2. uPlot supplies independent empty arrays for missing columns.
  It preserves supplied columns and complete tuples. It does not pad individual samples or change the caller’s arrays.
- With identical X columns, `uPlot.join()` now honors `JoinNullMode.Remove` by converting explicit `null` values to `undefined`. It reuses Y columns that need no changes.
  With different X columns, `Expand` extends explicit gaps through adjacent holes from alignment.

## Performance and memory

- Rounding to common tick intervals takes about 80% less time in a [Node microbenchmark](#rounding-microbenchmark). This measures the rounding helpers, not a full chart draw.
- For dense lines, uPlot finds the first, last, minimum, and maximum Y values per pixel column before it converts them to pixels.
  Fill-only paths can reuse the stroke geometry instead of copying it into a new `Path2D`.
- `u.redraw()` rebuilds series paths but can reuse cached extrema from built-in scans. `u.redraw(false)` reuses valid paths.
  After in-place data edits, call `u.setData(u.data)` to invalidate the extrema.
- uPlot caches `disp` colors and point sizes per series. The callbacks receive the full series range. For scale-backed sizes, the cache holds raw values, not diameters.
  After [`u.dataRev`](#data-input-and-joins) changes, the next path build refreshes these values, even for `u.setData(u.data)`.
  Bar geometry callbacks still run on each path rebuild.

### Cache retention and disposal

In `1.6.32`, uPlot retained series paths from the first draw. By default, it now retains data but discards paths until a draw requests reuse.
The first `redraw(false)`, focus repaint, or series visibility change starts path retention. That draw can rebuild missing paths.
The native point builder can reuse geometry only without `disp`, `each`, or `batch: false`.

Set `cache.paths: true` to retain paths from the first draw. Set `cache.paths: false` to discard paths after every draw.
`u.clearCache()` acts immediately. It does not request a redraw or change the retention policy.

| Call | Effect |
| --- | --- |
| `u.clearCache({paths: true})` | Releases cached paths but retains data, colors, and point sizes. |
| `u.clearCache({data: true})` | Discards the source data and cached display values. This is not a refresh. |
| `u.clearCache()` | Discards both paths and data. An explicit empty object `{}` does nothing. |

**For static charts only, discard data after rendering.** Interaction, resizing, and pixel ratio changes can require the original data.
With `cache.data: false`, uPlot discards data before `ready` and after subsequent draws.
`destroy()` releases paths and data before the destroy hooks run. Repeated calls have no effect.

See [cache retention](../README.md#cache-retention) and the [display cache contract](../paths-disp.md#cache-contract).

## Canvas and embedding

- `dom.uplot: false` makes the canvas the root and omits all other built-in DOM. uPlot draws the axes directly on the canvas.
- `dom.over`, `dom.under`, and `axis.dom` control individual elements for lightweight charts and sparklines. Without the overlay, local cursor, drag, and tooltip interactions are unavailable.
- `opts.pxRatio`, `u.pxRatio`, and `u.setPxRatio()` control bitmap resolution independently of CSS size. A 480 × 240 chart at ratio 4 exports at 1920 × 960.
  For an immediate PNG export, `u.batch(() => u.setPxRatio(4))` completes the [bitmap resize](issue-20-export-pxratio.md#current-setter-timing) before it returns.
- `opts.ctxAttrs` passes attributes to the Canvas 2D context. Context recovery can replace `u.ctx` and, in canvas-only mode, `u.root`.
- **Document Picture-in-Picture:** A chart can mount directly in a [Document PiP window](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API). Drag tracking, tooltip placement, scroll, and resize use the chart’s own document and window. See [#1161](https://github.com/leeoniya/uPlot/issues/1161).

## Plugins and TypeScript

- `series.dataIdx` overrides `cursor.dataIdx` for one series. `null` means no hit, not a fallback. Mode 2 requires an explicit lookup for hover selection.
  `series.points.bbox` changes only the hover marker geometry, in CSS pixels relative to the plot.
- A heatmap and a scatter overlay can share one plot. Each plugin selects its own hits and tooltip fields. An exemplar can take priority over its cell.
- Plugin `opts` callbacks now run before uPlot creates the chart DOM. Each plugin can modify the options or return replacements for the next plugin. `u.uid` identifies the instance before initialization.
- `u.status` stays `0` through the first draw. After cleanup, uPlot sets it to `1` and calls `ready`.
- Use [hooks](../README.md#hooks-and-option-callbacks) to read chart state, update external UI, or draw on the canvas. Option callbacks return the requested values or objects.
- The [declarations](../../dist/uPlot.d.ts) cover partial `DataInput`, nullable bounds and DOM geometry, sync message tuples, and `setSeries` hook actions.
  The types also cover the publish arguments of `setCursor()` and `setSeries()` and partial `setSelect()` geometry. These worked at runtime in `1.6.32`.
- Axis callbacks now receive `readonly` arrays of splits or labels. The types also mark `Band.Bounds`, `Cursor.LeftTop`, and `ScanResult` as `readonly`.

## Demos and reusable plugins

These plugins and examples live under `demos/`. They are separate from the core API.

| Plugin | Examples |
| --- | --- |
| [Bar charts](../../demos/lib/barChartPlugin.md) | [Bar chart plugin](../../demos/bar-chart-plugin.html), [grouped and stacked bars](../../demos/bars-grouped-stacked.html), horizontal bars, group hover, and [automatic value labels](../../demos/bars-values-autosize.html) |
| [Heatmaps](../../demos/lib/heatmapPlugin.md) | [Dense and sparse cells with scatter exemplars](../../demos/heatmap-cells.html), logarithmic buckets, histogram adapters, and [XY aggregation](../../demos/heatmap-aggregation.html). `scanY()` returns the outer Y edges of the grid. `formatY` customizes numeric Y labels except `-Inf` and `+Inf`. |
| [Scatter and bubble charts](../../demos/lib/scatterPlugin.md) | [Variable sizes, per-point colors, and spatial hit tests](../../demos/scatter.html) |
| [Pan and zoom](../../demos/lib/panZoomPlugin.md) | [Wheel zoom](../../demos/zoom-wheel.html) and configurable drag and wheel behavior on axes and plots |
| [Candlesticks](../../demos/lib/candlestickPlugin.js) | [Candlesticks, hollow candles, and OHLC with linked navigation](../../demos/candlestick.html) |

Other new or revised examples:

- [Native stacking](../../demos/stacked-series.html) and [zero-value comparisons across libraries](../../demos/stacked-series-index.html).
- [Live tooltip with statistics legend](../../demos/legend-tooltip.html), [proximity filtering and ranking](../../demos/legend-selection.html), and [responsive layouts](../../demos/resize.html).
- [Label rotation](../../demos/axis-label-rotation-line.html), [axis emphasis](../../demos/axis-emphasis.html), [Y-axis tick comparisons](../../demos/axis-ticks.html), [aligned ticks](../../demos/axis-range-aligned.html), and [range policies](../../demos/axis-range-policies.html).
- The [fetch on zoom demo](../../demos/zoom-fetch.html) ignores stale responses after another drag or reset. See also [zoom resets](../../demos/zoom-reset-range.html).
- [Time zones and DST](../../demos/timezones-dst.html), [logarithmic time axis](../../demos/log-time-axis.html), and [adaptive asinh scales](../../demos/arcsinh-scales.html).
- [Smoothing and outlier detection](../../demos/data-smoothing.html) with LOESS and mean or quantile GAMs, [decimation](../../demos/decimation.html), and [reduction accuracy](../../demos/reduction-accuracy.html).
- [Schottky spectrum from CERN](../../demos/schottky-spectrum/index.html) and [high-resolution PNG export](../../demos/issues/issue-20-export-pxratio.html).

### Developer tooling

- [Automated tests](../../test/README.md) cover core behavior, rendering snapshots, plugins, demos, and tooling.
- The [benchmark suite](../../bench/index.html) includes chart lifecycle, hover, and memory measurements. A separate [dashboard workload](../../bench/dashboard/README.md) compares 20 charts at once.
- Benchmark tables show library versions. The runner can compare the local build with the pinned `1.6.32` release. `npm run bench:legend` measures the legend separately.

## Migration notes

**Upgrade the CSS with the JavaScript.** The new layout and shared legend and tooltip styles depend on the matching stylesheet.
For charts with custom X bounds, review [zoom and reset](#zoom-and-reset) before upgrading.

### Removed, renamed, or deprecated APIs

| Previous usage | Migration |
| --- | --- |
| `u.addBand()`, `u.setBand()`, `u.delBand()` | Pass the complete list to [`u.setBands(bands)`](../README.md#highlow-bands). To clear all explicit bands, use `u.setBands([])`. Call `u.redraw(false)` afterward because the setter does not schedule a draw. |
| `u.batch(fn, deferHooks)` | [Remove the second argument](react-deferred-batch-hooks.md#migration). JavaScript ignores it and TypeScript rejects it. `u.batch(fn)` no longer defers hooks. The `setData` hook runs inside `setData()`, and `draw` runs before the batch returns. |
| `series.auto` | Use `series.scan` for scan participation. `series.auto` remains a deprecated alias. Keep `scale.auto` for automatic range updates. |
| `facet.auto: false` | In mode 2, `1.6.32` ignored `facet.auto`. It now acts as a deprecated alias for `facet.scan`. To keep the facet in the scan, remove `facet.auto: false`. To exclude it, use `facet.scan: false`. |
| `cursor.drag.setScale` | Use `cursor.drag.setRange`. The boolean alias remains available. The `u.setScale()` method is not deprecated. |
| `range.min.mode` or `range.max.mode` | Remove `mode`. See [soft-limit migration](../README.md#soft-limit-migration) for policies that need a custom range function. |
| Padding callbacks | Replace each callback with a number, `null`, or `[min, max]` bounds. |
| `axis.size(u, values, axisIdx, cycleNum)` | Remove `cycleNum`. In `1.6.32`, both orientations received `null` for `values` at initialization and arrays during layout. The callback now receives an array once per active layout. For a fixed height, use a number. A horizontal callback changes the layout order. |
| Bar `disp.size` returning `[width]` | Keep the original `unit`, specify `kind: 1`, and return `width` directly. See [bar geometry units](../paths-disp.md#bar-geometry-units). |
| Per-index bar `disp` arrays | Omit `kind` or use `kind: 3`. The `1.6.32` builder ignored `kind`. The new builder uses it to read the return value. |
| `Series.Paths.width` or private `_width` | Set `series.width` or `series.points.width` instead. |
| `Series.Points.Paths.flags` | Remove `flags` from custom point paths. The point `clip` applies to both fill and stroke. `Series.Paths.flags` still controls band clipping. |

### Scales, layout, and formatting

| Area | Upgrade notes |
| --- | --- |
| X snapping or limits in `scale.range()` | Move drag constraints to `cursor.drag.setRange`. Constrain programmatic bounds before `setScale()` or `setRange()`. Neither setter calls the drag callback. |
| Ordinal X bounds (`distr: 2`) | Keep using index coordinates. To reproduce `1.6.32` snapping, select the nearest available indices before calling either setter. Ties favored the lower index. If both indices matched, `1.6.32` added one to the upper bound. |
| External time window | If `setData()` must call `range()` to read external bounds, use `auto: true, scan: false` instead of `auto: false`. See the [Grafana audit](grafana-scale-compatibility-summary.md). |
| Singleton X data | Custom X range functions now receive raw extrema that can be equal. Expand equal endpoints in the callback. The built-in functions do this automatically. |
| Custom `scale.range()` callbacks | Read the new limits from the arguments. In ordinary functions, `this` is the live scale and retains its previous bounds until all range callbacks finish. |
| Axis geometry | `size: 50` restores only the vertical axis width. For the former left margin, use `padding: [null, null, null, 0]`. For the former vertical title spacing, use `labelSize: 30, labelGap: 0`. |
| Numeric locale | For browser-locale formatting, honor the precision argument of `opts.fmtNum`. [Cache one `Intl.NumberFormat` per precision](../README.md#numeric-formatting). |
| Zoned dates | Remove manual corrections for the old timestamp shift in `uPlot.tzDate()`. Use calendar getters for local fields and `getTime()` for the instant. |

### Rendering, interaction, and plugins

| Area | Upgrade notes |
| --- | --- |
| Stepped paths | If you reversed `align` to compensate for a right-to-left or bottom-to-top X axis, remove that workaround. |
| Local cursor and series events | Without a `cursor.sync.key`, uPlot no longer calls `cursor.sync.filters.pub`. For local notifications, use the `setCursor` and `setSeries` hooks. |
| Series synchronization | To ignore a series update, return `-1` from `cursor.sync.match[2]`. A `null` index changes visibility for all data series or clears focus. |
| [Bar colors](../paths-disp.md#paint-order-and-overlap) | With `disp.fill`, use the same stroke for all bars of the same fill color. The first drawn bar in each group sets the stroke. |
| [Bar widths](../paths-disp.md#bar-gaps) | For separated bars, the width limits now include the stroke. With a 10 px maximum and a 2 px stroke, a bar at the limit spans 10 px instead of 12 px. |
| [Gap callbacks](../README.md#series-gaps) | Linear, stepped, and spline paths resolve `gaps` before `fillTo`. `spanGaps: true` bypasses `gaps`. Treat `nullGaps` and its pairs as read-only. Use a separate list for `uPlot.addGap()`, which can modify the last pair. |
| [Isolated points](../README.md#isolated-points) | To hide all canvas markers, use `points: {show: false, filter: null}`. With `show: false` alone, the default filter still marks isolated samples. |
| [Custom point drawing](../README.md#point-colors-and-path-reuse) | In `points.show`, set the canvas styles yourself. During a draw, uPlot resolves point colors only as needed, after `points.show` and `points.filter`. Both callbacks can run on cached repaints. |
| Mode 2 `series.paths` | With `facets[0].sorted: 1`, `idx0` and `idx1` now cover the visible X window plus neighboring samples. For the full index range, use `sorted: 0`. This change does not affect `points.paths` or automatic scale ranges. |
| Custom `points.filter` | If the selection changes, return a new index array. The type of `show` now includes `undefined`. In `1.6.32`, a `points.show` callback that returned nothing already passed `undefined` to the filter. |
| Custom path wrappers | Allow missing paths and clips. With `disp` or `batch: false`, point builders paint directly and return `null`. Bar color maps can contain arrays of paths. Treat filtered indices and native paths as read-only. Before edits, copy geometry with `new Path2D(path)`. |
| Optional switch from manual to [native stacking](#native-stacking) | Pass raw data instead of cumulative values. Remove any `setSeries` hook that restacks the data. |
| Drag listeners | Allow `Document` as well as an element in `cursor.bind.mousemove`. Document tracking passes `onlyTarget: false`. The types now also describe the existing document binding for `mouseup`. |
| Cursor indices in a non-live legend | Read `u.cursor.idxs` instead of `u.legend.idxs`. In `1.6.32`, both referred to the same array. A non-live legend no longer tracks cursor indices. |
| [Legend and tooltip cells](../tooltip.md#value-cell-contents) | Use `series.value` or `series.values` to format text. For direct edits, set `cell.firstChild.data`. Assignments to `cell.textContent` or `cell.innerHTML` detach the text node that uPlot updates. |
| Plugin initialization | Omit `plugins` or `plugin.opts` instead of setting either to `false`. During plugin `opts`, only `uid` and `status` exist on `self`. Use `hooks.init` to access the DOM, read chart state, or install event listeners. |
| Option callbacks | Treat inputs as read-only unless the API explicitly permits edits. If the result changes, return a new array or object. uPlot can retain results from `axis.values`, `scale.scan`, `series.values`, and `cursor.points.bbox` by reference. |
| Runtime options | After initialization, treat options on the chart instance as read-only. For later changes, use setters or callbacks that read external state. |
| [Hooks and option callbacks](../README.md#hooks-and-option-callbacks) | Do not change the same chart from `init`, `ready`, or other hooks and callbacks. Nested calls can lose updates or trigger feedback loops. Two synchronous exceptions apply. The regular `legend.mount` can call `setSize()` after measurement. For data-dependent ticks or labels, `hooks.setData` can call `redraw(false, true)`. |
| Optional DOM and context recovery | Allow `null` for `u.over`, `u.under`, and `u.rect`. Read `u.ctx` on each draw and preserve its state. |
| Custom CSS | Review `.u-detail` for shared styles, `.u-focus` for focused rows, and `.u-excl` for excluded markers. Without a title or visible legend, the root can be the wrapper. |

The distributed CSS uses native nesting and `color-mix()`. Transposed tables also require [CSS subgrid](../tooltip.md#transposed-tables).

## Review notes

These notes are for release preparation, not the announcement.

### Node package entry points

No import changes are necessary for users of `1.6.32`. The TypeScript declaration retains `export = uPlot`.
A separate `dist/package.json` (`{}`) prevents `dist/uPlot.cjs.js` from inheriting `type: "module"` from the [root package](../../package.json).
The interim build at `1d5dd39b` lacked this package scope. Node treated its CommonJS file as ESM.

- In the tested npm tarball, `require('uplot')` and `import uPlot from 'uplot'` returned the same constructor and sync registry on Node v26.15.1.
- Direct ESM and CommonJS imports and CSS resolution passed. TypeScript 5.9.3 passed strict NodeNext, Node16, and bundler checks.
- A direct local import of `dist/uPlot.esm.js` outside `node_modules` can trigger Node’s `MODULE_TYPELESS_PACKAGE_JSON` warning. The installed package did not trigger it.

Before publication, retest the final tarball. The [package regression test](../../test/legend-build.mjs) exercises Node resolution but does not run `npm pack`.

### Other issues to resolve or document

- [ ] **Declaration gaps.** The [declarations](../../dist/uPlot.d.ts) expose a `uPlot.DateZoned` constructor that the ESM build does not export. `u.data` still has type `AlignedData` in mode 2. `Cursor.DataIdxRefiner` requires numeric candidates even though mode 2 supplies `undefined`. Add the [stack restrictions](../../test/stacks.mjs) to the declarations for `addSeries()` and `delSeries()`.
- [ ] **Numeric limits for `scale.axis`.** In a 500 × 300 chart, Y data `[1e18, 1.4e18]` produced five ordinary ticks. With `scale.axis: 1` on Y, it produced no bounds or ticks. Keep the wider precision claim specific to ordinary ticks. See [tick-aware ranging](../../src/rangeY.js).
- [ ] **Test Document PiP in a browser.** [Commit `11f1d988`](https://github.com/leeoniya/uPlot/commit/11f1d988) covers direct mounting, not moving an initialized chart. Do not promise cross-window cursor sync, automatic PiP pixel ratio updates, or mouse release outside the PiP window. `u.setPxRatio()` refreshes the ratio from the mount window. The [second-document tests](../../test/dom-factories.mjs) use Happy DOM.
- [ ] **Keep the DST claim specific.** The [DST tests](../../test/time-axis-dst.mjs) track repeated midnights, gaps across midnight, and date-line shifts in two timestamp units.

### Evidence and release checklist

- **Current check:** `npm test -- --no-coverage --workers=1` at `751593fb` on Node v26.15.1: 5,257 passed, 0 failed, 11 skipped, 12 DST TODOs. This covers core and plugins.
- **Earlier runs:** At `1d5dd39b`, the same command reported 5,041 passes, 0 failures, 18 skips, and 12 DST TODOs. An interim run after the hook contract changes reported 5,001 passes, 0 failures, 15 skips, and 12 DST TODOs.
- TypeScript 5.9.3 passed all four strict NodeNext fixtures without `skipLibCheck`: [scans](../../test/scale-scan-types.ts), [gaps](../../test/gaps-types.ts), [data input](../../test/data-input-types.ts), and [legend selection](../../test/legend-selection-types.ts).

The table gives byte counts for the committed builds. The compressed columns use gzip level 9 with `mtime=0`.

| Revision | `dist/uPlot.iife.min.js` | JS gzip | `dist/uPlot.min.css` | CSS gzip |
| --- | ---: | ---: | ---: | ---: |
| `1.6.32` | 51,081 | 21,991 | 1,857 | 758 |
| `1d5dd39b` | 78,616 | 34,461 | 3,236 | 1,236 |
| `638e5ae5` | 78,234 | 34,447 | 3,236 | 1,236 |

An interim local Rolldown 1.5.1 build after the hook contract changes measured 78,418 bytes minified and 34,373 bytes with gzip-9.

- [ ] **Update the [README](../../README.md) size claim.** The current `~50 KB` figure describes the previous build. Smaller runtime allocations do not mean a smaller download.
- [ ] **Measure chart speed and memory.** The initial estimate was 40% faster with less memory. Do not publish that number without a workload and results. Compare `uplot` and `uplot-release` under identical conditions. Record the browser, hardware, chart dimensions, data size, timings, and memory metric. The checked-in [results](../../bench/results.json) still describe `1.6.24`.
- [ ] **Keep join results separate.** [Commit `a395be33`](https://github.com/leeoniya/uPlot/commit/a395be33) reports a 1.2–1.6× speedup for `uPlot.join()`, not overall chart rendering.
- [ ] **Review compatibility before release.** Test custom themes, plugin initialization, and range policies against `1.6.32`.
- [ ] **Refresh the draft before release.** Review commits after `751593fb`. Update the comparison point. Select the demos for the announcement.

Terminology: use **canvas-only**, not **DOM-less**. The canvas is still a DOM element. Use **Document PiP** for chart windows, distinct from video-only PiP.

### Rounding microbenchmark

The [rounding benchmark](../../scripts/bench-rounding.mjs) normally compares against `443333f`. For this run, the in-memory copy used `1.6.32` and replaced the tag's DOM import with `const domEnv = false;` for Node.
Both versions used the same increment metadata. Results are median nanoseconds per call over nine alternating samples after warmup on Node v26.15.1.

| Workload | `1.6.32` | `638e5ae5` | Time reduction |
| --- | ---: | ---: | ---: |
| `incrRound`, common grids | 248.4 | 48.4 | 80.5% |
| `incrRoundUp`, common grids | 234.7 | 47.7 | 79.7% |
| `incrRoundDn`, common grids | 255.1 | 51.2 | 79.9% |
| `roundDec`, typical inputs | 35.0 | 20.8 | 40.6% |
| `rangeNum`, normal and flat ranges | 567.4 | 112.5 | 80.2% |

The 80% estimate covers only the first three rows. The range policy also changed, so the `rangeNum` result does not isolate rounding costs.
The tiny-grid nearest-rounding and near-flat range workloads produced different checksums. Use the regression tests for correctness, not the benchmark checksums.
