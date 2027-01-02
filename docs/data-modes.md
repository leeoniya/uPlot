# Data modes

uPlot supports two data modes. `mode: 1` is the default. `mode: 2` uses per-series facets.

This page describes current behavior. The [faceted-mode migration investigation](investigations/faceted-mode-migration.md) describes proposals, not existing capabilities.

## Comparison

| Behavior | Mode 1: aligned | Mode 2: faceted |
| --- | --- | --- |
| Data shape | `[xs, ys1, ys2, ...]` | `[null, [xs1, ys1, ...], [xs2, ys2, ...], ...]` |
| Series index 0 | Shared X configuration | Placeholder, not a data series |
| X arrays | One shared array | Separate or shared references per series |
| Alignment | All Y arrays align with shared X | Facets align within each series, not across series |
| X ordering | Ascending, unique X values | No general ascending or uniqueness requirement |
| Scale mapping | `series[0].scale` for X, `series[i].scale` for Y | `series[i].facets[j].scale` for each scaled facet |
| Native cursor lookup | Binary search over shared X, then per-series refinement | No built-in nearest-X search |
| Hover indices | Native candidates, with chart or series overrides | Application or plugin supplies `series.dataIdx` or `cursor.dataIdx` |
| Default drag selection | X only | X and Y |
| Automatic Y scan | Visible shared-X interval | Full participating facets |
| Primary X scale | `series[0].scale` | `series[1].facets[0].scale` |

A shared array reference or `sorted: 1` declaration does not enable mode-1 cursor or visible-window behavior in mode 2.

## Data shape and configuration

If the constructor receives `null` or `undefined` for data, it uses `opts.data`. If neither supplies data, uPlot creates empty columns. `plot.setData(null)` and `plot.setData()` also create these columns, even if `opts.data` contains data.

- **Mode 1:** One empty array for shared X and one for each Y series.
- **Mode 2:** A `null` placeholder at index 0, then one empty array per configured facet in each series tuple.

The same defaults apply to missing entries in a dataset. You can omit a column or pass `null` or `undefined`. In mode 2, you can also omit a series tuple. For example, with a heatmap and an XY scatter series, `[null, cells]` becomes `[null, cells, [[], []]]`.

Each missing column gets a separate empty array. `setData` keeps supplied columns and complete tuples by reference. It does not pad short columns, replace individual samples, or change extra columns outside the configured facets. The `setData` hook sees the resulting shape in `plot.data`.

### Mode 1: aligned columns

```js
const data = [
	[10, 20, 30],
	[ 2,  5,  4],
	[ 7, null, 9],
];

const opts = {
	mode: 1,
	width: 800,
	height: 400,
	scales: {
		x: { time: false },
		y: {},
	},
	series: [
		{ scale: 'x' },
		{ scale: 'y', label: 'A', stroke: 'red' },
		{ scale: 'y', label: 'B', stroke: 'blue' },
	],
};
```

`data[0]` contains the shared X values. Each subsequent array contains one series' Y values at those same indices. Missing samples use `null` to retain alignment.

All populated columns must have the same length. Columns can be empty. A dataset can also contain a single point.

The first series entry configures shared X. It is not an ordinary Y series.

### Mode 2: per-series facets

```js
const data = [
	null,
	[[30, 10, 20], [4, 2, 5]],
	[[15, 25], [7, 9]],
];

const opts = {
	mode: 2,
	width: 800,
	height: 400,
	scales: {
		x: { time: false },
		y: {},
	},
	// This example omits interactive lookup.
	cursor: { show: false },
	series: [
		{},
		{
			label: 'A',
			stroke: 'red',
			paths: () => null,
			points: { show: true },
			facets: [{ scale: 'x', sorted: 0 }, { scale: 'y', sorted: 0 }],
		},
		{
			label: 'B',
			stroke: 'blue',
			paths: () => null,
			points: { show: true },
			facets: [{ scale: 'x', sorted: 1 }, { scale: 'y', sorted: 0 }],
		},
	],
};
```

`data[0]` is a placeholder. Each subsequent entry contains the facet arrays for the matching series. `series[0]` is also a placeholder.

Within a series, corresponding facet indices describe the same observation. Different series can have different lengths and unrelated X values. They do not need a union of X values or cross-series null padding.

Series can reuse the same X array reference. This does not currently trigger shared cursor searches or shared visible-window calculations.

## Facets and ordering

The default mode-2 positional facets are:

- Facet 0: X, mapped to scale `x`.
- Facet 1: Y, mapped to scale `y`.

`series[i].facets[j]` configures `data[i][j]`. The facet's `scale` selects its scale. Both the series and the facet must participate in a built-in scan for that facet to contribute.

