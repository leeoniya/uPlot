import { sample, firstValidIdx, lastValidIdx, round, roundDec, incrRound, retArg0, retNull, min, abs, ceil, floor, clamp, isArr, sinh, EMPTY_ARR } from "../utils.js";

export const BAND_CLIP_FILL   = 1 << 0;
export const BAND_CLIP_STROKE = 1 << 1;
export const BAND_TO_SCALE = 1 << 2;

export function orient(u, seriesIdx, cb) {
	const mode = u.mode;
	const series = u.series[seriesIdx];
	const data = mode == 2 ? u._data[seriesIdx] : u._data;
	const scales = u.scales;
	const bbox   = u.bbox;

	let dx = data[0],
		dy = mode == 2 ? data[1] : data[seriesIdx],
		sx = mode == 2 ? scales[series.facets[0].scale] : scales[u.series[0].scale],
		sy = mode == 2 ? scales[series.facets[1].scale] : scales[series.scale],
		l = bbox.left,
		t = bbox.top,
		w = bbox.width,
		h = bbox.height,
		H = u.valToPosH,
		V = u.valToPosV;

	return (sx.ori == 0
		? cb(
			series,
			dx,
			dy,
			sx,
			sy,
			H,
			V,
			l,
			t,
			w,
			h,
			moveToH,
			lineToH,
			rectH,
			arcH,
			bezierCurveToH,
		)
		: cb(
			series,
			dx,
			dy,
			sx,
			sy,
			V,
			H,
			t,
			l,
			h,
			w,
			moveToV,
			lineToV,
			rectV,
			arcV,
			bezierCurveToV,
		)
	);
}


export function seriesFillTo(self, seriesIdx, dataMin, dataMax, bandFillDir) {
	let mode = self.mode;
	let series = self.series[seriesIdx];
	let scaleKey = mode == 2 ? series.facets[1].scale : series.scale;
	let scale = self.scales[scaleKey];

	return (
		bandFillDir == -1 ? scale.min :
		bandFillDir ==  1 ? scale.max :
		scale.distr ==  3 ? (
			scale.dir == 1 ? scale.min :
			scale.max
		) : 0
	);
}

export function clipGaps(gaps, ori, plotLft, plotTop, plotWid, plotHgt) {
	let clip = null;

	// create clip path (invert gaps and non-gaps)
	if (gaps.length) {
		clip = new Path2D();

		const rect = ori == 0 ? rectH : rectV;

		let prevGapEnd = plotLft;

		for (let i = 0; i < gaps.length; i++) {
			let g = gaps[i];

			if (g[1] > g[0]) {
				let w = g[0] - prevGapEnd;

				w > 0 && rect(clip, prevGapEnd, plotTop, w, plotTop + plotHgt);

				prevGapEnd = g[1];
			}
		}

		let w = plotLft + plotWid - prevGapEnd;

		// hack to ensure we expand the clip enough to avoid cutting off strokes at edges
		let maxStrokeWidth = 10;

		w > 0 && rect(clip, prevGapEnd, plotTop - maxStrokeWidth / 2, w, plotTop + plotHgt + maxStrokeWidth);
	}

	return clip;
}

export function addGap(gaps, fromX, toX) {
	let prevGap = gaps[gaps.length - 1];

	if (prevGap && prevGap[0] == fromX)			// TODO: gaps must be encoded at stroke widths?
		prevGap[1] = toX;
	else
		gaps.push([fromX, toX]);
}

