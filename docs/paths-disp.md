# Bar and point display values

`uPlot.paths.bars({disp})` and `uPlot.paths.points({disp})` accept per-datapoint colors through `disp.fill` and `disp.stroke`.
Each color descriptor has this form:

```ts
{
  unit?: 3;
  kind?: uPlot.Series.BarsPathBuilderFacetKind;
  values(u, seriesIdx, idx0, idx1): uPlot.Series.PathBuilderColorValues;
}
```

The `kind` selects the return format, independently of `unit`:

| `kind` | Return format | Meaning |
| --- | --- | --- |
| `1` (Unary) | `T` | One value for the entire series |
| `2` (Discrete) | `[enum, idxs]` | Enum lookup by original data index |
| `3` (Continuous), or omitted | `ArrayLike<T>` | One value per original data index |

Colors, point sizes, and bar `x0`, `y0`, and `y1` use this contract.
Bar `size` supports only Unary.
The builders select readers once per rebuild, without return-shape checks or per-value kind checks.
Unary values do not require data-length arrays.
Colors accept CSS color strings, `CanvasGradient`, and `CanvasPattern`.
A `null` or `undefined` color suppresses that channel for the datapoint.
If a color descriptor is absent, bars use the corresponding series style and points use their normal point style.

The types accept readonly color arrays and other `ArrayLike` color collections.
Bar and point colors use `PathBuilderColorFacet`, whose return type depends on `kind`.
For `kind: 2`, return `[palette, indices]`, not `{palette, indices}`.

## Color arrays

Each array entry corresponds to the original data index, not the visible range.
This example assigns three bar fills and suppresses the second fill:

```js
const fills = ["#4677cc", null, "#cc6644"];
const fill = {
  values: (u, seriesIdx, idx0, idx1) => fills,
};

const barSeries = {
  width: 0,
  paths: uPlot.paths.bars({disp: {fill}}),
  points: {show: false},
};
```

The same descriptor works with `uPlot.paths.points({disp: {fill}})`.
`disp.stroke` accepts the same formats as `disp.fill`.

## Discrete values

The generic `PathBuilderDiscreteValues<T>` type defines the tuple as `[enum: readonly T[], idxs: ArrayLike<number>]`.
For colors, the enum is a palette of colors, `null`, or `undefined`.
The indices correspond to original data indices and can use ordinary or typed arrays.
The cache retains the tuple without conversion or copying.
The descriptor requires `kind: 2`.

If your data already uses a palette, pass the palette and indices directly.
For up to 256 palette entries, use `Uint8Array` for the indices.
This avoids a full pass over the color array after each `setData()` call.

```js
const colors = [
  ["#4677cc", "#cc6644", null, "#4677cc"],
  new Uint8Array([0, 1, 2, 3, 9]),
];

const fill = {
  unit: 3,
  kind: 2,
  values: (u, seriesIdx, idx0, idx1) => colors,
};

const barPaths = uPlot.paths.bars({disp: {fill}});
```

