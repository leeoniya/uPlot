# React annotation order and `deferHooks`

**Decision:** Remove the optional `deferHooks` argument. Keep synchronous `u.batch(fn)` and the automatic microtask commit for ordinary setters.

The 2024 React prototype needed new plot geometry before a child rendered. Its canvas hook needed new props from that same child. The two panel demos remove this dependency. A single `draw` hook calculates positions for both the canvas lines and the DOM markers.

## Why the second argument existed

| Date | uPlot change |
| --- | --- |
| 2019-11-13 | [`616d68c1`](https://github.com/leeoniya/uPlot/commit/616d68c1) grouped expensive operations in a synchronous batch. |
| 2020-11-17 | [`f838d114`](https://github.com/leeoniya/uPlot/commit/f838d114) introduced automatic commits in a microtask. |
| 2024-01-17 | [`4bff4a6d`](https://github.com/leeoniya/uPlot/commit/4bff4a6d) made `batch()` bypass the microtask and commit immediately. |
| 2024-01-19 | [`86302f7f`](https://github.com/leeoniya/uPlot/commit/86302f7f) added a separate microtask for hook delivery. The first release with this flag was `1.6.29`. |

[Grafana PR #81441](https://github.com/grafana/grafana/pull/81441) links the batching change to the [React prototype](https://github.com/leeoniya/uplot-react). About two minutes after `86302f7f`, [the prototype](https://github.com/leeoniya/uplot-react/commit/87aff8da2f0aadf384f9082d9ae2baaea7d38a6e) pinned that uPlot commit and added `true` to batches around `setData()` and `setSize()`.

[`UPlotReact`](https://github.com/leeoniya/uplot-react/blob/87aff8da2f0a/src/UPlotReact.tsx#L42-L87) changed the chart during the parent render. The [child plugin](https://github.com/leeoniya/uplot-react/blob/87aff8da2f0a/src/UPlotDOMPlugin.tsx) updated `annoRef.current` and called `valToPos()` during its own render. Its `draw` hook read that ref to paint the canvas lines.

The code and commit dates suggest this reason for the flag:

| Parent update | Geometry at child render | Annotation ref at `draw` |
| --- | --- | --- |
| Ordinary setters | Can still describe the previous layout | If the child renders before the microtask, the ref is current. |
| `batch(fn)` | Current | Previous props because the parent draws first |
| Former `batch(fn, true)` | Current | If the child renders before the hook microtask, the ref is current. |

The flag did not coordinate with React commits. It only moved hook delivery to a microtask. A timing probe also showed that the flag postponed `setData` hooks, not just `draw`.

[Grafana PR #82219](https://github.com/grafana/grafana/pull/82219) used a timer to refresh stale annotations. In the later Grafana revision, [Plot](https://github.com/grafana/grafana/blob/ee8895edb4d1/packages/grafana-ui/src/components/uPlot/Plot.tsx#L19-L33) applies updates in a layout effect. [TooltipPlugin2](https://github.com/grafana/grafana/blob/ee8895edb4d1/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx#L248-L266) schedules its own microtask. Neither path needs deferred uPlot hooks.

## How the panel demos avoid the dependency

Two local React demos used this order for a data and size update:

```text
React commits the new props
  → host layout effect publishes the frame
  → setSize() and setData()
  → one uPlot microtask computes the layout and draws
  → draw hook reads the frame and the new geometry
      → canvas lines and a React snapshot use the same markers
```

**React panel (`demos/react-panel/`).** The host assigns `chart.data` before construction or either setter. The annotation hook calls `valToPos()` and passes the same positions to `setView()` and `drawLines()`. The portal uses these positions directly. On mount, child layout effects still need to register plugins before the host constructs the plot.

**Preconfigured panel (`demos/react-panel-preconfig/`).** The host assigns `chart.frame` first. The factory creates the plugins and view bindings before plot construction. The annotation hook publishes a snapshot to a cell. The view reads it with `useSyncExternalStore`. A view that mounts after the hook still receives the snapshot.

The preconfigured panel uses fractions of the plot width. A width change alone needs no new snapshot. This calculation assumes a linear X scale and a bottom axis that spans the plot width.

## Firefox comparison

The probe used React 19.2.4 production builds and the local uPlot bundle before removal (base `a2b97228`). Both demos ran on `/`, `/external-store`, and `/ref`. The probe compared the centers of the DOM markers and the canvas line coordinates with `valToPos()` within one CSS pixel. It also compared annotation labels with the expected data revision.

All six combinations passed mount, data replacement, resize, simultaneous data replacement and resize, X-range change, and remount. The range changed from `[0, 60]` to `[5, 55]` because data replacement alone kept the original bounds. Each combined update produced one draw. Neither demo called `batch()`.

A second probe triggered **Update data** inside `requestAnimationFrame`. Another callback sampled the positions later in the same animation frame. For the two explicit modes, the probe wrapped only `setData()` in a batch. All three routes gave the same results:

| Mode | React panel | Preconfigured panel |
| --- | --- | --- |
| Ordinary setters | Previous DOM markers, new canvas lines | Aligned |
| `batch(fn)` | Aligned | Aligned |
| Former `batch(fn, true)` | Previous DOM markers, new canvas lines | Aligned |

All markers matched by the next animation frame. The first panel had the right inputs at `draw`, but React applied `setView()` to the DOM later. Deferred hooks did not correct that delay. These samples do not prove that the browser always paints the DOM and canvas together.

## Core costs and failure cases

No executable uPlot demo in the audit used the flag. The [Schottky spectrum demo](../../demos/schottky-spectrum/zoom-ranges.js) uses synchronous `batch(fn)` for range changes. [PR #1182](https://github.com/leeoniya/uPlot/pull/1182) describes problems with deferral. The old implementation allocated a queue per plot, checked a flag on every hook, and stored each deferred call and its arguments.

- **Empty queue:** A `0 × 0` chart received a deferred batch with `setSize({width: 600, height: 0})`. No hook ran, so `batch()` scheduled no flush and left the flag on. A later ordinary resize to `600 × 400` reached ready status. The `setSize`, `draw`, `ready`, and `destroy` hooks never ran.
- **Data disposal:** With `cache: {data: false}`, the commit cleared stack data before the deferred `draw` hook ran. The [stacking audit](stacking-audit-follow-up.md) records the old behavior.
- **Layout:** The [heatmap plugin](../../demos/lib/heatmapPlugin.md) prepares its grid in `setData` and can request new ticks for the same commit. Deferred delivery came too late for that layout.

The [commit identity check](../../src/uPlot.js) has a separate purpose. A synchronous batch can consume work from a pending microtask. The obsolete callback must not draw twice or consume work that a later setter schedules. The [layout tests](../../test/layout.mjs) cover both cases.

## Migration

- For an immediate layout or [canvas export](issue-20-export-pxratio.md), use `u.batch(fn)`. The callback receives the plot. Setter hooks run at their usual call sites. The batch commits pending work before it returns.
- For a shared commit in the next microtask, call the setters directly. The `setData` hook still runs during `setData()`.
- If an application needs a later notification, schedule only that work in the application. Capture the required values in the hook before the chart changes or discards data.

JavaScript ignores the old second argument. TypeScript rejects it. Code that passed `true` now receives hooks synchronously during the batch.

## Verification after removal

- The [layout tests](../../test/layout.mjs#L1001) verify that `setData` runs inside the transaction. The `draw` hook sees the new bounds and data before disposal.
- A JavaScript probe passed `true` to all four rebuilt bundles. After the zero-size case, each bundle delivered `setSize`, `draw`, `ready`, and `destroy`. The next data batch ran its hooks before return.
- The serial core and plugin run passed 5,188 tests with zero failures, 12 skips, and 12 existing DST TODOs. The axis demo, D3, and legend build suites passed 44 integration tests.
- TypeScript 5.9.3 passed all four strict NodeNext fixtures. The [data input fixture](../../test/data-input-types.ts) checks that a second argument is a type error.

Rolldown 1.6.0 produced these sizes for `dist/uPlot.iife.min.js`. The baseline includes the [callback ownership and sync changes](callback-ownership-audit.md#validation).

| Bytes | Before removal | After removal | Saved |
| --- | ---: | ---: | ---: |
| Minified | 79,230 | 79,084 | 146 |
| Gzip, level 9 | 34,959 | 34,910 | 49 |