function fillPath({u, si, series, paths, x0, x1, corners}, pixelForY, moveTo, lineTo, clipDir) {
	let fill = paths.stroke;
	// Only the fill may take ownership: strokes and lower band clips need the open contour.
	if (fill != null && series.stroke === retNull && !clipDir)
		paths.stroke = null;
	else
		fill = new Path2D(fill);
	paths.fill = fill;
	let dir = series._bandFill;
	let base = pixelForY(series.fillTo(u, si, series.min, series.max, dir));
	lineTo(fill, x1, base);
	lineTo(fill, x0, base);

	// fill() closes each earlier run B -> A. An opposite A -> B edge
	// cancels that chord, leaving the contour down to the baseline.
	if (corners) {
		for (let j = 0; j < corners.length; j += 4) {
			moveTo(fill, corners[j], corners[j + 1]);
			lineTo(fill, corners[j + 2], corners[j + 3]);
			lineTo(fill, corners[j + 2], base);
			lineTo(fill, corners[j], base);
		}
	}

	if (paths.isolated?.length && (!dir || series._bandClip & BAND_TO_SCALE)) {
		// Keep the original contour for bands that end at another series.
		if (dir) {
			paths.bandFill = fill;
			paths.fill = new Path2D(fill);
		}
		let width = roundDec(series.width * u.pxRatio, 3);
		addIsolated(u, si, paths, pxOffset(width, series.pxAlign), base);
	}
}

// Builders complete ordinary fills. Bands need the final gaps on both edges.
export function addIsolated(u, si, paths, offset, base, band) {
	const sj = band?.series[1];
	const lower = u.series[sj];
	const a = paths.isolated, b = lower ? lower._paths.isolated : EMPTY_ARR;
	if (!a || !b || !(a.length || b.length))
		return;

	return orient(u, si, (s, xs, ys, sx, sy, posX, posY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect) => {
		let left = ceil(xOff), right = floor(xOff + xDim) - 1;
		if (left > right)
			return;
		let dir = band && band.dir * sy.dir * (sx.ori ? 1 : -1);
		let top = yOff - offset;
		let boundY = y => clamp(y, top, top + yDim);
		let fill = band ? null : paths.fill;
		for (let idxs of [a, b]) {
			for (let i of idxs) {
				let x = xs[i], hi = sample(ys, i), lo = band ? sample(u._data[sj], i) : base;
				if (x < sx.min || x > sx.max || hi == null || lo == null)
					continue;
				hi = boundY(s.pxRound(posY(hi, sy, yDim, yOff)));
				lo = boundY(band ? lower.pxRound(posY(lo, u.scales[lower.scale], yDim, yOff)) : base);
				let h = lo - hi;
				if (band ? h * dir > 0 : h) {
					x = clamp(floor(s.pxRound(posX(x, sx, xDim, xOff)) + offset), left, right) - offset;
					// Match the contour's winding so translucent overlaps blend once.
					if (!band && sx.ori == 1)
						rect(fill, x, lo, 1, -h);
					else
						rect(fill ??= new Path2D(), x, hi, 1, h);
					if (!band && paths.clip)
						rect(paths.fillClip ??= new Path2D(paths.clip), x, min(hi, lo), 1, abs(h));
				}
			}
		}
		return fill;
	});
}

function refineGaps({u, si, series, paths, idx0, idx1}, gaps) {
	const refined = paths.gaps = series.gaps(u, si, idx0, idx1, gaps);
	// The input and its pairs are read-only. Equal replacements preserve the same runs.
	if (refined !== gaps && paths.isolated) {
		let same = refined.length == gaps.length;
		for (let i = 0; same && i < gaps.length; i++)
			same = refined[i][0] == gaps[i][0] && refined[i][1] == gaps[i][1];
		if (!same)
			paths.isolated = null;
	}
}

// Accept plot-relative positions and keep the two steps small enough for
// V8's Maglev to inline both in the dense column loop.
export function getVal(pos, scale, dim) {
	if (scale.ori == 1)
		pos = dim - pos;
	if (scale.dir == -1)
		pos = dim - pos;

	return pctToVal(scale, pos / dim);
}

function pctToVal(scale, pct) {
	let _min = scale._min;
	let sv = _min + (scale._max - _min) * pct;
	let distr = scale.distr;

	// Using ** instead of a pow() call lets V8 keep even the linear result unboxed.
	return (
		distr == 3 ? 10 ** sv :
		distr == 4 ? sinh(sv, scale._asinh) :
		distr == 100 ? scale.bwd(sv) :
		sv
	);
}

