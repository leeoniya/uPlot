# Drag Range Refinement

## Contract

`cursor.drag.setRange` accepts a boolean or a callback.

| Value | Result |
| --- | --- |
| `true` (default) | uPlot applies the drag bounds. On ordinal X, it snaps the bounds to integer indices. |
| `false` | uPlot keeps the selection and does not change the scales. |
| Callback that returns `[min, max]` | uPlot applies the valid numeric pair without further snapping. |
| Callback that returns `null` | uPlot cancels the change for that scale only. |

`cursor.drag.setScale` remains as a deprecated boolean-only alias. Its callback form never shipped and is not supported.

The callback has this signature:

```ts
(
  self: uPlot,
  scaleKey: string,
  min: number,
  max: number,
) => [min: number, max: number] | null
```

The callback receives ordered `min` and `max` scale coordinates from `posToVal()`.

On ordinal X (`distr: 2`), these values are continuous index coordinates, not X data values.
For example, a callback can return `[0.5, 2.5]` to keep fractional bounds.
Only the whole result can be `null`, not an individual bound.

## Snap drag bounds

This callback snaps X drag bounds to 10-unit boundaries:

```js
const opts = {
  cursor: {
    drag: {
      x: true,
      setRange: (u, scaleKey, min, max) => {
        if (scaleKey != "x")
          return [min, max];

        return [
          Math.floor(min / 10) * 10,
          Math.ceil(max / 10) * 10,
        ];
      },
    },
  },
};
```

## Cancel a scale change

Return `null` to cancel the drag change for one scale:

```js
setRange: (u, scaleKey, min, max) => {
  if (scaleKey == "y" && min < 0)
    return null;

  return [min, max];
},
```

## Scope

Only built-in drag zoom calls this callback.

These operations do not call it:

- Programmatic `u.setScale()` calls.
- Programmatic `u.setRange()` calls.
- Initial scale calculation.
- Automatic `setData()` calculation.
- Redraw maintenance.
- Double-click reset.
- Series visibility updates.
- Derived-scale updates.

uPlot calls the callback once for each independent scale that the drag changes.

An XY drag calls it for X and each active independent Y scale. All accepted results commit in one draw.

Each synchronized chart calls its own callback. Therefore, synchronized charts can use different snapping rules.

## Related scale APIs

`scale.range()` calculates bounds from scan results or parent bounds.

`u.setRange(scaleKey, min, max)` and `u.setScale(scaleKey, {min, max})` keep valid explicit bounds. Neither method snaps fractional ordinal X coordinates.
Two explicit bounds bypass `scale.range()`.
If one bound is `null`, uPlot uses `scale.scan` and `scale.range` to calculate that bound and keeps the explicit bound.

`hooks.setScale` reports committed scale changes after the update.
