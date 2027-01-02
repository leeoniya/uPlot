import { isArr, EMPTY_OBJ } from '../utils.js';
import { lineBuilder, resolveGaps } from './utils.js';

export function stepped(opts = EMPTY_OBJ) {
	const align = opts.align ?? 1;
	// whether to draw ascenders/descenders at null/gap boundaries
	const ascDesc = opts.ascDesc ?? false;
	const extend = opts.extend ?? false;

	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
		const { u, series, paths, xs, ys, first, last, dir, xDim, xOff } = line;
		// The path is drawn in ascending pixel order, which can run against the data.
		const after = align == dir;

		const { pxRatio } = u;
		const stroke = paths.stroke = new Path2D();
		const plain = isArr(ys);
		let gapStart;

		let prevYPos  = pixelForY(ys[first]);
		let prevXPos = pixelForX(xs[first]);
		line.x0 = prevXPos;

		if (extend && !after) {
			line.x0 = xOff;
			lineTo(stroke, line.x0, prevYPos);
		}

		lineTo(stroke, prevXPos, prevYPos);

		for (let i = first, stop = last + dir; i != stop; i += dir) {
			let yVal1 = ys[i];

			if (plain ? yVal1 == null : yVal1 !== yVal1) {
				if (yVal1 !== undefined)
					gapStart ??= i;

				continue;
			}

			let x1 = pixelForX(xs[i]);
			let y1 = pixelForY(yVal1);

			if (after)
				lineTo(stroke, x1, prevYPos);
			else
				lineTo(stroke, prevXPos, y1);

			lineTo(stroke, x1, y1);

			prevYPos = y1;
			prevXPos = x1;
		}

		line.x1 = prevXPos;

		if (extend && after) {
			line.x1 = xOff + xDim;
			lineTo(stroke, line.x1, prevYPos);
		}

		if (gapStart != null && !series.spanGaps) {
			// expand/contract clips for ascenders/descenders
			let halfStroke = (series.width * pxRatio) / 2;
			let startOffset = (ascDesc ||  after) ?  halfStroke : -halfStroke;
			let endOffset   = (ascDesc || !after) ? -halfStroke :  halfStroke;

			resolveGaps(line, pixelForX, gapStart, startOffset, endOffset);
		}
	});
}
