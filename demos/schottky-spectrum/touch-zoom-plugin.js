/**
 * uPlot Touch Zoom Plugin
 *
 * Features:
 * - Single-finger drag: Pan within boundaries
 * - Two-finger pinch: Zoom in/out around pinch center
 * - Double-tap: Reset to initial state
 * - Screen-coordinate transformations for logarithmic scales
 * - Auto-ranging disabled during gestures
 */

function touchZoomPlugin(opts = {}) {
  const scrollingFreeze = opts.scrollingFreeze ?? false;
  const freezeThreshold = opts.freezeThreshold ?? 0.025;

  let u = null;
  let over = null;
  let initialRanges = null;
  let initialRangeFuncs = null;
  let initialAutoSettings = null;
  let currentScrollFrozen = false;

  // Touch tracking
  let touches = [];
  let lastTouchTime = 0;
  let initialPinchDistances = null;
  let initialPinchCenter = null;
  let initialZoomRanges = null;
  let isPanning = false;
  let panStartPoint = null;
  let panStartRanges = null;

  // Dependent scales (uPlot `from: '<parent>'`) follow a parent scale and
  // must be ignored here — uPlot re-evaluates their range when the parent
  // changes, so we never touch their range function, auto setting, or
  // explicit min/max.
  function isDependent(key) {
    return u.scales[key].from != null;
  }

  function init(uPlot) {
    u = uPlot;
    over = u.over;

    initialRanges = {
      x: { min: null, max: null },
      y: {}
    };
    initialRangeFuncs = {
      x: u.scales.x.range,
      y: {}
    };
    initialAutoSettings = {};

    for (let key in u.scales) {
      if (isDependent(key)) continue;
      initialAutoSettings[key] = u.scales[key].auto;

      if (key !== 'x') {
        initialRanges.y[key] = { min: null, max: null };
        initialRangeFuncs.y[key] = u.scales[key].range;
      }
    }

    over.addEventListener('touchstart', onTouchStart, { passive: false });
    over.addEventListener('touchmove', onTouchMove, { passive: false });
    over.addEventListener('touchend', onTouchEnd, { passive: false });
    over.addEventListener('touchcancel', onTouchEnd, { passive: false });
  }

  function getTouchDistances(touch1, touch2) {
    const dx = Math.abs(touch2.clientX - touch1.clientX);
    const dy = Math.abs(touch2.clientY - touch1.clientY);
    // Limit minimum distance to 30 pixels to avoid singularity near 0
    const MIN_DISTANCE = 30;
    return {
      dx: Math.max(dx, MIN_DISTANCE),
      dy: Math.max(dy, MIN_DISTANCE)
    };
  }

  function getTouchCenter(touch1, touch2) {
    return {
      x: (touch1.clientX + touch2.clientX) / 2,
      y: (touch1.clientY + touch2.clientY) / 2
    };
  }

  function clientToChartCoords(clientX, clientY) {
    const rect = over.getBoundingClientRect();
    return {
      x: (clientX - rect.left),
      y: (clientY - rect.top)
    };
  }

  function isZoomed(ranges) {
    const tolerance = 0.01;
    const xMin = ranges ? ranges.x.min : u.scales.x.min;
    const xMax = ranges ? ranges.x.max : u.scales.x.max;
    if (initialRanges.x.min != null && initialRanges.x.max != null) {
      const initialX = initialRanges.x.max - initialRanges.x.min;
      if (initialX > 0 && Math.abs((xMax - xMin) - initialX) / initialX > tolerance) {
        return true;
      }
    }
    for (let key in u.scales) {
      if (key === 'x' || isDependent(key)) continue;
      const ir = initialRanges.y[key];
      if (!ir || ir.min == null || ir.max == null) continue;
      let yMin, yMax;
      if (ranges) {
        if (!ranges.y[key]) continue;
        yMin = ranges.y[key].min;
        yMax = ranges.y[key].max;
      } else {
        yMin = u.scales[key].min;
        yMax = u.scales[key].max;
      }
      const initialY = ir.max - ir.min;
      if (initialY > 0 && Math.abs((yMax - yMin) - initialY) / initialY > tolerance) {
        return true;
      }
    }
    return false;
  }

  function needsInitialRangeUpdate() {
    return initialRanges.x.min === null ||
           initialRanges.x.max === null ||
           Object.values(initialRanges.y).some(r => r.min === null || r.max === null || (r.min == 0 && r.max == 0));
  }

  // A scale's dependent/independent status can flip after the plugin has
  // initialised. Keep the captured maps in sync: drop scales that have become
  // dependent, add scales that have become independent. Only safe to call when
  // no gesture is in progress, so the captured range/auto reflect the "rest" state.
  function updateDependentScales() {
    for (let key in initialRangeFuncs.y) {
      if (isDependent(key)) {
        delete initialRangeFuncs.y[key];
        delete initialRanges.y[key];
      }
    }
    for (let key in initialAutoSettings) {
      if (isDependent(key)) {
        delete initialAutoSettings[key];
      }
    }
    for (let key in u.scales) {
      if (key === 'x' || isDependent(key)) continue;
      if (!(key in initialRangeFuncs.y)) {
        initialRangeFuncs.y[key] = u.scales[key].range;
        initialRanges.y[key] = { min: null, max: null };
      }
      if (!(key in initialAutoSettings)) {
        initialAutoSettings[key] = u.scales[key].auto;
      }
    }
  }

  function updateInitialRanges() {
    initialRanges.x.min = u.scales.x.min;
    initialRanges.x.max = u.scales.x.max;
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        initialRanges.y[key].min = u.scales[key].min;
        initialRanges.y[key].max = u.scales[key].max;
      }
    }
  }

  function onTouchStart(e) {
    updateDependentScales();
    if (needsInitialRangeUpdate()) {
        updateInitialRanges();
    }

    touches = Array.from(e.touches);

    if (touches.length === 1) {
      // Pan and double-tap-reset both require the chart to be zoomed in.
      // If not zoomed, neither gesture has any effect — leave the touch
      // event to the page so the user can scroll.
      if (!isZoomed()) {
        lastTouchTime = 0;
        return;
      }

      e.preventDefault();

      // is it a double-tap to zoom out?
      const now = Date.now();
      if (now - lastTouchTime < 300) {
        resetZoom();
        lastTouchTime = 0;
        return;
      }
      lastTouchTime = now;
      // is it a pan?
      // Disable auto-ranging IMMEDIATELY at gesture start
      disableAutoRanging();

      const touch = touches[0];
      panStartPoint = clientToChartCoords(touch.clientX, touch.clientY);

      panStartRanges = {
        x: { min: u.scales.x.min, max: u.scales.x.max },
        y: {}
      };
      for (let key in u.scales) {
        if (key !== 'x' && !isDependent(key)) {
          panStartRanges.y[key] = {
            min: u.scales[key].min,
            max: u.scales[key].max
          };
        }
      }

      isPanning = true;

    } else if (touches.length === 2) {
      e.preventDefault();
      // Disable auto-ranging IMMEDIATELY at gesture start
      disableAutoRanging();

      initialPinchDistances = getTouchDistances(touches[0], touches[1]);
      const center = getTouchCenter(touches[0], touches[1]);
      initialPinchCenter = clientToChartCoords(center.x, center.y);

      initialZoomRanges = {
        x: { min: u.scales.x.min, max: u.scales.x.max },
        y: {}
      };
      for (let key in u.scales) {
        if (key !== 'x' && !isDependent(key)) {
          initialZoomRanges.y[key] = {
            min: u.scales[key].min,
            max: u.scales[key].max
          };
        }
      }

      isPanning = false;
      panStartPoint = null;
      panStartRanges = null;
    }
  }

  function onTouchMove(e) {
    // Only consume the event if onTouchStart decided to start a gesture.
    // When not zoomed, single-finger touches are left to the page so it
    // can scroll, so we must not preventDefault here either.
    const gestureActive = (isPanning && panStartPoint && panStartRanges)
                       || (initialPinchDistances && initialPinchCenter);
    if (!gestureActive) return;

    e.preventDefault();

    touches = Array.from(e.touches);

    if (touches.length === 1 && panStartPoint && panStartRanges) {
      const touch = touches[0];
      const currentPoint = clientToChartCoords(touch.clientX, touch.clientY);
      const dx = currentPoint.x - panStartPoint.x;
      const dy = currentPoint.y - panStartPoint.y;

      performPan(dx, dy, panStartRanges);

    } else if (touches.length === 2 && initialPinchDistances && initialPinchCenter) {
      const currentDistances = getTouchDistances(touches[0], touches[1]);

      const xRatio = initialPinchDistances.dx > 1 ? currentDistances.dx / initialPinchDistances.dx : 1.0;
      const yRatio = initialPinchDistances.dy > 1 ? currentDistances.dy / initialPinchDistances.dy : 1.0;

      performPinchZoom(xRatio, yRatio, initialPinchCenter);
    }
  }

  function onTouchEnd(e) {
    if (e.touches.length === 0) {
      touches = [];
      initialPinchDistances = null;
      initialPinchCenter = null;
      initialZoomRanges = null;
      isPanning = false;
      panStartPoint = null;
      panStartRanges = null;

      const atInitialBounds = checkAtInitialBounds();
      if (atInitialBounds) {
        resetZoom();
      } else {
        updateScrollFrozenState();
      }
    }
  }

  function performPinchZoom(xRatio, yRatio, centerPoint) {
    if (!initialZoomRanges) return;

    // Zoom factors: spread (ratio > 1) = zoom IN, pinch (ratio < 1) = zoom OUT
    const xZoomFactor = 1 / xRatio;
    const yZoomFactor = 1 / yRatio;

    const newRanges = { x: {}, y: {} };

    // X axis zoom
    const xIsLog = u.scales.x.distr == 3;
    const xLogBase = u.scales.x.log || 10;

    // Convert center point (in pixels) to data value using initialZoomRanges
    const pxRatio = window.devicePixelRatio || 1;
    const centerXPixelFraction = centerPoint.x * pxRatio / (u.bbox.width);
    let centerXVal;

    if (xIsLog) {
      const logMin = Math.log(Math.max(initialZoomRanges.x.min, 1e-300)) / Math.log(xLogBase);
      const logMax = Math.log(Math.max(initialZoomRanges.x.max, 1e-300)) / Math.log(xLogBase);
      const logCenter = logMin + centerXPixelFraction * (logMax - logMin);
      centerXVal = Math.pow(xLogBase, logCenter);
    } else {
      centerXVal = initialZoomRanges.x.min + centerXPixelFraction * (initialZoomRanges.x.max - initialZoomRanges.x.min);
    }

    // Calculate new range centered around centerXVal
    let newXMin, newXMax;

    if (xIsLog) {
      const logCenter = Math.log(Math.max(centerXVal, 1e-300)) / Math.log(xLogBase);
      const logRangeInitial = Math.log(Math.max(initialZoomRanges.x.max, 1e-300)) / Math.log(xLogBase) - Math.log(Math.max(initialZoomRanges.x.min, 1e-300)) / Math.log(xLogBase);
      const logRangeNew = logRangeInitial * xZoomFactor;
      const logCenterFraction = (logCenter - Math.log(Math.max(initialZoomRanges.x.min, 1e-300)) / Math.log(xLogBase)) / logRangeInitial;

      const newLogMin = logCenter - logRangeNew * logCenterFraction;
      const newLogMax = logCenter + logRangeNew * (1 - logCenterFraction);

      newXMin = Math.pow(xLogBase, newLogMin);
      newXMax = Math.pow(xLogBase, newLogMax);
    } else {
      const xRangeInitial = initialZoomRanges.x.max - initialZoomRanges.x.min;
      const newXRange = xRangeInitial * xZoomFactor;
      const centerFraction = (centerXVal - initialZoomRanges.x.min) / xRangeInitial;

      newXMin = centerXVal - newXRange * centerFraction;
      newXMax = centerXVal + newXRange * (1 - centerFraction);
    }

    // Clamp to initial boundaries
    const boundaryXRange = initialRanges.x.max - initialRanges.x.min;
    const newXRange = newXMax - newXMin;
    if (newXRange >= boundaryXRange) {
      newXMin = initialRanges.x.min;
      newXMax = initialRanges.x.max;
    } else {
      if (newXMin < initialRanges.x.min) {
        const shift = initialRanges.x.min - newXMin;
        newXMin = initialRanges.x.min;
        newXMax = Math.min(newXMax + shift, initialRanges.x.max);
      }
      if (newXMax > initialRanges.x.max) {
        const shift = newXMax - initialRanges.x.max;
        newXMax = initialRanges.x.max;
        newXMin = Math.max(newXMin - shift, initialRanges.x.min);
      }
    }

    newRanges.x = { min: newXMin, max: newXMax };

    // Y axes zoom (dependent scales follow their parent automatically)
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        const yIsLog = u.scales[key].distr == 3;
        const yLogBase = u.scales[key].log || 10;

        // Convert center point (in pixels from top, inverted) to data value
        const centerYPixelFraction = 1 - (centerPoint.y * pxRatio / (u.bbox.height));  // Y is inverted
        let centerYVal;

        if (yIsLog) {
          const logMin = Math.log(Math.max(initialZoomRanges.y[key].min, 1e-300)) / Math.log(yLogBase);
          const logMax = Math.log(Math.max(initialZoomRanges.y[key].max, 1e-300)) / Math.log(yLogBase);
          const logCenter = logMin + centerYPixelFraction * (logMax - logMin);
          centerYVal = Math.pow(yLogBase, logCenter);
        } else {
          centerYVal = initialZoomRanges.y[key].min + centerYPixelFraction * (initialZoomRanges.y[key].max - initialZoomRanges.y[key].min);
        }

        // Calculate new range centered around centerYVal
        let newYMin, newYMax;

        if (yIsLog) {
          const logCenter = Math.log(Math.max(centerYVal, 1e-300)) / Math.log(yLogBase);
          const logRangeInitial = Math.log(Math.max(initialZoomRanges.y[key].max, 1e-300)) / Math.log(yLogBase) - Math.log(Math.max(initialZoomRanges.y[key].min, 1e-300)) / Math.log(yLogBase);
          const logRangeNew = logRangeInitial * yZoomFactor;
          const logCenterFraction = (logCenter - Math.log(Math.max(initialZoomRanges.y[key].min, 1e-300)) / Math.log(yLogBase)) / logRangeInitial;

          const newLogMin = logCenter - logRangeNew * logCenterFraction;
          const newLogMax = logCenter + logRangeNew * (1 - logCenterFraction);

          newYMin = Math.pow(yLogBase, newLogMin);
          newYMax = Math.pow(yLogBase, newLogMax);
        } else {
          const yRangeInitial = initialZoomRanges.y[key].max - initialZoomRanges.y[key].min;
          const newYRange = yRangeInitial * yZoomFactor;
          const centerYFraction = (centerYVal - initialZoomRanges.y[key].min) / yRangeInitial;

          newYMin = centerYVal - newYRange * centerYFraction;
          newYMax = centerYVal + newYRange * (1 - centerYFraction);
        }

        const boundaryYRange = initialRanges.y[key].max - initialRanges.y[key].min;
        const newYRange = newYMax - newYMin;
        if (newYRange >= boundaryYRange) {
          newYMin = initialRanges.y[key].min;
          newYMax = initialRanges.y[key].max;
        } else {
          if (newYMin < initialRanges.y[key].min) {
            const shift = initialRanges.y[key].min - newYMin;
            newYMin = initialRanges.y[key].min;
            newYMax = Math.min(newYMax + shift, initialRanges.y[key].max);
          }
          if (newYMax > initialRanges.y[key].max) {
            const shift = newYMax - initialRanges.y[key].max;
            newYMax = initialRanges.y[key].max;
            newYMin = Math.max(newYMin - shift, initialRanges.y[key].min);
          }
        }

        newRanges.y[key] = { min: newYMin, max: newYMax };
      }
    }

    applyRanges(newRanges);
    updateScrollFrozenStateFromRanges(newRanges);
  }

  function performPan(dx, dy, startRanges) {
    if (!startRanges) return;
    if (!isZoomed(startRanges)) return;

    const newRanges = { x: {}, y: {} };

    // X axis pan
    const xIsLog = u.scales.x.distr == 3;
    const xLogBase = u.scales.x.log || 10;
    const xRangeWidth = startRanges.x.max - startRanges.x.min;
    const pxRatio = window.devicePixelRatio || 1;

    // Convert pixel delta to data delta using the scale at pan start
    let xDataDelta;
    if (xIsLog) {
      // For log scale: pixel delta corresponds to log-space shift
      const logMin = Math.log(Math.max(startRanges.x.min, 1e-300)) / Math.log(xLogBase);
      const logMax = Math.log(Math.max(startRanges.x.max, 1e-300)) / Math.log(xLogBase);
      const logRange = logMax - logMin;
      const logDelta = -(dx * pxRatio / (u.bbox.width)) * logRange;

      // Apply shift in log space
      const newLogMin = logMin + logDelta;
      const newLogMax = logMax + logDelta;

      let newXMin = Math.pow(xLogBase, newLogMin);
      let newXMax = Math.pow(xLogBase, newLogMax);

      // Clamp to boundaries
      if (newXMin < initialRanges.x.min) {
        const logShift = Math.log(Math.max(initialRanges.x.min, 1e-300)) / Math.log(xLogBase) - newLogMin;
        newXMin = initialRanges.x.min;
        newXMax = Math.pow(xLogBase, newLogMax + logShift);
      }
      if (newXMax > initialRanges.x.max) {
        const logShift = newLogMax - Math.log(Math.max(initialRanges.x.max, 1e-300)) / Math.log(xLogBase);
        newXMax = initialRanges.x.max;
        newXMin = Math.pow(xLogBase, newLogMin - logShift);
      }

      newRanges.x = { min: newXMin, max: newXMax };
    } else {
      // For linear scale: simply shift min and max by same data delta
      xDataDelta = -(dx * pxRatio/ (u.bbox.width)) * xRangeWidth;

      let newXMin = startRanges.x.min + xDataDelta;
      let newXMax = startRanges.x.max + xDataDelta;

      // Clamp to boundaries - preserve range width exactly
      if (newXMin < initialRanges.x.min) {
        newXMin = initialRanges.x.min;
        newXMax = newXMin + xRangeWidth;
      }
      if (newXMax > initialRanges.x.max) {
        newXMax = initialRanges.x.max;
        newXMin = newXMax - xRangeWidth;
      }

      newRanges.x = { min: newXMin, max: newXMax };
    }

    // Y axes pan (dependent scales follow their parent automatically)
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key) && startRanges.y[key] && initialRanges.y[key]) {
        const yIsLog = u.scales[key].distr == 3;
        const yLogBase = u.scales[key].log || 10;
        const yRangeHeight = startRanges.y[key].max - startRanges.y[key].min;

        // Convert pixel delta to data delta using the scale at pan start
        // Y axis: positive dy (finger moves down) should show LOWER data values
        let yDataDelta;
        if (yIsLog) {
          // For log scale: pixel delta corresponds to log-space shift
          const logMin = Math.log(Math.max(startRanges.y[key].min, 1e-300)) / Math.log(yLogBase);
          const logMax = Math.log(Math.max(startRanges.y[key].max, 1e-300)) / Math.log(yLogBase);
          const logRange = logMax - logMin;
          const logDelta = (dy * pxRatio/ (u.bbox.height)) * logRange;

          // Apply shift in log space
          const newLogMin = logMin + logDelta;
          const newLogMax = logMax + logDelta;

          let newYMin = Math.pow(yLogBase, newLogMin);
          let newYMax = Math.pow(yLogBase, newLogMax);

          // Clamp to boundaries
          if (newYMin < initialRanges.y[key].min) {
            const logShift = Math.log(Math.max(initialRanges.y[key].min, 1e-300)) / Math.log(yLogBase) - newLogMin;
            newYMin = initialRanges.y[key].min;
            newYMax = Math.pow(yLogBase, newLogMax + logShift);
          }
          if (newYMax > initialRanges.y[key].max) {
            const logShift = newLogMax - Math.log(Math.max(initialRanges.y[key].max, 1e-300)) / Math.log(yLogBase);
            newYMax = initialRanges.y[key].max;
            newYMin = Math.pow(yLogBase, newLogMin - logShift);
          }

          newRanges.y[key] = { min: newYMin, max: newYMax };
        } else {
          // For linear scale: simply shift min and max by same data delta
          // Positive dy (finger down) = decrease values (show lower data)
          yDataDelta = (dy * pxRatio/ (u.bbox.height)) * yRangeHeight;

          let newYMin = startRanges.y[key].min + yDataDelta;
          let newYMax = startRanges.y[key].max + yDataDelta;

          // Clamp to boundaries - preserve range height exactly
          if (newYMin < initialRanges.y[key].min) {
            newYMin = initialRanges.y[key].min;
            newYMax = newYMin + yRangeHeight;
          }
          if (newYMax > initialRanges.y[key].max) {
            newYMax = initialRanges.y[key].max;
            newYMin = newYMax - yRangeHeight;
          }

          newRanges.y[key] = { min: newYMin, max: newYMax };
        }
      }
    }

    applyRanges(newRanges);
    updateScrollFrozenStateFromRanges(newRanges);
  }

  function checkAtInitialBounds() {
    if (initialAutoSettings.x !== false) {
      const autoRangingActive = u.scales.x.range === initialRangeFuncs.x;
      return autoRangingActive;
    }

    const tolerance = 1e-6;
    const xAtBounds = Math.abs(u.scales.x.min - initialRanges.x.min) < tolerance &&
                      Math.abs(u.scales.x.max - initialRanges.x.max) < tolerance;

    if (!xAtBounds) return false;

    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        const yAtBounds = Math.abs(u.scales[key].min - initialRanges.y[key].min) < tolerance &&
                          Math.abs(u.scales[key].max - initialRanges.y[key].max) < tolerance;
        if (!yAtBounds) return false;
      }
    }

    return true;
  }

  function updateScrollFrozenState() {
    if (!scrollingFreeze) {
      currentScrollFrozen = false;
      updateScrollFrozenClass();
      return;
    }

    const xRange = initialRanges.x.max - initialRanges.x.min;
    const currentXMax = u.scales.x.max;
    const boundaryXMax = initialRanges.x.max;
    const freezePoint = boundaryXMax - freezeThreshold * xRange;

    currentScrollFrozen = currentXMax < freezePoint;
    updateScrollFrozenClass();
  }

  function updateScrollFrozenStateFromRanges(ranges) {
    if (!scrollingFreeze) {
      currentScrollFrozen = false;
      updateScrollFrozenClass();
      return;
    }

    const xRange = initialRanges.x.max - initialRanges.x.min;
    const currentXMax = ranges.x.max;
    const boundaryXMax = initialRanges.x.max;
    const freezePoint = boundaryXMax - freezeThreshold * xRange;

    currentScrollFrozen = currentXMax < freezePoint;
    updateScrollFrozenClass();
  }

  function disableAutoRanging() {
    u.scales.x.range = (u, min, max) => [min, max];
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        u.scales[key].range = (u, min, max) => [min, max];
      }
    }

    for (let key in u.scales) {
      if (isDependent(key)) continue;
      if (u.scales[key].auto !== undefined && u.scales[key].auto !== false) {
        u.scales[key]._autoBackup = u.scales[key].auto;
        u.scales[key].auto = typeof u.scales[key].auto === 'function'
          ? () => false
          : false;
      }
    }
  }

  function restoreAutoRanging() {
    u.scales.x.range = initialRangeFuncs.x;
    for (let key in initialRangeFuncs.y) {
      if (isDependent(key)) continue;
      u.scales[key].range = initialRangeFuncs.y[key];
    }

    for (let key in initialAutoSettings) {
      if (isDependent(key)) continue;
      if (u.scales[key]) {
        u.scales[key].auto = initialAutoSettings[key];
        delete u.scales[key]._autoBackup;
      }
    }
  }

  function resetZoom() {
    currentScrollFrozen = false;
    restoreAutoRanging();
    u.batch(() => {
      for (const key in u.scales) {
        if (!isDependent(key)) u.setRange(key, null, null);
      }
    });
    updateScrollFrozenClass();
  }

  function applyRanges(ranges) {
    u.batch(() => {
      u.setScale('x', { min: ranges.x.min, max: ranges.x.max });
      for (let key in ranges.y) {
        u.setScale(key, { min: ranges.y[key].min, max: ranges.y[key].max });
      }
    });
  }

  function updateScrollFrozenClass() {
    if (scrollingFreeze) {
      if (currentScrollFrozen) {
        u.root.classList.add('u-p-scroll-frozen');
      } else {
        u.root.classList.remove('u-p-scroll-frozen');
      }
    }
  }

  function onSetScale() {
    // setData fires before the new scale limits are available.
    if (u.scales.x.range === initialRangeFuncs.x) updateInitialRanges();
  }

  function onSetData() {
    const touchGestureActive = isPanning || initialPinchDistances !== null;
    // Only reconcile when no gesture is active, so any newly-independent
    // scale has its rest-state range/auto captured (not the pass-through
    // stubs that disableAutoRanging() installs during a gesture).
    if (!touchGestureActive) {
      updateDependentScales();
    }

    const atInitialBounds = checkAtInitialBounds();


    if (scrollingFreeze && !currentScrollFrozen && !atInitialBounds && !touchGestureActive) {
      const windowSize = u.scales.x.max - u.scales.x.min;
      const data = u.data[0];
      if (data && data.length > 0) {
        const newMax = data[data.length - 1];
        const newMin = newMax - windowSize;

        if (newMax > initialRanges.x.max) {
          const initialWindowSize = initialRanges.x.max - initialRanges.x.min;
          initialRanges.x.max = newMax;
          initialRanges.x.min = newMax - initialWindowSize;
        }

        if (newMax > u.scales.x.max) {
          u.batch(() => {
            u.setScale('x', { min: newMin, max: newMax });
          });
        }
      }
    }
  }

  function onSetSeries() {
    if (!checkAtInitialBounds()) {
      const currentRanges = {
        x: { min: u.scales.x.min, max: u.scales.x.max },
        y: {}
      };
      for (let key in u.scales) {
        if (key !== 'x' && !isDependent(key)) {
          currentRanges.y[key] = {
            min: u.scales[key].min,
            max: u.scales[key].max
          };
        }
      }

      Promise.resolve().then(() => {
        if (!checkAtInitialBounds()) {
          applyRanges(currentRanges);
        }
      });
    }
  }

  function destroy() {
    if (over) {
      over.removeEventListener('touchstart', onTouchStart);
      over.removeEventListener('touchmove', onTouchMove);
      over.removeEventListener('touchend', onTouchEnd);
      over.removeEventListener('touchcancel', onTouchEnd);
    }
  }

  return {
    hooks: {
      init: init,
      setData: onSetData,
      setScale: onSetScale,
      setSeries: onSetSeries,
      destroy: destroy
    }
  };
}

export default touchZoomPlugin;
