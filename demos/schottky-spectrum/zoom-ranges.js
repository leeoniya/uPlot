const manualRange = (u, min, max) => [min, max];
const noAuto = () => false;

// Mouse and touch can share a chart, but each has its own zoom history and scroll state.
export function zoomRanges(u, opts, isZoomed) {
  const { scrollingFreeze, freezeThreshold = 0.025 } = opts;
  const initial = Object.create(null);
  let frozen = false;

  // uPlot derives dependent scales from their parents. Never replace their range functions.
  function syncScales() {
    for (const key in u.scales) {
      const { from, range, auto } = u.scales[key];
      if (from != null)
        delete initial[key];
      else
        initial[key] ??= { range, auto, min: null, max: null };
    }
  }
  syncScales();

  function snapshot() {
    const ranges = {};
    for (const key in u.scales) {
      const { from, min, max } = u.scales[key];
      if (from == null) ranges[key] = { min, max };
    }
    return ranges;
  }

  function disableAuto(keepBooleans = false) {
    for (const key in u.scales) {
      const scale = u.scales[key];
      if (scale.from != null) continue;
      scale.range = manualRange;
      if (!keepBooleans || typeof scale.auto === 'function') scale.auto = noAuto;
      else if (scale.auto !== undefined) scale.auto = false;
    }
  }

  function restoreAuto() {
    for (const key in initial) {
      const scale = u.scales[key];
      if (scale.from != null) continue;
      scale.range = initial[key].range;
      scale.auto = initial[key].auto;
    }
  }

  function apply(ranges) {
    u.batch(() => {
      for (const key in ranges) {
        if (u.scales[key].from == null) u.setScale(key, ranges[key]);
      }
    });
  }

  function shouldFreeze(end, bounds) {
    return !!scrollingFreeze && end < bounds.max - freezeThreshold * (bounds.max - bounds.min);
  }

  function setFrozen(value) {
    frozen = value;
    if (scrollingFreeze) u.root.classList.toggle('u-p-scroll-frozen', frozen);
  }

  function reset() {
    restoreAuto();
    u.batch(() => {
      for (const key in u.scales) {
        if (u.scales[key].from == null) u.setRange(key, null, null);
      }
    });
    setFrozen(false);
  }

  function latest() {
    if (scrollingFreeze && !frozen) {
      const data = u.data[0];
      if (data?.length) return data[data.length - 1];
    }
  }

  function shift(x, max) {
    x.min = max - (x.max - x.min);
    x.max = max;
  }

  function follow(x, force = false) {
    const max = latest();
    if (max != null && (force || max > x.max)) shift(x, max);
  }

  function scroll(bounds) {
    const max = latest();
    if (max == null || !isZoomed()) return;
    if (bounds && max > bounds.max) shift(bounds, max);
    const x = u.scales.x;
    if (max > x.max) {
      u.batch(() => u.setScale('x', { min: max - (x.max - x.min), max }));
    }
  }

  function preserve() {
    if (!isZoomed()) return;
    const ranges = snapshot();
    // Wait for uPlot to process the series visibility change.
    queueMicrotask(() => {
      if (isZoomed()) apply(ranges);
    });
  }

  return {
    initial, syncScales, snapshot, disableAuto, restoreAuto, apply, reset, preserve,
    shouldFreeze, setFrozen, follow, scroll, get frozen() { return frozen; }
  };
}