// Resolve direction once per path and round before the fractional position can be boxed.
export function pixelFor(scale, dim, off, vertical, pxRound) {
	const flip = vertical ? scale.dir != -1 : scale.dir == -1;
	return val => {
		let pct = scale.valToPct(val);
		return pxRound(off + dim * (flip ? 1 - pct : pct));
	};
}

// Builders emit geometry in drawing order; gap callbacks receive ascending data indices.
export function lineBuilder(opts, draw) {
	return (u, si, idx0, idx1) => {
		return orient(u, si, (series, xs, ys, sx, sy, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect, arc, bezierCurveTo) => {
			idx0 = firstValidIdx(ys, idx0, idx1);
			if (idx0 == -1)
				return null;
			idx1 = lastValidIdx(ys, idx0, idx1);

			const pxRound = series.pxRound;
			const align = opts?.alignGaps ?? series.alignGaps ?? 0;
			const xIsH = sx.ori == 0;
			const pixelForX = pixelFor(sx, xDim, xOff, !xIsH, pxRound);
			const pixelForY = pixelFor(sy, yDim, yOff, xIsH, pxRound);
			const dir = sx.dir * (xIsH ? 1 : -1);
			const first = dir == 1 ? idx0 : idx1;
			const last = dir == 1 ? idx1 : idx0;

			// null: incompatible gaps; EMPTY_ARR: eligible, but no isolated samples.
			const isolated = idx0 == idx1 ? [idx0] : align == 0 ? EMPTY_ARR : null;
			const paths = {stroke: null, fill: null, clip: null, band: null, gaps: null, flags: BAND_CLIP_FILL, isolated};

			// A configured callback can start painting on a redraw that reuses the paths.
			const filled = series._bandFill || series.fill !== retNull;
			const line = {u, si, series, paths, filled, xs, ys, idx0, idx1, first, last, dir, align, sx, xDim, xOff};
			const splitAtGaps = draw(line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo);

			if (!series.spanGaps) {
				// A refiner can add gaps even when the stroke encountered no nulls.
				if (paths.gaps == null)
					refineGaps(line, EMPTY_ARR);
				// A linear stroke split into separate runs needs no gap clip.
				if (!splitAtGaps)
					paths.clip = clipGaps(paths.gaps, sx.ori, xOff, yOff, xDim, yDim);
			}

			// Every builder resolves gaps before the fillTo callback.
			const clipDir = series._bandClip & 3;
			if (filled)
				fillPath(line, pixelForY, moveTo, lineTo, clipDir);
			if (clipDir) {
				// Use the data endpoints, not the extended ends of a stepped fill.
				const x0 = pixelForX(xs[first]);
				const y0 = pixelForY(ys[first]);
				const x1 = pixelForX(xs[last]);

				function clipTo(limit) {
					let y = pixelForY(limit);
					let clip = new Path2D(paths.stroke);
					lineTo(clip, x1, y);
					lineTo(clip, x0, y);
					lineTo(clip, x0, y0);
					return clip;
				}

				// Opposing owners need both clips in [negative, positive] order.
				paths.band = clipDir == 3 ? [clipTo(sy.min), clipTo(sy.max)] : clipTo(clipDir == 2 ? sy.max : sy.min);
			}

			return paths;
		});
	};
}

