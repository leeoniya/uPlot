# Scale Range Policy

## Status

This document describes the Policy B scale-range model.

The implementation separates automatic recalculation from data scanning. It also applies one range policy to X and Y scales.

## Scale controls

`scale.auto`, `scale.scan`, and `scale.range` now have separate purposes.

| Control | Purpose |
| --- | --- |
| `scale.auto` | Controls implicit recalculation after data or X-scale changes. |
| `scale.scan` | Controls the data scan for minimum and maximum values during recalculation. |
| `scale.range` | Derives calculated bounds from the scanned values. |

`scale.scan` accepts a boolean, a cutoff object, or a callback. For range arrays with two fixed bounds, `scan` defaults to false. For other ranges, `scan` defaults to true, even with `auto: false`.

The scanner receives `(self, scaleKey, i0, i1, viaAutoScaleX)` once per independent range calculation. It returns `[min, max]`, or `[min, max, minAbs]` for asinh. Tick-aware layout keeps the tuple by reference. A scanner can [reuse an unchanged result](callback-ownership-audit.md).

`u.setRange(scaleKey, min, max)` sets scale bounds. Concrete bounds bypass `scale.range()`, while null bounds request calculation.
`u.setScale(scaleKey, {min, max})` is the object-form API with the same bound rules.

## Explicit range locks

Two concrete bounds lock an independent scale. The lock applies to initial `min` and `max`, drag zoom, `setRange()`, and `setScale()`.
The request locks the scale even if the bounds do not change. Calculated bounds do not acquire a lock.

| Operation | Effect on a locked scale |
| --- | --- |
| Show or hide a series | Keep the range. In mode 2, evaluate each facet scale independently. |
| Pan or zoom X | Keep explicit Y bounds. Unlocked Y scales still follow `auto`. |
| Redraw, resize, or `setData(data, false)` | Keep the range and lock. |
| Set two concrete bounds | Replace the range and keep the lock. |
| Set either bound to `null` | Unlock that scale. Calculate the missing side or sides. |
| Double-click or `setData()` with automatic X reset | Reset X. Recalculate and unlock each Y scale whose `auto` policy accepts the reset. |
| `u.setRange('x', null, null)` | Reset X. Recalculate and unlock Y if `auto` accepts a request with `viaAutoScaleX` false. |

A partial X request unlocks X without resetting a locked Y scale. A rejected request leaves both the range and its lock intact.
Dependent scales still follow their parent. There is no public lock option.

