// A full X reset on setData() would also release a manual Y zoom.
export function zoomOpts(u, opts) {
  const scales = opts.scales ??= {};
  const x = scales.x ??= {};
  const auto = x.auto ?? true;
  if (auto !== false) {
    x.auto = function(u, reset) {
      return !this._lock && (auto === true || auto.call(this, u, reset));
    };
  }
}

// Gestures need displayed bounds. Undo needs only the explicit ones.
export function snapshotRanges(u, lockedOnly = false) {
  const ranges = Object.create(null);
  for (const key in u.scales) {
    const { from, min, max, _lock } = u.scales[key];
    if (from == null && (!lockedOnly || _lock)) ranges[key] = { min, max };
  }
  return ranges;
}

// Missing ranges request automatic bounds. An empty undo stack resets all scales.
export function applyRanges(u, ranges) {
  u.batch(() => {
    for (const key in u.scales) {
      if (u.scales[key].from != null) continue;
      const range = ranges?.[key];
      if (range) u.setScale(key, range);
      else u.setRange(key, null, null);
    }
  });
}
