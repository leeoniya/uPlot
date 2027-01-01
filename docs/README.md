### Documentation

- [Installation](#installation)
- [Data Format](#data-format)
- [Data Modes: Aligned and Faceted](data-modes.md)
- [Basics](#basics)
- [Hooks and option callbacks](#hooks-and-option-callbacks)
- [Initial Size and Legend](#initial-size-and-legend)
- [Numeric Formatting](#numeric-formatting)
- [Date Formatting](#date-formatting)
- [Optional DOM](#optional-dom)
- [Live Legend Selection](investigations/legend-selection.md)
- [Tooltip and Stats Legend](tooltip.md)
- [High/Low Bands](#highlow-bands)
- [Series, Scales, Axes, Grid](#series-scales-axes-grid)
- [Multiple Scales & Axes](#multiple-scales--axes)
- [Scale Opts](#scale-opts)
  - [Numeric Range Policy](#numeric-range-policy)
  - [Soft-limit Migration](#soft-limit-migration)
- [Axis & Grid Opts](#axis--grid-opts)
- [Axis Layout & Padding](#axis-layout--padding)
- WIP: [#48](https://github.com/leeoniya/uPlot/issues/48)

---
#### Installation

```html
<link rel="stylesheet" href="dist/uPlot.min.css">
<script src="dist/uPlot.iife.min.js"></script>
```

---
#### Data Format

uPlot supports aligned data (`mode: 1`, the default) and per-series faceted data (`mode: 2`).
The example and alignment requirements below describe mode 1.
[Data Modes](data-modes.md) compares their data shapes, facet configuration, ordering, cursor behavior, selection, and automatic ranging.

```js
let data = [
  [1546300800, 1546387200],    // x-values (timestamps)
  [        35,         71],    // y-values (series 1)
  [        90,         15],    // y-values (series 2)
];
```

**Data updates:** After you write to a reusable buffer, call `u.setData(data)` with the same arrays. No copy is necessary. Until the next `setData()` call, uPlot assumes that the data stays unchanged. `redraw()` alone does not signal a data change.

uPlot maintains a revision counter, `u.dataRev`, that starts at 0. Each `setData()` call increments it before the `setData` hook, even with `resetScales: false`. Series insertion, series removal, and data disposal also increment it. A plugin can compare revisions to detect changes between draws.

Mode 1 uses the columnar data format shown above.

- X values must be unique numbers in ascending order.
- A Y column holds numbers, `null` for explicit gaps, or `undefined` for missing samples.
- The X and Y arrays must have equal lengths. They can be empty or contain one sample.

By default, x-values are assumed to be [unix timestamps](https://en.wikipedia.org/wiki/Unix_time) (seconds since 1970-01-01 00:00:00) but can be treated as plain numbers via `scales.x.time = false`.
JavaScript uses millisecond-precision timestamps, but this precision is rarely necessary on calendar-aware `time: true` scales/plots, which honor DST, timezones, leap years, etc.
For sub-second periods, it's recommended to set `time: false` and simply use ms offsets from 0.
If you truly need calendar-aware ms level precision, simply provide the timestamps as floats, e.g. `1575354886.419`.
[More info...](https://github.com/leeoniya/uPlot/issues/60#issuecomment-561158077).

Alignment can increase storage for series with different X values.
In mode 1, each Y column needs an entry for every X value across all series.
Mode 2 keeps separate X arrays and needs no such padding, but its interaction and ranging behavior differs.

This does not mean that all series must have identical x-values - just that they are alignable.
For instance, it is possible to plot [series that express different time periods](https://leeoniya.github.io/uPlot/demos/time-periods.html), because the data is equally spaced.

For unaligned or unordered data, see [mode 2 and its current behavior](data-modes.md).

`uPlot.join(tables, nullModes)` aligns tables by X value. For each Y column, `nullModes[tableIdx][seriesIdx]` selects how the join treats gaps:

- `0` (Remove) replaces each explicit `null` with `undefined`.
- `1` (Retain, the default) keeps explicit `null` values and leaves alignment gaps as `undefined`.
- `2` (Expand) extends each explicit `null` through adjacent `undefined` values when the X columns differ. This includes input values and alignment gaps.

If all X columns match, the join introduces no alignment gaps. Unless X needs reordering, Retain and Expand return the original Y columns without reading their values. Remove searches only ordinary Y arrays. It copies an array only after it finds a `null`. Typed Y arrays cannot contain `null`.

`join()` samples X order. If the sample detects disorder, the join sorts X and reorders the Y columns with it. The sample does not guarantee detection of every out-of-order pair.

---
#### Basics

```js
let opts = {
  title: "My Chart",
  id: "chart1",
  class: "my-chart",
  width: 800,
  height: 600,
  series: [
    {},
    {
      // initial toggled state (optional)
      show: true,

      spanGaps: false,

      // in-legend display
      label: "RAM",
      value: (self, rawValue) => rawValue == null ? '' : "$" + rawValue.toFixed(2),

      // series style
      stroke: "red",
      width: 1,
      fill: "rgba(255, 0, 0, 0.3)",
      dash: [10, 5],
    }
  ],
};

let uplot = new uPlot(opts, data, document.body);
```

- `id` and `class` are optional HTML attributes to set on the chart's container `<div>` (`uplot.root`).
- The required `width` and `height` options specify the size of the plot and axes in CSS pixels. They exclude the title and legend.
- `spanGaps` can be set to `true` to connect `null` data points.
- For a series to be rendered, it **must** be specified in the opts; simply having it in the data is insufficient.
- All series' options are optional; `label` will default to "Value" and `stroke` will default to "black".
- `width` is the series' line width in CSS pixels.
- `stroke`, `width`, `fill`, and `dash` map directly to Canvas API's [ctx.strokeStyle](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/strokeStyle), [ctx.lineWidth](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/lineWidth), [ctx.fillStyle](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/fillStyle), and [ctx.setLineDash](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/setLineDash).

#### Series gaps

For linear, stepped and spline paths, `series.gaps` accepts a fixed list or a callback. Each `[from, to]` pair specifies an interval in canvas pixels along the X axis. List the intervals in ascending pixel order. A fixed list replaces the detected gaps. Use a callback for gaps that move with the data or scale.

**Breaking change:** The callback input `nullGaps` and its pairs are read-only. Return `nullGaps` unchanged or return a new list. To change an endpoint, replace the pair too. A shallow copy of the list still shares its pairs.

```js
gaps: (u, si, i0, i1, nullGaps) => {
  if (nullGaps.length == 0)
    return nullGaps;

  const [from, to] = nullGaps[0];
  return [[from - 1, to], ...nullGaps.slice(1)];
}
```

Equal intervals preserve the default stroke breaks and isolated samples. `[]` removes all detected gaps. `spanGaps: true` skips gap detection and the callback entirely.

For each linear, stepped or spline series, the applicable callbacks run in this order: `gaps → fillTo → points.show → points.filter`. The gap callback can receive an empty list. Both point callbacks receive the final intervals. When uPlot reuses a cached path, it skips `gaps` and `fillTo` but still calls `points.show` and `points.filter`.

For dense linear paths, uPlot draws one vertical envelope per output column. A `null` between valid samples in the same column does not split the envelope. With default gaps, a leading or trailing `null` still breaks the stroke between columns. Gap callbacks and isolated markers use the original samples, not the envelope.

`uPlot.addGap()` modifies its destination list and can update its last pair. Use a separate mutable list for additional gaps. See [missing-data.js](../demos/missing-data.js).

#### Isolated points

An isolated sample has no line segment on either side. For example, in `[2, null, 3, 4, null, 5]`, only `2` and `5` are isolated. With the default gap settings, linear, stepped and spline paths mark these samples even with `points.show: false`.

If only one valid sample remains, there is no line segment to align or extend across gaps. The default filter marks that sample for all `alignGaps` and `spanGaps` settings.

The default `points.filter` treats a callback result of `false` the same as a literal `false`. A result of `true` shows all markers. For custom markers, draw on `u.ctx` in `points.show` and return `undefined`. A custom `points.filter` receives that `undefined` as its `show` argument.

The default filter can return the cached indices of isolated samples. To change the selection in `points.paths`, copy the indices first with `filtIdxs.slice()`.

To hide all canvas markers, use `points: { show: false, filter: null }`. This leaves area and band fills intact. A custom `points.filter` can select specific indices instead.

A custom `series.paths` builder can return `isolated` with the original data indices for the default point filter. In mode 1, a band between two series can also use these indices to fill a strip between the two samples.

For band strips, return `flags: 1` (clip the fill) or `3` (clip both) on the first edge. Return the `band` clip on the second edge. Both edges must supply `isolated` arrays. Return `[]` for an edge with no isolated samples. To disable strips, omit `isolated` or return `null` on either edge. For a fill with a color map, specify a `band.fill` or `series.fill` color for the strips.

For fills to a baseline, include the strips in `fill` so translucent areas blend only once. If the strips extend into gaps, return a separate `fillClip` for the fill. Strokes and bands between two series still use `clip`. If the same series also fills to another series, return the contour without baseline strips in `bandFill`.

#### Point colors and path reuse

After `points.show` and `points.filter`, uPlot resolves point colors for the point builder or a cursor marker. Without either consumer, the draw skips these callbacks. Cursor movement reuses the colors from the draw. A legend marker can request its own colors before the first draw.

Series and point `stroke` and `fill` callbacks can return `null` or `undefined`. By default, the point outline inherits the resolved series stroke. Between draws, `u.series[i].points.stroke(u, i)` returns that stroke for a visible series. To evaluate the current input instead, call `u.series[i].stroke(u, i)`. An explicit `points.stroke` runs independently. A nullish outline color uses the series fill.

Create a native point builder with `uPlot.paths.points(options)` and use it in `series.points.paths`, directly or through a wrapper. At that stage, the point colors are ready. For custom drawing in `points.show`, set the canvas styles yourself.

Treat native builder results and their paths as read-only. A builder can return the same geometry on a later draw. To add geometry, copy the path first with `new Path2D(path)`. A shallow copy of the result still shares the original paths.

The native point builder caches one path per series. An unfiltered path takes priority. Once cached, it survives filtered draws until invalidation. Otherwise, the builder can reuse a filtered path for the same index bounds and the same array from `points.filter`.

If the selection changes, return a new array. Do not change the previous array in place. Builders with `each`, `disp` or `batch: false` do not cache point geometry.

---
#### Hooks and option callbacks

**Except for the two layout requests below, do not change the same chart from hooks or option callbacks.** This includes setters, `redraw()`, `batch()`, `clearCache()`, and `destroy()`.
A hook can run before uPlot finishes an update. A nested change can overwrite pending work, leave stale bounds, or trigger a feedback loop.
uPlot does not detect these calls or guarantee another draw.

- Use hooks, including `init` and `ready`, to read chart state, update external UI, or install event listeners. Draw hooks can paint on `u.ctx` and must restore its state.
- Treat callback inputs as read-only unless the API specifies a writable destination. Read-only methods such as `valToPos()` are safe.
- uPlot can retain callback results. The same array or object means the result is unchanged. For changed contents, return a new array or object.
- Plugin `opts` callbacks can change the supplied options before initialization.

Two synchronous calls can affect layout in the same commit:

- **`legend.mount` → `u.setSize()`**: The regular `legend.mount` callback can measure the legend and supply the size for the [first layout](#initial-size-and-legend). This exception does not apply to `tooltip.mount`.
- **`hooks.setData` → `u.redraw(false, true)`**: If new data changes tick positions or labels without a change in scale bounds, the hook can request axis recalculation. The [heatmap plugin](../demos/lib/heatmapPlugin.js#L218) does this before layout.

Call setters directly from application code or event handlers. Synchronous changes to scale ranges and series visibility share the next scheduled commit.

For an immediate commit, use `u.batch(fn)`. uPlot calls `fn(u)` and commits pending work before `batch()` returns.
Hooks run at their usual points. For example, `setData` hooks run inside `setData()`, and `draw` hooks run during the commit.
If you used `batch(fn, true)`, [remove the second argument](investigations/react-deferred-batch-hooks.md#migration). uPlot no longer queues hooks.

If an update depends on a hook result, schedule it outside the current call, for example with `queueMicrotask()`.
If the chart already has the desired state, skip the update. Deferral alone does not prevent feedback loops, including between synchronized charts.

---
#### Initial Size and Legend

If the regular legend is visible, uPlot appends the [populated legend](tooltip.md#initial-legend-contents) to `u.root` and calls `legend.mount(u, el)` once.
For every initial size, this callback runs before the first plot layout and canvas bitmap resize.

- **Measure at mount:** `legend.mount` can measure `el` or the space that CSS gives `.u-wrap`. A synchronous `u.setSize({width, height})` call in this callback takes effect in the same commit.
- **Wait for a measurement:** With `width: 0, height: 0`, the legend still mounts. uPlot defers layout, bitmap resize, the first draw, and `ready` until `u.setSize()` supplies two positive dimensions. A `ResizeObserver` can pass the `contentRect` of `.u-wrap` to `u.setSize()`.

`u.status` stays `0` from the start of initialization through the first draw. uPlot sets it to `1` just before the `ready` hook.

Live values can be wider than their placeholders. This grid reserves `16rem` for a right-side legend (`legend.side: 1`) so value changes do not resize the plot.
The `auto` rules override the inline dimensions of `.u-wrap` to prevent a resize loop. CSS controls the size that the observer measures.

```css
.uplot.my-chart {
  width: 100%;
  height: 360px;
  grid-template-columns: max-content minmax(0, 1fr) 16rem;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
}
.my-chart > .u-wrap { width: auto !important; height: auto !important; }
```

The [resize demo](../demos/resize.html) compares `ResizeObserver`, measurement at mount, and CSS Grid layouts.
It pairs a live tooltip with right-side table legends that have zero, one, or two stats columns.

---
#### Numeric Formatting

Default numeric labels use English formatting, independent of the browser locale: `1,234.5`, not `1.234,5`.
This replaces the previous locale-dependent defaults. Default numeric formatting no longer constructs `Intl.NumberFormat` objects.

- `uPlot.fmtNum(value)` and default legend values use comma grouping and up to three fractional digits.
- `uPlot.fmtNum(value, fractionDigits)` uses exactly that many fractional digits. For example, `uPlot.fmtNum(1234.5, 2)` returns `"1,234.50"`. Zero requests an integer.
- Numeric axes use the same precision for all visible ticks. Above 100 fractional digits, both `uPlot.fmtNum` and numeric axes use scientific notation.
- Decimal rounding uses the shortest decimal representation, so ties round away from zero without `toFixed()` residue.

`Array.map` passes the index as the second argument. For default precision, use `values.map(v => uPlot.fmtNum(v))` instead of `values.map(uPlot.fmtNum)`.

For custom axis labels, use `uPlot.numDec(splits)` to get the precision of the visible ticks.
Like the default axis, this example converts negative zero to zero:

```js
opts.axes[1].values = (u, splits) => {
  const dec = uPlot.numDec(splits);
  return splits.map(v => v == null ? '' : `${uPlot.fmtNum(v === 0 ? 0 : v, dec)} ms`);
};
```

`opts.fmtNum(value, fractionDigits?)` sets the default numeric formatter for one chart.
Numeric axes pass the number of fractional digits that the visible ticks need.
Above 100 fractional digits, the axis uses scientific notation instead of the callback.
Legends and tooltips pass only the value. The option does not change time labels or the static `uPlot.fmtNum`.
Explicit `axis.values` and `series.value` callbacks take precedence.

This example uses the browser locale and reuses one `Intl.NumberFormat` per precision:

```js
const formats = new Map();

opts.fmtNum = (value, fractionDigits) => {
  let format = formats.get(fractionDigits);
  if (!format) {
    format = new Intl.NumberFormat(undefined, {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format;
    formats.set(fractionDigits, format);
  }
  return format(value);
};
```

---
#### Date Formatting

Time axes use `opts.fmtDate` to compile both a single `axes.values` template and the templates in a breakpoint table.
With `values: "{HH}:{mm}"`, the axis compiles the template once and reuses the formatter for each tick.
In mode 1, `series.value` templates on time scales also use `opts.fmtDate`.

`uPlot.tzDate()` looks up the local timezone name only on the first call with an explicit zone.
For a zoned date, an omitted or `null` zone keeps its calendar fields.
With the explicit local zone name, `uPlot.tzDate()` returns a native `Date` for the same instant.
`UTC` and `Etc/UTC` need no additional per-zone formatter.

---
#### Optional DOM

The `dom` options control which chart elements uPlot creates. All flags default to `true` and apply only during construction.

| Option | Effect of `false` |
| --- | --- |
| `dom.over` | Omits `.u-over`. Disables the built-in cursor, hover points, local plot mouse interaction, and over-layer selection. |
| `dom.under` | Omits `.u-under` and disables under-layer selection. |
| `dom.uplot` | Makes the canvas the root. Suppresses all other built-in DOM, including the title, legend, cursor, selection, and axis rectangles. |
| `axes[i].dom` | Omits that axis's `.u-axis` rectangle. Preserves axis drawing and layout. |

Selection requires its chosen layer: `select.over: true` uses `.u-over`, and `false` uses `.u-under`. uPlot does not move selection to another layer.
Cursor and series synchronization remain available without `.u-over`. Existing synchronization filters still apply.

A canvas-only chart can still show axes:

```js
const opts = {
  width: 300,
  height: 120,
  dom: { uplot: false },
  scales: { x: { time: false } },
  series: [{}, { stroke: "blue" }],
};
```

For a sparkline without axes, the additional option is `axes: [{ show: false }, { show: false }]`.
With `dom.uplot: false`, `u.root === u.ctx.canvas`. The canvas retains the `.uplot` class, `id`, and custom class.
`setSize()`, `setPxRatio()`, and `destroy()` operate on that canvas.

An interactive sparkline can retain only the root, canvas, and overlay:

```js
const opts = {
  width: 150,
  height: 30,
  dom: { under: false },
  legend: { show: false },
  select: { show: false },
  axes: [{ show: false }, { show: false }],
  scales: { x: { time: false } },
  series: [{}, { stroke: "blue" }],
};
```

When no title or visible legend exists, the root div also serves as `.u-wrap`. This removes the nested wrapper even without explicit `dom` options.
A missing overlay or underlay has the value `null` in `u.over` or `u.under`.

Without `.u-over`, `u.rect` returns `null` without measuring the canvas or firing a `syncRect` hook.
With `.u-over`, rectangle measurement is unchanged. Only cursor-enabled charts expose `u.syncRect()` and invalidate the rectangle cache on scroll and window resize.

Plugin `opts` callbacks run in plugin order on a copy of the constructor options, before option-dependent initialization.
Each callback can modify the options or return replacement options for the next callback.
The provisional `self` object has `uid` and `status`, but no chart DOM, canvas context, or chart methods.
The constructor uses the final options to initialize that same object and create the DOM.
Use `hooks.init` to access the chart DOM and [read chart state](#hooks-and-option-callbacks).

For a merged root, `u.root.querySelector(".u-wrap")` returns `null` because the root itself is the wrapper.
A root-inclusive lookup is `u.root.matches(".u-wrap") ? u.root : u.root.querySelector(".u-wrap")`.
Borders and padding belong on an external host, not the merged root or canvas.

---
#### High/Low Bands

Each entry in `opts.bands` names its edges by series index: `[fromSeriesIdx, toSeriesIdx]`. The series need not be adjacent.
This example fills from the high line toward the low line. The sample line is not a band edge.

```js
const opts = {
  series: [
    {},
    {label: "High", stroke: "green"},
    {label: "Sample", stroke: "black"},
    {label: "Low", stroke: "green"},
  ],
  bands: [{series: [1, 3], fill: "rgba(0, 255, 0, .2)"}],
};
```

`dir: -1` (the default) fills toward the Y minimum. `dir: 1` fills toward the Y maximum.
With `[1, null]`, there is no second edge. The default `series.fillTo` extends the fill to that visible scale limit.

**Breaking change:** `setBands(bands)` replaces `addBand()`, `setBand()`, and `delBand()`. Pass the complete list. For each `fromSeriesIdx`, uPlot paints the bands in list order. To clear all explicit bands, pass `[]`.

```js
u.setBands([{series: [1, 3], fill: "rgba(0, 255, 0, .2)"}]);
u.redraw(false);
```

`setBands()` copies the list and clears the cached series and point paths. It retains the data and does not schedule a draw. The next draw rebuilds the paths, even with `redraw(false)`. For color changes alone, use a `band.fill` callback and `redraw(false)` to reuse the paths.

If a mode-1 plot has at least one group in `stack.groups`, the stack groups own all chart bands. The plot ignores `opts.bands` and `setBands()`, even when the stack generates no bands.

When you show or hide a stack member in the legend or with `setSeries()`, uPlot recalculates the stack before the next draw.
Only visible members contribute. uPlot updates the automatic bounds of the affected Y scale and preserves [locked ranges](#scale-opts).

For `dir: 1` or `dir: -1`, uPlot rebuilds the bands between consecutive visible members in group order.
For `dir: 0`, bars use separate baselines for positive and negative values instead of bands.
The API does not guarantee the identity of generated band objects across updates.

---
#### Series, Scales, Axes, Grid

uPlot's API strives for brevity, uniformity and logical consistency.
Understanding the roles and processing order of `data`, `series`, `scales`, and `axes` will help with the remaining topics.
The high-level rendering flow is this:

1. `data` is the first input into the system.
0. `series` holds the config of each dataset, such as visibility, styling, labels & value display in the legend, and the `scale` key along which they should be drawn. Implicit scale keys are `x` for the `data[0]` series and `y` for `data[1..N]`.
0. `scales` reflect the min/max ranges visible within the view. All view range adjustments such as zooming and pagination are done here. If not explicitly set via opts, `scales` are automatically initialized using the `series` config and auto-ranged using the provided `data`.
0. `axes` render the ticks, values, labels and grid along their `scale`. Tick & grid spacing, value granularity & formatting, timezone & DST handling is done here.

You may have noticed in the previous examples that `series` and `axes` arrays begin with `{}`.
This represents options/overrides for the `x` series and axis.
They are required due to the way uPlot sets defaults:

- `data[0]`, `series[0]` and `axes[0]` represent & inherit `x` defaults, e.g:

  - `"x"` scale w/ `auto: true`
  - temporal
  - hz orientation, bottom position
  - larger minimum tick spacing

- `data[1..N]`, `series[1..N]` and `axes[1..N]` represent & inherit `y` defaults, e.g:

  - `"y"` scale w/ `auto: true`
  - numeric
  - vt orientation, left position
  - smaller minimum tick spacing

While somewhat unusual, keeping x & y opts in flat arrays [rather than splitting them] serves several purposes:

- API & structural uniformity. e.g. `series[i]` maps to `data[i]`
- Hooks receive an unambiguous `i` into the arrays without needing further context
- Internals don't need added complexity to conceal the fact that everything is merged & DRY

More thoughts in [#76](https://github.com/leeoniya/uPlot/pull/76) & [#77](https://github.com/leeoniya/uPlot/issues/77).

---
#### Multiple Scales & Axes

Series with differing units can be plotted along additional scales and display corresponding y-axes.

1. Use the same `series.scale` key.
2. Optionally, specify an additional `axis` with the `scale` key.

```js
let opts = {
  series: [
    {},
    {
      label: "CPU",
      stroke: "red",
      scale: "%",
      value: (self, rawValue) => rawValue == null ? '' : rawValue.toFixed(1) + "%",
    }
    {
      label: "RAM",
      stroke: "blue",
      scale: "%",
      value: (self, rawValue) => rawValue == null ? '' : rawValue.toFixed(1) + "%",
    },
    {
      label: "TCP",
      stroke: "green",
      scale: "mb",
      value: (self, rawValue) => rawValue == null ? '' : rawValue.toFixed(2) + "MB",
    },
  ],
  axes: [
    {},
    {
      scale: "%",
      values: (self, ticks) => ticks.map(rawValue => rawValue.toFixed(1) + "%"),
    },
    {
      scale: "mb",
      values: (self, ticks) => ticks.map(rawValue => rawValue.toFixed(2) + "MB"),
      side: 1,
      grid: {show: false},
    },
  ],
};
```

- `side` is the where to place the axis (0: top, 1: right, 2: bottom, 3: left).


#### Axes for Alternate Units

Sometimes it's useful to provide an additional axis to display alternate units, e.g. °F / °C.
This is done using dependent scales.

```js
let opts = {
  series: [
    {},
    {
      label: "Temp",
      stroke: "red",
      scale: "F",
    },
  ],
  axes: [
    {},
    {
      scale: "F",
      values: (self, ticks) => ticks.map(rawValue => rawValue + "° F"),
    },
    {
      scale: "C",
      values: (self, ticks) => ticks.map(rawValue => rawValue + "° C"),
      side: 1,
      grid: {show: false},
    }
  ],
  scales: {
    "C": {
      from: "F",
      range: (self, fromMin, fromMax) => [
        (fromMin - 32) * 5/9,
        (fromMax - 32) * 5/9,
      ],
    }
  },
```

- `from` specifies the scale on which this one depends.
- `range` converts `from`'s min/max into this one's min/max.

---
#### Scale Opts

`scale.auto` controls whether a data or X change requests a new range. `scale.scan` controls how uPlot obtains the data limits for a requested calculation.

uPlot calls `scan()` and `range()` on the live scale (`this` is `u.scales[key]` for ordinary functions). The scale keeps its previous bounds until all range callbacks finish. Use the arguments to `range()` for the new data limits or the new bounds of the parent scale. Do not use `this` for temporary results.

For example, `y: { auto: false }` calculates the initial Y range but keeps it on X zoom. To fit Y to the new view, call `u.setRange('y', null, null)`. Neither calculation calls `y.auto()`.

To skip the data scan, use `scan: false`. A static `range` array with two fixed bounds skips the scan by default:

```js
let opts = {
  scales: {
    "%": {
      auto: false,
      range: [0, 100],
    }
  },
}
```

`u.setRange(scaleKey, min, max)` and `u.setScale(scaleKey, {min, max})` use the same bounds.
Two explicit bounds bypass the range scan and `scale.range()`. Each `null` bound requests calculation under the `scale.scan` and `scale.range` policy.
If only one bound is `null`, the explicit bound stays exact for that request.
If the calculated bound crosses the explicit bound, uPlot rejects the request and keeps the previous bounds and lock state.

Two explicit bounds lock the scale, even if they match the current view. This also applies to initial `min` and `max` and to drag zoom.
A legend toggle, a redraw, or a resize preserves the locked range. An X zoom still fits automatic Y scales but preserves a manual Y zoom.

If you lock a tick-aware range or pan it without changing its span, the designated axis keeps its automatic tick increment.
A pan moves the viewport, not the tick values. A zoom or a change in axis length restores ordinary tick selection.
An initial explicit range has no automatic increment to retain.

To resume automatic ranging on a scale, pass `null` for either bound. To fit Y to a new X window immediately, request both changes together:

```js
u.setRange('x', start, end);
u.setRange('y', null, null);
```

By default, double-click, `u.setData(data)`, and `u.setRange('x', null, null)` reset both scales. A Y scale with `auto: false` requires its own reset.
A static `range: [min, max]` supplies the reset bounds. It does not lock the scale.

`auto: false` does not disable `scale.axis` or set a fixed asinh threshold. Even with explicit bounds, adaptive asinh can require data. To fix the threshold at 1, use `asinh: 1`.

On ordinal X (`distr: 2`), explicit bounds are index coordinates, not X data values.
Both methods keep valid fractional bounds even outside the data indices.
For example, `u.setRange('x', -0.5, 2.5)` leaves half an index of space on each side of three data points.

Explicit zooms have no absolute minimum span. On a linear scale, `[1e-20, 3e-20]` is a valid window.
A nonlinear scale still needs endpoints that remain distinct after its transform.
A zoom can display data without axis ticks if no grid value falls within the window.

For built-in regular grids, increment selection uses at least one CSS pixel of spacing. This bounds tick generation without restricting the zoom.
The default time grid stops at one millisecond. Custom sub-millisecond increments use numeric timestamps because `Date` cannot distinguish them for labels.

With `cursor.drag.setRange: true` (the default), drag zoom snaps ordinal X bounds to integer indices.
A `cursor.drag.setRange` callback receives ordered bounds before any snapping.
On ordinal X, the callback receives continuous index coordinates.
A valid numeric `[min, max]` pair sets the final bounds without further snapping. A `null` result cancels the change for that scale only.
Other scale operations do not call this callback.

```js
let opts = {
  cursor: {
    drag: {
      x: true,
      setRange: (u, scaleKey, min, max) => {
        if (scaleKey != "x")
          return [min, max];

        return [
          Math.floor(min / 10) * 10,
          Math.ceil(max / 10) * 10,
        ];
      },
    },
  },
};
```

The default x scale is temporal, but can be switched to plain numbers. This can be used to plot functions.

```js
let opts = {
  scales: {
    "x": {
      time: false,
    }
  },
}
```

A scale's default distribution is linear `distr: 1`, but can be switched to indexed/evenly-spaced.
This is useful when you'd like to squash periods with no data, such as weekends.
Keep in mind that this will prevent logical temporal tick baselines such as start of day or start of month.

```js
let opts = {
  scales: {
    "x": {
      distr: 2,
    }
  },
}
```

##### Numeric Range Policy

`Range.Config` controls ordinary numeric ranging through `uPlot.rangeNum()` and tick-aware numeric ranging through `scale.axis`.
Both rangers use the same anchor precedence:

1. Hard limits.
2. Active explicit soft anchors.
3. Zero-proximity anchors from `zeroIf`.
4. Padding.

Each side accepts `hard`, `soft`, and `pad`. There is no `mode` property or implicit `soft: 0`.
An omitted or null `soft` supplies no soft anchor.
Ordinary numeric ranging defaults to `pad: 0.1` per side. Tick-aware ranging defaults to `pad: 0`, so the data can touch an outer tick.
To request clearance on one side, set its `pad` to a fraction of the raw data span. For example, `max: {pad: 0.01}` requests at least 1% above the maximum.
The outer ticks enclose the padded range, so the actual clearance can be larger.
Supply `pad` and `zeroIf` as finite, nonnegative numbers, not strings. If you set both hard limits, `min.hard` must be less than `max.hard`.
Malformed range options have no defined result.

An explicit `soft` is an exact preferred endpoint, subject to hard limits:

- `min.soft` is active exactly when `rawMin >= min.soft`.
- `max.soft` is active exactly when `rawMax <= max.soft`.

If data crosses a soft endpoint, that anchor becomes inactive and normal padding applies, subject to hard limits and `zeroIf`.
An active anchor overrides padding on its side. Soft activation does not depend on padded bounds or tick positions.
For example, `min.soft: 10` anchors the minimum at `10` for raw data `[20, 100]`.
For raw data `[5, 100]`, the same soft anchor is inactive.

The top-level `zeroIf` defaults to `0.1` when omitted or null. A value of `0` disables proximity anchoring.
The proximity rule uses raw extrema and `rawSpan = rawMax - rawMin`, before padding, hard clipping, or flat-range normalization:

- For nonnegative data, zero qualifies when `rawMin <= zeroIf * rawSpan`.
- For nonpositive data, zero qualifies when `-rawMax <= zeroIf * rawSpan`.

Hard limits and active explicit soft anchors take precedence over zero proximity.
Null soft limits do not disable `zeroIf`. Zero can still occur through ordinary padding or tick selection when proximity anchoring is disabled.

```js
const range = {
  min: { soft: null, pad: 0.1 },
  max: { soft: 100, pad: 0.1 },
  zeroIf: 0.1,
};
```

Tick-aware ranging resolves anchors before one tick-grid selection. It has no natural-grid prepass or retry to determine soft activation.
Anchored sides ignore even huge padding values whose multiplication by the raw span overflows. Unanchored padding requirements still apply.
Active endpoints must align with the selected built-in increment for tick-aware ranging.
For flat zero data, an explicit upper zero endpoint uses a negative fallback. Explicit zero endpoints on both sides retain the positive fallback.
The positional `rangeNum(min, max, mult, zeroAffinity)` form uses `mult` as padding. Its `zeroAffinity` flag enables or disables the default zero affinity.
The [axis-ranging policy](investigations/minimal-axis-ranging-plan.md#minimum-range-padding) explains tick-aware padding and unsupported inputs.

##### Logarithmic Range Limits

On numeric log scales (`distr: 3`, `time: false`), `range` uses the same hard limits and soft activation rules.
Use positive limits. The scale ignores nonpositive soft limits.
On each side without an active soft limit, the scale uses its normal log bounds before hard clipping.
The linear options `pad` and `zeroIf` do not apply.

As on linear scales, `flat` defaults to `1e-7`. Set `flat: 0` to disable the relative threshold.
If `max - min <= flat * max`, the log scale calculates automatic bounds from the rounded midpoint.
If those bounds exclude data, the scale uses the original extrema instead.
Soft limits still use the raw data. Hard limits still clip the result.
The linear cutoff of `1e-24` does not apply. For example, `[1e-30, 1e-29]` spans a full decade.

For example, `range: { min: { soft: 5 }, max: { soft: 80 } }` gives these base-10 bounds:

- Data `[6, 70]` keeps both limits: `[5, 80]`.
- Data `[2, 70]` crosses only the lower limit: `[1, 80]`.
- Data `[1, 100]` crosses both limits: `[1, 100]`.

A partial range such as `[null, 80]` fixes the upper bound and leaves the lower bound automatic.
If hard limits leave no distinct log positions, the scale has no display range.

##### Soft-limit Migration

`Range.SoftMode` and `Range.Limit.mode` are removed. The following changes apply to range configuration:

| Previous configuration | Migration |
| --- | --- |
| `mode: 0` | Remove `mode` and omit `soft`, or set `soft: null`. |
| `mode: 1` | Remove `mode` and retain `soft`. |
| `mode: 2` or `mode: 3`, with nonzero `soft` | There is no direct equivalent. If the old conditional behavior is necessary, use a custom range function. |
| Old default `soft: 0, mode: 3` | Remove both fields. The default `zeroIf: 0.1` replaces this policy. |

The new zero-proximity policy uses raw data, not padded bounds or a natural tick grid. It does not promise identical legacy bounds.
An explicit `soft: 0` now requests a preferred zero endpoint whenever data stays on that side of zero, regardless of distance.

If the old configuration used `mode: 0` to avoid zero anchoring, also set `zeroIf: 0`.
This disables proximity anchoring, but does not forbid a zero endpoint from padding or tick selection.

---
#### Axis & Grid Opts

Most options are self-explanatory:

```js
let opts = {
  axes: [
    {},
    {
      show: true,
      label: "Population",
      labelSize: 30,
      labelFont: "bold 12px Arial",
      font: "12px Arial",
      gap: 5,
      size: 50,
      stroke: "red",
      grid: {
        show: true,
        stroke: "#eee",
        width: 2,
        dash: [],
      },
      ticks: {
        show: true,
        stroke: "#eee",
        width: 2,
        dash: [],
        size: 10,
      }
    }
  ]
}
```

- `size` reserves space for the ticks, gap, and tick labels. `labelSize` reserves separate space for the axis title. In this example, the fixed axis width is 50 + 30 = 80 CSS pixels.
- `gap` is the space between axis ticks and `values`.

Customizing the tick/grid spacing, value formatting and granularity is somewhat more involved:

```js
let opts = {
  axes: [
    {
      space: 40,
      incrs: [
         // minute divisors (# of secs)
         1,
         5,
         10,
         15,
         30,
         // hour divisors
         60,
         60 * 5,
         60 * 10,
         60 * 15,
         60 * 30,
         // day divisors
         3600,
      // ...
      ],
      // [0]:   minimum num secs in found axis split (tick incr)
      // [1]:   default tick format
      // [2-7]: rollover tick formats
      // [8]:   mode: 0: replace [1] -> [2-7], 1: concat [1] + [2-7]
      values: [
      // tick incr          default           year                             month    day                        hour     min                sec       mode
        [3600 * 24 * 365,   "{YYYY}",         null,                            null,    null,                      null,    null,              null,        1],
        [3600 * 24 * 28,    "{MMM}",          "\n{YYYY}",                      null,    null,                      null,    null,              null,        1],
        [3600 * 24,         "{M}/{D}",        "\n{YYYY}",                      null,    null,                      null,    null,              null,        1],
        [3600,              "{h}{aa}",        "\n{M}/{D}/{YY}",                null,    "\n{M}/{D}",               null,    null,              null,        1],
        [60,                "{h}:{mm}{aa}",   "\n{M}/{D}/{YY}",                null,    "\n{M}/{D}",               null,    null,              null,        1],
        [1,                 ":{ss}",          "\n{M}/{D}/{YY} {h}:{mm}{aa}",   null,    "\n{M}/{D} {h}:{mm}{aa}",  null,    "\n{h}:{mm}{aa}",  null,        1],
        [0.001,             ":{ss}.{fff}",    "\n{M}/{D}/{YY} {h}:{mm}{aa}",   null,    "\n{M}/{D} {h}:{mm}{aa}",  null,    "\n{h}:{mm}{aa}",  null,        1],
      ],
  //  splits:
    }
  ],
}
```

- `space` is the tick selection target in CSS pixels. A smaller target selects smaller divisors. It also accepts `(self, axisIdx, scaleMin, scaleMax, dim) => space`, where `dim` is the plot dimension along the axis in CSS pixels. The `incrs` callback receives the original target. Standard increment selection uses at least one CSS pixel, regardless of the `splits` callback. Final spacing can be smaller after overflow padding.
  For horizontal tick-aware ranging (`scale.axis`), `space` or its callback must supply a finite, positive target. The callback receives raw extrema, not display bounds.
- `ramp` controls the interval count for tick-aware ranging. It accepts finite, nonnegative numbers and defaults to `1`. With `ramp: 0`, the default splitter returns both endpoints.
- `exact` defaults to `false`. The default splitter puts ticks at both ends of the automatic range. It can adjust the count to fit the data more closely.
  On short vertical axes, it can omit alternate ticks without removing either endpoint or a tick at zero. For example, `75, 80, 85, 90, 95` becomes `75, 85, 95`.
  To align grids across independent Y axes, set `exact: true` and use the same `ramp` on each axis. Padding can change the increment but not the requested count.
- `incrs` are divisors available for segmenting the axis to produce ticks. can also be a function of the form `(self) => divisors`.
- `splits` accepts an array of tick positions or a callback `(self, axisIdx, scaleMin, scaleMax, foundIncr, foundSpace, forceMin = false) => number[]`.
  - With tick-aware ranging, `scale.axis` selects the axis that determines the bounds and increment. Its `splits` callback receives the final bounds, increment, spacing and `forceMin: true`, even for one interval. Custom splits can change the number and positions of ticks without changing the bounds.
  - To use ordinary ranging with custom `splits`, omit `scale.axis`. Explicit `incrs` and explicit vertical `space` also select ordinary ranging.
  - `uPlot.numSplits` starts linear ticks at the first multiple of `foundIncr` at or above `scaleMin`. With `forceMin` set to `true`, ticks start at `scaleMin`, as in the [latency histogram demo](../demos/latency-heatmap.html). For ordinal axes, the callback receives the full viewport. `uPlot.numSplits` limits forced ticks to the visible index range.
  - `uPlot.logSplits` uses the logarithmic base of the scale and the `axis.logExp` option. It ignores `forceMin`.
  - `uPlot.asinhSplits` uses the asinh threshold of the scale. `forceMin` applies only when the entire range is in the linear region.
  - For whole-year increments, the built-in time axis places ticks on January 1 in years divisible by the increment. For example, a five-year increment on a 2026–2040 axis gives ticks in 2030, 2035 and 2040.
- `nice` controls calendar adjustments in the built-in time-axis splits. Its defaults are `{dst: true, first: false}`.
  - `dst: true` adjusts multi-hour ticks for typical one-hour DST changes. A half-hour change can leave ticks offset by 30 minutes. `false` keeps uniform elapsed-time intervals. Day-based ticks retain their local-midnight correction with either setting.
  - `first: true` enforces month-start ticks for multi-day increments and removes a preceding tick if the spacing is too small. `false` continues the cadence across month boundaries without forcing a tick on the first. Monthly and yearly increments are unchanged.
- `values` can be:
  - an array of tick labels.
  - a callback `(self, splits, axisIdx, foundSpace, foundIncr) => labels` that formats the tick values in `splits`.
  - for a time axis, a [date template](#date-formatting) or a table of templates with breakpoints.
- `emph` highlights selected labels, ticks, and grid lines without adding splits. See the [axis emphasis demo](../demos/axis-emphasis.html).
  - `emph: {show: true, stroke: 'blue', width: 2}` highlights zero on numeric axes.
  - On time axes, `show: true` highlights ticks at the exact start of the next larger unit in the chart time zone. The units are milliseconds, seconds, minutes, hours, days, months, and years. For example, six-hour ticks highlight midnight. Daily and weekly ticks highlight the first of the month. Yearly ticks have no automatic emphasis.
  - For other selection rules, use `show: (u, value, idx, splits) => boolean`. To calculate emphasis, uPlot calls `show` once per split before it filters or formats labels. The callback receives a number or a `Date` in the chart time zone. `splits[idx]` retains the original numeric value, even for a hidden label.
  - `font` changes the selected labels, not the line height. `stroke`, `width`, and `dash` override the corresponding tick and grid styles. The border keeps its own style.

**Axis callback reuse:** uPlot reuses splits when the scale bounds, selected increment, `forceMin`, and asinh threshold stay the same. For custom `splits` callbacks, the minimum and actual pixel spacing must also match. After `setData()`, uPlot calls custom `splits` again on the next layout. On ordinal charts, `setData()` forces a refresh because the same indices can refer to different values.

A pan can change the scale bounds but leave the same ticks in view. If the splits and selected increment match the previous layout, uPlot skips `emph.show` and reuses the formatted values. Axes with a label filter still run `filter` and `values` because the filter can depend on visible data or pixel spacing.

If `splits`, `values`, or `emph.show` depends on other state, call `u.redraw(false, true)` after that state changes. For example, the [label rotation demo](../demos/axis-label-rotation-line.html) refreshes the Y labels when you change units.

---
#### Axis Layout & Padding

The physical side determines the axis defaults, not the scale key. An X axis on the left or right is vertical. All sizes in the table are in CSS pixels.

| Axis side | Default `size` | Default `labelGap` | Default `labelSize` |
| --- | --- | --- | --- |
| Right (`1`) or left (`3`) | Fits the ticks, gap, and selected tick labels | 8 | Font size in `labelFont` + `labelGap` |
| Top (`0`) or bottom (`2`) | 50 | 0 | 30 |

If you omit `size` or set it to `null` or `undefined`, uPlot uses the default for that side.

For a fixed width or height on any side, set `size` to a number in CSS pixels. For automatic height on a horizontal axis, set `size: uPlot.axisSize`.

**Axis titles:** Without a title (`axis.label`), uPlot reserves no title space. With a title, `labelGap` sets the gap between the title and the tick labels. `labelSize` reserves space for both the title and this gap, separate from `size`.

The default vertical `labelSize` uses the nominal `px` size in `labelFont`, not the tick font (`axis.font`). If uPlot cannot read a `px` size from `labelFont`, it uses 12 CSS pixels for the font size. It then adds the actual `labelGap`. For example, `labelFont: "16px Arial"` and `labelGap: 0` give a default `labelSize` of 16. An explicit `labelSize` sets the total title space. A value of `0` reserves none.

To keep the former vertical title spacing, set `labelGap: 0` and `labelSize: 30`.

A title can span several lines separated by `\n`. The lines are `lineGap` times the `labelFont` size apart, and extra lines stack away from the plot. The default vertical `labelSize` fits only one line, so set `labelSize` to fit a taller title. The default of 30 on the top or bottom fits two lines of a 12px font.

**Size callbacks:** On either orientation, uPlot calls `axis.size(self, values, axisIdx)` once per active axis per layout. `values` contains the formatted tick labels, or `[]` if there are no ticks. A callback can add space to the automatic size:

```js
size: (u, values, i) => uPlot.axisSize(u, values, i) + 10
```

Layout resolves baseline padding first. It selects ticks once per axis. The order depends on the heights of the active horizontal axes.

**Only fixed horizontal heights** (including the default):

1. uPlot reserves the horizontal heights to determine the final plot height.
2. uPlot selects and formats vertical ticks at that height, then measures vertical axis widths.
3. uPlot selects and formats horizontal ticks at the remaining width.

**At least one horizontal size callback** (including `uPlot.axisSize`):

1. uPlot reserves numeric vertical widths and 50 CSS pixels for each vertical axis with a size callback. It adds title space separately.
2. uPlot selects and formats all horizontal ticks at this provisional width before it calls any size callback.
3. uPlot measures horizontal heights to determine the final plot height. The horizontal callbacks cannot rely on that height yet.
4. uPlot selects and formats vertical ticks at the final height, then measures vertical axis widths.

**Automatic sizing:** The automatic axis size includes the visible ticks, gap, and selected tick labels. Outer padding is separate. The width of a vertical axis can change as its tick labels change. To keep the former fixed width, set `size: 50` on the vertical axis.

Automatic sizing and tuple overflow support only `align: 0` and `alignTo: 1`. They support unrotated multiline labels and rotated single-line labels on bottom axes. Fixed sizes and custom size callbacks support other alignments.

**Outer padding:** `padding` lists the sides in top, right, bottom, left order. If you omit `padding`, all four sides use their defaults. A `null` entry uses the default for that side. uPlot applies default padding once per physical side, not once per axis.

| Side | Default for an occupied side | Default for an empty side |
| --- | --- | --- |
| Left or right | 12 CSS pixels | With an occupied top or bottom: 25 CSS pixels. Otherwise: 0. |
| Top or bottom (unchanged) | 0 | With an occupied left or right side: 17 CSS pixels. Otherwise: 0. |

A number sets fixed padding for that side. For example, `padding: [null, null, null, 0]` removes the left padding but keeps the other defaults.

A `[min, max]` tuple replaces the default for that side. Before tick selection, uPlot reserves `min`. Top and bottom tuples use only `min`. On the left and right, uPlot increases padding for horizontal tick labels that extend beyond the final axis widths. The padding stays within the tuple bounds. A finite maximum can allow label clipping.

Top and bottom padding stay fixed after ticks. Overflow does not select or format ticks again, so final horizontal spacing can be smaller than the `axis.space` target.

Plot dimensions must remain positive after axis sizes and padding. Behavior for nonpositive plot dimensions is undefined.

**Occupied sides:** Only visible, active axes count. For each such axis:

- The default size for either orientation counts toward its side, as does any positive numeric `size`.
- A size callback counts regardless of its return value. This includes `uPlot.axisSize`.
- With `size: 0`, only a title with a positive `labelSize` makes the axis count.

For a grid-only axis, use numeric `size: 0` without an axis title reservation. To hide the axis and its grid, use `show: false`.

**Compatibility:** In `1.6.32`, uPlot called `axis.size` with `null` for `values` during initialization on both orientations. It passed arrays during layout. The current callback runs only during layout and no longer receives `cycleNum`. The array can contain strings, numbers, and `null` entries.

For a fixed height, use `size: 50` instead of `size: () => 50`. With a horizontal size callback, uPlot selects horizontal ticks before it measures vertical axes. This can change tick counts and tick-aware bounds.

Replace padding callbacks with numbers, `null`, or `[min, max]` bounds. The [axis autosize demo](../demos/axis-autosize.html) shows automatic sizing and tuple padding.

**Layout commit:** `setSize()` updates `self.width` and `self.height` immediately. Until commit, `self.bbox`, coordinate transforms, and DOM geometry retain the previous completed layout. All `self.bbox` fields stay zero until the [first plot layout](#initial-size-and-legend). `batch()` completes its pending layout synchronously before it returns. A previously queued commit draws again only if there is new work.

`setPxRatio()` updates `self.pxRatio` immediately. Font scaling and path invalidation use the final requested ratio at commit. Cancelled ratio changes retain the existing fonts and paths unless another change invalidates them.

Identical `setSize()` or `setPxRatio()` requests are no-ops. For an explicit axis and layout refresh, call `redraw(false, true)`. The `setSize` hook still reports outer size updates and internal plot geometry or axis changes. Identical requests do not trigger this hook.

`redraw(true, true)` also rebuilds series paths and refreshes automatic ranges. If the data and index window stay the same, built-in scanners can reuse cached extrema. Pending data or X-range updates retain their normal invalidation behavior. Custom scanner and range callbacks still run. After in-place data edits, call `u.setData(u.data)` to invalidate the extrema.

Multiple size changes before a commit produce one `setSize` notification, even if the final size matches the previous layout.

**Axis fonts:** The `font`, `labelFont`, and `emph.font` options accept CSS font strings. For fonts with a `px` size, `u.axes[i]` stores each font as `[canvasFont, canvasPx, cssPx]`.

**Canvas state:** uPlot invalidates its canvas state cache only when it resets the canvas backing store. Callbacks must preserve `self.ctx` state. Automatic sizing measures label widths on a separate canvas. Unrotated horizontal sizing needs only the label height.

By default, an axis reuses widths for matching formatted values from the previous layout, even if the ticks move. The axis discards widths for labels that leave the view. A pixel ratio change invalidates all widths.

With `emph.font`, the axis reuses widths until it runs `values` again or the pixel ratio changes. Sizing and padding share those measurements.

See [axis sizing performance](investigations/axis-size-performance.md) for zoom and data update measurements.

#### Cache Retention

By default, uPlot retains data but discards series and point paths after each draw. It starts to retain paths for the rest of the chart's lifetime on the first of these events:

- A call to `redraw(false)` or `redraw(false, true)`.
- A focus change that dims other series or changes the paint order (`focus.alpha != 1` or `focus.promote`).
- A change in series visibility, including a legend click or a call to `setSeries()`.

The first such draw can rebuild paths. Later draws reuse valid paths. Data and geometry changes still invalidate paths.

uPlot treats `series.width` as fixed after initialization. A direct change does not invalidate cached paths and can cause rendering artifacts on the next draw.

| Option | Effect |
| --- | --- |
| `cache: { paths: true }` | Retain paths from the first draw. |
| `cache: { paths: false }` | Discard paths after every draw, even after a legend click, focus change, or `redraw(false)`. |
| `cache: { data: false }` | Discard data without changing the path policy. |
| `cache: { paths: false, data: false }` | Discard both categories after every draw. |

The `paths` category includes the [cached point path](#point-colors-and-path-reuse) and its filter array, if any.

The `data` category includes [display colors and point sizes](paths-disp.md#cache-contract). Builders reuse these values even with `cache.paths: false`. On each path rebuild, uPlot recalculates bar spacing, gap boundaries, and isolated samples.

`clearCache()` discards all categories immediately. It does not schedule a redraw or change the retention policy. An explicit selector discards only categories set to `true`:

```js
u.clearCache({ paths: true }); // Paths only.
u.clearCache({ data: true });  // Data only.
u.clearCache({});              // Nothing.
```

Data disposal replaces retained columns with empty arrays while preserving the dataset structure, including mode-2 facets. It also releases ordinal index arrays and the internal `opts.data` copy. It does not mutate caller-owned arrays, clear the canvas, or reset scale bounds and extrema. A later `setData()` can supply new data for another render.

Data disposal is for non-interactive charts such as sparklines. Cursor interaction, legend toggling, resize, pixel-ratio updates, and other data-dependent features must be disabled. The implementation does not enforce these restrictions yet.

Manual data disposal must occur after rendering. Automatic disposal completes before `ready`. Plugins and callbacks can retain their own references, which this API cannot release.

`destroy()` releases data and path caches regardless of the `cache` configuration.
This includes raw data, cumulative stack data, stack baselines (`_base`), the internal `opts.data` copy, and series and point paths.
Destroy hooks see empty data and cleared path caches. Small axis, legend, and cursor state remains available until garbage collection.

Cleanup does not mutate caller-owned arrays. Repeated `destroy()` calls have no effect. A destroyed chart cannot be reused.

#### Cursor Marker Alignment

Default DOM hover markers share the built-in canvas marker position calculation. This calculation uses the bitmap plot rectangle, `series.pxAlign`, and the canvas point stroke offset.

The DOM position uses the completed canvas-to-CSS scale, without another CSS-pixel rounding step. Hover centers can therefore have fractional CSS coordinates.
Stationary markers update after external resize, axis layout changes, and pixel-ratio changes. Pending size or pixel-ratio requests do not change their displayed geometry before commit.

The alignment target is the canvas marker center, not the series line. Different point and line stroke widths can produce different drawing offsets.
CSS circles and canvas arcs can still differ in antialiasing and border appearance.

`cursor.points.bbox` overrides automatic center alignment and size. Its existing CSS positioning behavior remains unchanged.
Custom point paths with different placement require an explicit bounding-box callback. The default calculation cannot infer arbitrary path geometry.

This change addresses the coordinate mismatch reported in [#1108](https://github.com/leeoniya/uPlot/issues/1108) and [#779](https://github.com/leeoniya/uPlot/issues/779).
