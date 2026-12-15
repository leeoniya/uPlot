# Pan and zoom plugin

`panZoomPlugin()` adds middle-button drag to pan the primary X scale. It does not replace uPlot's primary drag selection, snapping, cursor sync, or double-click reset. It does not handle touch events.

```js
import { panZoomPlugin } from './lib/panZoomPlugin.js';

const navigation = panZoomPlugin({
  plotDrag: [{button: 1, scales: ['x'], action: 'pan'}],
  axisDrag: [
    {scales: ['x', 'price', 'volume'], action: 'pan'},
    {scales: ['x'], mod: 'shift', action: 'zoom', anchor: 'center', factor: 2},
    {scales: ['price', 'volume'], mod: 'shift', action: 'zoom', anchor: 'cursor', factor: 2},
  ],
  axisDblClick: [{scales: ['price'], action: (u, key) => u.setRange(key, 0, 100)}],
  axisWheel: [{scales: ['x', 'price', 'volume'], action: 'zoom', anchor: 'center'}],
  plotWheel: [
    {delta: 'x', scales: ['x'], action: 'pan'},
    {delta: 'y', scales: ['x', 'price'], action: 'zoom', anchor: 'cursor', factor: 0.75, bounds: 'initial'},
  ],
  keys: [
    {key: '+', scales: ['x'], action: 'zoom', factor: 0.8},
    {key: '-', scales: ['x'], action: 'zoom', factor: 1.25},
    {key: 'ArrowRight', scales: ['x'], action: 'pan', step: 0.1},
    {key: 'ArrowRight', mod: 'shift', scales: ['x'], action: 'pan', step: 0.5},
  ],
});
```

Use the plugin in the chart's `plugins` array. Each input accepts one array of rules. An empty array disables that input. Only `plotDrag` has a binding by default. Without a wheel binding, the browser keeps its normal scroll behavior.

## Rule fields

| Field | Meaning |
| --- | --- |
| `scales` | Required array of scale keys. Plot and key gestures can target multiple scales. Axis gestures target only the axis under the pointer. Pan and zoom rules skip missing and dependent scales. |
| `action` | `'pan'` shifts the visible range. `'zoom'` changes its span. For `axisDblClick`, use a callback instead: `action(u, scaleKey)`. |
| `button` | Drag only. DOM mouse button number. The default is `1` (middle) for plot drag and `0` (primary) for axis drag. |
| `when` | Drag only. At pointerdown, `when(u, scaleKey)` runs once per target scale of each candidate rule. A false result excludes that scale for the entire drag. |
| `delta` | Wheel only. `'x'` matches a dominant horizontal delta. `'y'` matches a dominant vertical delta or a tie. Without `delta`, the rule matches either direction. |
| `key` | Keyboard only. Exact `KeyboardEvent.key`, such as `'+'` or `'ArrowRight'`. Key bindings apply to the focused plot, not the document or legend. |
| `mod` | Drag, wheel, and keys only. Optional exact modifier: `'shift'`, `'alt'`, `'ctrl'`, or `'meta'`. Omit it for unmodified input. |
| `anchor` | Zoom only. `'min'`, `'max'`, `'center'`, or `'cursor'`. The default is `'center'` for keys and `'cursor'` for wheel and drag. |
| `zoomMode` | Drag zoom only. `'delta'` (default) changes the span by drag distance. With `'grab'`, the value at pointerdown follows the pointer. Grab zoom requires a fixed `anchor`: `'min'`, `'center'`, or `'max'`. |
| `factor` | Zoom multiplier or pointer sensitivity. Grab zoom uses a fixed factor of `1`. |
| `step` | Key pan only. Signed fraction of the visible span. The default is `0.1`. A positive step moves toward larger values. |
| `bounds` | Optional `'initial'`. Limits this rule to each scale's range at `ready`. For an initially empty scale, the first valid range supplies the limits. |

The first matching rule wins. Drag rules match the button and modifiers at pointerdown. If no target qualifies, the plugin tries the next rule. To zoom instead of pan, hold the assigned modifier **before** you drag. An explicit primary-button plot rule claims only its matching gesture.

