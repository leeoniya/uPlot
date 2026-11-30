import { prepareHeatmapColorScale } from './heatmapColorLut.js';
import { compileHeatmapFields, heatmapRunEnd, maxHeatmapCells, onLogGrid } from './heatmapFrame.js';

const optionValue = (option, u) => typeof option == 'function' ? option(u) : option;

// Mode 2. The producer supplies ascending X runs, strictly ascending rows in each run,
// aligned buckets, and finite positive counts. Omit empty buckets.
// Named frames use uniform linear geometry unless grid.y.edges supplies ascending finite edges.
// With explicit edges, each yMin/yMax pair must name adjacent edges.
// Without fields, data is [null, [xMax, yMin, yMax, count]]. The following grid options are legacy:
// grid uses distr: 1 (linear), 3 (log), or 4 (asinh, with a fixed numeric threshold).
// Explicit grid.y {distr: 3, factor: >1} instead uses signed exponential rows:
// Regular edges are factor ** integer, mirrored below zero. One shared bucket may straddle zero.
// zeroHeight is its minimum projected height in CSS pixels (number or (u) => number, default 0).
// Expand around zero on linear/asinh scales, or inward from a zero endpoint. Log markers use the lower display edge.
// Grid transforms default to linear X and log Y, independently of the displayed uPlot scales.
// xSize is the bucket width in transformed X units. Implicit Y width comes from the first cell.
// cellGap is a CSS-pixel number or (u) => number, read once per draw; it defaults to 0.
// Omit gaps globally if they remove over 10% of the area formed by the smallest visible grid width/height.
// Measure intersecting buckets before clipping; a sliver at the viewport edge must not set the minimum.
// Drawing and hover share grid edges. Without gaps, each axis snaps to device pixels unless it has subpixel buckets.
// Inset half the effective gap from each clipped cell edge, except the bottom of a leading zero row.
// Gaps affect drawing, not hit testing. Cells too small for the gap stay hoverable with full-cell outlines.
// An effective positive gap disables adjacent-row merging. Fractional gaps are not rounded to device pixels.
// colors is an ordered array of CSS colors. colorScale selects linear (default), sqrt, cbrt, or log.
// Both options accept values or (u) => value. Return a new colors array when its contents change.
// colorDomain: [min, max]. Each null endpoint uses the counts from the last setData.
// onColorScale({min, max, scale, stops}) reports [fraction, color] stops on a linear count axis.
// onHover receives the original source index or null. cellAt(i) returns data-space drawing bounds
// and count for that index, or null. On a category axis, the midpoint is the label index.
// onPrepare receives (u, minY, maxY, asinhThreshold, zeroMin, zeroMax). Empty data has null extrema.
// zeroMin and zeroMax are the source bounds of the straddling bucket, or undefined if absent.
// asinhThreshold is the smallest nonzero absolute edge of a regular Y bucket, with fallback 1.
export function heatmapPlugin({ fields, xSize, grid, cellGap: gapOption = 0, zeroHeight = 0, colors: colorOption = ['steelblue'], colorScale = 'linear', colorDomain = [null, null], onColorScale, onHover = () => {}, onPrepare }) {
	const resolve = fields === undefined ? null : compileHeatmapFields(fields);
	const fieldCount = fields?.length;
	let plot, geometry, cells, axesChanged = false;
	const categories = {};

	function setCategories(key, labels) {
		const prev = categories[key];
		if (prev?.length === labels?.length && !labels?.some((v, i) => v !== prev[i])) return;
		// Keep a snapshot: a producer can edit a label array in place between frames.
		categories[key] = labels?.slice();
		axesChanged = true;
	}

	function setFrame(frame) {
		// Resolve metadata before any setData hook or scale scanner sees the new raw columns.
		geometry = resolve(frame);
		const logGrid = frame.grid?.y?.logGrid;
		setLogGrid(logGrid?.origin, logGrid?.step);
		setCategories('x', frame.grid?.x?.categories);
		setCategories('y', frame.grid?.y?.categories);
		plot.setData(frame.data);
	}

	const dynamicColors = typeof colorOption == 'function' || typeof colorScale == 'function';
	const [lower, upper] = colorDomain;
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

	function prepareColors(u) {
		let min = upper ?? Infinity, max = lower ?? -Infinity;
		if (lower == null || upper == null) {
			const counts = cells[3];
			for (let i = 0; i < counts.length; i++) {
				const count = counts[i];
				if (count < min) min = count;
				if (count > max) max = count;
			}
			if (!counts.length) min = max = lower ?? upper ?? 0;
		}
		updateColors(u, lower ?? min, upper ?? max);
	}

	let cellGap;

	function axis(options, distr) {
		distr = options?.distr ?? distr;
		const threshold = options?.asinh ?? 1;
		return {
			fwd: distr == 3 ? Math.log : distr == 4 ? v => Math.asinh(v / threshold) : v => v,
			bwd: distr == 3 ? Math.exp : distr == 4 ? v => Math.sinh(v) * threshold : v => v,
			origin: 0, step: 0, invStep: 0, count: 0,
			values: [], pixels: [],
		};
	}

	grid ??= {};
	const x = axis(grid.x, 1);
	const y = axis(grid.y, resolve ? 1 : 3);
	const signed = grid.y?.distr == 3 && grid.y.factor != null;
	const factor = grid.y?.factor;
	const logFactor = signed ? Math.log(factor) : 0;
	let logOrigin = signed ? 0 : undefined, logStep = signed ? logFactor : undefined, filterUsed = false;

	function setLogGrid(origin, step) {
		if (filterUsed && (origin !== logOrigin || step !== logStep)) axesChanged = true;
		logOrigin = origin;
		logStep = step;
	}

	// Only the regular buckets have numeric log ticks. A lone zero uses its upper edge as the limit.
	const firstLogTick = () => zeroRow === 0 ? y.values[1] : 0;

	function filterLogSplits(u, splits, axisIdx, space, incr) {
		filterUsed = true;
		const base = u.scales[u.axes[axisIdx].scale].log;
		const min = firstLogTick();
		if (splits[0] < min) splits = splits.map(v => v < min ? null : v);
		// Even whole powers can subdivide a bucket (e.g. a factor-four grid on log₂).
		if (logStep != null && incr * Math.log(base) < logStep * (1 - 1e-7))
			return splits.map(v => onLogGrid(v, logOrigin, logStep) ? v : null);
		if (Number.isInteger(incr)) return splits;
		const log = base === 2 ? Math.log2 : Math.log10;
		return splits.map(v => {
			const exp = log(v);
			const whole = Math.abs(exp - Math.round(exp)) <= incr * 1e-7;
			return whole || (logStep != null && onLogGrid(v, logOrigin, logStep)) ? v : null;
		});
	}

	let exponent = 0, positiveStart = 1, zeroRow = -1;
	if (signed) {
		// When a zero bucket is present, coordinates 1 and 2 are its edges; positive rows start at 3.
		// Subtract exponents rather than dividing values, which can overflow at tiny edges.
		y.fwd = v => {
			const row = Math.max(0, Math.log(Math.abs(v)) / logFactor - exponent);
			return v < 0 ? -row : row + positiveStart;
		};
		y.bwd = row => row <= 0 ? -(factor ** (exponent - row)) : factor ** (exponent + row - positiveStart);
	}
	// Each axis caches one value and one projected position per grid edge, including missing buckets.
	// Preparation infers the progression. Drawing projects each edge only once.
	// Heights are shared across columns, so the cell loop needs no boundary arithmetic.
	const heights = [];

	// starts[col] and starts[col + 1] delimit a source run. Missing columns have equal offsets.
	const starts = [];
	// Map distinct lower edges to row IDs for paint and hover.
	const rowIds = new Map();
	// Each source cell retains only its inferred Y bucket ID. Missing Y buckets prevent offset-only lookup.
	let cellRows = new Uint32Array(0);

	// Paths group source cells by color. Each draw replaces the paths but reuses the array.
	const paths = [];

	let ready = false;
	let hit = null;
	let queryX = NaN, queryY = NaN;
	let cssToCanX = 1, cssToCanY = 1, cssLeft = 0, cssTop = 0;
	// Cursor boxes use CSS pixels. The empty box hides the cursor point after a miss.
	const emptyBox = { left: -10, top: -10, width: 0, height: 0 };
	const box = { left: 0, top: 0, width: 0, height: 0 };

	function invalidate() {
		ready = false;
		hit = null;
		queryX = queryY = NaN;
	}

	function clearGrid() {
		x.count = y.count = 0;
		x.values.length = x.pixels.length = y.values.length = y.pixels.length = starts.length = heights.length = 0;
	}

	function prepare(u) {
		invalidate();
		// Constructor data has no grid metadata. Later named updates resolve geometry in setFrame.
		if (resolve && !geometry) geometry = resolve({data: u.data});
		cells = geometry?.cells ?? u.data[1];
		const [xs, yMin, yMax] = cells;
		const n = xs.length;
		rowIds.clear();
		zeroRow = -1;

		if (n == 0) {
			if (!resolve && !signed) setLogGrid();
			clearGrid();
			prepareColors(u);
			onPrepare?.(u, null, null, 1);
			return;
		}

		x.step = geometry?.xSize ?? xSize;
		x.invStep = 1 / x.step;
		x.origin = x.fwd(xs[0]) - x.step;
		x.count = Math.round((x.fwd(xs[n - 1]) - x.origin) * x.invStep);
		// Supplied extents bound the scale, not these arrays derived from occupied cells.
		x.values.length = starts.length = x.count + 1;
		x.values[0] = x.bwd(x.origin);

		// Ascending Y within each run makes its endpoints sufficient for the full grid extent.
		let minY = Infinity, maxY = -Infinity;
		let minAbsEdge = Infinity, zeroMin, zeroMax;
		let nextCol = 0;
		for (let start = 0; start < n;) {
			const xMax = xs[start];
			const col = Math.round((x.fwd(xMax) - x.origin) * x.invStep) - 1;
			// Use the supplied right edge for each occupied column; infer only missing edges.
			for (let edge = nextCol + 1; edge <= col; edge++)
				x.values[edge] = x.bwd(x.origin + edge * x.step);
			x.values[col + 1] = xMax;
			starts.fill(start, nextCol, col + 1);
			nextCol = col + 1;

			const end = heatmapRunEnd(xs, start);
			minY = Math.min(minY, yMin[start]);
			maxY = Math.max(maxY, yMax[end - 1]);
			if (signed) {
				const split = bisect(yMin, 0, start, end);
				if (split > start) {
					let edge = yMax[split - 1];
					if (edge > 0) {
						zeroMin = yMin[split - 1];
						zeroMax = edge;
						edge = split - 1 > start ? yMax[split - 2] : -Infinity;
					}
					minAbsEdge = Math.min(minAbsEdge, -edge);
				}
				if (split < end)
					minAbsEdge = Math.min(minAbsEdge, yMin[split]);
			}
			start = end;
		}
		starts[x.count] = n;

		const yEdges = geometry?.yEdges;
		if (yEdges)
			y.count = yEdges.length - 1;
		else if (signed) {
			positiveStart = zeroMin == null ? 1 : 3;
			exponent = minAbsEdge == Infinity ? 0 : Math.round(Math.log(minAbsEdge) / logFactor);
			y.origin = minY === zeroMin ? 1 : Math.round(y.fwd(minY));
			y.step = y.invStep = 1;
			y.count = (maxY === zeroMax ? 2 : Math.round(y.fwd(maxY))) - y.origin;
		}
		else {
			y.origin = y.fwd(minY);
			y.step = geometry?.ySize ?? (y.fwd(yMax[0]) - y.fwd(yMin[0]));
			y.invStep = 1 / y.step;

			y.count = Math.round((y.fwd(maxY) - y.origin) * y.invStep);
		}

		y.values.length = y.count + 1;
		for (let row = 0; row <= y.count; row++)
			y.values[row] = yEdges ? yEdges[row] : y.bwd(y.origin + row * y.step);
		if (zeroMin != null) {
			zeroRow = 1 - y.origin;
			rowIds.set(zeroMin, zeroRow);
			y.values[zeroRow] = zeroMin;
			y.values[zeroRow + 1] = zeroMax;
		}
		if (cellRows.length < n) {
			const capacity = Math.max(n, cellRows.length * 2);
			cellRows = new Uint32Array(resolve ? Math.min(capacity, maxHeatmapCells) : capacity);
		}

		for (let i = 0; i < n; i++) {
			const bottom = yMin[i];
			let row = rowIds.get(bottom);
			if (row == null) {
				row = yEdges ? bisect(yEdges, bottom, 0, y.count) : Math.round((y.fwd(bottom) - y.origin) * y.invStep);
				rowIds.set(bottom, row);
				// Preserve exact source edges and collect the display threshold once per distinct row.
				const top = yMax[i];
				y.values[row] = bottom;
				y.values[row + 1] = top;
				if (!signed) {
					const absBottom = Math.abs(bottom), absTop = Math.abs(top);
					if (absBottom > 0)
						minAbsEdge = Math.min(minAbsEdge, absBottom);
					if (absTop > 0)
						minAbsEdge = Math.min(minAbsEdge, absTop);
				}
			}
			cellRows[i] = row;
		}

		if (!resolve && y.fwd === Math.log) {
			// A single interval supplies a drawing width, but not evidence of a progression.
			if (rowIds.size > 1) setLogGrid(y.origin, y.step);
			else setLogGrid();
		}
		if (u.scales.y.distr === 3 && (zeroRow === 0 || (y.count === 1 && minY < 0 && maxY > 0))) {
			zeroRow = 0;
			[zeroMin, zeroMax] = y.values;
			// Reserve one display interval. cellAt still reads the original source bounds.
			y.values[1] = y.values[2] ?? zeroMax;
			y.values[0] = y.values[1] / (factor ?? u.scales.y.log);
		}

		prepareColors(u);
		onPrepare?.(u, minY, maxY, minAbsEdge == Infinity ? 1 : minAbsEdge, zeroMin, zeroMax);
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

	function expandZero(u, row) {
		const p = y.pixels, top = p[row + 1], bottom = p[row];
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
			expandedZero = expandZero(u, zeroRow);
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
		const i = bisect(cellRows, row, starts[col], end);
		return i < end && cellRows[i] == row ? i : -1;
	}

	function cellAt(i) {
		if (!Number.isInteger(i) || i < 0 || i >= (starts[x.count] ?? 0)) return null;
		// Empty columns repeat the next run's start; the last equal offset owns the cell.
		const col = bisect(starts, i, 0, x.count, false, true) - 1;
		return {
			xMin: x.values[col], xMax: x.values[col + 1],
			yMin: cells[1][i], yMax: cells[2][i], count: cells[3][i],
		};
	}

	// Keep the lower edge of a leading zero bucket flush for both the fill and the hover outline.
	function verticalGap(row, gap) {
		return row === 0 && zeroRow === 0 ? gap / 2 : gap;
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
			const firstRow = bucketAt(y, py, true);
			let col = bucketAt(x, px, true);
			for (let c = 0; c < 2 && col >= 0; c++) {
				const x0 = x.pixels[col], x1 = x.pixels[col + 1];
				if (x1 > x0 && px <= x1 && starts[col] < starts[col + 1]) {
					let row = firstRow;
					for (let r = 0; r < 2 && row >= 0; r++) {
						const y0 = y.pixels[row + 1], y1 = y.pixels[row];
						if (heights[row] > 0 && py >= y0) {
							const i = sourceAt(col, row);
							if (i >= 0) {
								hit = i;
								box.left = x0 / cssToCanX - cssLeft;
								box.top = y0 / cssToCanY - cssTop;
								box.width = (x1 - x0) / cssToCanX;
								box.height = (y1 - y0) / cssToCanY;
								if (cellGap > 0 && x1 - x0 > cellGap * cssToCanX && y1 - y0 > verticalGap(row, cellGap) * cssToCanY) {
									box.left += cellGap / 2;
									box.top += cellGap / 2;
									box.width -= cellGap;
									box.height -= verticalGap(row, cellGap);
								}
								return hit;
							}
						}
						if (y1 != py)
							break;
						row = bucketAt(y, py, false);
					}
				}
				if (x0 != px)
					break;
				// Later source IDs win shared edges. The earlier column can match if the later cell is absent.
				col = bucketAt(x, px, false);
			}
		}
		return hit;
	}

	function draw(u) {
		if (dynamicColors) updateColors(u, domainMin, domainMax);
		const { ctx } = u;
		const gap = optionValue(gapOption, u);
		// Match the rounded canvas dimensions and the overlay's CSS origin, not nominal DPR.
		cssToCanX = Math.round(u.width * u.pxRatio) / u.width;
		cssToCanY = Math.round(u.height * u.pxRatio) / u.height;
		cssLeft = parseFloat(u.over.style.left);
		cssTop = parseFloat(u.over.style.top);
		invalidate();
		if (x.count > 0 && u.series[1].show) {
			cellGap = projectGrid(u, gap);
			heights.length = y.count;
			for (let row = 0; row < y.count; row++)
				heights[row] = y.pixels[row] - y.pixels[row + 1];
			paths.length = colors.length;
			for (let i = 0; i < paths.length; i++)
				paths[i] = new Path2D();

			const counts = cells[3];
			const gapX = cellGap * cssToCanX, gapY = cellGap * cssToCanY;
			ctx.save();
			for (let col = 0; col < x.count; col++) {
				const left = x.pixels[col];
				const width = x.pixels[col + 1] - left;
				if (!(width > gapX))
					continue;
				if (cellGap > 0) {
					for (let i = starts[col], end = starts[col + 1]; i < end; i++) {
						const row = cellRows[i];
						const height = heights[row] - verticalGap(row, gapY);
						if (height > 0)
							paths[lookupColor(counts[i])].rect(left + gapX / 2, y.pixels[row + 1] + gapY / 2, width - gapX, height);
					}
					continue;
				}
				// Consecutive same-color rows share X bounds; missing rows break the run.
				let runColor = -1, lastRow = -2, top = 0, bottom = 0;
				for (let i = starts[col], end = starts[col + 1]; i < end; i++) {
					const row = cellRows[i];
					if (heights[row] > 0) {
						const color = lookupColor(counts[i]);
						if (color != runColor || row != lastRow + 1) {
							if (runColor >= 0)
								paths[runColor].rect(left, top, width, bottom - top);
							runColor = color;
							bottom = y.pixels[row];
						}
						top = y.pixels[row + 1];
						lastRow = row;
					}
				}
				if (runColor >= 0)
					paths[runColor].rect(left, top, width, bottom - top);
			}
			for (let i = 0; i < paths.length; i++) {
				ctx.fillStyle = colors[i];
				ctx.fill(paths[i]);
			}
			ctx.restore();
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

	function initCategoryAxis(axis, opts) {
		const key = axis.scale;
		if (!axis.show || (key !== 'x' && key !== 'y')) return;
		const {splits, values} = axis;
		if (opts?.splits == null) {
			axis.splits = (u, i, min, max, incr, ...rest) => {
				const labels = categories[key];
				if (!labels) return splits(u, i, min, max, incr, ...rest);
				const step = Math.max(1, Math.ceil(incr)), ticks = [];
				for (let v = Math.max(0, Math.ceil(min / step) * step); v <= max && v < labels.length; v += step)
					ticks.push(v);
				return ticks;
			};
		}
		if (opts?.values == null) {
			axis.values = (u, ticks, ...rest) => {
				const labels = categories[key];
				return labels ? ticks.map(v => labels[v] ?? null) : values(u, ticks, ...rest);
			};
		}
	}

	return {
		...(resolve && {setFrame}),
		cellAt,
		filterLogSplits,
		opts: (u, opts) => {
			if (resolve) {
				opts.data ??= [null, Array.from({length: fieldCount}, () => [])];
				const scales = opts.scales ??= {};
				const x = scales.x ??= {}, y = scales.y ??= {};
				x.time ??= false;
				x.scan ??= () => geometry?.xRange ?? [null, null];
				y.scan ??= () => geometry?.yRange ?? [null, null];
			}
			Object.assign(opts.series[1], {
				facets: [{ scale: 'x', sorted: 1 }, { scale: 'y' }, { scale: 'y' }],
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
				if (resolve) {
					plot = u;
					u.axes.forEach((axis, i) => initCategoryAxis(axis, opts.axes?.[i]));
				}
			},
			setData: u => {
				const min = firstLogTick();
				prepare(u);
				// Label-only changes need layout even if setData preserves both numeric ranges.
				if (axesChanged || filterUsed && firstLogTick() !== min) {
					axesChanged = false;
					u.redraw(false, true);
				}
			},
			draw,
			setCursor: u => onHover(u, lookup(u)),
			destroy: () => {
				plot = geometry = cells = null;
				categories.x = categories.y = undefined;
				cellRows = new Uint32Array(0);
				rowIds.clear();
				clearGrid();
				paths.length = 0;
				invalidate();
			},
		},
	};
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
