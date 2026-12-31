import { orient, rectH, pxOffset } from './utils.js';
import { clamp, roundDec, PI, EMPTY_OBJ, EMPTY_ARR } from '../utils.js';
import { cacheDisp, cacheColors, colorAt, colorPaths, dispReader } from './disp.js';

function circle(path, x, y, rad) {
	path.moveTo(x + rad, y);
	path.arc(x, y, rad, 0, PI * 2);
}

function square(path, x, y, rad) {
	path.rect(x - rad, y - rad, rad * 2, rad * 2);
}

export function points(opts) {
	opts = opts || EMPTY_OBJ;
	const disp = opts.disp;
	const batch = opts.batch ?? (disp == null);
	const singlePath = batch && disp == null;
	const each = opts.each;

	const build = (u, seriesIdx, idx0, idx1, filtIdxs) => {
		let { pxRatio } = u;

		return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim) => {
			let { pxRound, points } = series;
			const horizontal = scaleX.ori == 0;
			const drawShape = points.shape == 2 ? square : circle;
			const width = roundDec(points.width * pxRatio, 3);
			const sizeFacet = disp?.size;
			const sizes = sizeFacet == null ? null : cacheDisp(u, seriesIdx, sizeFacet);
			const fills = batch ? null : cacheColors(u, seriesIdx, disp?.fill);
			const strokes = batch || width <= 0 ? null : cacheColors(u, seriesIdx, disp?.stroke);
			const sizeValue = dispReader(sizeFacet?.kind);
			const sizeScale = sizeFacet?.scale == null ? null : u.scales[sizeFacet.scale];
			const sizeRange = sizeScale == null ? null : sizeFacet.range;
			if (sizeScale != null && (sizeScale.min == null || sizeScale.max == null))
				return null;
			const sizeSpan = sizeRange == null ? 0 : sizeRange[1] - sizeRange[0];
			const cullPad = sizeRange == null ? 0 : sizeRange[1] * pxRatio / 2;
			const defaultRad = (points.size - points.width) / 2 * pxRatio;
			const clipPad = sizes != null ? 0 : disp == null ? roundDec(defaultRad * 2, 3) : points.size * pxRatio / 2;

			let fill = singlePath ? new Path2D() : null;
			let clip = new Path2D();
			let { left: lft, top, width: wid, height: hgt } = u.bbox;

			rectH(clip, lft - clipPad, top - clipPad, wid + clipPad * 2, hgt + clipPad * 2);

			const ctx = u.ctx;
			const offset = pxOffset(width, points.pxAlign);
			const xMin = xOff - cullPad - offset;
			const xMax = xOff + xDim + cullPad - offset;
			const yMin = yOff - cullPad - offset;
			const yMax = yOff + yDim + cullPad - offset;
			const strokeStyle = points._stroke;
			const fillStyle = points._fill ?? (width > 0 ? '#fff' : strokeStyle);

			const colors = !singlePath && batch ? colorPaths(u, seriesIdx, disp, fillStyle, strokeStyle, width > 0) : null;

			if (!singlePath) {
				ctx.save();
				// Bubble clipping stays at the plot boundary, independent of stroke alignment.
				if (sizes != null)
					ctx.clip(clip);
				ctx.translate(offset, offset);
				if (sizes == null)
					ctx.clip(clip);
				if (width > 0)
					ctx.lineWidth = width;
				ctx.lineCap = points.cap ?? 'butt';
				ctx.lineJoin = 'round';
				ctx.setLineDash(points.dash ?? EMPTY_ARR);
			}

			const drawPoint = pi => {
				const xVal = dataX[pi];
				const yVal = dataY[pi];
				if (xVal == null || yVal == null || sizeRange == null && (
					xVal < scaleX.min || xVal > scaleX.max ||
					yVal < scaleY.min || yVal > scaleY.max))
					return;

				let x = pxRound(valToPosX(xVal, scaleX, xDim, xOff));
				let y = pxRound(valToPosY(yVal, scaleY, yDim, yOff));

				// Compare mapped centers to avoid extrapolating nonlinear inverse transforms.
				if (sizeRange != null && (x < xMin || x > xMax || y < yMin || y > yMax))
					return;

				// Unary + lets V8 keep the local radius unboxed across both branches.
				let rad = +defaultRad;
				if (sizes != null) {
					let size = sizeValue(sizes, pi);
					if (sizeScale != null) {
						const pct = clamp(sizeScale.valToPct(size), 0, 1);
						size = sizeRange[0] + pct * sizeSpan;
					}
					if (size <= points.width)
						return;
					rad = (size - points.width) / 2 * pxRatio;
				}

				const cx = horizontal ? x : y;
				const cy = horizontal ? y : x;

				let path = fill, colorFill, colorStroke;
				if (colors != null) {
					path = colors.group(pi).path;
					if (path == null)
						return;
				}
				else if (!batch) {
					colorFill = colorAt(fills, pi, fillStyle);
					colorStroke = colorAt(strokes, pi, strokeStyle);
					if (colorFill == null && (width <= 0 || colorStroke == null))
						return;

					ctx.beginPath();
					path = ctx;
				}

				// Reuse the original fixed radius when drawShape isn't inlined.
				if (sizes == null)
					drawShape(path, cx, cy, defaultRad);
				else
					drawShape(path, cx, cy, rad);

				if (!batch) {
					if (colorFill != null) {
						ctx.fillStyle = colorFill;
						ctx.fill();
					}
					if (width > 0 && colorStroke != null) {
						ctx.strokeStyle = colorStroke;
						ctx.stroke();
					}
				}

				if (each != null) {
					const outer = rad + width / 2;
					each(u, seriesIdx, pi, cx + offset - outer, cy + offset - outer, outer * 2, outer * 2);
				}
			};

			if (filtIdxs)
				filtIdxs.forEach(drawPoint);
			else {
				for (let pi = idx0; pi <= idx1; pi++)
					drawPoint(pi);
			}

			if (!singlePath) {
				if (colors != null) {
					colors.groups.forEach(group => {
						if (group?.fill != null) {
							ctx.fillStyle = group.fill;
							ctx.fill(group.path);
						}
					});
					colors.groups.forEach(group => {
						if (group?.stroke != null) {
							ctx.strokeStyle = group.stroke;
							ctx.stroke(group.path);
						}
					});
				}
				ctx.restore();
				return null;
			}

			return {
				stroke: width > 0 ? fill : null,
				fill,
				clip,
				_idxs: filtIdxs,
			};
		});
	};

	if (!singlePath || each != null)
		return build;

	// Keep cache hits outside build() so they need no closure for orient().
	return (u, seriesIdx, idx0, idx1, filtIdxs) => {
		let p = u.series[seriesIdx].points;

		// A temporary selection must not evict the full path.
		if (filtIdxs && p._paths && !p._paths._idxs)
			return build(u, seriesIdx, idx0, idx1, filtIdxs);

		if (p._paths == null || p._lo != idx0 || p._hi != idx1 || p._paths._idxs !== filtIdxs) {
			p._paths = build(u, seriesIdx, idx0, idx1, filtIdxs);
			p._lo = idx0;
			p._hi = idx1;
		}

		return p._paths;
	};
}
