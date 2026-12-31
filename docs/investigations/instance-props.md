# Internal properties: inventory and consolidation review

The [final axis assessment](axis-bookkeeping.md) supersedes the axis inventory and recommendations in this snapshot.

The current code uses **59 internal properties in eight groups**, with **53 distinct names**. The chart, scales, and axes account for 35 properties. Of these, 21 are new since `1.6.32`.

Both recommended changes are in production. Neither adds a loop over ticks or samples. Neither adds an allocation during a draw or resize.

- **[Horizontal size callbacks](#horizontal-size-callbacks):** a null `_sizeHint` replaces `axis._early`. Vertical callbacks retain the 50-pixel reservation.
- **[First band ownership](#first-band-ownership):** `series._band` holds the first band index. This removes the `firstBand` array and its initialization pass.

The [original audit](instance-props-since-1.6.32.md) covers public API additions, private renames, and Rolldown. The [browser profile](instance-props-draw.md) covers the earlier draw and resize trials.

## Scope and counts

The baseline is tag `1.6.32` (`e995b061`). The current snapshot includes the working-tree cleanup after `f7f3d9f4`. **Old** means the same owner had the key at the tag. **New** means the owner gained the key since the tag.

| Owner | Old | New | Current |
|---|---:|---:|---:|
| `u` | 2 | 4 | 6 |
| `u.scales[key]` | 2 | 8 | 10 |
| `u.axes[i]` | 10 | 9 | 19 |
| `u.series[i]` | 4 | 4 | 8 |
| `u.series[i].points` | 3 | 5 | 8 |
| `u.series[i]._paths` | 0 | 3 | 3 |
| `u.cursor` with `drag` and `sync` | 3 | 1 | 4 |
| `u._ranges[key]` | 0 | 1 | 1 |
| **Total** | **24** | **35** | **59** |

The count includes conditional and temporary properties, not 59 fields on each chart. It excludes public API fields, local variables, plugin metadata, and keys that no longer exist. For example, the tag had `axis._incrs` and a path override named `_width`. The current `_width` belongs to points.

Six names occur on two internal owners each: `_base`, `_fill`, `_lock`, `_paths`, `_size`, and `_stroke`. A parse of the minified IIFE found all 53 names. The [54-name mangling trial](instance-props-since-1.6.32.md#production-iife-trials) also matched `_`, the single-value legend column. That key holds output data, not bookkeeping.

**Public exceptions:** `Series.Paths._fill` and `Series.Paths._stroke` are path style overrides in `dist/uPlot.d.ts`. The same spellings on series and points hold internal results. Rolldown cannot distinguish these owners. Source maps do not restore runtime keys.

## Inventory

Some fields preserve information that the public options or current data no longer contain. Others cache results to avoid repeated scans, callbacks, measurements, or allocations. The last column explains which behavior or cost justifies each field.

### Chart

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_data` | Old | The working dataset for scans and path builders. | Stacks need cumulative values and ordinal X needs indices. `u.data` must still expose the original values. |
| `_padding` | Old | Resolved padding in CSS pixels, in top, right, bottom, left order. | `u.padding` contains inputs such as automatic limits. Layout needs the actual offsets without overwriting those inputs. |
| `_base` | New | An array by series, with per-sample baselines for mixed-sign stacks. | Bars need the previous total for the correct sign. Normalization and rounding make subtraction from the final total unreliable. |
| `_disp` | New | Per-series `WeakMap` caches that map display options to callback results. | Zoom and resize invalidate pixel geometry but not the display data. Reuse avoids another full-data callback. |
| `_ptSpan` | New | Distance in canvas pixels between the visible X endpoints for the current series draw. | The endpoints need not span the plot. Sharing the distance avoids two position conversions per additional aligned series. |
| `_ranges` | New | A temporary reference to pending results by scale key. `finally` clears it before hooks run. | The shared asinh callback can read the scan result for another scale before publication. This avoids a second scan or a separate callback per chart. |

### Scale

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_min` | Old | Lower display bound after the scale transform. | Position conversions need this origin for every sample. Reuse avoids repeated log, asinh, or custom transforms of `min`. |
| `_max` | Old | Upper display bound after the scale transform. | Both conversion directions need the span in transformed units. The raw `max` cannot supply it on a nonlinear scale. |
| `_absCut` | New | Exclusive magnitude cutoff from `scan.minAbs`, normally zero. | Explicit and automatic scans need the original cutoff after `scan` becomes a function. The observed `minAbs` is a result, not the cutoff. |
| `_scanOff` | New | Whether the scale disables scanning with `scan: false`. | A wrapper can replace the scan function. The adaptive threshold must still skip its fallback scan without blocking an explicit scan. |
| `_asinh` | New | Numeric linear threshold from the `asinh` callback. | Forward and inverse transforms, splits, and filters need the same threshold. Repeating the callback per sample can trigger more scans. |
| `_lock` | New | Whether a manual range request currently locks the bounds. | Visibility changes must not erase a manual zoom. Neither `auto` nor the bounds identify how the chart obtained the range. |
| `_policy` | New | Declarative range policy, or null for an ineligible policy or parent scale. | Tick selection needs the original padding, anchors, and limits after `range` becomes a function. The aligned-axis demo also edits the policy. |
| `_tickFit` | New | Whether the selected axis can calculate bounds and ticks together. | `setScales` must decide whether to defer bounds to layout. After normalization, the axis callbacks no longer distinguish defaults from explicit options. |
| `_raw` | New | Copy of the scan bounds before padding. `[null, null]` means an empty scan. Null or absence selects ordinary ranging. | A scanner can reuse its tuple. The copy lets resize recalculate ticks without another scan or a second application of padding. |
| `_grid` | New | Original automatic grid: `{min, max, incr, count}`. `count` is the number of intervals. | A pan changes the live bounds. Layout needs the original grid to retain the increment and distinguish a pan from a change in span. |

`_grid.min` and `_grid.max` allow span and origin comparisons after a pan. `rangeY()` uses `count` to compare candidates. Layout uses it to calculate spacing. Custom splits need not produce `count + 1` ticks.

### Axis

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_show` | Old | Effective visibility for the current layout. | A visible axis can lose its data range. Layout must detect the transition and keep DOM visibility and canvas paint in sync. |
| `_size` | Old | Last measured thickness in CSS pixels. | A size callback can return a different value on each layout. Comparing measurements detects axis changes even with an unchanged plot rectangle. |
| `_pos` | Old | Axis baseline position in CSS pixels. | Other axes on the same side affect this offset. Canvas and DOM reuse the layout result without walking the other axes again. |
| `_lpos` | Old | Title position before the gap, or null for no title. | The coordinate is derivable, but previous title presence is not. Removing it lost `setSize` notifications for zero-height titles. |
| `_rotate` | Old | Bottom label angle in degrees, or zero on other sides. | Measurement, overflow, and paint must agree on the angle without repeating the rotation callback. |
| `_el` | Old | Reference to the optional axis DOM element. | Layout can move or hide the correct element without a DOM search. Not every axis creates an element. |
| `_space` | Old | Requested minimum tick spacing or the grid spacing, in CSS pixels. | Filters need the minimum, which can differ from the selected spacing. A locked grid needs the previous spacing for comparison. |
| `_found` | Old | Selected `[increment, spacing]` pair. Zero spacing suppresses ticks. | The title and line filters need the layout result on paint-only redraws. `_space` alone cannot recover the chosen increment. |
| `_splits` | Old | Tick coordinates in scale units, or indices for an ordinal scale. | A filter can hide a label without hiding its tick. Placement and overflow need coordinates, not formatted text. |
| `_values` | Old | Formatted labels by tick index, with nulls for hidden labels. | Sizing and paint must use the same text without repeating filters, date conversions, or custom formatters. |
| `_sizeHint` | New | Fixed size, provisional vertical width, or null for a horizontal size callback. | The hint keeps reservations independent of resize history. Null requests early ticks and distinguishes a callback from fixed zero after normalization. |
| `_log` | New | `log2` or `log10` for exponent-space ticks, otherwise a falsy value. | Increment selection and splits share one choice. Deriving it twice increased bundle size, and the scale base alone does not enable exponent ticks. |
| `_timed` | New | Whether the built-in time formatter handles emphasis on this axis. | The formatter can reuse its date and rollover calculation. `scale.time` alone cannot distinguish it from a custom formatter that needs separate classification. |
| `_mark` | New | Per-axis callback that classifies splits and retains a reusable flag array. | It applies the emphasis rule to actual splits, not filtered labels. Reuse avoids a new callback and array on every layout. |
| `_marks` | New | Flags by split index, or null for no matches. | Measurement, labels, ticks, and grid lines reuse one classification. Null lets paint skip the emphasis pass. |
| `_emphFont` | New | Alternate font tuple: scaled font string, canvas size, and original CSS size. | Measurement and paint need the same font. Rescaling from the original size avoids cumulative rounding and preserves `emph.font`. |
| `_labelValues` | New | Reference to the label array measured in this layout, or null. | `_values` can exist without measurements. Resetting this marker each layout also handles formatters that reuse an array. |
| `_textKeys` | New | Cached text and font choice per label. A pixel ratio change clears the keys. | A formatter can edit its array in place. Identical text can also have different widths in the two fonts. |
| `_labelWidths` | New | Measured widths in CSS pixels by label index. | Sizing, both overflow passes, and the bar plugin reuse the widths without more canvas measurements. |

### Series

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_stroke` | Old | Resolved stroke for this draw. `undefined` means unresolved. Null is a valid result. | Paths and inherited point styles can request the stroke in either order. The distinction prevents a second callback for a null result. |
| `_fill` | Old | Resolved series fill for this draw. | Fill can change independently of geometry. Paths and point stroke fallbacks need the current result even on a cached redraw. |
| `_focus` | Old | `true` for focused, `false` for unfocused, or null for no distinction. | Removed after this inventory. The public [focus index](callback-ownership-audit.md#4e-focus-demo--resolved) `u.focus.idx` replaces all per-series flags. |
| `_paths` | Old | Series geometry, gaps, and clips, or null before a build or after invalidation. | Separate paint passes and other band owners need the same paths. A cached redraw can skip a rebuild from the data. |
| `_band` | New | Index of the first band that the series owns. Zero is valid. Null or absence means no owner link. | Paint visits only the bands that the series owns. Bars can find the first lower edge without a search or a duplicate index array. |
| `_bandFill` | New | Fill direction of the last owned band, or no direction without a band. | Lines use the last direction. The first band can point the other way, so `_band` alone requires a walk to the end. |
| `_bandClip` | New | Bit mask of clip directions for this lower edge: `1` for positive, `2` for negative, `3` for both. | Multiple owners can require opposite clips. The builder can create just the required clips without another pass over all bands. |
| `_barSpan` | New | Pair of raw X coordinates with the smallest eligible separation across the dataset. | Zoom must not change the spacing reference or trigger another data scan. A nonlinear scale needs both endpoints, not just the difference. |

### Points

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_stroke` | Old | Point outline from the stroke callback, with the series fill as fallback. | Point and series outlines can differ. Cursor markers need the resolved point style without another callback on each move. |
| `_fill` | Old | Result of the point fill callback for this draw. | Cursor markers reuse this result even without visible canvas points. The series fill does not capture point overrides. |
| `_paths` | Old | Cached plain point geometry and clip. Filtered draws and per-point callbacks bypass this cache. | Repaints can reuse the geometry without visiting every sample. Bypassing the cache preserves filter changes and callback effects. |
| `_lo` | New | First sample index in the cached geometry. | A wrapper can change the start independently of `series.idxs`. Reuse with a stale start draws the wrong first points. |
| `_hi` | New | Last sample index in the cached geometry. | The end can change without a change to the start. The builder must detect a shorter or longer window. |
| `_size` | New | Point diameter at build time, in CSS pixels. | The live `size` can change before a cached redraw. A different diameter invalidates the geometry even with the same stroke width. |
| `_width` | New | Stroke width at build time, in CSS pixels. | Width affects the radius and whether the path has a stroke. The cached value avoids pixel rounding on cache hits. |
| `_shape` | New | Shape at build time: circle or square. | A circle and a square can have identical dimensions. A shape change alone requires a new path. |

### Series path geometry

| Key | Age | What it holds | Why keep it |
|---|---|---|---|
| `_isolated` | New | Indices of single-sample runs. Null disables this handling. An empty array means no isolated samples. | Points and fills can find runs that have no line segment without another scan of the data and gaps. |
| `_base` | New | Canvas coordinate of the baseline from `fillTo`, not the stack data in `u._base`. | Isolated fills without a lower edge must meet the original contour. Calling `fillTo` again can produce a different result. |
| `_area` | New | Cached `[fill, clip, offset]` for isolated fills without a lower edge. | A matching offset avoids new `Path2D` objects. A different offset changes strip placement and invalidates the cache. |

### Cursor and pending range results

| Path | Age | What it holds | Why keep it |
|---|---|---|---|
| `u.cursor._lock` | Old | Whether the cursor is currently locked. | Pointer handlers and synchronized charts need the current state. The public `lock` option only permits locking. |
| `u.cursor.drag._x` | Old | Whether the current drag selects X after distance and direction checks. | Peers need the decision from the source chart. The `x` option permits X selection but does not say the drag crossed its threshold. |
| `u.cursor.drag._y` | Old | Whether the current drag selects Y after distance and direction checks. | A drag can select either axis or both. Peers cannot infer Y selection from the X flag or their own drag options. |
| `u.cursor.sync._rotated` | New | Whether the source chart has a vertical X scale. | Peers must map cursor coordinates and drag dimensions between orientations. Sync keys can be null and axis order can differ. |
| `u._ranges[key]._scanAbs` | New | Minimum qualifying magnitude from the third element of the scan tuple. Null means no match. `undefined` means no statistic. | The copy preserves the result for threshold callbacks even after the scanner reuses its tuple. Only `undefined` permits a fallback scan. |

### Final decisions

**Keep `_timed`, `_mark`, and `_marks` separate.** `_timed` selects where the chart calls `_mark` to classify each split. The built-in time formatter passes its zoned date and boundary result to `_mark`. Other axes classify the original splits before the label filter runs. Measurement and paint share the flags in `_marks`.

The alternative used either `_roll` or `_mark` per axis. It saved one boolean per emphasized axis but still required two callback names and two calling conventions.

**Keep `_ranges` on the chart.** `setScales()` already needs the results object. The module-level `asinhScale(self, scaleKey)` callback reads that object through `_ranges`, regardless of scale order. A closure still needs the reference and adds a callback per chart. The `finally` block clears `_ranges` on both success and failure.

A null entry in `_ranges` defers bounds to layout. By contrast, an entry with `_scanAbs: null` records a completed scan with no qualifying magnitude.

The [source trials](instance-props-since-1.6.32.md#source-alternatives) compare both alternatives. No consolidation decisions remain open.

## Consolidation trials

The two production changes together cost **40 raw, 14 gzip, and 12 Brotli bytes**. They reduce retained state, not transfer size. Node `26.15.1` and locked Rolldown `1.6.0` produced these sizes:

| Minified IIFE | Raw | gzip-9 | Brotli-11 |
|---|---:|---:|---:|
| Before these two changes | 78,811 | 34,736 | 31,709 |
| Both changes in production | 78,851 | 34,750 | 31,721 |
| After the separate [rename to `uPlot.axisSize`](instance-props-since-1.6.32.md#production-iife-trials) | 78,847 | 34,747 | 31,705 |
| After the [legend and tooltip options](../tooltip.md#formatter-source-and-layout) | 78,808 | 34,743 | 31,736 |

The rows below describe independent prototypes against the earlier build. Their deltas do not add up to the production result. Production also resets copied fill and clip state and reads each hint and bar index once. **Negative numbers mean smaller bundles.** The tests cover correctness, not browser latency or heap size.

| Change | Raw Δ | gzip Δ | Brotli Δ | Decision |
|---|---:|---:|---:|---|
| Null hint only for dynamic horizontal axes | +8 | −4 | −30 | Adopted. One fewer field per initialized visible axis. |
| First band index on the series, with an initialization guard | +12 | +5 | −55 | Adopted. One fewer array per chart. |
| Expose `firstBand` as `u._band` instead of storing references on series | +14 | +12 | −49 | Keeps the array and adds a direct chart key. Prefer the series index. |
| Derive `_lpos` from `_pos`, `_size`, and side | −20 | −12 | −23 | Reject. It loses two `setSize` notifications in the title probe. |
| Write `_lpos` only for a current or previous title | +28 | +8 | 0 | Preserves notifications but keeps the name and adds a layout condition. |
| Store path `_base` only for nonempty `_isolated` | +25 | +6 | +13 | Saves one scalar on ordinary filled paths. Adds a condition per fill build. |
| Store only active `_early`, `_log`, and classifier-specific `_marks` | +29 | +11 | −53 | Fewer fields on plain axes, but no fewer names. Adds conditional writes and different object shapes. |
| Replace point `_size` and `_width` with the inner diameter and a stroke check | +29 | +8 | +7 | Reject. Cache hits need subtraction and pixel-width rounding. Equal-radius edits can also change path reuse. |

### Horizontal size callbacks

`sizeAxes(1, sizes, true)` reserves space only for vertical axes. A dynamic horizontal axis never needs a numeric reservation. The earlier [hint trial](instance-props-draw.md#what-runs-on-each-update) used null for **both** orientations. This version retains 50 for vertical callbacks and keeps zero distinct from null.

- `initAxis` sets `_sizeHint` before it converts numeric sizes to callbacks. The DOM check uses `dynamic || size > 0`.
- `updateLayout` reads the hint once per visible axis. Null requests early ticks. The side participation check uses `(hint ?? axisSizeHint) > 0`.

Neither check runs per tick or on a paint-only redraw. On all four sides, `test/axis-autosize.mjs` distinguishes callbacks that return zero from fixed zero sizes.

### First band ownership

The old `firstBand[si]` index and `series[si]._band` reference identified the same band. The separate `_bandFill` and `_bandClip` still matter.

- `initSeries` clears copied band indices and directions. A stale index can link a band to itself.
- `prepareBands` walks the bands in reverse. Each visit links `nextBand[bi]` to the previous index or `-1`, then sets `s._band = bi`. Only the first reverse visit sets `_bandFill`.
- `drawPath` starts at `s._band ?? -1`. Bars without a stack baseline read `u.bands[bi]` for a non-null index. **Zero is valid.**

This removes one array per chart. On charts with bands, it also removes a pass over all series to initialize the array. Bars add one indexed lookup per applicable path build, not per bar. Private readers get an index instead of a band object. The unguarded version saved 18 raw bytes, but the copy case makes that version unsafe.

**1,020 tests passed** with `--expose-gc` across bands, stack costs, display paths, isolated samples, caches, demo migrations, and the bar plugin. `test/band-drawing.mjs` checks copied series and opposite band directions through deletion, insertion, and replacement. See [validation after cleanup](instance-props-since-1.6.32.md#validation-after-cleanup) for the full suite and Firefox comparisons.

### Why the other fields stay

- **Title position:** `_pos + shiftDir * _size` recovers the coordinate but not previous title presence. With `labelSize: 0`, the sequence `null → 'Y' → 'Z' → null` kept the plot rectangle constant. The cumulative `setSize` counts were `1, 2, 2, 3` in production and `1, 1, 1, 1` without `_lpos`.
- **Measurement validity:** `_values` can exist without widths. A formatter can also reuse an array across layouts. `_labelValues` distinguishes these cases without another label pass. `test/axis-autosize.mjs` covers reused labels and changing emphasis.
- **Point geometry:** `test/callback-identity.mjs` changes wrapper bounds, filters, size, width, and shape independently. The diameter trial passed 379 focused tests but did more work on cache hits. The rounded canvas width determines whether the path has a stroke. A positive CSS width can round to zero.
- **Conditional fields:** the path baseline trial passed 379 focused tests. The sparse axis trial passed 125. A classifier needs `_marks = null` before its first match. A guard on the old `_marks` value left it `undefined` and failed the no-match assertion in `test/axis-autosize.mjs`.
- **Point visibility:** with 64 eligible series, the [browser measurements](instance-props-draw.md#other-hot-paths) showed 2 endpoint conversions per draw with `_ptSpan` and 128 without it.
