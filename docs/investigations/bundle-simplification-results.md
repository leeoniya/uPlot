# Bundle simplification results

The minified browser bundle is **766 bytes smaller**, or **324 bytes smaller with gzip-9**, than `e6cfeb23`. No feature was removed.

| Shipped `dist/uPlot.iife.min.js` | Raw bytes | gzip-9 bytes |
|---|---:|---:|
| 1.6.32 (`e995b061`) | 51,081 | 21,991 |
| Before this audit (`e6cfeb23`) | 80,945 | 33,913 |
| After this audit | 80,179 | 33,589 |
| Remaining increase since 1.6.32 | 29,098 | 11,598 |

These changes recovered 2.6% of the raw increase since 1.6.32. Removing duplicate work did not remove the cost of the features themselves.

## Where the bytes went

Each area below uses a separate production build against `e6cfeb23`. The last row measures the combined build. Minification and compression make the rows non-additive.

| Area | Raw change | gzip-9 change | Main changes |
|---|---:|---:|---|
| Scales and layout | −485 | −177 | Removed the temporary range object, duplicate checks and a write-only axis field. Shared partial range policies and batched path invalidation. |
| Rendering | −593 | −214 | Shared band clipping and orientation callbacks. Simplified gap scans, linear decimation, spline allocation and the display cache. |
| Cursor, sync, legend and tooltip | −15 | −17 | Shared marker placement and drag projection. Removed redundant tooltip placement. |
| Dates and time axes | −61 | −21 | Simplified calendar strides and date templates. Fixed chart formatter dispatch and explicit zone conversion. |
| Join | +358 | +129 | Applied explicit null modes to matching X columns without modifying input data or copying unchanged columns. |
| Marker size cache and overlay rectangle | +4 | +17 | Fixed size-key collisions and stale centering. Shared the four style writes for the two optional overlays. |
| **Combined** | **−766** | **−324** | **Includes all fixes. CSS is unchanged.** |

The baseline and combined builds each matched their corresponding distribution file byte for byte. The builds used `npm run build`, Rolldown 1.3.4, Node 26.13.1 and zlib 1.4. Gzip measurements used `gzipSync(bytes, {level: 9})` on the JS file alone.

## Observable fixes

- A bar from 2 to 0 now draws when its explicit baseline is 2. A bar from 0 to 0 still does not draw. `paths.stepped()` now works without options.
- Mode 2 passes the selected raw Y value to scalar legend and tooltip formatters. A null X sync key no longer breaks Y-only drags from a rotated chart.
- Named sync groups can use `constructor` and `null` as strings without colliding with inherited properties or private groups.
- Cursor markers now distinguish `1×23` from `12×3`. A change in centering updates the margins even when the dimensions stay the same.
- A bounded index search honors an upper bound of zero. Its midpoint no longer wraps for large indices. A zero scan statistic no longer becomes an asinh divisor.
- A static time-axis template now uses the chart's `fmtDate` factory. Explicit re-zoning preserves the instant and selects the target calendar fields, including a return to host-local time.
- `join()` now honors `Remove` and `Expand` when the X columns match. The default still reuses Y columns. The X-order policy did not change.

Tests now check recovery after an invalid provisional size rather than its intermediate dimensions. Other tests cover band paint order and pending data retention through supported chart operations. Two sparkline snapshots each gained two bars with a nonzero span. No other snapshot changed.

## Bounded performance checks

These are local measurements, not frame-rate estimates. The column on the right compares the baseline with the relevant change, after warmup.

