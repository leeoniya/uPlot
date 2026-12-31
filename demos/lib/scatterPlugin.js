import uPlot from '../../src/uPlot.js';
import Flatbush from './flatbush.js';

// One instance per mode-2 chart. Scales, facets, styles, and legend formatting belong to the caller.
export function scatterPlugin({points = {}, disp, batch = false, hover = false, tooltip = false, include = null, exclude = null} = {}) {
	const hit = hover ? pointHover(batch, disp) : null;
	const paths = hit?.paths ?? uPlot.paths.points({batch, disp});

	return {
		opts(u, opts) {
			for (let si = 1; si < opts.series.length; si++) {
				if (include != null) {
					if (!include.has(si)) continue;
				}
				else if (exclude != null && exclude.has(si)) continue;

				const series = opts.series[si];
				series.paths = () => null;
				series.pxAlign ??= opts.pxAlign ?? 0;
				series.points = {show: true, fill: series.fill, ...points, ...series.points, paths};
				if (hit != null) {
					hit.initialIdxs.push(si);
					series.dataIdx = hit.dataIdx;
					if (opts.cursor?.points?.bbox == null)
						series.points.bbox ??= hit.bbox;
				}
			}
			if (tooltip && hit?.initialIdxs.length) {
				const tooltips = opts.tooltips ??= opts.tooltip ? [opts.tooltip] : [];
				tooltips.unshift({show: true, transpose: true, ...tooltip, series: hit.owns});
			}
		},
		hooks: hit?.hooks ?? {},
	};
}

// Unordered mode-2 data needs a spatial lookup, independently of point rendering.
function pointHover(batch, disp) {
	const initialIdxs = [];
	const owned = new WeakSet();
	const emptyBox = {left: 0, top: 0, width: 0, height: 0};
	let box, boxId;
	let queryLeft, queryTop;
	let cssToCanvasX, cssToCanvasY, cssLeft, cssTop, cssWidth, cssHeight;
	let hoverIndex = null;
	let indexReady = false;
	let hoverSeries = null;
	let hoverDataIdx = null;
	const ranges = [];
	let nextSlot = 0;

	function clearHover() {
		hoverSeries = hoverDataIdx = null;
		boxId = -1;
		indexReady = false;
		queryLeft = NaN;
		ranges.length = nextSlot = 0;
	}

	function initIndex(u) {
		let count = 0;
		for (let si = 1; si < u.series.length; si++) {
			const s = u.series[si];
			if (s.show && owned.has(s))
				count += u.data[si][0].length;
		}
		// The canvas dimensions and plot bbox round independently at fractional DPR.
		cssToCanvasX = Math.round(u.width * u.pxRatio) / u.width;
		cssToCanvasY = Math.round(u.height * u.pxRatio) / u.height;
		const style = u.over.style;
		cssLeft = parseFloat(style.left);
		cssTop = parseFloat(style.top);
		cssWidth = parseFloat(style.width);
		cssHeight = parseFloat(style.height);
		if (hoverIndex?.numItems == count)
			hoverIndex.reset();
		else
			hoverIndex = new Flatbush(count);
	}

	function padSlots(end) {
		while (nextSlot < end) {
			hoverIndex.add(0, 0, 0, 0);
			nextSlot++;
		}
	}

	function each(u, si, di, left, top, width, height) {
		if (nextSlot == 0)
			initIndex(u);
		const {start, indices} = ranges[ranges.length - 1];
		const offset = indices == null ? di : indices.indexOf(di, Math.max(0, nextSlot - start));
		padSlots(start + offset);
		hoverIndex.add(left, top, left + width, top + height);
		nextSlot++;
	}

	const pointPaths = uPlot.paths.points({batch, disp, each});

	function paths(u, si, i0, i1, indices) {
		// Ranges follow paint order, which can differ from series order after focus changes.
		const start = ranges.at(-1)?.end ?? 0;
		ranges.push({si, start, end: start + u.data[si][0].length, indices, square: u.series[si].points.shape == 2});
		return pointPaths(u, si, i0, i1, indices);
	}

	function lookup(left, top) {
		hoverSeries = hoverDataIdx = null;
		if (!(left >= 0 && top >= 0 && left <= cssWidth && top <= cssHeight))
			return;

		if (!indexReady) {
			hoverIndex.finish();
			indexReady = true;
		}
		const cx = (cssLeft + left) * cssToCanvasX;
		const cy = (cssTop + top) * cssToCanvasY;
		let diameter = Infinity, dist = Infinity, bestId = -1, bestX, bestY, bestHeight;
		hoverIndex.search(cx, cy, cx, cy, (id, x0, y0, x1, y1) => {
			const w = x1 - x0;
			if (w == 0 || w > diameter) return false;

			const range = ranges.find(r => id < r.end);
			const d = (x0 + w / 2 - cx) ** 2 + ((y0 + y1) / 2 - cy) ** 2;
			if (!range.square && d > w * w / 4) return false;

			// Prefer the smallest point, then nearest center, then last-added point.
			if (w < diameter || d < dist || d == dist && id > bestId) {
				diameter = w;
				dist = d;
				bestId = id;
				hoverSeries = range.si;
				const offset = id - range.start;
				hoverDataIdx = range.indices == null ? offset : range.indices[offset];
				bestX = x0;
				bestY = y0;
				bestHeight = y1 - y0;
			}
			return false; // Do not collect candidate IDs.
		});
		if (bestId >= 0 && bestId != boxId) {
			boxId = bestId;
			box = {
				left: bestX / cssToCanvasX - cssLeft, top: bestY / cssToCanvasY - cssTop,
				width: diameter / cssToCanvasX, height: bestHeight / cssToCanvasY,
			};
		}
	}

	function dataIdx(u, si) {
		if (hoverIndex == null || nextSlot != hoverIndex.numItems) return null;
		const {left, top} = u.cursor;
		if (left !== queryLeft || top !== queryTop) {
			queryLeft = left;
			queryTop = top;
			lookup(left, top);
		}
		return si == hoverSeries ? hoverDataIdx : null;
	}

	function init(u) {
		// Runtime series keep their identity when indices shift or callers wrap callbacks.
		for (const si of initialIdxs) owned.add(u.series[si]);
		initialIdxs.length = 0;
	}

	return {
		initialIdxs, paths, dataIdx,
		owns(u, si) {
			// Core assigns tooltip membership before the init hook.
			if (initialIdxs.length) init(u);
			return owned.has(u.series[si]);
		},
		bbox: (u, si) => si == hoverSeries && u.cursor.left >= 0 ? box : emptyBox,
		hooks: {
			init,
			drawClear: clearHover,
			draw: () => {
				// Flatbush needs all reserved slots, but an empty draw needs no index.
				if (nextSlot > 0) padSlots(hoverIndex.numItems);
				else hoverIndex = null;
			},
			destroy: () => {
				clearHover();
				hoverIndex = null;
			},
		},
	};
}
