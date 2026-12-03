import { prepareHeatmapColorScale } from './heatmapColorLut.js';
import { compileGridAxis, factorInfo } from './heatmapGrid.js';
import { heatmapRunEnd, onLogGrid } from './heatmapFrame.js';

const optionValue = (option, u) => typeof option == 'function' ? option(u) : option;
const integerColumn = a => ArrayBuffer.isView(a) && (a instanceof Uint8Array || a instanceof Uint16Array || a instanceof Uint32Array ||
	a instanceof Int8Array || a instanceof Int16Array || a instanceof Int32Array || a instanceof Uint8ClampedArray);

// Mode 2. The producer supplies ascending X runs, strictly ascending rows in each run,
// aligned buckets, and finite positive counts. Omit empty buckets.
// setFrame takes [null, [xs, ys, counts]] and a grid describing both axes.
// grid.y.zeroBucket gives the source bounds of a straddling zero bucket.
// zeroHeight controls its projected height in CSS pixels (number or (u) => number, default 0).
// Expand around zero on linear/asinh scales, or inward from a zero endpoint. Log markers use the lower display edge.
// cellGap is a CSS-pixel number or (u) => number, read once per draw; it defaults to 0.
// Omit gaps globally if they remove over 10% of the area formed by the smallest visible grid width/height.
// Measure intersecting buckets before clipping; a sliver at the viewport edge must not set the minimum.
// Drawing and hover share grid edges. Without gaps, each axis snaps to device pixels unless it has subpixel buckets.
// Inset half the effective gap from each clipped cell edge, except the bottom of a leading zero row.
// Gaps affect drawing, not hit testing. Cells too small for the gap stay hoverable with full-cell outlines.
// An effective positive gap disables adjacent-row merging. Fractional gaps are not rounded to device pixels.
// colors is an ordered array of CSS colors. colorScale selects linear (default), sqrt, cbrt, or log.
// Both options accept values or (u) => value. Return a new colors array when its contents change.
// colorDomain: [min, max]. Each null endpoint uses the counts from the current frame.
// onColorScale({min, max, scale, stops}) reports [fraction, color] stops on a linear count axis.
// onHover receives the original source index or null. cellAt(i) returns data-space drawing bounds
// and count for a current source index, or null for a miss or no prepared cells.
// Each successful cellAt call overwrites the same result object for this plugin instance.
// On a category axis, the midpoint is the label index.
// onPrepare receives (u, minY, maxY, asinhThreshold, zeroMin, zeroMax). Empty data has null extrema.
// zeroMin and zeroMax are the source bounds of the straddling bucket, or undefined if absent.
// asinhThreshold is the smallest nonzero absolute edge of a regular Y bucket, with fallback 1.
export function heatmapPlugin(options) {
	const paths = [];
		return createHeatmapPlugin(options, {paint: (u, grid) => paintPaths(paths, u, grid)});
}