A visibility change invalidates an unlocked scale even if its `auto` callback rejects X zoom. This preserves custom scans such as [#823](../../demos/issues/issue-823-full-domain-scan.html).
A pending range request takes precedence over visibility and redraw in either call order.

To refit a previously zoomed Y scale to a new X window, request the Y calculation explicitly in the same update:

```js
u.setRange('x', start, end);
u.setRange('y', null, null);
```

## Static range arrays

A fully concrete `range: [min, max]` array defaults to `scan: false`. It keeps the standard `auto: true` default.
The array does not override an explicit `auto: false`, `auto: true`, or `auto` callback.
It also respects explicit `scan: true`, `scan: false`, and custom scan callbacks.

A static `range` array supplies calculated bounds. It does not lock the scale.
After a manual Y zoom, X-only zoom, visibility changes, and `redraw()` preserve the zoom.
With the defaults, double-click, `setData()`, and a full public X reset restore the configured static range.

With explicit `auto: false`, implicit recalculation does not restore the range. Explicit null bounds can still request recalculation.
An `auto` callback controls scheduling by its return value, as it does for other ranges.
With explicit `scan: true`, default `setData()` refreshes the static scale's extrema. Explicit `auto: false` disables this implicit refresh.

To preserve manual Y bounds even on a public null/null X reset, use this configuration:

```js
y: {
	range: [1, 10],
	auto: (u, viaAutoScaleX) => viaAutoScaleX,
}
```

Double-click and automatic `setData()` restore the static Y range without a Y data scan.
This callback is optional. The default remains `auto: true`.

Static asinh scales retain their default threshold of `1`.
Partial Y range arrays still scan data. This change does not expand support for partial X range arrays.

## Bound rules

For requested bounds, a concrete bound is explicit. A null bound is calculated.
At runtime, JavaScript also treats an omitted or `undefined` bound as calculated.
The TypeScript `setRange()` and `setScale()` contracts accept `number | null`. They do not expose `undefined` as a supported bound type.
These rules describe bound requests, not new support for partial X `scale.range` arrays.

| Minimum | Maximum | Result |
| --- | --- | --- |
| Concrete | Concrete | Both bounds are explicit. `scale.range()` does not run. |
| Concrete | Null or undefined | The minimum stays exact. The maximum comes from `scale.range()`. |
| Null or undefined | Concrete | The minimum comes from `scale.range()`. The maximum stays exact. |
| Null or undefined | Null or undefined | Both bounds come from `scale.range()`. |

If one bound is `null`, `scale.range()` receives both extrema from `scale.scan`. uPlot uses the result only for the null bound.

If the calculated side crosses the explicit side, uPlot rejects the update. The previous valid range and its lock state remain active.


## Automatic and explicit X ranges

Automatic X bounds are calculated bounds. Therefore, automatic X bounds pass through `scale.range()`.
The scanner passes raw X extrema to the ranger. Default X rangers expand equal extrema for singleton or repeated X values.
Custom X rangers receive equal extrema unchanged and control their own expansion.

The following operations calculate the X range:

- Initial automatic scale setup.
- `setData()` when X autoscaling is active.
- Double-click scale reset.
- `setScale('x', {min: null, max: null})` or `setRange('x', null, null)`.
- A partial X range with one null bound.

The following operations use explicit X bounds:

- Public `setScale()` calls with two concrete bounds.
- Public `setRange()` calls with two concrete bounds.
- Cursor drag zoom.

Explicit X bounds bypass `scale.range()`. This rule matches the Y-scale rule.
A redraw can reuse concrete X bounds without locking X. The same applies to `setData()` when X autoscaling is off.

With `cursor.drag.setRange: true` (the default), drag zoom snaps ordinal X bounds to integer indices.
A callback receives `(self, scaleKey, min, max)` with ordered bounds for each changed independent scale.
On ordinal X, `min` and `max` are continuous index coordinates.
A valid numeric `[min, max]` pair sets the final bounds without further snapping. A `null` result cancels the change for that scale only.
Programmatic, automatic, redraw, and double-click operations do not call the callback.

## Scanning behavior

`scale.scan` selects the scanner used during scale calculation. Series and facet `scan` flags control data participation.

In mode 1, `scan: true` uses the visible indices for Y and the full domain for X. In mode 2, it scans full participating facets. It updates the extrema caches and returns their aggregate.

The public `uPlot.scan(self, scaleKey, i0?, i1?, cache?)` helper returns the same tuple format. Omitted indices select each full data array. The default `cache: false` performs a pure scan that neither reads nor writes extrema caches.

With `cache: true`, existing non-null participating Y and mode-2 facet caches are authoritative. The helper scans and stores extrema only for cache misses.
The supplied indices select data for those cache misses; they do not constrain existing caches. Mode-1 aligned X always reads its data.

This callback scans and caches the full domain:

```js
scan: (u, scaleKey) => uPlot.scan(u, scaleKey, null, null, true)
```

This callback scans and caches the current visible window:

```js
scan: (u, scaleKey, i0, i1) => uPlot.scan(u, scaleKey, i0, i1, true)
```

A custom `scale.scan` callback must populate the final extrema caches of every participating series or facet. Calling `uPlot.scan()` with `cache: true` satisfies this requirement only when the built-in data extrema are the callback's final per-series values.

If `scale.scan` is false, `scale.range()` can still run. In this case, the calculated data bounds are null.

The initial calculation and explicit requests do not consult `auto()` for the requested scale. For an implicit Y update, the scheduler consults `auto()` before it changes the X window. The scanner does not repeat that decision.

`auto: false` does not disable tick-aware ranges or fix the asinh threshold. For ordinary ranges, omit `scale.axis`. For a fixed threshold, specify `asinh: 1` or another positive number.

For example, this scale does not change after `setData()`:

```js
{
	auto: false,
	scan: true,
}
```

This call requests a new scan and range calculation:

```js
u.setScale('y', {min: null, max: null});
```

## Redraw and extrema caches

`redraw()` and `redraw(true, true)` rebuild series paths and retain the current X bounds. Unlocked automatic Y scales still run their scan and range callbacks.

For unchanged data and a valid cache, the built-in Y scanner aggregates cached extrema without reading data values again. Custom scanners still control their own data access. Empty caches remain cache misses.

A redraw does not replace an existing pending X request. Data updates, zooms, and automatic resets retain their normal invalidation behavior when they share a commit with redraw.

An X request can leave a Y scale uncalculated because its bounds are explicit or its `auto` callback suppresses recalculation. The private `redrawDirty` set records these deferred invalidations without immediately discarding public extrema caches. The next calculation for that scale clears the affected caches before the scan. This preserves custom full-domain caches while automatic recalculation remains suppressed.

`setData()` invalidates extrema even with `resetScales: false`. After an in-place data change, callers must still call `setData()`. Mutating data and calling only `redraw()` is unsupported.

`redraw(false, true)` remains an axes-and-layout refresh without scale processing. `redraw(false, false)` retains cached paths unless other pending work invalidates them.

## Empty data

With empty data, a custom scan callback runs once with undefined indices. Boolean and default scans produce null extrema.

The default range returns null bounds. As a result, automatic X and Y axes become inactive with empty data.

Fully concrete bounds still bypass `scale.range()` with empty data. Partial bounds preserve their explicit side after the callback runs.

## Ordinal and faceted data

On ordinal X (`distr: 2`), `u.setRange()` and `u.setScale()` accept index coordinates, not X data values.
Neither method snaps valid explicit bounds to integer indices or clamps them to the data indices.
For example, `u.setScale('x', {min: -0.5, max: null})` keeps `-0.5` and calculates only the maximum under the scan and range policy.

The partial-bound rules also apply in mode 2. Each faceted scale scans its data and preserves its explicit side.

Dependent scales keep their existing behavior. Their `scale.range()` callback receives the final bounds of the base scale.

## Compatibility effects

The new X behavior affects demos that used `scale.range()` to modify explicit zoom bounds. These demos now share their range policy with `cursor.drag.setRange` to preserve the intended built-in drag behavior.

### `demos/trendlines.js`

This demo uses one X-range helper for automatic ranges and built-in drag zoom. The drag callback restores snapping to exact data values without routing explicit bounds through `scale.range()`.

### Grouped-bar demos

These demos now use `demos/lib/barChartPlugin.js`. Its X-range helper returns the full category range, and the plugin disables drag zoom.

### `demos/bars-values-autosize.html`

The X-range helper adds `0.5` of padding to both sides. Both chart configurations use the helper for automatic ranges and built-in drag zoom.

### Empty-data layout

Aligned empty data previously retained the old X range while the automatic Y range became null. Both automatic ranges now become null.

`test/layout.mjs` records the new uniform behavior. Both automatic axis reservations disappear until data returns.

This separation is intentional. Use `cursor.drag.setRange` to clamp, snap, or reject bounds from built-in drag zoom.
Programmatic `setScale()` and `setRange()` calls with two concrete bounds bypass both `scale.range()` and `cursor.drag.setRange`. Callers must adjust explicit bounds before those calls.

## Implementation

The main implementation is in `src/uPlot.js`.

- Pending requests contain `{min, max}`. `reuseX()` marks an internal window replay with `redraw: true`.
- `invalidateScale()` queues the shared `AUTOSCALE` request for an unlocked scale. It can replace a replay but not an explicit request.
- `setScales()` distinguishes a full X reset from an implicit invalidation. The private `_lock` flag records accepted explicit bounds across commits.
- `redrawDirty` records deferred cache invalidation after X requests. Scale-specific or full extrema resets clear the corresponding entries.
- `isFullyExplicit()` and `isFullyImplicit()` classify pending requests.
- `applyCalculatedRange()` restores explicit sides and rejects crossed partial ranges.
- `autoScaleX()` resets aligned X indices before automatic X calculation.
- `setRange()` normalizes bounds and handles public and internal requests.
- `setScale()` is the object-form wrapper around `setRange()`.
- `scanScale()` returns one aggregate with or without the cache.
- `scanCached()` selects the cache for all independent scales.
- `setDragRange()` applies `cursor.drag.setRange` before it calls `setRange()`.
- Custom scanners return an aggregate and own their participating extrema caches.

The public TypeScript contract is in `dist/uPlot.d.ts`.
It includes `Scale.scan`, static `uPlot.scan`, `u.setRange()`, and `cursor.drag.setRange`.
The second `Scale.Auto` callback argument is `viaAutoScaleX`.

Commit `e75c8b4` added the static-range fix to the generated bundles. The explicit range locks described here are a later source change.

## Tests

`test/scale-scan.mjs` covers the scan matrix:

- `auto: true` with the default scan value.
- `auto: false` with the default scan value.
- `auto: false` with `scan: true`.
- `auto: true` with `scan: false`.
- Explicit recalculation when automatic recalculation is off.
- Once-per-scale callback invocation.
- Explicitly caching public scanner callbacks.
- Full and indexed aggregate scans.
- Pure public scans and explicit cache mutation.
- Cache reuse independent of the rendered index window.
- Distinct faceted extrema and logarithmic data.
- Empty data.

`test/scale-range-policy.mjs` covers the range policy:

- Concrete X and Y bounds, including explicit requests that match the current bounds.
- Legend toggles after zoom in both modes (#755) and range requests before or after a visibility change.
- Null and runtime-undefined bounds.
- Partial bounds on each side.
- Crossed partial ranges.
- Initial and `setData()` X autoscaling.
- Explicit X zoom.
- Concrete and null `setRange()` bounds on X and Y, with `auto: true` and `auto: false`.
- Double-click reset.
- Empty data.
- Ordinal X data.
- Faceted Y data.

[test/scale-static-range.mjs](../../test/scale-static-range.mjs) covers static ranges with 34 tests across both data modes:

- Manual Y zoom across X zoom and `redraw()`, and static Y restoration after `setData()` and double-click.
- Concrete X/Y batches that preserve both explicit ranges.
- Explicit `auto: true`, `auto: false`, and callback scheduling.
- Callback preservation of manual Y during explicit X changes, redraw, and public null/null X reset.
- Callback restoration of static Y after double-click and automatic `setData()`, without a Y scan.
- Explicit X/Y scan overrides, including custom callbacks.
- Data scanning for partial Y range arrays.

`test/scale-x-range.mjs` covers singleton X ranges, raw custom-ranger inputs, partial bounds, custom scans, and empty data.
`test/scale-scan-cost.mjs` covers scan cost, sorted endpoints, and full-domain aligned X calculation.
`test/redraw-scan.mjs` covers redraw cache reuse, callback refresh, deferred invalidation, pending requests, notified data changes, and ordinal bounds.
`test/range-y-multi.mjs` checks that one Y scale can stay locked while another refits. A reset restores tick-aware ranging.
`test/cursor-drag.mjs` covers sequential Y and X drags with double-click reset (#727), drag-bound refinement, cancellation, synchronization, and callback scope.

The existing asinh tests retain the static default threshold of `1`.
`test/layout.mjs` covers the empty-data layout behavior.

## Earlier validation results

The original Policy B validation preceded explicit range locks:

- Full Node suite (`npm test`): **1,011 passing**.
- Focused five-file scale-range command: **74 passing**.
- Static-range suite alone: **34 passing** across both modes.
- Cursor-drag and range-policy suites: **50 passing**.

The focused five-file command includes static-range, range-policy, issue, HTML demo, and asinh tests.
The TypeScript checks were not repeated because this checkout does not have `tsc` installed.
