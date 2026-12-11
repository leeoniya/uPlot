/**
 * uPlot Zoom Plugin
 *
 * Features:
 * - Left click + drag: Rectangular zoom (x + y)
 * - Right click: Zoom out one step
 * - Middle click: Reset to initial state
 * - Zoom stack management
 * - Scroll freeze for time-based charts
 * - Click on axis extremes to edit limits (treated as zoom)
 *
 * Options:
 * - scrollingFreeze: Enable scroll freeze behavior for time-based charts (default: false)
 * - freezeThreshold: Threshold for freeze detection as fraction of X range (default: 0.025 = 2.5%)
 * - editAxis: Enable click-to-edit axis limits (default: true)
 */

function zoomPlugin(opts = {}) {
  const scrollingFreeze = opts.scrollingFreeze ?? false;
  const freezeThreshold = opts.freezeThreshold ?? 0.025;
  const editAxis = opts.editAxis ?? true;

  let zoomStack = [];
  let initialRanges = null;
  let initialRangeFuncs = null;  // Store original range functions
  let initialAutoSettings = null;  // Store original auto settings
  let dragStart = null;
  let dragRect = null;
  let u = null;
  let over = null;

  // Track if current zoom is frozen (for time-based charts)
  let currentScrollFrozen = false;

  // Axis editing state
  let activeEdit = null;  // { input, scaleKey, extreme, isTime }
  let axisClickHandlers = [];

  // Dependent scales (uPlot `from: '<parent>'`) are derived from a parent
  // scale and must be ignored by this plugin — their range function maps
  // the parent's min/max and is re-evaluated by uPlot automatically.
  function isDependent(key) {
    return u.scales[key].from != null;
  }

  function init(uPlot) {
    u = uPlot;
    over = u.over;

    // Disable uPlot's default cursor drag zoom to prevent conflicts
    if (u.cursor && u.cursor.drag) {
      u.cursor.drag.x = false;
      u.cursor.drag.y = false;
      u.cursor.drag.setRange = false;
    }

    // Store initial ranges, range functions, and auto settings
    initialRanges = {
      x: { min: u.scales.x.min, max: u.scales.x.max },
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
        initialRanges.y[key] = {
          min: u.scales[key].min,
          max: u.scales[key].max
        };
        initialRangeFuncs.y[key] = u.scales[key].range;
      }
    }

    // Add event listeners
    over.addEventListener('mousedown', onMouseDown);
    over.addEventListener('mousemove', onMouseMove);
    over.addEventListener('mouseup', onMouseUp);
    over.addEventListener('contextmenu', onRightClick);
    over.addEventListener('auxclick', onMiddleClick);

    // Add document-level listeners to catch mouse events outside chart area
    document.addEventListener('mousemove', onDocumentMouseMove);
    document.addEventListener('mouseup', onDocumentMouseUp);

    // Create drag rectangle element
    dragRect = document.createElement('div');
    dragRect.setAttribute('part', 'u-p-selection-rect');
    dragRect.className = 'u-p-selection-rect';
    dragRect.style.position = 'absolute';
    dragRect.style.border = '1px dashed #333';
    dragRect.style.background = 'rgba(128, 128, 128, 0.15)';
    dragRect.style.pointerEvents = 'none';
    dragRect.style.display = 'none';
    over.appendChild(dragRect);

    // Initialize axis editing
    if (editAxis) {
      initAxisEditing();
    }
  }

  function onMouseDown(e) {
    if (e.button === 0) {
      // Close any active axis editor
      if (activeEdit) {
        closeEditor();
      }

      // Left click - start drag
      e.preventDefault();
      const rect = over.getBoundingClientRect();
      dragStart = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
      dragRect.style.display = 'block';
      dragRect.style.left = dragStart.x + 'px';
      dragRect.style.top = dragStart.y + 'px';
      dragRect.style.width = '0px';
      dragRect.style.height = '0px';
    }
  }

  function updateDragRect(clientX, clientY) {
    if (!dragStart) return;

    const rect = over.getBoundingClientRect();

    // Calculate current position relative to 'over' element
    let currentX = clientX - rect.left;
    let currentY = clientY - rect.top;

    // Clamp to 'over' element boundaries (0 to width/height of over)
    currentX = Math.max(0, Math.min(rect.width, currentX));
    currentY = Math.max(0, Math.min(rect.height, currentY));

    const left = Math.min(dragStart.x, currentX);
    const top = Math.min(dragStart.y, currentY);
    const width = Math.abs(currentX - dragStart.x);
    const height = Math.abs(currentY - dragStart.y);

    dragRect.style.left = left + 'px';
    dragRect.style.top = top + 'px';
    dragRect.style.width = width + 'px';
    dragRect.style.height = height + 'px';

    // Store clamped position for zoom calculation
    dragStart.clampedX = currentX;
    dragStart.clampedY = currentY;
  }

  function onMouseMove(e) {
    if (dragStart) {
      e.preventDefault();
      updateDragRect(e.clientX, e.clientY);
    }
  }

  function onDocumentMouseMove(e) {
    if (dragStart) {
      e.preventDefault();
      updateDragRect(e.clientX, e.clientY);
    }
  }

  function finishDrag(clientX, clientY) {
    if (!dragStart) return;

    const rect = over.getBoundingClientRect();

    // Calculate end position relative to 'over' element
    let endX = clientX - rect.left;
    let endY = clientY - rect.top;

    // Clamp to 'over' element boundaries (0 to width/height of over)
    endX = Math.max(0, Math.min(rect.width, endX));
    endY = Math.max(0, Math.min(rect.height, endY));

    const minDragDistance = 5;
    if (Math.abs(endX - dragStart.x) > minDragDistance &&
        Math.abs(endY - dragStart.y) > minDragDistance) {
      performZoom(dragStart.x, dragStart.y, endX, endY);
    }

    dragStart = null;
    dragRect.style.display = 'none';
  }

  function onMouseUp(e) {
    if (e.button === 0 && dragStart) {
      e.preventDefault();
      finishDrag(e.clientX, e.clientY);
    }
  }

  function onDocumentMouseUp(e) {
    if (e.button === 0 && dragStart) {
      e.preventDefault();
      finishDrag(e.clientX, e.clientY);
    }
  }

  // === Shared helpers ===

  function pushCurrentState() {
    const state = {
      x: { min: u.scales.x.min, max: u.scales.x.max },
      y: {},
      scrollFrozen: currentScrollFrozen
    };
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        state.y[key] = { min: u.scales[key].min, max: u.scales[key].max };
      }
    }
    zoomStack.push(state);
  }

  function getCurrentRanges() {
    const ranges = {
      x: { min: u.scales.x.min, max: u.scales.x.max },
      y: {}
    };
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        ranges.y[key] = { min: u.scales[key].min, max: u.scales[key].max };
      }
    }
    return ranges;
  }

  function performZoom(x1, y1, x2, y2) {
    // Convert pixel coordinates to data values
    const xMin = Math.min(x1, x2);
    const xMax = Math.max(x1, x2);
    const yMin = Math.min(y1, y2);
    const yMax = Math.max(y1, y2);

    // Get data value ranges
    const xMinVal = u.posToVal(xMin, 'x');
    const xMaxVal = u.posToVal(xMax, 'x');

    const newRanges = {
      x: { min: xMinVal, max: xMaxVal },
      y: {}
    };

    // Calculate Y ranges for each scale (dependent scales follow automatically)
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        const yMinVal = u.posToVal(yMax, key);  // Note: y is inverted
        const yMaxVal = u.posToVal(yMin, key);
        newRanges.y[key] = { min: yMinVal, max: yMaxVal };
      }
    }

    // Save current state to zoom stack
    pushCurrentState();

    // Determine if NEW zoom should be frozen (for time-based charts)
    let scrollFrozen = false;
    if (scrollingFreeze) {
      const xRange = u.scales.x.max - u.scales.x.min;
      const xEnd = xMaxVal;
      const xCurrentMax = u.scales.x.max;
      const freezePoint = xCurrentMax - freezeThreshold * xRange;

      scrollFrozen = (xEnd < freezePoint) || currentScrollFrozen;

      // If not freezing, extend zoom window to include latest data point
      // This prevents jumping on the next data update
      if (!scrollFrozen && u.data[0] && u.data[0].length > 0) {
        const lastDataPoint = u.data[0][u.data[0].length - 1];
        if (lastDataPoint > newRanges.x.max) {
          // Keep the zoom width, but shift to include the last point
          const zoomWidth = newRanges.x.max - newRanges.x.min;
          newRanges.x.max = lastDataPoint;
          newRanges.x.min = lastDataPoint - zoomWidth;
        }
      }
    }

    // Disable auto-ranging when zooming in (will be restored on full zoom out)
    disableAutoRanging();

    // Apply new zoom
    currentScrollFrozen = scrollFrozen;
    applyRanges(newRanges);
    updateScrollFrozenClass();
  }

  function onRightClick(e) {
    e.preventDefault();
    zoomOut();
  }

  function onMiddleClick(e) {
    if (e.button === 1) {
      e.preventDefault();
      resetZoom();
    }
  }

  function disableAutoRanging() {
    // Disable auto-ranging by replacing range functions with simple pass-through
    // This prevents uPlot from overriding our explicit zoom ranges
    u.scales.x.range = (u, min, max) => [min, max];
    for (let key in u.scales) {
      if (key !== 'x' && !isDependent(key)) {
        u.scales[key].range = (u, min, max) => [min, max];
      }
    }

    // Also disable auto property on scales to prevent auto-ranging
    // Note: auto can be a function or boolean, so we need to handle both
    for (let key in u.scales) {
      if (isDependent(key)) continue;
      u.scales[key].auto = () => false;
    }
  }

  function restoreAutoRanging() {
    // Restore original range functions
    u.scales.x.range = initialRangeFuncs.x;
    for (let key in initialRangeFuncs.y) {
      if (isDependent(key)) continue;
      u.scales[key].range = initialRangeFuncs.y[key];
    }

    // Restore original auto property from initial settings (same rationale).
    for (let key in initialAutoSettings) {
      if (isDependent(key)) continue;
      if (u.scales[key]) {
        u.scales[key].auto = initialAutoSettings[key];
      }
    }
  }

  function zoomOut() {
    if (zoomStack.length > 0) {
      const prevState = zoomStack.pop();
      currentScrollFrozen = prevState.scrollFrozen || false;

      // If transitioning to non-frozen state, shift window to include latest data
      if (scrollingFreeze && !currentScrollFrozen && u.data[0] && u.data[0].length > 0) {
        const lastDataPoint = u.data[0][u.data[0].length - 1];
        const zoomWidth = prevState.x.max - prevState.x.min;

        // Shift the ranges to end at the latest data point
        const shiftedRanges = {
          x: { min: lastDataPoint - zoomWidth, max: lastDataPoint },
          y: prevState.y
        };
        applyRanges(shiftedRanges);
      } else {
        applyRanges(prevState);
      }

      if (zoomStack.length == 0) {
         restoreAutoRanging();
      }

      updateScrollFrozenClass();
    } else {
      resetZoom();
    }
  }

  function resetZoom() {
    zoomStack = [];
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

  // === Axis editing ===

  const EDGE_FRACTION = 0.2;

  function initAxisEditing() {
    const axisEls = u.root.querySelectorAll('.u-wrap > .u-axis');

    axisEls.forEach((el, domIdx) => {
      // Map DOM index to u.axes[] index (skip hidden axes)
      let axisIdx = -1;
      let count = 0;
      for (let i = 0; i < u.axes.length; i++) {
        if (u.axes[i].show !== false) {
          if (count === domIdx) { axisIdx = i; break; }
          count++;
        }
      }
      if (axisIdx === -1) return;

      const handler = (e) => onAxisClick(e, axisIdx);
      el.addEventListener('dblclick', handler);
      axisClickHandlers.push({ el, handler });
    });
  }

  function onAxisClick(e, axisIdx) {
    const axis = u.axes[axisIdx];
    if (!axis) return;

    const scaleKey = axis.scale;
    // Dependent scales cannot be edited — they follow their parent.
    if (u.scales[scaleKey] && isDependent(scaleKey)) return;
    const side = axis.side;
    const isHorizontal = (side === 0 || side === 2);

    const overRect = over.getBoundingClientRect();
    let extreme;

    if (isHorizontal) {
      const relX = e.clientX - overRect.left;
      const edgeWidth = overRect.width * EDGE_FRACTION;
      if (relX < edgeWidth) {
        extreme = 'min';
      } else if (relX > overRect.width - edgeWidth) {
        extreme = 'max';
      } else {
        return;
      }
    } else {
      const relY = e.clientY - overRect.top;
      const edgeHeight = overRect.height * EDGE_FRACTION;
      if (relY > overRect.height - edgeHeight) {
        extreme = 'min';
      } else if (relY < edgeHeight) {
        extreme = 'max';
      } else {
        return;
      }
    }

    openEditor(scaleKey, extreme, axisIdx, side);
  }

  function formatValueForEdit(value, isTime) {
    if (isTime) {
      const d = new Date(value * 1000);
      const pad = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
             pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }
    const abs = Math.abs(value);
    if (abs !== 0 && (abs >= 1e5 || abs < 1e-3)) {
      return value.toExponential(3);
    }
    return Number(value.toPrecision(6)).toString();
  }

  function parseEditValue(text, isTime) {
    text = text.trim();
    if (isTime) {
      const m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
      if (!m) return null;
      const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
      return isNaN(d.getTime()) ? null : d.getTime() / 1000;
    }
    const n = parseFloat(text);
    return isNaN(n) ? null : n;
  }

  function openEditor(scaleKey, extreme, axisIdx, side) {
    // Commit any existing editor before opening a new one
    if (activeEdit) {
      commitAxisEdit();
    }

    const currentValue = extreme === 'min' ? u.scales[scaleKey].min : u.scales[scaleKey].max;
    const isTime = !!u.scales[scaleKey].time;
    const formatted = formatValueForEdit(currentValue, isTime);
    const isHorizontal = (side === 0 || side === 2);

    const inputWidth = Math.max(60, formatted.length * 7.5 + 10);

    const input = document.createElement('input');
    input.type = 'text';
    input.value = formatted;
    input.style.cssText =
      'position:absolute;z-index:100;' +
      'font:11px/1 system-ui,sans-serif;' +
      'padding:2px 4px;border:1px solid #999;border-radius:2px;' +
      'background:#fff;color:#000;outline:none;' +
      'box-shadow:0 1px 4px rgba(0,0,0,0.25);' +
      'width:' + inputWidth + 'px;box-sizing:border-box;';

    // Position relative to u.root
    const rootRect = u.root.getBoundingClientRect();
    const overRect = over.getBoundingClientRect();
    const axisEls = u.root.querySelectorAll('.u-wrap > .u-axis');
    // Find the DOM element for this axisIdx
    let axisEl = null;
    let count = 0;
    for (let i = 0; i < u.axes.length; i++) {
      if (u.axes[i].show !== false) {
        if (i === axisIdx) { axisEl = axisEls[count]; break; }
        count++;
      }
    }

    let left, top;

    if (isHorizontal) {
      // Vertically center in axis strip
      if (axisEl) {
        const axisRect = axisEl.getBoundingClientRect();
        top = axisRect.top - rootRect.top + (axisRect.height - 20) / 2;
      } else {
        top = overRect.bottom - rootRect.top + 2;
      }
      if (extreme === 'min') {
        left = overRect.left - rootRect.left - 10;
      } else {
        left = overRect.right - rootRect.left - inputWidth;
      }
    } else {
      // Horizontally within axis strip
      if (axisEl) {
        const axisRect = axisEl.getBoundingClientRect();
        if (side === 3) {
          left = axisRect.right - rootRect.left - inputWidth + 10;
        } else {
          left = axisRect.left - rootRect.left - 10;
        }
      } else {
        left = overRect.left - rootRect.left - inputWidth - 2;
      }
      if (extreme === 'max') {
        top = overRect.top - rootRect.top - 10;
      } else {
        top = overRect.bottom - rootRect.top - 10;
      }
    }

    input.style.left = left + 'px';
    input.style.top = top + 'px';

    activeEdit = { input, scaleKey, extreme, isTime };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitAxisEdit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeEditor();
      }
      e.stopPropagation();
    });

    input.addEventListener('blur', () => {
      const edit = activeEdit;
      setTimeout(() => {
        if (activeEdit && activeEdit === edit) {
          commitAxisEdit();
        }
      }, 150);
    });

    u.root.appendChild(input);
    input.focus();
    input.select();
  }

  function commitAxisEdit() {
    if (!activeEdit) return;

    const { scaleKey, extreme, isTime } = activeEdit;
    const text = activeEdit.input.value;
    const newValue = parseEditValue(text, isTime);

    closeEditor();

    if (newValue === null) return;

    // Validate: new range must be valid
    const currentMin = u.scales[scaleKey].min;
    const currentMax = u.scales[scaleKey].max;
    if (extreme === 'min' && newValue >= currentMax) return;
    if (extreme === 'max' && newValue <= currentMin) return;

    // Push current state to zoom stack
    pushCurrentState();

    // Build new ranges, replacing only the edited extreme
    const newRanges = getCurrentRanges();
    if (scaleKey === 'x') {
      newRanges.x[extreme] = newValue;
    } else {
      newRanges.y[scaleKey][extreme] = newValue;
    }

    // Handle scroll freeze for X-axis edits
    if (scrollingFreeze && scaleKey === 'x') {
      const xRange = currentMax - currentMin;
      const newXMax = extreme === 'max' ? newValue : currentMax;
      const freezePoint = currentMax - freezeThreshold * xRange;
      currentScrollFrozen = (newXMax < freezePoint) || currentScrollFrozen;
    }

    disableAutoRanging();
    applyRanges(newRanges);
    updateScrollFrozenClass();
  }

  function closeEditor() {
    if (activeEdit) {
      activeEdit.input.remove();
      activeEdit = null;
    }
  }

  // Handle data updates
  function onSetData() {
    // Auto-ranging is already disabled when zoomed (zoomStack.length > 0)
    // We only need to handle scroll window shifting for time-based charts
    if (scrollingFreeze && zoomStack.length > 0 && !currentScrollFrozen) {
      // Scroll is not frozen - shift window to include new data
      const windowSize = u.scales.x.max - u.scales.x.min;
      const data = u.data[0];
      if (data && data.length > 0) {
        const newMax = data[data.length - 1];
        const newMin = newMax - windowSize;

        // Only shift if the new data is actually beyond current window
        if (newMax > u.scales.x.max) {
          u.batch(() => {
            u.setScale('x', { min: newMin, max: newMax });
          });
        }
      }
    }
    // For non-time-based charts or frozen time charts:
    // Auto-ranging is disabled, so zoom is automatically retained
  }

  // Handle series visibility changes
  function onSetSeries() {
    // When series visibility is toggled while zoomed, maintain the zoom
    if (zoomStack.length > 0) {
      // Save current ranges
      const currentRanges = getCurrentRanges();

      // Re-apply ranges after uPlot processes the series change
      Promise.resolve().then(() => {
        if (zoomStack.length > 0) {  // Still zoomed after visibility change
          applyRanges(currentRanges);
        }
      });
    }
  }

  // Cleanup on destroy
  function destroy() {
    // Close any active editor
    closeEditor();

    if (over) {
      over.removeEventListener('mousedown', onMouseDown);
      over.removeEventListener('mousemove', onMouseMove);
      over.removeEventListener('mouseup', onMouseUp);
      over.removeEventListener('contextmenu', onRightClick);
      over.removeEventListener('auxclick', onMiddleClick);
    }

    // Remove document-level listeners
    document.removeEventListener('mousemove', onDocumentMouseMove);
    document.removeEventListener('mouseup', onDocumentMouseUp);

    // Remove axis click handlers
    for (const { el, handler } of axisClickHandlers) {
      el.removeEventListener('click', handler);
    }
    axisClickHandlers = [];

    if (dragRect && dragRect.parentNode) {
      dragRect.parentNode.removeChild(dragRect);
    }
  }

  return {
    hooks: {
      init: init,
      setData: onSetData,
      setSeries: onSetSeries,
      destroy: destroy
    }
  };
}

export default zoomPlugin;
