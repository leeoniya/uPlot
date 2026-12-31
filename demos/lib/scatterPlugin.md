# Scatter and bubble plugin

`scatterPlugin()` configures native point rendering for a mode-2 chart.
It disables connecting lines and optionally adds Flatbush hover selection.
The caller supplies data, scales, facets, styles, axes, and legend formatting.
Each chart needs a separate plugin instance.

## Uniform scatter points

This example belongs in a module under `demos/`:

```js
import uPlot from '../dist/uPlot.esm.js';
import { scatterPlugin } from './lib/scatterPlugin.js';

const chart = new uPlot({
  mode: 2,
  width: 600,
  height: 400,
  legend: {live: false},
  scales: {x: {time: false}},
  series: [null, {stroke: 'red', fill: 'red'}],
  plugins: [scatterPlugin({points: {size: 5, width: 0}})],
}, [null, [[1, 2, 3], [3, 1, 4]]], document.body);
```

## Configuration

- `include` and `exclude` accept a `Set` of series indices. Both default to `null`, so the plugin selects all data series (indices 1 and higher).
- `include: new Set([2, 4])` selects only series 2 and 4. `exclude: new Set([1])` selects all data series except series 1. If both are set, `include` takes precedence.
- `points` supplies common `series.points` defaults. Per-series point configuration takes precedence, except for `points.paths`.
- `points.shape` selects circles (`1`, the default) or squares (`2`). TypeScript exposes these values as `uPlot.Series.PointShape.Circle` and `.Square`.
- `points.size` and `disp.size` specify the outer diameter or square side length in CSS pixels. This size includes the outline.
- `disp` passes native display descriptors to `uPlot.paths.points()`. It supports colors, CSS sizes, and scale-backed sizes.
- `batch` defaults to `false`, with or without `disp`. Points paint individually in data or filter order.
- `hover` defaults to `false`. This setting adds no spatial index or hover hooks.
- With `hover: true`, the plugin selects a point and supplies default bounds for its cursor marker. It does not configure series focus.
- With `hover: true` and `tooltip: true`, the plugin prepends a transposed tooltip to `opts.tooltips`. You can pass a [tooltip configuration](../../docs/tooltip.md) instead of `true`. By default, the plugin adds no tooltip.

The plugin owns `series.paths` and `series.points.paths` for the selected initial series.
It defaults `points.show` to `true` and point fill to the series fill.
Pixel alignment defaults to zero unless the chart or series specifies it.
The caller must set `mode: 2` before chart construction.

## Batched points

`batch: true` constructs each point once and shares one `Path2D` between the fill and stroke of each group.
If the configuration includes `disp.fill`, its color defines each group.
Otherwise, `disp.stroke` defines the groups.
Without color descriptors, all points share one group.

All points in a group must use the same fill and stroke. A null color suppresses that channel.
The first drawn member supplies the other style for the group.
The builder does not detect or support mismatched combinations within a group.
Omitted descriptors use the uniform point styles.

Each group needs one paint call per enabled channel.
Different groups can use the same counterpart color without copying or combining their paths.
All fills paint before all strokes.
With `disp`, point groups paint in primary palette order, not point order.
Continuous color arrays use a cached palette in first-occurrence order.

```js
scatterPlugin({
  batch: true,
  points: {size: 10, width: 0},
  disp: {
    fill: {
      kind: 2,
      values: (u, seriesIdx) => [['green', 'orange', 'red'], u.data[seriesIdx][2]],
    },
  },
});
```

Batching can change overlap order, translucent opacity, and antialiased edges.
It does not inspect color alpha or canvas alpha.
The [scatter demo](../scatter.html) enables batching for opaque uniform points and level colors.
Bubbles retain individual painting.

The native builder also accepts `uPlot.paths.points({batch, disp})` without this plugin.
Its default is `true` without `disp` and `false` with `disp`.
An explicit `batch: false` disables batching even without `disp`.

## Bubbles

This plugin configuration uses the third data column for size:

```js
scatterPlugin({
  hover: true,
  points: {width: 1},
  disp: {
    size: {
      scale: 'size',
      range: [1, 61],
      values: (u, seriesIdx) => u.data[seriesIdx][2],
    },
  },
});
```

The caller defines `scales.size` and binds the size column through `series.facets[2]`.
The [scatter demo](../scatter.html) uses a square-root scale so circle area is proportional to population.
Native `disp.size` clips bubbles strictly to the plot.
Native per-point painting preserves translucent overlaps.

## Hover lifecycle

With `hover: true`, the plugin sets `series.dataIdx` on each selected series.
`u.cursor.idxs[seriesIdx]` contains the data index for the hit, or `null` for a miss.
The plugin leaves `cursor.dataIdx` and the hit tests for other series unchanged.

The plugin sets `tooltip.series` to match the series it selects with `include` or `exclude`.
If the selection is empty, the plugin adds no tooltip.
If you add or remove a series, the tooltip stays with the original scatter series, not their old indices.

The cursor must be inside the plot and inside the circle or square.
For scale-backed `disp.size`, the point builder includes bubbles whose centers lie just outside the plot.
Only the part inside the plot accepts a hit.
For overlapping points, selection prefers the smallest point, then the nearest center, then the last point the builder visits.
The builder visits points in data or filter order, even with `batch: true`.

By default, `series.points.bbox` gives the marker the full bounds of the hit point, even at a plot edge.
The bounds include the outline and pixel alignment. Positions use CSS pixels from the top left of the plot.
A miss gives the marker zero width and height.
If the configuration supplies `series.points.bbox` or `cursor.points.bbox`, the plugin keeps that callback. The series callback takes precedence.
The plugin does not change `cursor.points.size`.

Each draw reserves one Flatbush slot per data point in each visible, selected series.
The point builder records bounds in canvas coordinates. Skipped points have empty slots and cannot produce hits.
The plugin uses one range per series to map slots to data indices. It does not store a separate ID per point.
For a different selection, return a new filter array. The array cannot contain more entries than the series has data points.
On `u.destroy()`, the plugin releases its references to the Flatbush index and the filter arrays.

The first cursor query inside the plot finishes the new index.
All selected series share the result for the same cursor position until the next draw.
A redraw does not make the plugin call `setCursor` for a stationary pointer.
The next cursor update uses the new index, even at the same position. Both pointer movement and `u.setCursor()` update the cursor.
