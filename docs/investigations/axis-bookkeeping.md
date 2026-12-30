# Axis bookkeeping: final assessment

A typical visible axis with a DOM element now has **14 private properties**, down from **17** at `12a86ee6`. The old code also used `_timed`, `_mark`, and `_emphFont` on axes with emphasis. The new code uses the same fields with or without emphasis.

**Keep `_sizeHint`.** It preserves the information that layout needs after `initAxis()` converts numeric sizes to functions. The remaining review candidates are the `_log` cache and the name `_found`.

## Current properties

| Property | Purpose | Decision |
|---|---|---|
| `_show` | Combines `axis.show` with the availability of a scale range. | Keep |
| `_sizeHint` | Determines the provisional size and whether horizontal ticks must come first. | Keep |
| `_size` | Stores the final axis size in CSS pixels, without the title. | Keep |
| `_pos` | Gives the axis position in CSS pixels for the canvas and DOM. | Keep |
| `_el` | References the optional axis DOM element. | Keep |
| `_log` | Supplies `log2` or `log10` for increment selection and splits in exponent space. | Revisit the cache |
| `_space` | Stores the requested minimum tick spacing or the grid spacing in CSS pixels. | Keep |
| `_found` | Stores the selected `[increment, spacing]` for the title and line filters. | Keep the pair. Revisit the name. |
| `_splits` | Gives tick coordinates in scale units, or indices on ordinal axes. | Keep |
| `_values` | Stores formatted values by split index. A hidden value is `null`. | Keep |
| `_rotate` | Gives measurement, overflow, and drawing the same angle without another callback. | Keep |
| `_emphs` | If no split has emphasis, the value is `null`. Otherwise, the array holds one boolean per split. | Keep |
| `_valueWidths` | Stores measured widths in CSS pixels for axis size, padding, and the bar plugin. | Keep |
| `_prevValues` | References the previous values until layout measures or discards the cached widths. | Keep |

## Why `_sizeHint` stays

In [src/uPlot.js](../../src/uPlot.js), `initAxis()` determines the hint before it normalizes `axis.size`. Layout never needs `isFn(axis.size)` to distinguish a fixed size from a callback.

| Size before normalization | `_sizeHint` | Effect on layout |
|---|---|---|
| Fixed size `n` (zero is valid) | `n` | Layout knows the size before tick selection. |
| Vertical size callback | `50` | Layout reserves 50 CSS pixels for early horizontal tick selection. |
| Horizontal size callback | `null` | Layout selects horizontal ticks before it calls any size callback. |

A fixed size of 50 and a vertical callback need the same reservation. A fixed size of zero and a horizontal callback need different behavior. The previous `_size` cannot replace the hint because tick selection must not depend on resize history.

Without the hint, the proposed alternative keeps `axis.size` as a number or function. `updateLayout()` then needs a type check for early tick selection. `sizeAxes()` needs type checks for both the reservation and the final size. With normalization, the final calculation stays unconditional: `ceil(axis.size(self, axis._values, i))`.

## Removed or renamed properties

| Previous property | Replacement |
|---|---|
| `_lpos` | `drawAxesGrid()` derives the title position from `_pos`, `_size`, and the axis direction. |
| `_offs` | All axes in a chart share one private `canOffs` array. |
| `_labelValues` | `_prevValues` tracks whether cached widths still refer to the previous layout. |
| `_textKeys` | Width lookup compares formatted values directly. It needs no text copy or font prefix. |
| `_labelWidths` | `_valueWidths` uses the same terminology as `_values`. |
| `_emphFont` | `axis.emph.font` uses the same font tuple as `axis.font` and `axis.labelFont`. |
| `_timed` | `initAxis()` selects the formatter once. Emphasis no longer depends on that choice. |
| `_mark` | `axesCalc()` classifies splits directly, without a callback closure per axis. |
| `_marks` | `_emphs` holds the result. `axis.emph` holds the options. |

## Widths and emphasis

[`axesCalc()`](../../src/helpers.js) compares the new splits and selected increment with `_splits` and `_found[0]` from the previous layout. A match skips `emph.show` and, on unfiltered axes, `values`. Pixel spacing can change independently, so rotation and sizing still run. An explicit `redraw(false, true)` or an ordinal `setData()` bypasses reuse.

Label filters still run before `values` on each layout. The [candlestick demo](../../demos/candlestick.js) filters volume ticks by the visible maximum. Log filters depend on pixel spacing. Neither result follows from the splits and increment alone.

[Axis measurement](../../src/axis.js) reuses widths with the formatted values, even with `emph.font`. When the formatter runs again, only axes without an active `emph.font` reuse widths for matching values. A pixel ratio change invalidates the widths. Axis size and overflow padding share the measurements. After layout, `_prevValues` is `null`.

For new ticks, `axesCalc()` resolves ordinal values, then classifies each split before it filters or formats values. Measurement, text, ticks, and grid lines share `_emphs`. Automatic emphasis selects zero on numeric axes. On time axes, the [tick increment](../../src/opts.js) determines the calendar boundary. For example, two-hour ticks emphasize midnight, and two-month ticks emphasize January 1.

A 240-frame pan of a 24-hour window at 2 CSS pixels per frame reused the X values on 227 frames. The plot width was 936 CSS pixels, with two-hour ticks and automatic emphasis. Reuse reduced `tzDate()` calls from 9,372 to 3,924. Split generation still calls `tzDate()` on each layout.

## Tick selection

`_space` and `_found[1]` can differ. For example, a minimum of 50 CSS pixels can produce `_found = [20, 86]`: 20 scale units between ticks and 86 CSS pixels. The [heatmap plugin](../../demos/lib/heatmapPlugin.js) reads `_space`. The [aligned-axis demo](../../demos/axis-range-aligned.js) reads `_found[0]`.

The [earlier bundle trial](instance-props-since-1.6.32.md#source-alternatives) found that the code to derive `_log` during layout increased bundle size. Any replacement must account for both increment selection and split generation.
