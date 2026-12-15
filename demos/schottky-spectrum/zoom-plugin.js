import { zoomRanges } from './zoom-ranges.js';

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
  const editAxis = opts.editAxis ?? true;
  const zoomStack = [];
  let zoom;
  let dragStart = null;
  let dragRect = null;
  let u = null;
  let over = null;

  // Axis editing state
  let activeEdit = null;  // { input, scaleKey, extreme, isTime }
  let axisClickHandlers = [];

  function init(uPlot) {
    u = uPlot;
    over = u.over;

    // Disable uPlot's default cursor drag zoom to prevent conflicts
    if (u.cursor && u.cursor.drag) {
      u.cursor.drag.x = false;
      u.cursor.drag.y = false;
      u.cursor.drag.setRange = false;
    }

    zoom = zoomRanges(u, opts, () => zoomStack.length > 0);

    // Add event listeners
    over.addEventListener('mousedown', onMouseDown);
    over.addEventListener('contextmenu', onRightClick);
    over.addEventListener('auxclick', onMiddleClick);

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

      // Track the drag outside the overlay without handling bubbled moves twice.
      over.ownerDocument.addEventListener('mousemove', onMouseMove);
      over.ownerDocument.addEventListener('mouseup', onMouseUp);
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

  function dragPosition(clientX, clientY) {
    const rect = over.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, clientY - rect.top))
    };
  }

  function updateDragRect(clientX, clientY) {
    const { x: currentX, y: currentY } = dragPosition(clientX, clientY);
    const left = Math.min(dragStart.x, currentX);
    const top = Math.min(dragStart.y, currentY);
    const width = Math.abs(currentX - dragStart.x);
    const height = Math.abs(currentY - dragStart.y);

    dragRect.style.left = left + 'px';
    dragRect.style.top = top + 'px';
    dragRect.style.width = width + 'px';
    dragRect.style.height = height + 'px';
  }

  function onMouseMove(e) {
    if (dragStart) {
      e.preventDefault();
      updateDragRect(e.clientX, e.clientY);
    }
  }

  function finishDrag(clientX, clientY) {
    const { x: endX, y: endY } = dragPosition(clientX, clientY);
    const minDragDistance = 5;
    if (Math.abs(endX - dragStart.x) > minDragDistance &&
        Math.abs(endY - dragStart.y) > minDragDistance) {
      performZoom(dragStart.x, dragStart.y, endX, endY);
    }

    removeDragListeners();
    dragStart = null;
    dragRect.style.display = 'none';
  }

  function onMouseUp(e) {
    if (e.button === 0 && dragStart) {
      e.preventDefault();
      finishDrag(e.clientX, e.clientY);
    }
  }

  function removeDragListeners() {
    over.ownerDocument.removeEventListener('mousemove', onMouseMove);
    over.ownerDocument.removeEventListener('mouseup', onMouseUp);
  }

  function zoomIn(ranges, followData) {
    zoomStack.push({ ranges: zoom.snapshot(), frozen: zoom.frozen });
    zoom.setFrozen(zoom.frozen || zoom.shouldFreeze(ranges.x.max, u.scales.x));
    if (followData) zoom.follow(ranges.x);
    zoom.disableAuto();
    zoom.apply(ranges);
  }

  function performZoom(x1, y1, x2, y2) {
    const ranges = Object.create(null);
    for (const key in u.scales) {
      if (u.scales[key].from != null) continue;
      // Y positions increase down the screen.
      const min = key === 'x' ? Math.min(x1, x2) : Math.max(y1, y2);
      const max = key === 'x' ? Math.max(x1, x2) : Math.min(y1, y2);
      ranges[key] = { min: u.posToVal(min, key), max: u.posToVal(max, key) };
    }
    zoomIn(ranges, true);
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

  function zoomOut() {
    if (zoomStack.length === 0) return resetZoom();
    const { ranges, frozen } = zoomStack.pop();
    zoom.setFrozen(frozen);
    zoom.follow(ranges.x, true);
    zoom.apply(ranges);
    if (zoomStack.length === 0) zoom.restoreAuto();
  }

  function resetZoom() {
    zoomStack.length = 0;
    zoom.reset();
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
    if (u.scales[scaleKey]?.from != null) return;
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

    const ranges = zoom.snapshot();
    ranges[scaleKey][extreme] = newValue;
    zoomIn(ranges, false);
  }

  function closeEditor() {
    if (activeEdit) {
      activeEdit.input.remove();
      activeEdit = null;
    }
  }

  // Cleanup on destroy
  function destroy() {
    // Close any active editor
    closeEditor();

    if (over) {
      over.removeEventListener('mousedown', onMouseDown);
      over.removeEventListener('contextmenu', onRightClick);
      over.removeEventListener('auxclick', onMiddleClick);
      removeDragListeners();
    }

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
      init,
      setData: () => zoom.scroll(),
      setSeries: () => zoom.preserve(),
      destroy
    }
  };
}

export default zoomPlugin;
