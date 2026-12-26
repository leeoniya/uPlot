# uPlot release notes since 1.6.32

Working draft for the next release. The initial review covers 368 commits from `1.6.32` (`e995b061`) through `master` at `a0e22dd5`.
The [review notes](#review-notes) track evidence, limitations, and open questions separately from the release copy.

## Highlights

- Native stacking for lines, areas, and bars, with independent groups and percentage stacks.
- Built-in tooltips alongside a statistics legend, with separate layouts and formatters.
- Single-pass axis layout, automatic vertical axis widths, and better support for rotated labels.
- More control over scale limits, tick spacing, and which ranges persist across zooms.
- Per-point styling and independent hit tests for plugins that share a plot.
- Faster path construction, fewer allocations, and control over retained data and paths.
- Canvas-only charts, per-chart export resolution, and [Picture-in-Picture (PiP)](https://developer.mozilla.org/en-US/docs/Web/API/Picture-in-Picture_API) support.
- Faster rounding and a wider usable range of numeric ticks, from tiny decimal steps to values above `1e17`.
- More reliable time-axis ticks across daylight saving time (DST) changes.

## Rendering

### Native stacking

- In aligned mode (`mode: 1`), `stack.groups` stacks series without requiring the caller to calculate cumulative values. `u.data` retains the original values.
- Each group lists its series from zero outward. Lines and areas stack in a positive or negative direction. Bars can split by sign.
- `stack.percent` normalizes each group independently. Visibility changes recalculate the stacks from the visible series.
- Zero-value segments no longer obscure other strokes or show misleading hover points.

### Points, bars, and bands

- `uPlot.paths.points({disp})` supports per-point fill, stroke, and size. A scale can map data values to bubble diameters.
- `points.shape` supports circles and squares. `each` exposes the final point bounds for hit tests.
- Bars and points can batch draws by color. Points also support individual draws to preserve overlap order and opacity.
- Bar gaps accept `[leading, trailing]` in CSS pixels. This lets histograms inset both edges of a bucket.
- One-sided bands use `[seriesIdx, null]` to fill toward either visible scale limit.
- `focus.promote` draws the focused series or its band group last.

See [bar and point display values](../paths-disp.md) and [high/low bands](../README.md#highlow-bands).

### Rendering fixes

- Band fills no longer bleed into strokes. Dense linear paths handle gaps at pixel boundaries more accurately.
- `series.alignGaps` controls which side of a gap loses the interpolated segment. Large gap lists no longer exceed the JavaScript call stack.
- Linear, stepped, and spline paths preserve isolated samples between `null` values and at the edges of the data.
  Strokes show as points. Area and band fills show as narrow strips.
- Points on fill-only series inherit the area color by default.
- Hover markers align with canvas points at fractional pixel ratios and after a resize or axis layout change.

## Cursor, selection, and zoom

- A drag can continue outside the plot and across another synchronized chart. The original plot retains control of the drag.
- Cursor locks stay in sync after a plot rejoins a sync group. In mode 2, cursor sync uses the Y facet by default.
- `cursor.drag.setRange` receives the proposed bounds before snapping. It can replace the bounds or cancel the change for one scale.
- `u.setRange(key, min, max)` is the positional equivalent of `u.setScale(key, {min, max})`. Pass `null` for either bound to recalculate it.
- Two explicit bounds lock the range. A manual Y zoom survives an X zoom, series toggles, redraws, and resizes.
- Programmatic ordinal ranges retain fractional indices. For example, `[-0.5, 2.5]` leaves half a slot on either side of three categories.
- Explicit zooms no longer have a `1e-16` minimum span. For example, `u.setRange('x', 1e-20, 3e-20)` now works on a linear axis. Transformed endpoints must still be distinct.
- `cursor.trackDists` exposes per-series distances through `cursor.dists` without requiring focus effects.

See [scale and zoom behavior](../README.md#scale-opts) and [differences between data modes](../data-modes.md).

## Legends and tooltips

### Layout and styling

- A small, self-contained renderer reuses DOM rows by series identity. Compact 12px text and a background highlight distinguish the focused series.
- CSS Grid supports `legend.side` on all four sides. `asTable` selects table (`true`) or inline (`false`) layout independently of the value formatter.
- `transpose: true` displays series as columns and named values as rows. Transposed tables use CSS subgrid.
- `legend.mount` receives a populated legend before the first plot layout. Applications can measure it and call `u.setSize()` in the same commit.
- With zero initial dimensions, the legend still mounts. The first draw and `ready` wait for a positive width and height.

### Live values and statistics

- A built-in tooltip can show cursor values while the regular legend shows statistics. Each component has its own `useValues` and `asTable` options.
- `useValues: false` selects `series.value` for one value per series. With `useValues: true`, each participating Y series supplies `series.values` for named columns.
- Statistics refresh after data, series, or range changes, not on each cursor move.
- `filter`, `sort`, and `limit` support proximity filters, ranking, and pagination. `u.setLegend({})` reapplies selection without recalculating statistics.
- `tooltips` supports different fields for different series. Only one tooltip appears at a time. The first configuration with a hit wins.
- Tooltips flip at viewport edges, follow the page color scheme, and allow text selection while the cursor is locked.

See [tooltips and statistics legends](../tooltip.md) and [initial size and legend](../README.md#initial-size-and-legend).

## Scales and axes

### Range calculation

- `scale.auto` controls when data or X changes trigger a new range. `scale.scan` controls how uPlot obtains the data limits.
- Custom scanners can use `uPlot.scan()`. Fixed range arrays with two explicit bounds skip the scan by default.
- Experimental `scale.axis` selects bounds and a tick increment together for compatible linear numeric scales. `axis.ramp` and `axis.exact` control the interval count.
- Hard limits, soft limits, zero proximity (`range.zeroIf`), and padding have an explicit order of precedence. `range.flat` handles nearly constant data.
- `asinh` scales adapt their linear threshold to the data. An explicit threshold or callback can override this behavior.
- Log scales respect soft limits and partial magnitudes. `axis.logExp` supports fractional tick increments in exponent space.

### Layout and padding

- Each layout selects ticks once per axis. Vertical axes fit their labels by default. Horizontal axes opt in with `size: uPlot.axisSize`.
- Left and right `[min, max]` padding bounds reserve space for labels that extend past the plot. Top and bottom tuples use only `min`.
- Automatic sizing accounts for multiline labels and rotated single-line labels on the bottom axis with the default alignment.
- `batch()` completes pending layout before it returns. Identical size and pixel ratio requests no longer trigger redundant work.

### Floating-point rounding and tick selection

- Increment rounding now compares a value with the nearest grid point. This replaces `fixFloat()`, which searched decimal strings for runs of zeros or nines.
- `roundDec()` compares values with the decimal midpoint instead of adding a bias to every calculation. Decimal ties round away from zero.
- Numeric axes no longer reject a tick interval because the integer and fractional parts need more than 17 digits combined. Selection now uses pixel spacing and floating-point resolution at the scale bounds.
- For example, both X and Y axes retain ticks near `1e18`. A range of `1e-20` to `1.4e-20` can show five ticks at `1e-21` intervals.
- Tick generation stops safely if adding the increment cannot produce a larger number. The wider range does not add precision to JavaScript `Number` values.

See the [rounding investigation](precision-regressions.md#grid-aware-rounding-and-range-policy) and [numeric axis regression tests](../../test/precision-scales.mjs).

### Numeric formatting
- Numeric axis labels use the precision of the visible ticks. The default number formatter uses English separators without constructing `Intl.NumberFormat` objects.
- `uPlot.fmtNum(value, fractionDigits)` now accepts a fixed precision. For the same precision as a numeric axis, pass `uPlot.numDec(splits)` as the second argument.
  **Breaking change:** `values.map(uPlot.fmtNum)` now uses the array index as the precision. Replace it with `values.map(v => uPlot.fmtNum(v))`.
- `opts.fmtNum` overrides numeric formatting for one chart. Explicit axis and series formatters still take precedence.
- `uPlot.numDec`, `uPlot.numSplits`, `uPlot.logSplits`, and `uPlot.asinhSplits` expose the built-in precision and tick helpers.

See [numeric range policy](../README.md#numeric-range-policy), [axis layout and padding](../README.md#axis-layout--padding), and [numeric formatting](../README.md#numeric-formatting).

## Time zones and DST

- Time axes handle more local and named time-zone transitions correctly, including non-hour offset changes. Zoned dates report corrected `getTimezoneOffset()` values.
- `uPlot.tzDate()` accepts a `Date` or a timestamp in milliseconds. Local dates avoid unnecessary conversions. Time-zone formatters initialize on demand.
- `axis.nice.dst` realigns multi-hour ticks to local midnight across DST changes. Set it to `false` for uniform elapsed-time intervals.
- `axis.nice.first` optionally includes month starts in multi-day tick sequences. Multi-year ticks align to years divisible by the increment.

## Performance and memory

- Rounding to common tick intervals takes about 80% less time in a [Node microbenchmark](#rounding-microbenchmark). This measures the rounding helpers, not a full chart draw.
- Faster linear path construction, fewer `Path2D` copies, and less DOM allocation during cursor movement.
- Redraws reuse valid extrema, paths, and label measurements. `uPlot.join()` does less work for tables with matching X columns.
- By default, uPlot retains data but discards paths until `redraw(false)`, a focus repaint, or a change in series visibility.
  Set `cache.paths: true` to retain paths from the first draw. Set `cache.paths: false` to discard paths after every draw.
- `cache.paths` and `cache.data` independently control what uPlot retains after a draw. `u.clearCache()` releases either or both without a redraw.
- Data disposal is for static charts. Interactions, resizing, and pixel ratio changes can require the original data.
- `destroy()` releases data and path caches without modifying caller-owned arrays. Repeated calls have no effect.

See [cache retention](../README.md#cache-retention).

## Canvas and embedding

- `dom.uplot: false` makes the canvas the root and omits all other built-in DOM. Axes can still draw on the canvas.
- `dom.over`, `dom.under`, and `axis.dom` omit individual elements for lightweight charts and interactive sparklines.
- `opts.pxRatio`, `u.pxRatio`, and `u.setPxRatio()` control bitmap resolution independently of CSS size. A 480 × 240 chart at ratio 4 exports at 1920 × 960.
- `opts.ctxAttrs` passes attributes to the Canvas 2D context. uPlot recovers from canvas context loss.
- **Document Picture-in-Picture:** A chart can mount directly in a [Document PiP window](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API). Drag tracking, tooltip placement, scroll, and resize use the chart's own document and window. See [#1161](https://github.com/leeoniya/uPlot/issues/1161).

## Plugins and TypeScript

- `series.dataIdx` and `series.points.bbox` let each series define its own hit test and hover geometry without replacing chart-wide callbacks.
- A heatmap and a scatter overlay can share one plot. Each plugin selects its own hits and tooltip fields. An exemplar can take priority over its cell.
- Plugin `opts` callbacks run in order before chart initialization. Each plugin can modify the options or return replacement options for the next plugin.
- More consistent callback behavior reduces redundant calls. TypeScript declarations cover faceted and partial data, synchronization messages, nullable values, and callback results.

## Demos and reusable plugins

These plugins and examples live under `demos/`. They are separate from the core API.

| Plugin | Examples |
| --- | --- |
| [Bar charts](../../demos/lib/barChartPlugin.md) | [Bar chart plugin](../../demos/bar-chart-plugin.html), [grouped and stacked bars](../../demos/bars-grouped-stacked.html), horizontal bars, group hover, and [automatic value labels](../../demos/bars-values-autosize.html) |
| [Heatmaps](../../demos/lib/heatmapPlugin.md) | [Dense and sparse cells with scatter exemplars](../../demos/heatmap-cells.html), logarithmic buckets, histogram adapters, and [XY aggregation](../../demos/heatmap-aggregation.html) |
| [Scatter and bubble charts](../../demos/lib/scatterPlugin.md) | [Variable sizes, per-point colors, and spatial hit tests](../../demos/scatter.html) |
| [Pan and zoom](../../demos/lib/panZoomPlugin.md) | [Wheel zoom](../../demos/zoom-wheel.html) and configurable drag and wheel behavior on axes and plots |
| [Candlesticks](../../demos/lib/candlestickPlugin.js) | [Candlesticks, hollow candles, and OHLC with linked navigation](../../demos/candlestick.html) |

Other new or revised examples:

- [Native stacking](../../demos/stacked-series.html) and [zero-value comparisons across libraries](../../demos/stacked-series-index.html).
- [Live tooltip with statistics legend](../../demos/legend-tooltip.html), [proximity filtering and ranking](../../demos/legend-selection.html), and [responsive layouts](../../demos/resize.html).
- [Label rotation](../../demos/axis-label-rotation-line.html), [aligned ticks](../../demos/axis-range-aligned.html), [range policies](../../demos/axis-range-policies.html), and [zoom resets](../../demos/zoom-reset-range.html).
- [Time zones and DST](../../demos/timezones-dst.html), [logarithmic time axis](../../demos/log-time-axis.html), and [adaptive asinh scales](../../demos/arcsinh-scales.html).
- [Smoothing and outlier detection](../../demos/data-smoothing.html) with LOESS and mean or quantile GAMs, [decimation](../../demos/decimation.html), and [reduction accuracy](../../demos/reduction-accuracy.html).
- [Schottky spectrum from CERN](../../demos/schottky-spectrum/index.html) and [high-resolution PNG export](../../demos/issues/issue-20-export-pxratio.html).

### Developer tooling

- [Automated tests](../../test/README.md) cover core behavior, rendering snapshots, plugins, demos, and tooling.
- The [benchmark suite](../../bench/index.html) includes chart lifecycle, hover, and memory measurements. A separate [dashboard workload](../../bench/dashboard/README.md) compares 20 charts at once.
- The benchmark runner can compare the local build with the pinned `1.6.32` release. `npm run bench:legend` measures the legend separately.

## Migration notes

### Removed or deprecated APIs

| Previous usage | Migration |
| --- | --- |
| `series.auto` or `facet.auto` | Use `scan` on the series or facet. The old names remain deprecated aliases. `scale.auto` is still current. |
| `cursor.drag.setScale` | Use `cursor.drag.setRange`. The boolean alias remains available. The `u.setScale()` method is not deprecated. |
| `range.min.mode` or `range.max.mode` | Remove `mode`. See [soft-limit migration](../README.md#soft-limit-migration) for policies that need a custom range function. |
| Padding callbacks | Replace each callback with a number, `null`, or `[min, max]` bounds. |
| `axis.size(u, values, axisIdx, cycleNum)` | Remove `cycleNum`. Each active axis receives one call per layout. Horizontal callbacks now receive a label array. |

### Behavior changes to check

| Area | Upgrade notes |
| --- | --- |
| Axis width | Set `size: 50` to retain the former fixed vertical width. |
| Numeric locale | For browser-locale formatting, supply `opts.fmtNum`. The default now uses English separators. |
| Gaps and cached paths | Treat `nullGaps`, its pairs, filtered point indices, and native path geometry as read-only. Copy them before edits. |
| Isolated points | To hide all canvas markers, use `points: {show: false, filter: null}`. `show: false` alone preserves isolated samples. |
| Non-live legend | An active tooltip makes the regular legend non-live. Set `useValues` to `false` for scalar statistics or `true` for named statistics. Otherwise, only labels and markers appear. |
| Plugin initialization | Move code that needs DOM, the context, or chart methods from `opts` to `hooks.init`. |
| [Hooks and option callbacks](../README.md#hooks-and-option-callbacks) | Do not change the same chart from `init`, `ready`, or other hooks and callbacks. Nested calls can lose updates or trigger feedback loops. Two synchronous exceptions apply. The regular `legend.mount` can call `setSize()` after measurement. For data-dependent ticks or labels, `hooks.setData` can call `redraw(false, true)`. |
| Custom CSS | Review grid placement, legend selectors, and assumptions about `.u-wrap`. Without a title or visible legend, the root can be the wrapper. |
| Native stacking | In mode 1, nonempty `stack.groups` owns all bands. The chart ignores explicit bands and band edits. |
| Manual Y zoom | To fit Y to a new X window after a manual Y zoom, also call `u.setRange('y', null, null)`. |

## Review notes

These notes are for release preparation, not the announcement.

- [ ] **Measure speed and memory against the release.** The initial estimate was 40% faster with less memory. Do not publish that number without a workload and results. Compare `uplot` and `uplot-release` under identical conditions. Record the browser, hardware, chart dimensions, data size, timings, and memory metric. The checked-in [results](../../bench/results.json) still describe `1.6.24`.
- [ ] **Keep join results separate.** [Commit `a395be33`](https://github.com/leeoniya/uPlot/commit/a395be33) reports a 1.2–1.6× speedup for `uPlot.join()`, not overall chart rendering.
- [ ] **Verify Document PiP in a browser.** [Commit `11f1d988`](https://github.com/leeoniya/uPlot/commit/11f1d988) covers direct mounting, not moving an initialized chart. Do not promise cross-window cursor sync, automatic PiP pixel ratio updates, or mouse release outside the PiP window. `u.setPxRatio()` refreshes the ratio from the mount window. The [second-document tests](../../test/dom-factories.mjs) use Happy DOM.
- [ ] **Keep the DST claim specific.** The initial targeted run at `a0e22dd5` reported 1,146 passes, 0 failures, and 12 TODOs. The [DST tests](../../test/time-axis-dst.mjs) track repeated midnights, gaps across midnight, and date-line shifts in two timestamp units. This was not a full-suite run.
- [ ] **Review compatibility before choosing the version.** Check the [public declarations](../../dist/uPlot.d.ts), custom themes, plugin initialization, and range policies against `1.6.32`. Keep experimental options distinct from stable APIs.
- [ ] **Refresh the draft before release.** Review commits after `a0e22dd5`, update the comparison point, and select the demos to feature in the announcement.

Terminology: use **canvas-only**, not **DOM-less**. The canvas is still a DOM element. Use **Document PiP** for chart windows, distinct from video-only PiP.

### Rounding microbenchmark

The [rounding benchmark](../../scripts/bench-rounding.mjs) normally compares against `443333f`. For this run, the in-memory copy used `1.6.32` and replaced the tag's DOM import with `const domEnv = false;` for Node.
Both versions used the same increment metadata. Results are median nanoseconds per call over nine alternating samples after warmup on Node v26.15.1.

| Workload | `1.6.32` | `a0e22dd5` | Time reduction |
| --- | ---: | ---: | ---: |
| `incrRound`, common grids | 254.6 | 47.8 | 81.2% |
| `incrRoundUp`, common grids | 240.7 | 48.6 | 79.8% |
| `incrRoundDn`, common grids | 268.4 | 49.9 | 81.4% |
| `roundDec`, typical inputs | 34.6 | 21.3 | 38.5% |
| `rangeNum`, normal and flat ranges | 588.7 | 118.8 | 79.8% |

The 80% estimate covers only the first three rows. The range policy also changed, so the `rangeNum` result does not isolate rounding costs.
The tiny-grid nearest-rounding and near-flat range workloads produced different checksums. Use the regression tests for correctness, not the benchmark checksums.