// Keep the common factory here: existing path-only consumers need no new modules,
// and a raster-only entry point need not include the path painter.
export function createHeatmapPlugin({ cellGap: gapOption = 0, zeroHeight = 0, colors: colorOption = ['steelblue'], colorScale = 'linear', colorDomain = [null, null], onColorScale, onHover = () => {}, onPrepare } = {}, renderer) {
	let plot, gridY, frameCounts, axesChanged = false;
	let xRange = [null, null], yRange = [null, null], asinhThreshold = 1;

	function setAxisLabels(axis, {labels, ordinal, align}) {
		const ranks = ordinal ? labels : undefined, rankAlign = ordinal ? align : undefined;
		const prev = axis.labels;
		if (prev?.length !== ranks?.length || ranks?.some((v, i) => v !== prev[i])) {
			// Keep a snapshot: a producer can edit ordinal labels in place between frames.
			axis.labels = ranks?.slice();
			axesChanged = true;
		}
		const last = !ordinal && labels?.at(-1);
		const openMin = !ordinal && labels?.[0] === '-Inf' ? axis.values[0] : undefined;
		const openMax = last === '+Inf' || last === 'Inf' ? axis.values.at(-1) : undefined;
		if (axis.rankAlign !== rankAlign || axis.openMin !== openMin || axis.openMax !== openMax) axesChanged = true;
		axis.rankAlign = rankAlign;
		axis.openMin = openMin;
		axis.openMax = openMax;
	}

	const dynamicColors = typeof colorOption == 'function' || typeof colorScale == 'function';
	const [lower, upper] = colorDomain;
	const minSeed = upper ?? Infinity, maxSeed = lower ?? -Infinity;
	// A palette getter can return multiple colors on a later redraw of the same frame.
	const scanCounts = (lower == null || upper == null) && (onColorScale != null || typeof colorOption == 'function' || colorOption.length !== 1);
	let colors, lookupColor, domainMin, domainMax, preparedScale;

	function updateColors(u, min, max) {
		const next = optionValue(colorOption, u);
		const scale = optionValue(colorScale, u);
		if (next === colors && scale === preparedScale && min === domainMin && max === domainMax) return;
		const { lookup, stops } = prepareHeatmapColorScale(next, scale, min, max);
		colors = next;
		lookupColor = lookup;
		preparedScale = scale;
		domainMin = min;
		domainMax = max;
		onColorScale?.({ min, max, scale, stops });
	}

	let cellGap, logOrigin, logStep, filterUsed = false;

	// Only the regular buckets have numeric log ticks. A lone zero uses its upper edge as the limit.
	const firstLogTick = () => zeroRow === 0 ? y.values[1] : 0;

	function filterLogSplits(u, splits, axisIdx, space, incr) {
		const {distr, log: base} = u.scales[u.axes[axisIdx].scale];
		if (distr !== 3) return splits;
		filterUsed = true;
		const min = firstLogTick();
		if (splits[0] < min) splits = splits.map(v => v < min ? null : v);
		// Different bases can share only one visible tick (e.g. decade buckets on log₂).
		if (logStep == null || factorInfo(gridY.factor)?.base !== base) return splits;
		// Even whole powers can subdivide a bucket (e.g. a factor-four grid on log₂).
		if (incr * Math.log(base) < logStep * (1 - 1e-7))
			return splits.map(v => onLogGrid(v, logOrigin, logStep) ? v : null);
		if (Number.isInteger(incr)) return splits;
		const log = base === 2 ? Math.log2 : Math.log10;
		return splits.map(v => {
			const exp = log(v);
			const whole = Math.abs(exp - Math.round(exp)) <= incr * 1e-7;
			return whole || onLogGrid(v, logOrigin, logStep) ? v : null;
		});
	}

	let zeroRow = -1;
	const x = {values: [], pixels: [], count: 0}, y = {values: [], pixels: [], count: 0};
	const paintHeights = [];

	// starts[col] and starts[col + 1] delimit a source run. Missing columns have equal offsets.
	const starts = [];
	// Map distinct lower edges to row IDs for paint and hover.
	const rowIds = new Map();
	// cellRows can borrow a source column. Only rowBuffer is writable by preparation.
	let rowBuffer = new Uint32Array(0), cellRows, rowBase;

	let ready = false;
	let hit = null;
	let queryX, queryY;
	let cssToCanX, cssToCanY, cssLeft, cssTop;
	// Cursor boxes use CSS pixels. The empty box hides the cursor point after a miss.
	const emptyBox = { left: -10, top: -10, width: 0, height: 0 };
	const box = { left: 0, top: 0, width: 0, height: 0 };

	function invalidate() {
		ready = false;
		hit = null;
		queryX = queryY = NaN;
	}

	function rowMin(row) {
		if (row === zeroRow) return gridY.zeroBucket[0];
		if (row === 0) {
			// Log display can clip the first lower edge; the source anchor does not move.
			if (gridY.align === 1) return gridY.start;
			if (gridY.align === -1 && gridY.step != null) return gridY.start - gridY.step;
		}
		return y.values[row];
	}

	const rowMax = row => row === zeroRow ? gridY.zeroBucket[1] : y.values[row + 1];

	// Only the X run offsets and occupied row IDs depend on the cells. Paint and hit
	// testing use shared edges, including empty bins at either end of each axis.
	function setFrame({grid, data}) {
		invalidate();
		rowIds.clear();
		const previousFloor = firstLogTick();
		gridY = grid.y;
		const cols = compileGridAxis(grid.x, null, x.values);
		const scale = plot.scales.y;
		const rows = compileGridAxis(gridY, scale.distr === 3 ? scale.log : null, y.values);
		asinhThreshold = rows.threshold;
		xRange = outerEdges(x.values);
		yRange = outerEdges(y.values);
		const origin = gridY.nearZero?.[1] ?? y.values[0];
		const step = gridY.factor && origin > 0 ? Math.log(gridY.factor) : undefined;
		const nextOrigin = step == null ? undefined : Math.log(origin);

		if (filterUsed && (logStep !== step || nextOrigin !== logOrigin)) axesChanged = true;
		logStep = step;
		logOrigin = nextOrigin;
		setAxisLabels(x, grid.x);
		setAxisLabels(y, gridY);
		x.count = Math.max(0, x.values.length - 1);
		y.count = Math.max(0, y.values.length - 1);
		zeroRow = rows.zeroRow;
		const [xs, ys, counts] = data[1], n = xs.length;
		frameCounts = counts;
		let min = minSeed, max = maxSeed;
		const linear = gridY.factor == null && gridY.zeroBucket == null;
		// Ordinal ranks (including one-based le) and integer anchors need no per-cell row buffer.
		if (gridY.ordinal || linear && gridY.step === 1 && Number.isInteger(gridY.start) && integerColumn(ys)) {
			cellRows = ys;
			rowBase = gridY.start;
			if (scanCounts) {
				for (let i = 0; i < n; i++) {
					const count = counts[i];
					if (count < min) min = count;
					if (count > max) max = count;
				}
			}
		}
		else {
			if (rowBuffer.length < n) rowBuffer = new Uint32Array(Math.max(n, rowBuffer.length * 2));
			cellRows = rowBuffer;
			rowBase = 0;
			for (let i = 0; i < n; i++) {
				const anchor = ys[i];
				if (linear) cellRows[i] = rows.index(anchor);
				else {
					let row = rowIds.get(anchor);
					if (row == null) rowIds.set(anchor, row = rows.index(anchor));
					cellRows[i] = row;
				}
				if (scanCounts) {
					const count = counts[i];
					if (count < min) min = count;
					if (count > max) max = count;
				}
			}
		}

		starts.length = x.count + 1;
		let nextCol = 0, first = Infinity, last = -Infinity;
		for (let start = 0; start < n;) {
			const col = cols.index(xs[start]), end = heatmapRunEnd(xs, start);
			if (onPrepare) {
				first = Math.min(first, cellRows[start]);
				last = Math.max(last, cellRows[end - 1]);
			}
			starts.fill(start, nextCol, col + 1);
			nextCol = col + 1;
			start = end;
		}
		starts.fill(n, nextCol);

		// setData schedules the paint. A label or log-mask change joins that same commit.
		plot.setData(data);
		if (axesChanged || filterUsed && firstLogTick() !== previousFloor) {
			axesChanged = false;
			plot.redraw(false, true);
		}
		if (min === Infinity || max === -Infinity) min = max = lower ?? upper ?? 0;
		updateColors(plot, lower ?? min, upper ?? max);
		const zero = gridY.zeroBucket;
		onPrepare?.(plot, n ? rowMin(first - rowBase) : null, n ? rowMax(last - rowBase) : null, asinhThreshold, zero?.[0], zero?.[1]);
	}

	// Clip for painting, but measure the full span of each intersecting bucket.
	function projectEdges(u, axis, start, end, from = 0, to = axis.values.length) {
		const { values, pixels } = axis, key = axis === x ? 'x' : 'y';
		let previous, minSpan = Infinity;
		for (let i = from; i < to; i++) {
			const pixel = u.valToPos(values[i], key, true);
			pixels[i] = Math.max(start, Math.min(end, pixel));
			if (i > from && pixels[i] != pixels[i - 1])
				minSpan = Math.min(minSpan, Math.abs(pixel - previous));
			previous = pixel;
		}
		if (to === values.length) pixels.length = to;
		return minSpan;
	}

	function snapEdges(pixels, start, end, from = 0, to = pixels.length) {
		for (let i = from; i < to; i++) {
			const p = pixels[i];
			if (p > start && p < end)
				pixels[i] = Math.max(start, Math.min(end, Math.round(p)));
		}
	}

	function expandZero(u) {
		const row = zeroRow, p = y.pixels, top = p[row + 1], bottom = p[row];
		const height = optionValue(zeroHeight, u) * cssToCanY;
		if (u.scales.y.distr === 3) {
			// Both edges are already clipped. A zoom above the interval leaves no marker.
			p[row + 1] = Math.max(top, bottom - height);
			return true;
		}
		if (height <= bottom - top || u.scales.y.min > 0 || u.scales.y.max < 0) return;
		// At a one-sided zero endpoint, use the whole marker height inside the plot.
		const center = row === 0 && u.scales.y.min === 0 ? bottom - height / 2 :
			row === y.count - 1 && u.scales.y.max === 0 ? top + height / 2 : u.valToPos(0, 'y', true);
		p[row + 1] = Math.max(p[row + 2] ?? u.bbox.top, Math.min(top, center - height / 2));
		p[row] = Math.min(p[row - 1] ?? (u.bbox.top + u.bbox.height), Math.max(bottom, center + height / 2));
		return true;
	}

	// Finalize the shared paint and hover edges, and return the gap they can accommodate.
	function projectGrid(u, gap) {
		const { left, top, width, height } = u.bbox, right = left + width, bottom = top + height;
		const minWidth = projectEdges(u, x, left, right);
		let minHeight, snapY, expandedZero = false;
		if (zeroRow < 0) {
			minHeight = projectEdges(u, y, top, bottom);
			snapY = minHeight >= 1;
		}
		else {
			// Measure the three ranges separately: the spacers next to the marker contain no cells.
			const below = projectEdges(u, y, top, bottom, 0, zeroRow);
			const marker = projectEdges(u, y, top, bottom, zeroRow, zeroRow + 2);
			const above = projectEdges(u, y, top, bottom, zeroRow + 2);
			minHeight = Math.min(below, above);
			expandedZero = expandZero(u);
			snapY = minHeight >= 1 && (expandedZero || marker >= 1);
			if (gap > 0 && y.values[zeroRow] >= u.scales.y.min && y.values[zeroRow + 1] <= u.scales.y.max) {
				const markerHeight = y.pixels[zeroRow] - y.pixels[zeroRow + 1];
				if (markerHeight > 0) minHeight = Math.min(minHeight, markerHeight);
			}
		}
		if (gap > 0) {
			const w = minWidth - gap * cssToCanX, h = minHeight - gap * cssToCanY;
			if (minWidth < Infinity && minHeight < Infinity && w > 0 && h > 0 && w * h >= .9 * minWidth * minHeight)
				return gap;
		}

		if (minWidth >= 1) snapEdges(x.pixels, left, right);
		if (snapY) {
			if (expandedZero) {
				// Keep the marker's exact height. Neither neighbor may round across it.
				snapEdges(y.pixels, y.pixels[zeroRow], bottom, 0, zeroRow);
				snapEdges(y.pixels, top, y.pixels[zeroRow + 1], zeroRow + 2);
			}
			else snapEdges(y.pixels, top, bottom);
		}
		return 0;
	}

	// Search drawing bounds directly, including collapsed edges. Y pixels descend as values increase.
	function bucketAt(axis, pixel, inclusive) {
		return bisect(axis.pixels, pixel, 0, axis.count, axis == y, inclusive) - 1;
	}

	function sourceAt(col, row) {
		const end = starts[col + 1];
		const rank = row + rowBase, i = bisect(cellRows, rank, starts[col], end);
		return i < end && cellRows[i] === rank ? i : -1;
	}

	const cell = {x0: 0, x1: 0, y0: 0, y1: 0, count: 0};

	// Empty columns repeat the next run's start; the last equal offset owns the cell.
	const sourceCol = i => bisect(starts, i, 0, x.count, false, true) - 1;

	function cellAt(i) {
		if (i == null || !starts[x.count]) return null;
		const col = sourceCol(i);
		const row = cellRows[i] - rowBase;
		cell.x0 = x.values[col];
		cell.x1 = x.values[col + 1];
		cell.y0 = rowMin(row);
		cell.y1 = rowMax(row);
		cell.count = frameCounts[i];
		return cell;
	}

	// Keep the lower edge of a leading zero bucket flush for both the fill and the hover outline.
	function verticalGap(row, gap) {
		return row === 0 && zeroRow === 0 ? gap / 2 : gap;
	}

	function select(i, col, row) {
		const x0 = x.pixels[col], width = x.pixels[col + 1] - x0, y0 = y.pixels[row + 1];
		box.left = x0 / cssToCanX - cssLeft;
		box.top = y0 / cssToCanY - cssTop;
		box.width = width / cssToCanX;
		if (cellGap > 0 && width > cellGap * cssToCanX && paintHeights[row] > 0) {
			box.left += cellGap / 2;
			box.top += cellGap / 2;
			box.width -= cellGap;
			box.height = paintHeights[row] / cssToCanY;
		}
		else box.height = (y.pixels[row] - y0) / cssToCanY;
		return hit = i;
	}

	function lookup(u) {
		if (!ready)
			return null;

		const { left, top, width, height } = u.bbox;
		const px = (cssLeft + u.cursor.left) * cssToCanX;
		const py = (cssTop + u.cursor.top) * cssToCanY;
		// dataIdx and setCursor can request the same hit during one cursor update.
		if (px == queryX && py == queryY)
			return hit;
		queryX = px;
		queryY = py;
		hit = null;

		if (px >= left && py >= top && px <= left + width && py <= top + height) {
			if (renderer.winnerAt) {
				const i = renderer.winnerAt(px, py);
				if (i >= 0) return select(i, sourceCol(i), cellRows[i] - rowBase);
				// A gutter hides the fill, not the underlying geometric hit.
				if (cellGap === 0) return null;
			}
			const firstRow = bucketAt(y, py, true);
			let col = bucketAt(x, px, true);
			while (col >= 0) {
				const x0 = x.pixels[col], x1 = x.pixels[col + 1];
				if (x1 > x0 && px <= x1 && starts[col] < starts[col + 1]) {
					let row = firstRow;
					while (row >= 0) {
						const y0 = y.pixels[row + 1], y1 = y.pixels[row];
						if (y1 > y0 && py >= y0) {
							const i = sourceAt(col, row);
							if (i >= 0) return select(i, col, row);
						}
						if (y1 != py)
							break;
						row = bucketAt(y, py, false);
					}
				}
				if (x0 != px)
					break;
				// A strict search skips every equal edge, so each axis retries at most once.
				col = bucketAt(x, px, false);
			}
		}
		return hit;
	}

	function draw(u) {
		if (dynamicColors && frameCounts) updateColors(u, domainMin, domainMax);
		const gap = optionValue(gapOption, u);
		// Match the rounded canvas dimensions and the overlay's CSS origin, not nominal DPR.
		cssToCanX = Math.round(u.width * u.pxRatio) / u.width;
		cssToCanY = Math.round(u.height * u.pxRatio) / u.height;
		cssLeft = parseFloat(u.over.style.left);
		cssTop = parseFloat(u.over.style.top);
		invalidate();
		if (starts[x.count] > 0 && u.series[1].show) {
			cellGap = projectGrid(u, gap);
			const gapX = cellGap * cssToCanX, gapY = cellGap * cssToCanY;
			paintHeights.length = y.count;
			let firstRow = y.count, endRow = 0;
			for (let row = 0; row < y.count; row++) {
				const height = y.pixels[row] - y.pixels[row + 1];
				paintHeights[row] = gapY > 0 ? height - verticalGap(row, gapY) : height;
				if (height > 0) {
					if (firstRow === y.count) firstRow = row;
					endRow = row + 1;
				}
			}

			function eachColumn(visit) {
				const firstRank = firstRow + rowBase, endRank = endRow + rowBase;
				for (let col = 0; endRow > 0 && col < x.count; col++) {
					const left = x.pixels[col], width = x.pixels[col + 1] - left;
					if (width <= gapX) continue;
					let start = starts[col], end = starts[col + 1];
					if (start === end) continue;
					// Each X run is sorted by row. Skip its clipped ends without walking the cells.
					if (firstRow > 0 && cellRows[start] < firstRank) start = bisect(cellRows, firstRank, start, end);
					if (endRow < y.count && cellRows[end - 1] >= endRank) end = bisect(cellRows, endRank, start, end);
					visit(col, start, end, left, width);
				}
			}

			renderer.paint(u, {eachColumn, xs: x.pixels, ys: y.pixels, paintHeights, cellRows, rowBase, gapX, gapY,
				counts: frameCounts, colors, lookupColor: colors.length > 1 && domainMin !== domainMax ? lookupColor : null});
			ready = true;
		}
		// A paint-only change (e.g. cellGap) can move the outline under a stationary cursor.
		// Do not replay the cursor pipeline for a palette change or an unchanged cell.
		const {left, top, width, height} = box;
		const idx = lookup(u);
		const boxChanged = idx != null && (left !== box.left || top !== box.top || width !== box.width || height !== box.height);
		if (u.cursor.left >= 0 && (idx !== u.cursor.idxs[1] || boxChanged))
			u.setCursor(u.cursor, false, false);
		onHover(u, hit);
	}

	function initLabelAxis(axis, opts) {
		const key = axis.scale;
		if (!axis.show || (key !== 'x' && key !== 'y')) return;
		const state = key === 'x' ? x : y;
		const {splits, values} = axis;
		if (opts?.splits == null) {
			axis.splits = (u, i, min, max, incr, space, forceMin) => {
				const labels = state.labels;
				if (!labels) {
					const ticks = splits(u, i, min, max, incr, space, forceMin);
					if ((state.openMin != null || state.openMax != null) && u.scales[key].distr === 1)
						includeOpenEnds(ticks, min, max, state, incr * (axis._space / space));
					return ticks;
				}
				const step = state.rankAlign === 0 ? Math.max(1, Math.ceil(incr)) : 1, ticks = [];
				for (let v = Math.max(0, Math.ceil(min / step) * step); v <= max && v < labels.length; v += step)
					ticks.push(v);
				return ticks;
			};
		}
		if (opts?.values == null) {
			axis.values = (u, ticks, ...rest) => {
				if (state.labels) return ticks.map(v => state.labels[v] ?? null);
				const text = values(u, ticks, ...rest);
				const {openMin, openMax} = state;
				if (openMin != null || openMax != null) {
					for (let i = 0; i < ticks.length; i++) {
						const v = ticks[i];
						if (v == null) continue;
						if (atEdge(v, openMin)) text[i] = '-Inf';
						else if (atEdge(v, openMax)) text[i] = '+Inf';
					}
				}
				return text;
			};
		}
	}

	return {
		setFrame,
		get asinhThreshold() { return asinhThreshold; },
		cellAt,
		filterLogSplits,
		opts: (u, opts) => {
			opts.data ??= [null, [[], [], []]];
			const scales = opts.scales ??= {};
			const x = scales.x ??= {}, y = scales.y ??= {};
			x.time ??= false;
			x.scan ??= () => xRange;
			y.scan ??= () => yRange;
			Object.assign(opts.series[1], {
				facets: [{ scale: 'x', sorted: 1 }, { scale: 'y' }],
				paths: () => null,
				points: { show: false },
			});
			opts.cursor = {
				x: false,
				y: false,
				...opts.cursor,
				dataIdx: lookup,
				points: { fill: 'transparent', stroke: 'white', width: 1, ...opts.cursor?.points, bbox: () => hit == null ? emptyBox : box },
			};
		},
		hooks: {
			init: (u, opts) => {
				plot = u;
				u.axes.forEach((axis, i) => initLabelAxis(axis, opts.axes?.[i]));
			},
			draw,
			setCursor: u => onHover(u, lookup(u)),
			destroy: () => {
				plot = gridY = frameCounts = null;
				x.labels = y.labels = undefined;
				rowBuffer = cellRows = new Uint32Array(0);
				rowIds.clear();
				x.count = y.count = 0;
				x.values.length = x.pixels.length = y.values.length = y.pixels.length = starts.length = paintHeights.length = 0;
				renderer.destroy?.();
				invalidate();
			},
		},
	};
}