An unmodified primary-button double-click on a visible axis runs the first `axisDblClick` action that lists its scale. The plugin commits any pending gesture and releases drag capture before the action runs. The action itself does not trigger the plugin's `onChange` callback. A double-click on the plot still uses uPlot's native reset.

`plotWheel` applies to the plot. `axisWheel` applies to visible axes and accepts the same rules. Both match the exact modifier and the dominant delta direction. An earlier rule without `delta` takes precedence over a later direction-specific rule for the same modifier.

When the plugin accepts a plot drag, axis drag, or wheel event, it hides the unlocked chart cursor and tooltip. The next mousemove over a plot restores hover. Releasing the mouse button does not restore it. Wheel zoom still uses the wheel event’s position for a cursor anchor. Keyboard bindings and native drag selection do not clear hover.

Some keyboards require Shift for `+`. An explicit Shift binding wins. Otherwise, the unmodified printable key can match the character that Shift produced. Unmatched browser shortcuts pass through.

## Range calculations

- **Wheel or key zoom:** `factor` multiplies the visible span. The default is `0.8`. For wheel zoom, a negative delta uses the factor and a positive delta uses its reciprocal. Each wheel event counts as one zoom step, as in the original wheel demo.
- **Wheel pan:** `factor` multiplies the wheel displacement in CSS pixels. The default is `1`. The dominant delta supplies the signed input. A line unit counts as 16 CSS pixels. A page unit counts as one plot dimension.
- **Drag pan:** `factor` multiplies the pointer displacement. At the default of `1`, the point you grab follows the pointer.
- **Delta drag zoom:** `factor` sets the span change per plot dimension of pointer travel. The default is `1`. At `2`, a quarter-width drag away from the maximum increases the starting span by half. The anchor stays at the same position. The smallest requested span corresponds to one starting CSS pixel.
- **Grab drag zoom:** The anchor stays fixed. Drag away from it to zoom in, or toward it to zoom out. A drag from near the anchor changes the span more than the same drag from farther away. If the pointer starts less than one CSS pixel from the anchor, the rule skips that scale. If the pointer reaches or crosses the anchor, the calculation uses a distance of one CSS pixel. Range bounds can stop the zoom earlier.

For example, `{scales: ['x'], action: 'zoom', zoomMode: 'grab', anchor: 'max'}` keeps the latest time fixed. On a price axis, use `scales: ['y']` and `anchor: 'center'` to keep the middle price fixed instead.

Spans and anchors use visual scale coordinates. For example, the center of a logarithmic range from `1` to `100` is `10`. A cursor anchor uses the pointerdown position for drag and each wheel event's position for wheel zoom. For keys, it uses the chart cursor or the center if the cursor is outside the plot.

Scales outside the gesture keep their normal range policy. For example, a wheel pan on X alone lets uPlot fit an automatic Y scale to the new time range. To preserve Y during X navigation, use `y: {auto: (u, viaAutoScaleX) => viaAutoScaleX}`. An automatic X reset still recalculates Y.

## Linked charts

`onChange(u, ranges, gesture)` runs when the plugin requests new ranges, before uPlot draws. `ranges` maps each requested scale key to `[min, max]`. Use `ranges` inside the callback, because `u.scales` still describes the previous render. `gesture` is `'plotDrag'`, `'plotWheel'`, `'axisDrag'`, `'axisWheel'`, or `'keys'`. The plugin reuses the map and pairs. To retain a range after the callback, copy it.

The plugin does not broadcast range changes to other charts. The [candlestick demo](../candlestick.js) forwards only `ranges.x` to its peers. Native cursor sync sends the hover clear to peers, so their tooltips and column highlights also disappear. The plugin does not publish cursor positions as the ranges change.

## Examples

- [Wheel zoom and middle-button pan](../zoom-wheel.html)
- [Axis pan and anchored zoom](../y-scale-drag.html)
- [Candlestick navigation](../candlestick.html)