| Workload | Result |
|---|---|
| Node, 4,096 all-null samples | Indexed reads fell from 8,194 to 4,096. The scan took about half the time. |
| Firefox, dense linear path, 32,768 samples | Construction took 0.617 → 0.550 ms. Gapped two-sided paths took 0.783 ms with either version. |
| Firefox, tooltip cursor handler | A change of index needed 1 positioning pass instead of 3. Handler time was 49.2 → 46.3 µs on index changes and 7.9 → 8.2 µs otherwise. |
| Firefox, cursor-marker size | A cache hit took 56.6 → 36.8 ns. Alternating sizes cost about 2.2 µs in both versions. The overlay helper had no clear resize cost. |
| Shared-X join, 50,000 samples | The default took 0.142 → 0.143 µs without reading Y values. Explicit changes cost about 112–116 µs on this input. The old fast path skipped that work and returned incorrect values. |
| Node, calendar split generation | Native and Chicago split timings stayed within about 1%. Template timings varied by template. English numeric formatting did not change. |

**Rejected:** Folding negative-total conversion into percent normalization saved 63 raw bytes in isolation. With 20 series of 8,192 samples, negative stacks took 1.65 → 2.14 ms and mixed stacks took 3.41 → 3.65 ms. The original loop remains.

## Validation

- The rendering comparison matched all 8,153,112 RGBA pixels across 176 Firefox frames for cases meant to stay unchanged. The gap scan matched 55,326 reference cases.
- Separate Node runs of `test/*.mjs` and `test/plugins/*.mjs` passed 4,644 tests, with 18 skips and 12 TODOs. Both TypeScript fixtures passed with TypeScript 5.9.3, `--strict --noEmit --target es2020 --module nodenext`.
- The combined core, plugin, integration, tooling and server run hit its four-minute command limit. The two worker logs ultimately reported 8,276 passes, four failures, 18 skips and 12 TODOs. All four failures also reproduced on `e6cfeb23`. The optional browser integration suites were not enabled.
- Two label-rotation tests depend on a canvas mock cached by an earlier test. The coverage list omits the configured candlestick plugin. The failure-report test expects one summary even when its nested runner uses two workers. Mock installer timers also delay worker exit. No test-runner changes are part of this audit.

## Follow-up: matching X columns

The X-order probe stays. It repairs detected disorder without the cost or guarantee of a full check. The size and timing tables above describe the initial audit at `abebfc50`.

For matching X, `Expand` now reuses the Y column even if it already contains adjacent `null` and `undefined` values. Only `Remove` probes ordinary Y arrays. If it finds no `null`, it returns the original array. Sorting detected disorder still requires reordered columns.

The follow-up bundle is 80,084 raw bytes and 33,555 gzip-9 bytes. Against the same pre-audit build, the isolated join fix now costs 263 raw bytes and 94 gzip-9 bytes instead of 358 and 129.

Custom scales (`distr: 100`) now pass all splits to `axis.values` unless the axis supplies a filter. Only log and asinh scales use the default log filters. The absolute zoom cutoff is gone. Equal and reversed requests retain their previous behavior.

The [stack band contract](../README.md#highlow-bands) covers ownership, not object identity. Nonempty native stack groups own all chart bands, even with no current bands.

## Decisions still open

| Topic | Choice and consequence |
|---|---|
| Legend and sync contracts | Decide whether inherited formatter keys are columns, holes in `setLegend({idxs})` mean “unchanged,” and invalid `setSeries()` calls notify hooks and sync filters. The standalone DOM adapter also has a documented row-selection prototype that core does not use. |
| Path width | The public `Paths.width` and the painter's private `_width` disagree. Choose which override custom builders can use before changing strokes. |
| Dates and helpers | `getTimezoneOffset()` uses UTC minus local time, like native `Date`. Tokyo returns `-540` on both UTC and Tokyo hosts. The copy and object identity contracts remain open. The public formatter output does not require arbitrary precision pairs in a private helper or an exact `Function.length`. |

Other proposals need evidence rather than an API decision. Changing the public deep merge needs aliasing and plugin-isolation checks. Lazy fill geometry needs tests for cached style changes. Narrower gap clips need pixel comparisons for thick strokes. The private ranger still distinguishes empty data from an unsupported request. Overflow and loop-progress checks remain: valid numeric data and real calendar transitions can exercise them.