function paintPaths(paths, {ctx}, {eachColumn, ys, paintHeights, cellRows, rowBase, gapX, gapY, counts, colors, lookupColor}) {
	paths.length = colors.length;
	for (let i = 0; i < paths.length; i++) paths[i] = new Path2D();
	ctx.save();
	eachColumn((col, start, end, left, width) => {
		if (gapX > 0) {
			for (let i = start; i < end; i++) {
				const row = cellRows[i] - rowBase;
				const height = paintHeights[row];
				if (height > 0)
					paths[lookupColor ? lookupColor(counts[i]) : 0].rect(left + gapX / 2, ys[row + 1] + gapY / 2, width - gapX, height);
			}
			return;
		}
		// Consecutive same-color rows share X bounds; missing rows break the run.
		let runColor = -1, lastRow = -2, bottom = 0;
		for (let i = start; i < end; i++) {
			const row = cellRows[i] - rowBase;
			if (paintHeights[row] > 0) {
				const color = lookupColor ? lookupColor(counts[i]) : 0;
				if (color != runColor || row != lastRow + 1) {
					if (runColor >= 0) {
						const top = ys[lastRow + 1];
						paths[runColor].rect(left, top, width, bottom - top);
					}
					runColor = color;
					bottom = ys[row];
				}
				lastRow = row;
			}
		}
		if (runColor >= 0) {
			const top = ys[lastRow + 1];
			paths[runColor].rect(left, top, width, bottom - top);
		}
	});
	for (let i = 0; i < paths.length; i++) {
		ctx.fillStyle = colors[i];
		ctx.fill(paths[i]);
		paths[i] = null;
	}
	ctx.restore();
}

