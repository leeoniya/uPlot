# Tooltip and stats legend

`tooltip.show: true` enables a live tooltip and makes the regular legend non-live.
Only one component follows the cursor. Without a tooltip, the legend retains its existing live behavior.

```js
const opts = {
  width: 600,
  height: 400,
  scales: {x: {time: false}},
  legend: {useValues: true},
  tooltip: {show: true, useValues: false, gap: 12},
  series: [
    {label: 'Sample'},
    {
      label: 'Temperature',
      stroke: 'red',
      value: (u, value) => value?.toFixed(2),
      values(u, seriesIdx) {
        const values = u.data[seriesIdx].filter(value => value != null);
        return {Count: values.length, Sum: values.reduce((a, b) => a + b, 0)};
      },
    },
  ],
};
```

## Custom builds

The standard build includes both features. For a custom build, edit [`src/feats.js`](../src/feats.js) and run `npm run build`.

- To keep live and stats legends without tooltips, set `FEAT_TOOLTIP` to `false`.
- To omit both features, set `FEAT_LEGEND` to `false`. Tooltips require the legend renderer.

Without tooltip support, uPlot ignores `opts.tooltip` and `opts.tooltips`. The chart has no `u.tooltip` or `u.tooltips` properties.

## Multiple tooltips

Use `tooltips` to show different fields for different series. Only one tooltip appears at a time.
For each Y series, uPlot checks the enabled tooltips in array order. The first tooltip whose `series(u, si)` returns `true` gets that series.
A tooltip without a `series` predicate accepts all remaining Y series. Put it last.
If no tooltip accepts a series, the series can still appear in the regular legend.

```js
const opts = {
  mode: 2,
  tooltips: [
    {show: true, transpose: true, series: (u, si) => si === 2},
    {show: true, transpose: true},
  ],
  series: [
    {},
    {label: 'Heatmap', dataIdx: findCell, values: cellValues},
    {label: 'Exemplars', dataIdx: findExemplar, values: exemplarValues},
  ],
};
```

uPlot assigns series at initialization and after `addSeries()` or `delSeries()`. It does not repeat these checks on cursor moves, data updates, or visibility changes.

A visible Y series with a non-null `u.cursor.idxs[si]` counts as a hit.
The first tooltip with a hit wins. Without a hit, the chart hides the tooltip.

In the [heatmap demo](../demos/heatmap-cells.html), each plugin prepends a tooltip for its own series.
The scatter plugin runs last, so an exemplar takes priority over the cell beneath it.
With **Heatmap hover** off, the heatmap plugin omits its tooltip.

Each tooltip gets its column names from its first assigned Y series.
After the initial column checks, only the active tooltip formats values and selects rows on hover.
Its `filter`, `sort`, and `limit` callbacks operate on its assigned series. An empty selection hides the tooltip.
All enabled tooltips share the cursor indices, one floating box, and one `ResizeObserver`.

`tooltips` takes precedence over `tooltip`. Without `tooltips`, uPlot treats `tooltip` as the first and only entry.
`u.tooltip` always refers to `u.tooltips[0]`.

## Formatter source and layout

The legend and each tooltip choose their formatter and layout independently. The example uses named stats in the legend and scalar cursor values in the tooltip.

| `useValues` | Live legend or tooltip | Non-live legend |
| --- | --- | --- |
| `true` | `series.values` for named columns | `series.values` for named stats |
| `false` | `series.value` for a scalar | `series.value` for a scalar stat |
| `null` or omitted | Infer from the first assigned Y series | Labels and markers only. No value callbacks. |

If the first assigned Y series supplies `series.values`, the live view selects it by default. Otherwise, the view selects `series.value`.
For named columns, every assigned Y series must supply `series.values`. For scalar output, uPlot supplies a default `series.value`.

| `asTable` | Legend | Tooltip |
| --- | --- | --- |
| `true` | Table | Table |
| `false` | Inline | Inline |
| `null` or omitted | Table for `series.values`, inline otherwise | Table |

`asTable` does not select the formatter. For example, `{asTable: true, useValues: false}` shows scalar values in a table without a column header.
In mode 1, a live scalar view also includes the X-series row. Multi-value views and non-live legends omit this row.

### Transposed tables

`legend.transpose: true` or `tooltip.transpose: true` shows series as columns and named values as rows.
The default is `false`. Each component uses its own setting. Inline layouts ignore this setting.