Index `2` selects `null`, so that datapoint has no fill.
Index `9` is outside the palette.
The palette lookup returns `undefined`, so that datapoint also has no fill.
Palette entries `0` and `3` contain the same fill color. Bars and [batched points](#paint-order-and-overlap) share one `Path2D` for that color.
Point sizes and bar `x0`, `y0`, and `y1` accept the same tuple format with numeric enum values.
Discrete indices must select valid numeric entries for point sizes and bar X positions.

## Bar gaps

`gap` specifies insets **per bar** in CSS pixels, not the distance between two bars.
A number `g` is equivalent to `[0, g]`.

For `align: 1` or `align: -1`, `[leading, trailing]` insets the edge at X and the opposite edge, respectively.
These edges follow the bar direction on reversed and rotated X scales.
With `align: 0`, the builder centers the bar on X and uses only the sum of the insets.

`size[0]` sets the requested bar width as a fraction of the column width (default `0.6`).
With both `disp.x0` and `disp.size`, the builder uses the supplied positions and width instead and sets `align: 1`.

The total gap for one bar is the column width minus the requested bar width, plus both insets.
If the total gap is less than one canvas pixel, the builder uses the full column width without either inset.
Otherwise, it subtracts the total gap from the column width.
It then applies the width limits in `size` (default minimum: 1 CSS pixel).

If the total gap is at least one canvas pixel or the maximum width narrows the bar, the builder insets the stroke.
Even without a stroke color, a nonzero `series.width` can reduce the fill width.
Where two full-width bars meet without a gap, their paths share an edge. Half of each stroke extends into the other bar.

`each(u, seriesIdx, idx, left, top, width, height)` reports the bar bounds in canvas pixels before clipping and paint-time alignment.
The bounds include the outer edge of a stroke, even where adjacent bars overlap. A fill-only bar reports the fill rectangle instead.
If neither channel has a paint style, the builder skips the callback. A nonzero value can still produce a fill rectangle with zero height.
The callback runs on path construction, not on a cached repaint. After a style change, rebuild the paths to refresh a hover index.

### Bar pairs and histograms

Both examples use equally spaced X positions without custom `disp` geometry. Each series has a bar at every X, so each column spans one interval.
Each series uses `width: 0` (no stroke) and `pxAlign: 0` (no pixel rounding).
The examples assume that the builder does not collapse the gap or limit the bar width.

**Bar pairs.** One series uses `align: -1` and the other uses `align: 1`. With `size: [0.5]`, each bar spans half a column before insets.
At each X, the two **leading insets add together**. For example, `gap: [1, 0]` on both bars leaves 2 px between them.
With `gap: 1`, the bars touch at X. Between consecutive pairs, the two trailing insets add together.

| `gap` on both series | Between bars at the same X | Between consecutive pairs |
|---|---|---|
| `g` or `[0, g]` | 0 | `2 * g` |
| `[g / 2, 0]` | `g` | 0 |
| `[g / 2, g / 2]` | `g` | `g` |

A smaller size factor leaves extra space between pairs.

**Histogram.** Each bar spans one column before insets. At the boundary between adjacent buckets, two 1.5 px insets leave a 3 px gap:

```js
const barPaths = uPlot.paths.bars({
  align: 1,
  size: [1, Infinity],
  gap: [1.5, 1.5],
});
```

## Bar geometry units

Bar `disp.size` requires `kind: 1` and a scalar return:

```js
const disp = {
  x0: {unit: 2, values: () => [0.1, 0.4, 0.7]},
  size: {kind: 1, unit: 2, values: () => 0.2},
};
```

Previous width callbacks that returned `[width]` must now return `width` and specify `kind: 1`.
Variable bar widths are not supported yet.
A source TODO covers variable widths, including position-dependent widths on logarithmic X scales.

Bar `disp.x0` positions and `disp.size` widths have independent units.
`unit: 1` supplies scale values. `unit: 2` supplies fractions of the plot dimension along the X scale.

For fractional positions, the builder calculates `offset + fraction * dimension` directly.
It uses that projection for bar positions and column-spacing calculations.
It does not create a converted position array or call the inverse scale transform.
Fractions refer to physical plot coordinates, so the X scale transform does not change them.

Scale-value positions still use the ordinary scale projection.
Scale-value widths retain the existing linear-scale assumption and use the difference between the projected width value and zero.
Bar geometry callbacks still run on each path rebuild.
The `x0` and `size` descriptors work together.
The `y0` and `y1` descriptors work together and always supply Y-scale values.
Native stack baselines and fill bands take precedence over these Y descriptors.

With `disp.y0` and `disp.y1`, a `null` or `undefined` start means zero. A `null` or `undefined` end skips the bar.
Before pixel rounding, the builder compares the end value with the active baseline. If the values match, it skips the bar.
For example, a bar from 2 to 0 still draws with `fillTo: 0`.

## Point sizes and bounds

Point options accept `disp.fill`, `disp.stroke`, `disp.size`, and `each`.
They do not add `disp.x` or `disp.y` channels.
Point positions still come from the series data.

Assign the point builder to `series.points.paths`, not `series.paths`.

The point builder reads the `series.points` options.

For direct CSS sizes, the size descriptor accepts `unit?: 3` and any of the three kinds.
Each size is the outer diameter in CSS pixels, including the stroke.

```js
const uniformSize = {kind: 1, values: () => 12};
const discreteSize = {kind: 2, values: () => [[8, 14, 20], new Uint8Array([0, 2, 1, 2])]};
const continuousSize = {kind: 3, values: () => new Float32Array([8, 20, 14, 20])};
```
Each returned entry must be a finite number.
A diameter no greater than the configured stroke width skips the point.
Without a size descriptor, points use the normal `series.points.size`.

The stroke width remains `series.points.width` for all points in the series.
There is no per-point stroke width.

With `disp.size`, the builder clips fills and strokes strictly to the plot rectangle.
This rule applies to direct CSS sizes and scale-backed sizes, even when all returned sizes are equal.
Stroke pixel alignment does not move the clip boundary.
Without `disp.size`, uniform markers retain the expanded clip that lets edge markers extend beyond the plot.
Color-only `disp` also retains this expanded clip.

The `each(u, seriesIdx, idx, left, top, width, height)` callback reports each drawn point during a point builder call.
The bounds use canvas coordinates and include the stroke.
For partially visible points, `each` reports the full bounds, not their intersection with the plot.
For scale-backed `disp.size`, the builder expands the center-culling window by `disp.size.range[1] / 2` CSS pixels on each side.
This includes bubbles with centers just outside the plot, while strict clipping hides their outside portions.
The builder compares mapped centers, including pixel alignment, so nonlinear scales and reversed axes use the same pixel margin.
This window does not change the displayed scale ranges.
Uniform markers, color-only `disp`, and direct CSS sizes still skip centers outside the X or Y scale range.
Points with centers exactly on a scale boundary remain eligible.
The callback has the same arguments as the bar `each` callback.
These bounds support a spatial index for hit detection.

```js
const bounds = new Map();
const diameters = new Float32Array([8, 14, 20]);
const fill = {
  values: () => ["#4677cc", "#cc6644", "#4677cc"],
};

const pointPaths = uPlot.paths.points({
  disp: {
    fill,
    size: {values: () => diameters},
  },
  each: (u, seriesIdx, idx, left, top, width, height) => {
    bounds.set(idx, {left, top, width, height});
  },
});

const pointSeries = {
  paths: () => null,
  points: {
    show: true,
    width: 2,
    stroke: "#222",
    paths: (u, seriesIdx, idx0, idx1, filtIdxs) => {
      bounds.clear();
      return pointPaths(u, seriesIdx, idx0, idx1, filtIdxs);
    },
  },
};
```

This example uses one point series and three datapoints.
The wrapper removes stale bounds before each point builder call.
In this example, the builder paints each point separately and returns `null`.
An application can replace the map with its spatial index.

## Scale-backed point sizes

A size descriptor can reference a native scale instead of returning CSS diameters.
Its `values` callback returns raw scale values in the format that `kind` selects.
For Discrete sizes, the enum contains raw scale values, not CSS diameters.
The builder still transforms each included point's selected value during each draw.
Its `range` gives the CSS outer diameters at the scale minimum and maximum.
The scale uses its normal distribution, including custom `fwd` and `bwd` transforms.

This mode-2 configuration shares a population scale across all participating series:

```js
const bubblePaths = uPlot.paths.points({
  disp: {
    size: {
      scale: 'size',
      range: [1, 61],
      values: (u, seriesIdx) => u.data[seriesIdx][2],
    },
  },
});

const sizeScale = {
  time: false,
  distr: 100,
  fwd: Math.sqrt,
  bwd: v => v * v,
  range: (u, min, max) => [0, max > 0 ? max : 1],
};

const bubbleSeries = {
  facets: [{scale: 'x'}, {scale: 'y'}, {scale: 'size'}],
  paths: () => null,
  points: {show: true, width: 1, paths: bubblePaths},
};
```

Here, `sizeScale` belongs in `options.scales.size`.
Each bubble series uses the third data column for population and binds that column to the `size` facet.
The native scanner finds the shared domain across visible series.
The `values` callback alone does not bind data to a scale for scanning.
In mode 1, a size scale can use an explicit domain or a custom scanner.

The zero-based square-root transform makes circle area proportional to population.
The diameter range includes the 1px outline, so circle diameters span 0–60 CSS pixels before the outline.
A zero population produces no point because its outer diameter equals the stroke width.
The domain fallback avoids division by zero for empty or all-zero data.

The builder maps each raw value through `scale.valToPct()` and clamps the fraction to `[0, 1]`.
It interpolates between the two diameter limits, independently of plot dimensions, scale direction, and scale orientation.
The diameter limits use ascending order: `[minDiameter, maxDiameter]`.
Each returned raw size must be a finite number. Null and undefined sizes are unsupported.
Numeric data, display sizes, and transform results must be finite.
Values must be within the domain of each transform, and options must be valid.
The drawing loops do not validate these inputs.

The descriptor accepts `unit: 1`, or no `unit`, for scale values.
Scale changes update diameters without another `values` call.
Resize and position-scale changes preserve the CSS diameter mapping unless they also change the size domain.
Native autoscaling excludes hidden series, so visibility changes can change bubble sizes.

## Cache contract

Each series has separate caches for bar and point display values.
Charts and series can share a builder without sharing cached values.
If `fill` and `stroke` use the same descriptor, the builder evaluates it once per data revision.
The builders, descriptors, and callbacks for each series must stay the same after construction.

Color and point-size callbacks evaluate the full series range, with `idx0 = 0` and `idx1 = N - 1`.
Here, `N` is the number of datapoints in the series.
The returned collections use original data indices.

Every `setData()` call advances `u.dataRev`, even with the same arrays or `resetScales: false`.
Series insertion and removal also advance the revision.
The builder refreshes the values on the next path build for that series.
Resize, scale changes, and redraws alone reuse cached values.

For scale-backed sizes, the cache retains raw values, not the final CSS diameters.
The builder applies the current size scale during each draw, after center culling.
Culled points do not require size lookup or mapping.
The builder calculates full callback bounds only when `each` exists.
Bar geometry callbacks still run on every path rebuild.

After you update the data, callback results, or external state in place, call `u.setData(u.data)`.
You do not need to copy the arrays or replace the callbacks.

`u.clearCache({paths: true})` does not discard cached display values.
Data disposal and plot destruction release the display cache.

**CAUTION:** Do not use `u.clearCache({data: true})` to refresh display values.
That call disposes the source data.

## Paint order and overlap

With `disp`, the point builder paints directly and returns `null` in both modes:

- `batch: false` (default with `disp`) paints each point separately, fill then stroke, in data order or filter order. It skips suppressed channels.
- `uPlot.paths.points({disp, batch: true})` paints all group fills before any group strokes. Overlapping points can differ in paint order, opacity, and antialiasing.

For bars and batched points, `disp.fill` sets the group color. With only `disp.stroke`, the stroke color sets the group.
Each group shares one path for fill and stroke. The first drawn member supplies the other color, so every member must use the same color pair.
As with points, bar batches can change the opacity where bars overlap.

Without `disp`, the point builder defaults to `batch: true`. It returns a paths object with one shared path for the plot to paint.
`batch: false` paints each point separately and returns `null` even without `disp`.