// On a linear axis minGap is the axis's minimum tick spacing in data units.
function includeOpenEnds(ticks, min, max, {openMin, openMax}, minGap) {
	if (atEdge(min, openMin) && !atEdge(ticks[0], min)) {
		if (ticks[0] - min < minGap) ticks[0] = min;
		else ticks.unshift(min);
	}
	const last = ticks.at(-1);
	if (atEdge(max, openMax) && !atEdge(last, max)) {
		if (max - last < minGap && !atEdge(last, openMin)) ticks[ticks.length - 1] = max;
		else ticks.push(max);
	}
}

// A native split and a reconstructed geometric edge can differ by rounding.
function atEdge(value, edge) {
	return edge != null && Math.abs(value - edge) <= 64 * Number.EPSILON * Math.abs(edge);
}

function outerEdges(values) {
	return [values[0] ?? null, values.at(-1) ?? null];
}

// Searches [lo, hi) for an insertion index. inclusive skips equal values, so shared edges select the later bucket.
function bisect(values, value, lo, hi, descending = false, inclusive = false) {
	while (lo < hi) {
		const mid = lo + ((hi - lo) >>> 1);
		const edge = values[mid];
		if ((descending ? edge > value : edge < value) || inclusive && edge == value)
			lo = mid + 1;
		else
			hi = mid;
	}
	return lo;
}