Mode 2 uses facet scale mappings for positional data, rather than a single `series.scale` mapping. An explicit `facets` array replaces the default array. It must include the required X and Y entries.

Additional arrays can contain bounds or metadata for custom drawing. Additional configured facets can contribute to scale extrema. Extra arrays do not automatically acquire drawing or hover behavior.

For example, the [heatmap plugin](../demos/lib/heatmapPlugin.md) uses `series[1]` for sparse cells. The application can configure `series[2]` for scatter points. The plot takes both series in one `setData()` call:

```js
const grid = {
	x: { start: 0, bins: 3, align: 1, step: 10 },
	y: { start: 0, bins: 2, align: 1, step: 1 },
};
const cells = [[0, 0, 20], [0, 1, 1], [2, 5, 4]];
const scatter = [[5, 25], [1, 1.5]];
heatmap.config({grid});
plot.setData([null, cells, scatter]);
```

The three heatmap columns are `[xs, ys, counts]`. The plugin maps the X and Y anchors to scale facets. The counts supply colors, not positions. The grid supplies the bin edges and the default scan bounds, even for the empty X bin from `10` to `20`.

`heatmap.config({grid})` stages only the grid. A new `cells` tuple or a call to `config()` triggers heatmap preparation on the next plot data update. During preparation, the plugin scans counts only for automatic color limits that it needs. A scatter-only update with the same `cells` tuple and no new config skips preparation and the scan.

The plugin paints the cells from `series[1].points.paths`. It does not choose between heatmap and scatter hits. A plot without a scatter series needs only `[null, cells]`.

Facet ordering declarations are:

| `sorted` | Meaning |
| --- | --- |
| `0` | Unordered |
| `1` | Ascending |
| `-1` | Descending |

Mode-2 default facets use `sorted: 0`. The declaration can optimize extrema scans. It does not sort the data, enable native cursor search, or create visible-window Y scans.

Mode 2 accepts unordered and repeated X values. A chosen path builder or plugin can impose stricter requirements. For example, the heatmap plugin requires ascending X runs and ascending Y cells within each run.

Explicit scale declarations belong in `opts.scales`, including custom scales referenced by facets. The default X scale is temporal. Numeric X data uses `time: false`, as in the examples.

## Cursor and hover

Mode 1 calculates a shared nearest-X candidate with binary search. Its default refiner handles missing values, proximity, and bias separately for each series. These indices reflect X selection. They do not test whether the cursor lies inside a drawn shape.

Mode 2 does not calculate that candidate. Applications that need hover selection supply a lookup callback. The callback returns an index into the series' facet arrays, or `null` for no hit.

In either mode, `series.dataIdx` takes precedence over `cursor.dataIdx` for that series. A `null` result means no hit. It does not trigger the chart-wide callback. Plugins can install hit tests on their own series without wrapping another plugin’s callback.

`cursor.idxs` stores per-series lookup results. `cursor.idx` is not a native shared nearest-X result in mode 2. A mode-2 callback cannot assume that its `closestIdx` and `xValue` arguments contain the mode-1 candidate.

`cursor.move(self, left, top)` receives the incoming position in CSS pixels. Use its `left` and `top` arguments when refining that position. The tuple it returns becomes `self.cursor.left` and `self.cursor.top` before uPlot calls `dataIdx`, so a hit test can read the refined position there. If a plugin needs the previous position during a hit test, capture it in `cursor.move` before returning the new tuple.

Specialized shapes can also supply custom cursor-marker bounds and legend content.

Core does not build a spatial index automatically. `valToIdx()` and `posToIdx()` retain shared-X assumptions and are not general mode-2 facet lookup helpers.

### Cursor markers

`series.points.bbox ?? cursor.points.bbox` sets the cursor marker bounds, even with `series.points.show: false`. Neither callback selects hits. The selected callback must return `{left, top, width, height}` in CSS pixels relative to the plot area. A zero width or height hides the marker without a fallback. If neither callback exists, uPlot uses `cursor.points.size` and centers the marker on the data point.

By default, `cursor.points.one` is `false`: each visible Y series can show its own marker. With `cursor.points.one: true`, the series share one marker. The selection rule depends on `cursor.focus.prox`:

- **Focus enabled (`prox >= 0`):** The closest eligible series wins, as before. Focus uses `cursor.focus.dist` to measure distance and applies the `bias` and `prox` limits. The smallest absolute finite distance wins. At equal distances, the higher series index wins.
- **Focus disabled (`prox < 0`, the default):** The highest-index visible Y series with a valid hit wins. A valid hit requires a data index with a non-null Y value. A change of marker alone does not focus a series, promote it in the draw order, or redraw the plot.

Marker selection preserves all per-series indices in `cursor.idxs`. If no series qualifies, the shared marker stays hidden. If the winner hides its marker, no other series takes its place.

