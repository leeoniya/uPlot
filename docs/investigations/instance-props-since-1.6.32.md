# Instance, scale, and axis properties since 1.6.32

The [final axis assessment](axis-bookkeeping.md) supersedes the axis inventory and recommendations in this snapshot.

**Resolved:** nine private renames, one fewer axis property, one fewer band array per chart, and two fewer style references per axis with line overrides. Each fully automatic tick-aware scan also allocates one fewer object. No direct public keys on the instance, scales, or axes changed. The direct internal count fell from 22 to **21**. Direct name sites fell from 87 to 79, and their names fell from 638 to 540 bytes.

| Object | New direct public keys | New direct internal keys | Internal name sites | Name bytes |
|---|---:|---:|---:|---:|
| `u` | 7 | 4 | 10 | 60 |
| `u.scales[key]` | 2 | 8 | 34 | 192 |
| `u.axes[i]` | 6 | 9 | 35 | 288 |
| **Total** | **15** | **21** | **79** | **540** |

The production IIFE shrank by **50 raw bytes** but grew by **13 gzip bytes and 73 Brotli bytes** relative to `f7f3d9f4`. No new direct key is write-only.

These totals include two public API changes outside the direct inventory. The rename to `uPlot.axisSize` saved 4 raw, 3 gzip, and 16 Brotli bytes. The [legend and tooltip options](../tooltip.md#formatter-source-and-layout) saved 39 raw and 4 gzip bytes but added 31 Brotli bytes.

The [full internal inventory](instance-props.md#inventory) lists **59 properties with 53 distinct names** across current and older features. Each row describes the stored value and why the chart keeps it. The counts above cover only direct additions since the tag.

## Resolved

| Owner | Old → current | Reason |
|---|---|---|
| Chart | `_asinhScales` → `_ranges`, `_pointsSpan` → `_ptSpan` | Pending range results cover all scales. The point span still costs only two position conversions per draw. |
| Scale | `_minAbs` → `_absCut` | Distinguish the configured cutoff from the observed `series.minAbs`. |
| Scale | `_policyY` → `_policy`, `_axisY` → `_tickFit`, `_rawY` → `_raw`, `_rangeY` → `_grid` | The same code serves both orientations and mode 2 X. `_tickFit` is a boolean, not an axis index. |
| Axis | `_emph` → `_marks`, `_labelTexts` → `_textKeys` | Distinguish flags from the public style and font-aware keys from plain text. |
| Ticks and grid | Remove both `_emph` aliases | Check line overrides once per drawn axis. Never pass marks to the border. |
| Label consumers | `_labelValues[i]` → `_values[i]` | Sizing, overflow, and the bar plugin read current labels. `_labelValues` records measurement validity only. |
| Pending bounds | Empty object → `null` for fully automatic tick-aware scans | The key schedules the scan. Layout owns the bounds. The scanner can still reuse its tuple. |
| Axis | `_early` → [null `_sizeHint`](instance-props.md#horizontal-size-callbacks) | Only horizontal callbacks need early ticks. Vertical callbacks still reserve 50 pixels. Numeric zero stays distinct from null. |
| Series | `firstBand[si]` and `_band` → [index in `_band`](instance-props.md#first-band-ownership) | Remove the duplicate array and its initialization pass. Clear links and directions on copied series. |

**Keep property mangling off.** Fixed aliases save only 27 gzip and 9 Brotli bytes. The wider trial still overwrites plugin metadata. Source maps do not restore live keys.

The [browser profile](instance-props-draw.md) found no repeatable resize regression in the axis prototypes. It also showed why `_ptSpan` stays. The guide now covers `axis.emph`. The overflow benchmark supplies both versions of the label input and both rotation helpers.

## Final decisions

No consolidation decisions remain open. The [inventory](instance-props.md#final-decisions) explains the two decisions below in detail.

| Keep | Why |
|---|---|
| `axis._timed`, `axis._mark`, and `axis._marks` | The flag selects where the classifier runs. Measurement and paint share its result. Separate `_roll` and `_mark` callbacks save one boolean but still need two names. |
| `u._ranges` | A temporary reference lets one shared callback read pending scan results across scales. A chart closure still needs the reference and adds a callback per chart. |

The [original trials](#source-alternatives) and browser profile used the earlier representations. The [follow-up trials](instance-props.md#consolidation-trials) measured bundle size and behavior, not browser latency.

## Scope and method

Baseline: git tag `1.6.32` (`e995b061`), not the version in `package.json`. The inventory includes the working-tree cleanup after `f7f3d9f4`. Size changes for the cleanup compare against `f7f3d9f4`, not the tag.

The comparison covers current keys absent from the same object at the tag. It includes optional inputs, methods, conditional caches, and temporary state. It excludes intermediate names that already disappeared. Public means a supported option, method, or readback in `dist/uPlot.d.ts` or the guides. Hooks can inspect internal keys too. Reachability alone does not make them API.

I compared both source trees, defaults, declarations, and parsed property names in the bundles. I also compared live chart keys in Happy DOM and searched demos, plugins, tests, and benchmarks. A default chart alone misses stacks, asinh, custom axes, and several caches.

The table counts direct properties only. Nested paths follow separately. **Sites** count property spellings in the minified IIFE. This includes destructuring and the `_emphFont` string. I assigned shared names to their actual owners. Name bytes exclude punctuation, other owners, and local variables. They are not removable bytes or a heap estimate.

References below use `U` for `src/uPlot.js`, `O` for `src/opts.js`, `H` for `src/helpers.js`, `A` for `src/axis.js`, and `T` for `dist/uPlot.d.ts`.

## Public API: preserve these names

| Owner | New direct key | Purpose and runtime form | Evidence |
|---|---|---|---|
| `u` | `uid` | Instance ID available to `plugin.opts` before DOM setup. Mouse handlers also use it for drag ownership. | U:438–448,956,3667,3772,3942 · T:9–10 |
| `u` | `pxRatio`, `setPxRatio` | Requested device pixel ratio and setter. Null or omission restores the window ratio. The static `uPlot.pxRatio` predates the tag. | U:451–464,1100–1109 · T:24–25,135–136 |
| `u` | `tooltip`, `tooltips` | `tooltip === tooltips[0]`. The list sets priority. The alias does not copy state or identify the active tooltip. | U:701–722,838–854 · T:45–49 |
| `u` | `setRange` | Positional range setter. Two explicit bounds lock the scale. `setScale` remains the object-form wrapper. | U:1789–1793,2831–2853 · T:89–101 |
| `u` | `clearCache` | Clears selected caches without a redraw. Omission clears both. `{}` clears neither. Data disposal also clears display values and stack baselines. | U:2785–2811 · T:153–154 |
| Scale | `scan` | Boolean, options object, or callback. The live property is a function. `auto` controls scheduling, not the scan itself. | U:622–646,1696–1716 · T:854–877,898–913 |
| Scale | `axis` | Optional index of the axis that selects bounds and a tick increment together. This disambiguates multiple axes on one scale. | U:1076–1091,1456–1459 · T:918–926 |
| Axis | `dom` | Creates the axis rectangle independently of canvas drawing. Defaults to `true`. | O:527–534 · U:1530–1531 · T:1515–1516 |
| Axis | `ramp`, `exact` | Control interval growth and exact interval count. The Y defaults are `1` and `false`. These are not counts of custom splits. | O:552–559 · U:1085 · T:1564–1568 |
| Axis | `logExp` | Selects exponent-space increments for logarithmic scales. Off by default. | U:1474–1480 · O:662–668 · T:1570–1575 |
| Axis | `nice` | Calendar adjustments for built-in time splits. | O:173,229–244,525,533 · T:1389–1394,1580–1581 |
| Axis | `emph` | Selects unfiltered splits and overrides label, tick, and grid styles. No default object. | U:1487–1511,2423–2436 · T:1484–1496,1533–1534 · `demos/axis-emphasis.html` |

### New public fields below these keys

- `scale.scan.minAbs`: exclusive magnitude cutoff, default `0`. Initialization captures it. The live `scan` function does not expose the input object. The result is a statistic, not this cutoff.
- `scale.range.zeroIf`, `scale.range.flat`: zero affinity and the relative threshold for flat data. Any non-null `flat` bypasses tick-aware ranging. This includes `0`. The live `range` is a function. `min/max.{pad,soft,hard}` already existed. `min/max.mode` disappeared. See T:318–343, U:590–630, `src/utils.js:208–236`.
- `axis.nice.dst`, `axis.nice.first`: local-midnight alignment across DST and optional month-start ticks. Defaults: `true`, `false`.
- `axis.emph.show`, `.font`, `.stroke`, `.width`, `.dash`: selector, alternate label font, and line overrides. The border does not participate. With `show: true`, numeric axes mark zero and built-in time stamps mark rollovers. Use a callback for custom time formatting. See [Axis & Grid Opts](../README.md#axis--grid-opts).

## Internal bookkeeping

### Instance

| Key | Sites | Writer → reader and decision |
|---|---:|---|
| `_ranges` | 3 | `setScales` exposes pending results during threshold callbacks. `asinhScale` can consult another scale before publication. `finally` clears the reference before hooks. U:415–424,1848–1880. |
| `_base` | 3 | `stackData` stores per-series baselines for mixed-sign stacks. Bars read them. Data disposal clears them. **Keep** for core and `barValues.js`. Sign-consistent stacks need no per-sample baseline arrays. H:74–137 · `src/paths/bars.js:74–81` · U:2794. |
| `_disp` | 2 | `cacheDisp` creates per-series weak maps of display values. Data replacement, series edits, and disposal clear them. **Keep** across zoom and resize. The name matches the public builder option. `src/paths/disp.js:16–31` · U:1391,1408,1606–1607,2785–2790. |
| `_ptSpan` | 2 | The series draw resets this cache. Default aligned point visibility computes the canvas distance between the visible X endpoints once per draw. **Keep** for many series. U:531–540 · O:788–796. |

**Transient child:** `u._ranges[key]._scanAbs` has two sites. `scanRange` copies the third tuple element before a scanner can reuse the tuple. `null` means a completed scan with no match. `undefined` permits a fallback scan. Keep this distinction and the two-argument callback contract. The result record can also carry `min`, `max`, and `redraw` from a reused request. None of these makes `_scanAbs` a live scale key. A `null` map entry denotes deferred bounds, not a missing scan statistic. See U:417–424,1702–1713,1776–1799,2813–2816 and `test/scale-scan.mjs:237`.

### Scales

| Key | Sites | Writer → reader and decision |
|---|---:|---|
| `_absCut` | 2 | Initialization captures the cutoff. The built-in asinh scan uses it even for explicit `uPlot.scan()` calls. U:341–351,637–643. |
| `_scanOff` | 2 | Records `scan: false` even after a wrapper replaces `scan`. Blocks adaptive fallback, not explicit scans. **Keep**. Do not infer this from callback identity. U:419–424,639–643 · `test/callback-identity.mjs:60–87`. |
| `_asinh` | 7 | Resolved numeric threshold, not the `asinh` callback. Forward and inverse transforms, splits, and label filters share it. **Keep**. The name follows the option. U:548–556,1864–1874,3080 · O:702–731. |
| `_lock` | 5 | Explicit requests acquire a manual lock. Successful calculation releases it. Visibility, zoom, and grid retention consult it. **Keep**. Neither `auto` nor concrete bounds imply a lock. U:1712–1743,1789–1792 · H:252–257. |
| `_policy` | 4 | Preserves the declarative policy after `range` becomes callable. A dependent scale disqualifies its parent. Layout and the aligned-axis demo need the policy. U:575–630,1085,1458. |
| `_tickFit` | 2 | `initAxis` checks eligibility before normalization. `setScales` defers fully implicit requests on eligible scales. U:1456–1459,1796–1799. |
| `_raw` | 9 | Retains a copy of raw extrema for layout, resize, and redraw without another scan or cumulative padding. `[null,null]` represents an empty scan. `null` selects ordinary ranging. U:1076–1085,1122,1703–1707,1784–1787,2823 · H:252. |
| `_grid` | 3 | Layout saves the grid. Tick selection can retain it through a same-span lock or pan. Its original bounds can differ from live bounds. U:1085 · H:248–285. |

`_grid.{min,max,incr,count}` holds the original endpoints, increment, and **interval** count. The endpoints serve span checks and `forceMin`. The count sets pixel spacing. Do not mangle these common names globally. `_policy` can hold `zeroIf` and `min/max.{pad,soft,hard}`. See `src/rangeY.js:13–35,51–55,163–171`.

`_tickFit` and `_policy` stay separate. Scale initialization captures the policy before the axis can establish eligibility. `rangeY()` remains the name of the numeric helper.

### Axes

| Key | Sites | Writer → reader and decision |
|---|---:|---|
| `_sizeHint` | 3 | Fixed size, provisional vertical width, or null for a horizontal size callback. The null hint requests early ticks. `_size` is the last measurement. U:1007–1015,1127–1150,1464–1469,1530. |
| `_log` | 5 | Selected log function or a falsy value, not the base. Shared by increment selection and log splits. **Keep** this small derived cache. U:1474–1477 · H:271 · O:665–668. |
| `_timed` | 2 | Only the built-in time formatter can classify a split with its existing date and rollover. `scale.time` also covers custom formatters. **Keep** the flag. `_timeFmt` is clearer but longer. U:1489–1502 · H:290–300. |
| `_mark` | 2 | Per-axis classifier captures the reusable flags and conversion rules. **Keep**. Separates real splits from filtered labels. U:1498–1505 · H:290–300 · O:322–333. |
| `_marks` | 6 | Layout clears this reference. The classifier publishes the flags only on a match. Measurement, text, and lines reuse them. U:1125,1503–1504,2375–2396,2423–2436 · H:301–302 · A:41. |
| `_emphFont` | 4 | Stores the scaled font tuple separately from the configured string. **Keep and reserve**. `syncFontSize` uses a string key. Three direct accesses plus one string. U:300–310,1507,2376 · A:37–56. |
| `_labelValues` | 5 | The measured array reference prevents repeated measurement within a layout. Each layout clears the reference so that formatters can reuse an array. Without a measurement, layout releases the key and width caches. U:1125,1204–1206,1527 · A:29–35,63. |
| `_textKeys` | 3 | Cached keys include text and font selection, independent of mutable formatter arrays. A ratio change invalidates them. U:1107,1206 · A:35–62. |
| `_labelWidths` | 5 | CSS-pixel widths for sizing and two overflow passes. **Keep**. `_widths` works only with a coordinated plugin update. U:1206,1528 · A:36–62,98–106,115–130. |

**No nested style aliases remain.** `drawOrthoLines` reads `axis.emph` only on its second pass. Font-only emphasis keeps the single line pass. The border never receives the flags. See U:1507–1511,2269–2295,2423–2436 and `test/axis-autosize.mjs:701–712`.

## Other reachable objects on the instance

These paths are separate from the direct totals. They matter because Rolldown selects a **name**, not an object type.

### Public additions

| Path | New fields and behavior | Evidence |
|---|---|---|
| `series[i]` | `scan` defaults on for data series and off for aligned X. `alignGaps` and `dataIdx` are optional overrides. `minAbs` is conditional scan readback. | U:315–368,1338–1350,3357 · `src/paths/utils.js:169` · T:1291–1315,1358–1365 |
| `series[i].facets[j]` | `scan` defaults on. `minAbs` tracks the facet statistic. The primary Y facet mirrors it to the series. | U:341–368,392–396,1350 · T:1235–1247 |
| `series[i].points` | `shape` defaults to circle (`1`), with square (`2`) available. Optional `bbox` overrides cursor marker geometry. | H:49–66 · U:3388 · T:1194–1206 |
| `cursor` | `trackDists` defaults off. `dists` is null or a reused series-indexed distance array. `drag.setRange` defaults to `true` and accepts a callback. | O:464–466,497–498 · U:1266,2880,3361–3369 · T:698,819–824 |
| `focus` | `promote` defaults off. It is a public **option** on the merged focus object, not `cursor.focus.promote`. The instance declaration for `focus` remains commented out. | U:1276,1990 · T:51–52,606–612 |
| `legend` | `asTable`, `side`, `transpose`, `useValues`, `filter`, `sort`, `limit` control layout, formatting, and selection. Outputs: `order`, `count` before limiting, half-open `range`. | O:357–380 · U:728–740,821–834,859–886 · T:372–419 |
| `tooltip` and each `tooltips[i]` | `show`, `series`, `gap`, `asTable`, `transpose`, `useValues`, `filter`, `sort`, `limit`, `mount`, `markers.{show,width,stroke,fill,dash}`. Outputs: `idx`, `idxs`, `values`, `order`, `count`, `range`. | O:357–387 · U:701–740,838–870 · T:421–430 |

`series.auto` and `facet.auto` remain deprecated inputs. Explicit `scan` wins. Legacy `cursor.drag.setScale` takes precedence over `setRange` for a non-null value. No new hook names or direct keys on `select`, `bbox`, or band records surfaced.

### Internal additions

| Path | Keys | Decision and evidence |
|---|---|---|
| `series[i]` | `_band`, `_bandFill`, `_bandClip` | Bars and paint share the first owner index. Lines need the last fill direction, and lower edges need a clip mask. U:431–434,1338–1341,1903–1932,2091 · `src/paths/bars.js:74–81`, `src/paths/utils.js:127–132,181–198`. |
| `series[i]` | `_barSpan` | **Keep.** Caches raw column spacing, not custom offsets. A full data reset clears it. `src/paths/bars.js:109–113` · U:2457–2458. |
| `series[i]._paths` | `_isolated`, `_base`, `_area` | **Keep** the isolated indices, pixel baseline, and optional fill/clip geometry keyed by offset. `_base` here is not the chart baseline array. `src/paths/utils.js:132,148–178,239–240` · H:31–33 · U:2142–2185. |
| `series[i].points` | `_lo`, `_hi`, `_size`, `_width`, `_shape` | **Keep.** Cache validity depends on both bounds and all three geometry inputs. `_size` also names an old axis field. The [diameter trial](instance-props.md#consolidation-trials) adds work on cache hits. `src/paths/points.js:172–191`. |
| `cursor.sync` | `_rotated` | **Keep stable** across publishers and subscribers. This records the source plot orientation independently of nullable sync keys. U:3448,3613,3913–3915. |

### Not new

- Instance: `mode`, `status`, `focus`, `bands`, `padding`, `_padding`, `_data`, `valToPosH`, `valToPosV`, `pub`, `rect`, `setScale`, and `syncRect` all predate this comparison. The tag already exposed `cursor._lock`.
- Scales: `key`, `valToPct`, `_min`, `_max`, `clamp`, `auto`, `range`, and `asinh` existed. The adaptive `asinh` callback changes the value type, not the key.
- Axes: `_show`, `_size`, `_space`, `_rotate`, `_found`, `_splits`, `_values`, `_el`, `_pos`, `_lpos` existed. The tag assigned `_lpos` only with a title. `_incrs` disappeared. Public `incrs` remains.
- Facet `min/max` and point `_paths` existed at runtime. `alignGaps` already existed on builder options. Its series placement is new.
- Constructor options such as `dom`, `cache`, `ctxAttrs`, `stack`, and `fmtNum` do not create matching direct instance fields. Static helpers such as `uPlot.scan`, `axisSize`, `numDec`, `numSplits`, `logSplits`, and `asinhSplits` are not instance keys.

## Compatibility boundaries

| Keep stable | Known caller or failure |
|---|---|
| `_base` | `demos/lib/barValues.js:164–169` reads mixed-sign baselines. The same spelling occurs on line paths. |
| `_asinh` | `demos/arcsinh-scales.js:99` displays the resolved threshold. `scripts/bench-asinh-scan.mjs:143–175` also reads it. |
| `_lock` | `demos/schottky-spectrum/zoom-ranges.js:8–18`, `touch-zoom-plugin.js:87–88`, and `demos/heatmap-cells.js:431` use scale locks. `demos/lib/panZoomPlugin.js:95` reads the old cursor lock. |
| `_policy` | `demos/axis-range-aligned.js:105–112` now writes this policy. Use the updated demo and bundle together. |
| `_band` | The private value is now an index, not an object. For a non-null index, `u.bands[s._band]` gives the band. Index zero is valid. |
| `_sizeHint` | Horizontal size callbacks now have a null hint instead of 50. Layout no longer sets `axis._early`. |
| `_values`, `_labelWidths` | `demos/lib/barChartPlugin.js:250–261` reads both after layout. See `demos/lib/barChartPlugin.md:376`. `scripts/bench-axis-size.mjs:157–211` tracks width reuse. |
| `_emphFont` | U:301 iterates `['font', 'labelFont', '_emphFont']` and reads `axis[key]`. Neither `quoted: false` nor `true` rewrote the array element. A `bold 20px sans-serif` test drew with `b` instead of the font string, also at 2×. |

The tests now use the new names. The private fields have no compatibility aliases. Third-party code that inspects them must follow the [rename table](#resolved). The draw now checks line overrides on the axis itself. Changes to emphasis options after initialization remain unsupported. The public `axis.emph`, `scale.axis`, `scan.minAbs`, and `series.minAbs` names did not change.

## Rolldown and measured sizes

`rolldown.config.js:62–69,109–124` mangles **identifiers** only. `reserved: ['uPlot']` there does not reserve properties. Only the minified IIFE uses these options. Consumer builds of the ESM and CJS outputs control their own minification.

Rolldown `1.6.0` supports **`output.minify.mangleProps`** on a single JavaScript output chunk. It selects matching spellings across the chunk, not individual receivers. There is no per-field comment switch in the exposed options. Use an anchored `include` expression or a dedicated private prefix. Do not use `/^_/`.

```js
// Trial only: add beside mangle in minifyOpts, not inside mangle.
mangleProps: {
  include: /^_(ranges|scanAbs|ptSpan|scanOff|log|timed|mark)$/,
  cache: {
    _ranges: '_a', _scanAbs: '_b', _ptSpan: '_c', _scanOff: '_d',
    _log: '_f', _timed: '_g', _mark: '_h',
  },
},
```

`exclude` filters matches. `reserved` protects exact inputs and prevents their use as automatic outputs. `cache` pins aliases or reserves individual keys with `false`. `debug: true` emits readable decorated names, not original runtime keys. `quoted` covers quoted property syntax, not arbitrary string data. The API returns `mangleCache` on the build result, not the chunk. See [Rolldown output options](https://rolldown.rs/reference/OutputOptions.minify) and the installed `ManglePropertiesOptions` declarations.

### Production IIFE trials

Run `node docs/investigations/instance-props.mjs` from the project root. The [probe](instance-props.mjs) generates both stages in memory and checks the source map. It warns on a byte mismatch with `dist/uPlot.iife.min.js`.

Node `26.15.1`, locked Rolldown `1.6.0`, gzip level 9, Brotli quality 11. The unmodified build matched `dist` byte for byte. The checkout had `1.5.1` installed, so I used an isolated `npm ci` for the locked results. Savings use the current baseline and exclude maps and URL comments. Rows are independent.

| Trial | Names | Raw saved | gzip saved | Brotli saved |
|---|---:|---:|---:|---:|
| Before cleanup **size** (`f7f3d9f4`) | 0 | 78,858 | 34,730 | 31,663 |
| Before the two final consolidations **size** | 0 | 78,811 | 34,736 | 31,709 |
| After cleanup, before the static helper rename **size** | 0 | 78,851 | 34,750 | 31,721 |
| After the static helper rename **size** | 0 | 78,847 | 34,747 | 31,705 |
| Current baseline with `useValues` and `asTable` **size** | 0 | **78,808** | **34,743** | **31,736** |
| Fixed aliases above | 7 | 73 | 27 | 9 |
| Same list, automatic aliases | 7 | 91 | 31 | 58 |
| Wider list, automatic aliases | 16 | 297 | 88 | 140 |
| Wider plus nested path and series names | 26 | 542 | 132 | 132 |
| Wider plus five external names, unsafe | 21 | 491 | 122 | 96 |
| Previous row plus `_emphFont`, broken | 22 | 515 | 126 | 164 |
| Every underscore name, broken | 54 | 1,368 | 264 | 309 |

The wider list adds `_disp`, `_absCut`, `_tickFit`, `_raw`, `_grid`, `_sizeHint`, `_marks`, `_textKeys`, and `_labelValues`. The bar plugin no longer reads `_labelValues`. The 26-name trial adds the nested series and path names except `_base` and `_size`. The 22-name trial covers all 21 direct names plus transient `_scanAbs`.

**Collision probe:** the 16-name build assigned `_raw → t` and `_marks → n`. The production chart retained both `scales.y.t = 42` and `axes[0].n = 'meta'`. The trial replaced them with `null` and `[true, false, false]` respectively. The seven fixed aliases reduce this risk but cannot reserve a namespace in user objects. Do not use broad mangling to save another few dozen bytes. It also reaches declared `Series.Paths._fill` and `_stroke` (T:984–988), and existing plugin fields such as `_data`, `_paths`, and `_splits`.

### What source maps recover

- The current build emits no map. `bannerlessESM()` reads an already bundled file and removes comments with a regular expression. A map on only the last pass points to a virtual `uPlot` source, not `src/*.js`.
- For a full map, generate bannerless ESM with `comments: {jsdoc: false}` and `sourcemap: 'hidden'`. Pass its exact `{code, map}` to the IIFE loader with the ESM file path as the module ID. Do not edit the text after mapping it. The probe demonstrates this without changing the shipped ESM.
- The composed map covered **18 sites for all seven names**. Both `._c` sites mapped to `_ptSpan`, at `src/opts.js:791` and `src/uPlot.js:539`.
- `sourcemap: true` adds a discovery comment. `'hidden'` omits the comment. Load the separate map in the debugger. Neither form restores names on runtime objects.
- **Object inspection still shows `_c`.** Source maps do not change the keys in `Object.keys`, string lookups, serialized data, or plugin code. Watch expressions can still need the alias. For reverse lookup, archive `mangleCache` from the exact build. For routine debugging, use `dist/uPlot.iife.js`.

## Source alternatives

These historical trials use `f7f3d9f4` and its original names. They show the effect of one edit at a time, not the incremental savings on the current bundle. See the [browser profile](instance-props-draw.md) for timing and the exact variants.

| Trial | Raw / gzip / Brotli saved | Assessment |
|---|---:|---|
| `_labelValues`, `_labelTexts`, `_labelWidths` → `_labels`, `_keys`, `_widths` | 78 / 11 / −9 | Rejected. `_keys` obscures the font component. The cleanup uses `_textKeys` and keeps the measurement marker and widths. |
| `_asinhScales`, `_pointsSpan`, `_axisY`, `_rawY`, `_rangeY`, `_sizeHint`, `_labelTexts` → `_scans`, `_ptSpan`, `_ticks`, `_raw`, `_grid`, `_hint`, `_textKeys` | 64 / 10 / 11 | Favor clarity over these exact spellings. `_tickFit` communicates eligibility better than `_ticks`. |
| Move `asinhScale` and the temporary results reference into the chart closure | 9 / 23 / −35 | Rejected. This hides the key but adds a callback per chart without eliminating the reference. All 373 scan and wrapper tests passed. |
| Store the same temporary reference in a module `WeakMap` | −2 / −3 / −18 | Adds lookups without a size benefit. |
| Encode `scan: false` as `_minAbs === undefined` | −3 / 4 / −58 | Obscures the explicit-scan cutoff. `test/asinh-scan.mjs:410–440` expects zero on the disabled derived scale. |
| Replace `_axisY` with nullable `_policyY` at scale initialization | −11 / −1 / −8 | Requires a visible axis for the correct scale. Moves the decision before `addSeries` hooks. Keep the current split. |
| Remove `_pointsSpan` | 37 / 15 / 23 | Rejected. The 64-series test repeated 126 extra position conversions. Keep `_ptSpan`. |
| Derive `_log` during layout | −51 / −7 / −69 | Rejected. The helper increased all three sizes. |
| Use `_roll` or `_mark` instead of `_timed` and `_mark` | −3 / −4 / −6 | Rejected. The classifier still needs both calling conventions and the bundle still contains two names. |
| Merge `_early` into `_sizeHint` | −27 / 0 / −57 | Adopted a narrower version. Only horizontal callbacks use a null hint. |
| Read `_values` in sizing and overflow | 10 / 1 / 4 | Adopted. The bar plugin also uses `_values` after layout. |
| Check line styles once per axis instead of retaining two `_emph` aliases | 4 / −2 / −5 | Adopted with a local reference to the marks for both text and lines. |
| Skip the empty result object for automatic tick-aware scans | −13 / −6 / −9 | Adopted. Publication now skips null results directly. |

## Validation after cleanup

- `npm test -- --no-coverage --workers=1`: **5,154 passed, 0 failed, 15 skipped, 12 TODO**. The TODO cases cover known calendar limitations in `test/time-axis-dst.mjs`.
- `test/integration/axis-ticks-demo.mjs` and `test/integration/d3-canvas-aligned.mjs`: **42 passed**, including the aligned-axis padding control.
- `test/axis-autosize.mjs` checks line passes and size hints on all sides. `test/asinh-scan.mjs` checks pending entries for automatic and partial ranges.
- The band, stack, path, cache, demo migration, and bar plugin tests passed all 1,020 cases with `--expose-gc`. These include copied series, index zero, and opposite band directions.
- `node scripts/bench-axis-overflow.mjs`: 1,280 matching comparisons against `f118e0a8`. The strict TypeScript check for `test/scale-scan-types.ts` also passed.
- `node docs/investigations/instance-props-draw.mjs --quick`: Firefox 162.0.1 matched the original bundle in all 20 cases. Checks include geometry, labels, splits, marks, draw counts, and canvas pixels. The quick run does not measure production latency.
- All 529 focused legend, tooltip, layout, build, and bar demo tests passed. Each of the four bundles passed nine `useValues` and `asTable` combinations.
- The current mangling probe matched the production bundle and mapped all seven fixed aliases. The metadata and dynamic-font checks used the instrumented DOM at 1× and 2×. No third-party compatibility suite ran.
