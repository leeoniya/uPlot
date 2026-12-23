import { zoomOpts, snapshotRanges, applyRanges } from './zoom-ranges.js';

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

export default function touchZoomPlugin() {
  let u, over;
  const bounds = Object.create(null);
  let gesture = null;
  let lastTouchTime = 0;

  function init(plot) {
    u = plot;
    over = u.over;

    over.addEventListener('touchstart', onTouchStart, { passive: false });
    over.addEventListener('touchmove', onTouchMove, { passive: false });
    over.addEventListener('touchend', onTouchEnd, { passive: false });
    over.addEventListener('touchcancel', onTouchEnd, { passive: false });
  }

  function setScale(u, key) {
    // Keep the full navigation extent while either plugin controls the view.
    const { from, min, max, _lock } = u.scales[key];
    if (from == null && (!_lock || !bounds[key])) bounds[key] = { min, max };
  }

  function atInitialBounds() {
    for (const key in bounds) {
      const { min, max } = bounds[key];
      const scale = u.scales[key];
      if (Math.abs(scale.min - min) >= 1e-6 || Math.abs(scale.max - max) >= 1e-6) return false;
    }
    return true;
  }

  function canPan() {
    for (const key in bounds) {
      const { min, max } = bounds[key];
      if (min == null || max == null) continue;
      const scale = u.scales[key];
      const span = max - min;
      if (span > 0 && Math.abs((scale.max - scale.min) - span) / span > 0.01) return true;
    }
    return false;
  }

  function onTouchStart(e) {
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
        applyRanges(u);
        lastTouchTime = 0;
        return;
      }
      lastTouchTime = now;
    } else if (touches.length === 2) {
      e.preventDefault();
    } else return;

    const ranges = snapshotRanges(u);
    const axes = [];
    for (const key in bounds) {
      axes.push(startAxis(u.scales[key], ranges[key], bounds[key], key === 'x'));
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
    applyRanges(u, ranges);
  }

  function onTouchEnd(e) {
    if (!gesture || e.touches.length !== 0) return;
    gesture = null;
    if (atInitialBounds()) applyRanges(u);
  }

  function destroy() {
    if (over) {
      over.removeEventListener('touchstart', onTouchStart);
      over.removeEventListener('touchmove', onTouchMove);
      over.removeEventListener('touchend', onTouchEnd);
      over.removeEventListener('touchcancel', onTouchEnd);
    }
  }

  return { opts: zoomOpts, hooks: { init, setScale, destroy } };
}