**Compatibility:** Earlier versions ignored `cursor.points.one: true` with focus disabled and showed per-series markers instead.

### Series focus

`u.focus.idx` is the read-only index of the focused Y series, or `null` if no series has focus. Y series start at index 1. In contrast, `u.cursor.idx` identifies a data point, not a series.

On a cursor move, uPlot updates `u.focus.idx` before it selects tooltip rows. These options enable cursor focus within 10 CSS pixels and show only the focused series in the tooltip:

```js
cursor: { focus: { prox: 10 } },
tooltip: { show: true, filter: (u, si) => si === u.focus.idx },
```

With `cursor.focus.prox >= 0`, `u.focus.dists[si]` holds the absolute distance for series `si` before the bias and proximity checks. The default metric measures CSS pixels along the Y scale. A negative `prox` disables cursor focus and sets `u.focus.dists` to `null`.

A custom `cursor.focus.dist` callback must return a finite number or `Infinity`. To exclude a series from focus, return `Infinity`, not `NaN`.

uPlot updates the same array in place. Index 0, hidden series, and missing values have a distance of `Infinity`. When the cursor hides, uPlot sets every entry to `Infinity`.

`u.setSeries(i, { focus: true })` gives series `i` focus. `u.setSeries(null, { focus: true })` clears focus. If you add or remove a series, uPlot adjusts the index to keep focus on the same series. If you remove the focused series, uPlot clears focus.

Focus preserves paint order by default. With `focus.promote: true`, uPlot paints the visible focused series or its entire band group last. A hidden series can have focus in the legend but cannot promote its group. With `focus.alpha: 1` and promotion off, cursor focus changes still notify hooks without a canvas redraw.

## Selection and zoom

The default drag configuration differs:

```js
// Mode 1 default:
cursor: { drag: { x: true, y: false } }

// Mode 2 default:
cursor: { drag: { x: true, y: true } }
```

Explicit `cursor.drag` configuration overrides these defaults. Mode 2 can use X-only selection without changing its data representation or cursor lookup.

Selection directions do not define positional scale pairs or reciprocal automatic range dependencies.

## Automatic ranging

In both modes, `scale.auto` controls implicit updates after data or X changes. The initial calculation and an explicit range request use `scale.scan` independently of `auto`.

`scale.scan: false` disables range scans and adaptive asinh scans. A static range with two fixed bounds disables scans by default. An explicit `uPlot.scan()` call still reads the data.

### Mode 1

The primary X scale establishes a visible interval in the shared X array. Built-in automatic Y scans use that interval for participating series.

An X-only zoom can therefore change Y bounds as observations enter or leave the visible interval. Explicit Y bounds, scan configuration, and range policies can override automatic behavior.

### Mode 2

Built-in scans aggregate extrema across full participating facets mapped to a scale. They do not restrict Y observations to the displayed X window.

A primary-X update can still schedule automatic Y recalculation. Since the scan uses full facets, unchanged data usually produces unchanged Y bounds. A custom scanner or range callback can produce different behavior.

Independent X scales do not establish per-series range dependencies automatically. There is no built-in reciprocal policy that fits X to a selected Y interval.


### Axis-aware ranging is separate

For eligible linear numeric scales, `scale.axis` selects the axis for tick-aware ranging. The scale selects the display bounds and increment before `axis.splits` selects the ticks. This applies to both modes, including numeric X in mode 2.

It does not change which observations contribute to the extrema. A mode-2 chart can supply plugin-prepared bounds through a custom scanner and reuse the shared layout calculation.

`scale.axis` links a scale to an axis. It does not pair X and Y scales or enable visible-window data selection.

## X-facet specialness

Mode 2 is faceted, but its positional machinery is not symmetric across all facets:

- Facet 0 supplies X coordinates to standard positional paths.
- Facet 1 supplies the primary Y coordinates to standard paths and cursor markers.
- The first data series' facet 0 selects the chart's primary X scale.
- The primary X scale participates in reset, redraw, orientation, and automatic-scale scheduling.
- Additional facets do not receive those primary-coordinate roles automatically.

Multiple series can use different X arrays and scale mappings. This does not remove the primary-X role or create independent positional pairs with automatic range dependencies.

## Examples and related design work

- [Heatmap cells demo](../demos/heatmap-cells.html): sparse cells, grid bounds, and custom hover lookup.
- [Heatmap plugin](../demos/lib/heatmapPlugin.js): custom preparation, drawing, and cell hit testing.
- [Heatmap frame updates](../demos/lib/heatmapPlugin.md): replace a uniform grid on a mounted mode-2 plot.
- [Faceted-mode migration investigation](investigations/faceted-mode-migration.md): proposed native ordered-X hover, shared groups, and directional range dependencies.