// Start at the first null or its dense column. Only linear strokes use the
// result to decide whether to split into separate runs instead of clipping.
export function resolveGaps(line, pixelForX, start, startOffset, endOffset) {
	const {u, series, paths, xs, ys, first, last, dir, align} = line;
	const gaps = [];
	let joined = false;
	let run = first;
	const stop = last + dir;
	// indexOf has no upper bound. Never search beyond a zoomed window.
	const plain = isArr(ys);
	const toEnd = dir == 1 && stop == ys.length && plain;
	let isolated;

	for (;;) {
		let i = start;
		if (toEnd) {
			i = ys.indexOf(null, start);
			if (i == -1)
				i = stop;
		}
		else {
			while (i != stop && (plain ? ys[i] !== null : !Number.isNaN(ys[i])))
				i += dir;
		}

		// The exclusive stop closes the last run just like a null does.
		const before = i - dir;
		if (before == run && ys[run] != null && paths.isolated)
			(isolated ??= paths.isolated = []).push(run);
		if (i == stop)
			break;

		// Path builders trim leading and trailing missing data; both neighbors exist.
		let fr = i, next;
		while ((next = sample(ys, i + dir)) === null)
			i += dir;

		start = run = i + dir;

		let frPx = pixelForX(xs[align <= 0 ? before : fr]);
		let toPx = pixelForX(xs[align >= 0 ? run : i]);
		if (toPx >= frPx) {
			if (startOffset != null) {
				frPx += startOffset;
				toPx += endOffset;
			}
			gaps.push([frPx, toPx]);
		}

		// A linear stroke needs clipping to preserve interpolation next to a join.
		if (next === undefined || ys[before] === undefined)
			joined = true;
	}

	refineGaps(line, gaps);
	return u.mode == 1 && paths.isolated != null && !series._bandFill && !series._bandClip && !joined;
}

export function pxOffset(width, pxAlign) {
	let offset = (width % 2) / 2;
	return pxAlign == 1 && offset > 0 ? offset : 0;
}

export function pxRoundGen(pxAlign) {
	return pxAlign == 0 ? retArg0 : pxAlign == 1 ? round : v => incrRound(v, pxAlign);
}

/*
// inefficient linear interpolation that does bi-directinal scans on each call
export function costlyLerp(i, idx0, idx1, _dirX, dataY) {
	let prevNonNull = nonNullIdx(dataY, _dirX == 1 ? idx0 : idx1, i, -_dirX);
	let nextNonNull = nonNullIdx(dataY, i, _dirX == 1 ? idx1 : idx0,  _dirX);

	let prevVal = dataY[prevNonNull];
	let nextVal = dataY[nextNonNull];

	return prevVal + (i - prevNonNull) / (nextNonNull - prevNonNull) * (nextVal - prevVal);
}
*/

function rect(ori) {
	return (p, x, y, w, h, endRad = 0, baseRad = 0) => {
		if (endRad == 0 && baseRad == 0) {
			if (ori == 0)
				p.rect(x, y, w, h);
			else
				p.rect(y, x, h, w);
		}
		else {
			let limit = min(w, h) / 2;
			endRad  = min(endRad, limit);
			baseRad = min(baseRad, limit);

			if (ori == 0)
				p.roundRect(x, y, w, h, [endRad, endRad, baseRad, baseRad]);
			else
				// Negative height preserves the winding of the transposed path.
				p.roundRect(y, x + w, h, -w, [endRad, baseRad, baseRad, endRad]);
		}
	};
}

// orientation-inverting canvas functions
export const moveToH = (p, x, y) => { p.moveTo(x, y); }
export const moveToV = (p, y, x) => { p.moveTo(x, y); }
export const lineToH = (p, x, y) => { p.lineTo(x, y); }
export const lineToV = (p, y, x) => { p.lineTo(x, y); }
export const rectH = rect(0);
export const rectV = rect(1);
export const arcH = (p, x, y, r, startAngle, endAngle) => { p.arc(x, y, r, startAngle, endAngle); }
export const arcV = (p, y, x, r, startAngle, endAngle) => { p.arc(x, y, r, startAngle, endAngle); }
export const bezierCurveToH = (p, bp1x, bp1y, bp2x, bp2y, p2x, p2y) => { p.bezierCurveTo(bp1x, bp1y, bp2x, bp2y, p2x, p2y); };
export const bezierCurveToV = (p, bp1y, bp1x, bp2y, bp2x, p2y, p2x) => { p.bezierCurveTo(bp1x, bp1y, bp2x, bp2y, p2x, p2y); };