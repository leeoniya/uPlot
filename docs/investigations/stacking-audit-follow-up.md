# Stacking audit: remaining follow-up

Date: 2026-09-21

Baseline: local `origin/master` at `88d47517`.
The audit covered the stacking checkpoint `b7064a80` and subsequent working-tree changes.

## Status

The stacking-specific invalidation regression and the bar-radius defect are resolved.

| Item | Status |
| --- | --- |
| Deferred batch hooks can run after data disposal | Accepted legacy behavior, no fix planned |
| Full restacking and global path invalidation | Accepted simplicity tradeoff |
| Baseline storage for all integrated bar stacks | Accepted memory tradeoff |
| One overlapping stack in the grouped-bars plugin | Accepted demo constraint |

## Accepted: deferred batch hooks and data disposal

With `cache: {data: false}`, this call can dispose data before deferred hooks run:

```js
u.batch(() => u.setData(nextData), true);
```

The deferred `draw` hook can observe empty `u.data` and `u._data`, plus `u._base === null`.
`batch()` calls `_commit()` before the microtask that runs `flushHooks()`.
Automatic disposal occurs inside `_commit()`.

This behavior also occurs upstream. `batch(..., true)` is a legacy API.
The accepted direction permits lifecycle changes and does not require preservation of its former expectations.
No compatibility fix is planned for this combination.

Ordinary draw hooks still receive final endpoints and baselines before automatic disposal.
If cursor focus requires a repaint, uPlot retains the arrays until that repaint finishes.

## Accepted tradeoffs

- **Full transform:** a visibility change recomputes all groups once per commit. No incremental buffers or per-group caches are necessary now.
- **Path invalidation:** restacking invalidates all Y paths. Only affected scales lose their cached extrema.
- **Bar baselines:** every integrated bar group uses `dir: 0`, including sign-consistent input. Each visible member retains one baseline array.
- **Line and area groups:** `dir: 1` and `dir: -1` use generated bands without per-point baseline storage.
- **Demo layout:** the grouped-bars plugin assumes one overlapping stack. Independent side-by-side stack groups remain outside its layout contract.

These choices do not require immediate changes. Further optimization needs workload measurements and a separate complexity assessment.

## Resolved findings

- The [stack tests](../../test/stacks.mjs) cover automatic restacking and scale updates after visibility changes. The former scheduler probe relied on [unsupported nested setters](../README.md#hooks-and-option-callbacks).
- Restacking no longer clears extrema on unrelated scales. Regression tests cover custom `fillTo()` inputs and multiple scale updates.
- Integrated bars use `_base` directly. The renderer no longer constructs or traverses predecessor chains.
- Stacked ordinal data no longer receives a redundant outer-array copy.
- The demos use the simplified bar contract. Duplicate baseline tests and unused plugin arguments are removed.
- Bar radii now follow mapped endpoint and baseline positions, including reversed scales and nonzero baselines.

Radius coverage is in [`test/bar-radii.mjs`](../../test/bar-radii.mjs).
Baseline and disposal coverage is in [`test/stack-baselines.mjs`](../../test/stack-baselines.mjs).

## Validation record

After the radius fix:
- Full suite: **1816 passing, 39 pending**.
- Bundle build: passed.
- Existing demo snapshots: unchanged by the simplifications and radius fix.
- `git diff --check`: passed.
