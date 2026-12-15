import { zoomRanges } from './zoom-ranges.js';

// Project the starting interval once. Only the output range changes during a gesture.
function startAxis(scale, range, bounds, horizontal) {
  const base = scale.distr == 3 ? scale.log || 10 : null;
  const divisor = base && Math.log(base);
  const lo = base ? Math.log(Math.max(range.min, 1e-300)) / divisor : range.min;
  const hi = base ? Math.log(Math.max(range.max, 1e-300)) / divisor : range.max;
  return { horizontal, range, bounds, base, divisor, lo, hi };
}

function transform(axis, fraction, factor) {
  const { range, bounds, base, divisor, lo, hi } = axis;
  const span = hi - lo;
  let min, max;

  if (factor != null) {
    const center = lo + fraction * span;
    const width = span * factor;
    min = center - width * fraction;
    max = center + width * (1 - fraction);
    if (base) {
      min = base ** min;
      max = base ** max;
    }

    // Pinch limits apply in data units, even on logarithmic scales.
    if (max - min >= bounds.max - bounds.min) {
      min = bounds.min;
      max = bounds.max;
    } else if (min < bounds.min) {
      max = Math.min(max + (bounds.min - min), bounds.max);
      min = bounds.min;
    } else if (max > bounds.max) {
      min = Math.max(min - (max - bounds.max), bounds.min);
      max = bounds.max;
    }
  } else {
    const delta = fraction * span;
    min = lo + delta;
    max = hi + delta;
    if (base) {
      min = base ** min;
      max = base ** max;
    }

    // A pan keeps the same screen-space span at either edge.
    if (min < bounds.min) {
      min = bounds.min;
      max = base ? base ** (Math.log(Math.max(min, 1e-300)) / divisor + span) : min + span;
    }
    if (max > bounds.max) {
      max = bounds.max;
      min = base ? base ** (Math.log(Math.max(max, 1e-300)) / divisor - span) : max - span;
    }
  }
  range.min = min;
  range.max = max;
}

// Keep nearly aligned fingers from producing extreme zoom ratios.
function distances(a, b) {
  return {
    x: Math.max(30, Math.abs(b.clientX - a.clientX)),
    y: Math.max(30, Math.abs(b.clientY - a.clientY))
  };
}

export default function touchZoomPlugin(opts = {}) {
  let u, over, zoom;
  let gesture = null;
  let lastTouchTime = 0;

  function init(plot) {
    u = plot;
    over = u.over;
    zoom = zoomRanges(u, opts, () => !atInitialBounds());
    over.addEventListener('touchstart', onTouchStart, { passive: false });
    over.addEventListener('touchmove', onTouchMove, { passive: false });
    over.addEventListener('touchend', onTouchEnd, { passive: false });
    over.addEventListener('touchcancel', onTouchEnd, { passive: false });
  }

  function updateBounds() {
    for (const key in zoom.initial) {
      const { min, max } = u.scales[key];
      zoom.initial[key].min = min;
      zoom.initial[key].max = max;
    }
  }

  function atInitialBounds() {
    const { x } = zoom.initial;
    if (x.auto !== false) return u.scales.x.range === x.range;
    for (const key in zoom.initial) {
      const { min, max } = zoom.initial[key];
      const scale = u.scales[key];
      if (Math.abs(scale.min - min) >= 1e-6 || Math.abs(scale.max - max) >= 1e-6) return false;
    }
    return true;
  }

  function canPan() {
    for (const key in zoom.initial) {
      const { min, max } = zoom.initial[key];
      if (min == null || max == null) continue;
      const scale = u.scales[key];
      const span = max - min;
      if (span > 0 && Math.abs((scale.max - scale.min) - span) / span > 0.01) return true;
    }
    return false;
  }

  function onTouchStart(e) {
    zoom.syncScales();
    for (const key in zoom.initial) {
      const { min, max } = zoom.initial[key];
      if (min == null || max == null || (key !== 'x' && min == 0 && max == 0)) {
        updateBounds();
        break;
      }
    }

    const { touches } = e;
    if (touches.length === 1) {
      // Leave single-finger scrolling to the page until the chart is zoomed.
      if (!canPan()) {
        lastTouchTime = 0;
        return;
      }
      e.preventDefault();
      const now = Date.now();
      if (now - lastTouchTime < 300) {
        zoom.reset();
        lastTouchTime = 0;
        return;
      }
      lastTouchTime = now;
    } else if (touches.length === 2) {
      e.preventDefault();
    } else return;

    zoom.disableAuto(true);
    const ranges = zoom.snapshot();
    const axes = [];
    for (const key in ranges) {
      axes.push(startAxis(u.scales[key], ranges[key], zoom.initial[key], key === 'x'));
    }
    const a = touches[0], b = touches[1];
    const rect = over.getBoundingClientRect();
    gesture = {
      x: (b ? (a.clientX + b.clientX) / 2 : a.clientX) - rect.left,
      y: (b ? (a.clientY + b.clientY) / 2 : a.clientY) - rect.top,
      pinch: b ? distances(a, b) : null,
      ranges, axes
    };
  }

  function onTouchMove(e) {
    if (!gesture) return;
    e.preventDefault();
    const { touches } = e;
    const { pinch, ranges, axes, x, y } = gesture;
    const ratio = window.devicePixelRatio || 1;
    let fx, fy, xFactor, yFactor;
    if (pinch && touches.length === 2) {
      const current = distances(touches[0], touches[1]);
      xFactor = pinch.x / current.x;
      yFactor = pinch.y / current.y;
      fx = x * ratio / u.bbox.width;
      fy = 1 - y * ratio / u.bbox.height;
    } else if (!pinch && touches.length === 1) {
      const rect = over.getBoundingClientRect();
      fx = -(touches[0].clientX - rect.left - x) * ratio / u.bbox.width;
      fy = (touches[0].clientY - rect.top - y) * ratio / u.bbox.height;
    } else return;

    for (const axis of axes) {
      if (axis.horizontal) transform(axis, fx, xFactor);
      else transform(axis, fy, yFactor);
    }
    zoom.apply(ranges);
    zoom.setFrozen(zoom.shouldFreeze(ranges.x.max, zoom.initial.x));
  }

  function onTouchEnd(e) {
    if (e.touches.length !== 0) return;
    gesture = null;
    if (atInitialBounds()) zoom.reset();
    else zoom.setFrozen(zoom.shouldFreeze(u.scales.x.max, zoom.initial.x));
  }

  function setScale() {
    // setData fires before uPlot has the new limits.
    if (u.scales.x.range === zoom.initial.x.range) updateBounds();
  }

  function setData() {
    if (gesture) return;
    zoom.syncScales();
    zoom.scroll(zoom.initial.x);
  }

  function destroy() {
    if (over) {
      over.removeEventListener('touchstart', onTouchStart);
      over.removeEventListener('touchmove', onTouchMove);
      over.removeEventListener('touchend', onTouchEnd);
      over.removeEventListener('touchcancel', onTouchEnd);
    }
  }

  return { hooks: { init, setData, setScale, setSeries: () => zoom.preserve(), destroy } };
}
