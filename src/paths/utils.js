import { nonNullIdxs, round, incrRound, retArg0, retNull, min, EMPTY_ARR } from "../utils.js";


export const BAND_CLIP_FILL   = 1 << 0;
export const BAND_CLIP_STROKE = 1 << 1;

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
	if (gaps.length > 0) {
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

export function needsFill(series) {
	// A configured callback can start painting on a redraw that reuses the paths.
	return series._bandFill || series.fill != null && series.fill !== retNull;
}

export function fillPath(line, pixelForY, lineTo, x0, x1) {
	const {u, si, series, paths} = line;
	let fill = paths.stroke;
	// Only the fill may take ownership: strokes and lower band clips need the open contour.
	if (fill != null && series.stroke === retNull && !series._bandClip)
		paths.stroke = null;
	else
		fill = new Path2D(fill);
	paths.fill = fill;
	let base = paths._base = pixelForY(series.fillTo(u, si, series.min, series.max, series._bandFill ?? 0));
	lineTo(fill, x1, base);
	lineTo(fill, x0, base);
	return fill;
}

export function refineGaps({u, si, series, paths, idx0, idx1, gaps = []}) {
	const refined = paths.gaps = series.gaps(u, si, idx0, idx1, gaps);
	// The input and its pairs are read-only. Equal replacements preserve the same runs.
	if (refined !== gaps && paths._isolated) {
		let same = refined.length == gaps.length;
		for (let i = 0; same && i < gaps.length; i++)
			same = refined[i][0] == gaps[i][0] && refined[i][1] == gaps[i][1];
		if (!same)
			paths._isolated = null;
	}
}

// Builders emit geometry in drawing order; gap callbacks receive ascending data indices.
export function lineBuilder(opts, draw) {
	return (u, si, idx0, idx1) => {
		return orient(u, si, (series, xs, ys, sx, sy, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect, arc, bezierCurveTo) => {
			[idx0, idx1] = nonNullIdxs(ys, idx0, idx1);
			if (idx0 == -1)
				return null;

			const pxRound = series.pxRound;
			const align = opts?.alignGaps ?? series.alignGaps ?? 0;
			const pixelForX = val => pxRound(valToPosX(val, sx, xDim, xOff));
			const pixelForY = val => pxRound(valToPosY(val, sy, yDim, yOff));
			const dir = sx.dir * (sx.ori == 0 ? 1 : -1);
			const first = dir == 1 ? idx0 : idx1;
			const last = dir == 1 ? idx1 : idx0;

			// null: incompatible gaps; EMPTY_ARR: eligible, but no isolated samples.
			const _isolated = align == 0 ? idx0 == idx1 ? [idx0] : EMPTY_ARR : null;
			const paths = {stroke: null, fill: null, clip: null, band: null, gaps: null, flags: BAND_CLIP_FILL, _isolated};

			const line = {u, si, series, paths, xs, ys, idx0, idx1, first, last, dir, align, sx, xDim, xOff};
			const splitAtGaps = draw(line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo);

			if (!series.spanGaps) {
				if (paths.gaps == null)
					refineGaps(line);
				// A linear stroke split into separate runs needs no gap clip.
				if (!splitAtGaps)
					paths.clip = clipGaps(paths.gaps, sx.ori, xOff, yOff, xDim, yDim);
			}

			const clipDir = series._bandClip;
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

export function findGaps(line, pixelForX, cuts, start) {
	const {paths, xs, ys, first, last, dir, align} = line;
	const gaps = line.gaps = [];
	let run = first;
	const stop = last + dir;
	let isolated;

	for (let i = start ?? run; ; i = run) {
		while (i != stop && ys[i] !== null)
			i += dir;

		// The exclusive stop closes the last run just like a null does.
		const before = i - dir;
		if (before == run && ys[run] != null && paths._isolated)
			(isolated ??= paths._isolated = []).push(run);
		if (i == stop)
			break;

		// Path builders trim leading and trailing missing data; both neighbors exist.
		let fr = i;
		while (ys[i + dir] === null)
			i += dir;

		run = i + dir;

		const frPx = pixelForX(xs[align <= 0 ? before : fr]);
		const toPx = pixelForX(xs[align >= 0 ? run : i]);
		if (toPx >= frPx)
			gaps.push([frPx, toPx]);

		if (cuts != null) {
			// A join can leave interpolation between a numeric sample and an undefined
			// neighbor of the null. Keep clipping in that case rather than erasing it.
			if (ys[before] === undefined || ys[run] === undefined) {
				cuts.length = 0;
				cuts = null;
			}
			else
				cuts.push(fr, run);
		}
	}

	return gaps;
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