```js
legend: {useValues: true, transpose: true},
tooltip: {show: true, useValues: true, transpose: true},
```

Series headers retain their markers. Legend headers retain click and focus interactions.
The `filter`, `sort`, and `limit` callbacks select series columns instead of series rows.
Scalar tables omit field labels. Live scalar time tables keep the timestamp above all series columns.

CSS Grid and nested subgrids change the visual layout. Each series retains one `tr.u-series` container and all its cells.
The table sections and series rows retain layout boxes. This layout does not use `display: contents`.

Both orientations share value formatting, cached text updates, and keyed series identity.
CSS places series columns in DOM order, without separate JavaScript placement or copied values.
Subgrid keeps field heights aligned across series, including multiline labels.

This layout requires [CSS subgrid](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout/Subgrid): Chrome/Edge 117+, Firefox 71+, or Safari/iOS 16+.
DOM order and table-header relationships remain series-oriented, rather than visually transposed.
Changing a table to CSS Grid can affect [accessibility in some browsers](https://developer.mozilla.org/en-US/docs/Web/CSS/display#accessibility). Browser and screen-reader combinations still require verification.
The `asTable` and `transpose` options select the initial layout. They do not switch layouts at runtime.

## Initial legend contents

At `legend.mount(u, el)`, the regular legend is already in `u.root`:

- A stats legend shows the results of `filter`, `sort`, and `limit` after uPlot calculates the stats.
- A labels-only legend applies the same selection without value callbacks.
- A live legend shows its initial values or placeholders.

The callback runs once, before the [first plot layout](README.md#initial-size-and-legend), even at zero size.
Stats callbacks can use `u.data` and the X range. They cannot rely on final axis geometry or Y bounds that depend on layout.

Only the regular `legend.mount` can call `u.setSize()` in the [current update](README.md#hooks-and-option-callbacks).
After the first draw, each enabled tooltip calls `mount(u, el)` once with its table.
A single table sits directly in `u.over`. Multiple tables share a `.u-tooltips` container inside `u.over`.

## Value cell contents

uPlot reuses one text node per legend or tooltip value cell, even for blank values and time headers.
Use `series.value` or `series.values` to format values.
If a plugin needs to edit the displayed text directly, set `cell.firstChild.data`, as in the [timeline demo](../demos/timeline-discrete.html#L241-L253).
uPlot writes to that node only when the formatted value changes.

Do not remove or replace the text node. Assignments to `cell.textContent` or `cell.innerHTML` detach it, so later updates no longer appear.
If uPlot replaces a row or changes the columns, get the new cell before you edit its text.

## Live values and stats

The live legend or tooltip uses the cursor index for each series.
In mode 2, `series.value(u, rawValue, seriesIdx, idx)` receives the selected Y value from `u.data[seriesIdx][1][idx]`.
A numeric `idx` can select a `null` Y value. If the cursor leaves the plot or misses the series, both `idx` and `rawValue` are `null`.

For non-live stats, `useValues: false` calls `series.value(u, null, seriesIdx, null)`. `useValues: true` calls `series.values(u, seriesIdx, null)`.
After `setData`, `setSeries`, `setRange`, `setScale`, `addSeries`, or `delSeries`, uPlot refreshes the stats at the next commit.
Batches combine pending refreshes.
Ordinary cursor movement and internal cursor-focus changes do not recalculate stats.

The legend and tooltips can use different column names. Each multi-value component derives columns from its first Y series.
Live multi-value columns retain the initial index-zero probe. Series insertion and deletion refresh the live schema.
Each stats refresh also checks the stats schema. Column changes retain the outer table and do not repeat the mount callback.
As with other series changes, `addSeries` and `delSeries` require matching data columns before the next draw.

The stats legend, live legend, and tooltips retain the [records that `series.values` returns](README.md#hooks-and-option-callbacks) by reference.

## Selection and interactions

The legend and tooltip each use their own `filter`, `sort`, and `limit` callbacks.
Only the live component's selection controls hover-point visibility.
Stats selection never restricts hover points, with or without a tooltip.

With `useValues: true` or `useValues: false`, the non-live legend calculates all Y-series stats before it applies its selection callbacks.
Its callbacks can read `u.legend.values`, series labels, or other series metadata.
Stats refreshes also refresh selection. Cursor movement does neither.
Labels-only legends use the same selection refreshes but skip value callbacks. Their `u.legend.values` entries remain null.
Without selection callbacks, the stats legend includes all Y series, including hidden series for toggle access.
A custom filter can exclude hidden series, but those rows are then unavailable for legend toggles.

For example, these options show the first ten nonempty series, ordered by their total:

```js
legend: {
  live: false,
  useValues: true,
  filter: (u, si) => u.legend.values[si].Count > 0,
  sort: (u, a, b) => u.legend.values[b].Sum - u.legend.values[a].Sum,
  limit: (u, indices) => [0, Math.min(10, indices.length)],
},
```

A name comparator can use `String(u.series[a].label).localeCompare(String(u.series[b].label))` instead.
Equal comparisons retain the original series order.
The two components have separate `order`, `count`, and `range` buffers.
Limits reduce the number of rendered rows, not the number of stats calculations.

Only the legend binds focus and click-toggle listeners. The tooltip ignores pointer events and binds no row listeners.
Both components reflect series visibility and focus changes.

`u.legend` contains the regular legend state. Each entry in `u.tooltips` contains values, indices, selection order, count, and range.
`u.setLegend(...)` refreshes the live component and reselects the stats legend from its cached values.
An explicit `u.setLegend({})` applies changed filters, sorting, or pagination without recalculating stats or changing cursor indices.
The existing `setLegend` hook runs after this refresh.

## Tooltip options

| Option | Default | Behavior |
| --- | --- | --- |
| `show` | `false` | Enables the tooltip when overlay DOM and the cursor are enabled. |
| `series` | All remaining Y series | `series(u, si)` determines membership before uPlot checks the column names. |
| `gap` | `12` | Cursor gap in CSS pixels. |
| `asTable` | `true` | `false` selects inline layout. `null` uses the default table layout. |
| `transpose` | `false` | Shows series as columns and values as rows in table layout. |
| `useValues` | From the first assigned Y series | `false` selects `series.value` for scalar values. `true` selects `series.values` for named columns. |
| `markers` | Legend marker defaults | Independent marker options. |
| `filter`, `sort`, `limit` | `null` | Existing live legend selection callbacks. |
| `mount` | No operation | Receives the tooltip table after placement in `u.over`. |

The tooltip uses fixed positioning and a CSS transform.
A `ResizeObserver` caches its border-box size. Cursor updates do not measure the tooltip or schedule animation frames.
It prefers below-right placement and flips each axis when that side cannot fit.
It returns to below-right as soon as that placement fits.
A tooltip larger than the available space on both sides can still overflow. No scrolling or size-constraining wrapper is added.

On scroll or window resize, uPlot measures the overlay immediately only for a tooltip with a cursor anchor and selected rows.
If the anchor leaves the viewport, the tooltip hides. It reappears when the anchor returns, even with a locked cursor.
Other charts with a cursor defer the measurement until they need the overlay position.

The `.u-tooltip` table or its shared `.u-tooltips` container controls position and pointer events.
Unlocked tooltips ignore pointer events. With `cursor.lock: true`, a plot click locks the cursor and adds `u-locked` to the chart root.
Tooltips within that root then accept pointer events and text selection. Interactions inside the tooltip do not unlock the cursor.
A click on the plot outside the tooltip unlocks the cursor and removes the class.

Tooltips use `Canvas` for the background and `CanvasText` for text. These system colors follow the page's `color-scheme`.
A 1px border and a small shadow separate the tooltip from the plot. Applications can override these styles.
A transformed ancestor can change the containing block for fixed positioning.

The tooltip deep-clones HTMLElement series labels. The regular legend retains the original nodes.
Clones do not copy event listeners or track later changes to the original label.
Applications must avoid duplicate IDs in labels that appear in both components.

## Compatibility change

An enabled tooltip makes the legend non-live. If `legend.useValues` is null or absent, a non-live legend shows only labels and markers.
For scalar stats, set `legend.useValues` to `false`. For named stats, set it to `true`.
Live legends and tooltip formatter inference do not change.
Non-live selection callbacks run after data, series, and scale changes or explicit `setLegend` calls, not cursor movement.
The tooltip does not activate without `.u-over` or with `cursor.show: false`.
Component ownership is fixed at initialization. Runtime changes to `show` or `live` do not switch that ownership.
