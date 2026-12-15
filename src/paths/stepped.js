import { EMPTY_OBJ } from '../utils.js';
import { lineBuilder, needsFill, fillPath, findGaps } from './utils.js';

// BUG: align: -1 behaves like align: 1 when scale.dir: -1
export function stepped(opts = EMPTY_OBJ) {
	const align = opts.align ?? 1;
	// whether to draw ascenders/descenders at null/gap boundaries
	const ascDesc = opts.ascDesc ?? false;
	const extend = opts.extend ?? false;

	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
		const { u, series, paths, xs, ys, first, last, dir, xDim, xOff } = line;

		const { pxRatio } = u;
		const stroke = paths.stroke = new Path2D();
		let hasGap = false;

		let prevYPos  = pixelForY(ys[first]);
		let firstXPos = pixelForX(xs[first]);
		let prevXPos = firstXPos;

		let firstXPosExt = firstXPos;

		if (extend && align == -1) {
			firstXPosExt = xOff;
			lineTo(stroke, firstXPosExt, prevYPos);
		}

		lineTo(stroke, firstXPos, prevYPos);

		for (let i = first, stop = last + dir; i != stop; i += dir) {
			let yVal1 = ys[i];

			if (yVal1 == null) {
				if (yVal1 === null)
					hasGap = true;

				continue;
			}

			let x1 = pixelForX(xs[i]);
			let y1 = pixelForY(yVal1);

			if (align == 1)
				lineTo(stroke, x1, prevYPos);
			else
				lineTo(stroke, prevXPos, y1);

			lineTo(stroke, x1, y1);

			prevYPos = y1;
			prevXPos = x1;
		}

		let prevXPosExt = prevXPos;

		if (extend && align == 1) {
			prevXPosExt = xOff + xDim;
			lineTo(stroke, prevXPosExt, prevYPos);
		}

		if (needsFill(series))
			fillPath(line, pixelForY, lineTo, firstXPosExt, prevXPosExt);

		if (hasGap && !series.spanGaps) {
			let gaps = findGaps(line, pixelForX);

			// expand/contract clips for ascenders/descenders
			let halfStroke = (series.width * pxRatio) / 2;
			let startsOffset = (ascDesc || align ==  1) ?  halfStroke : -halfStroke;
			let endsOffset   = (ascDesc || align == -1) ? -halfStroke :  halfStroke;

			for (let i = 0; i < gaps.length; i++) {
				gaps[i][0] += startsOffset;
				gaps[i][1] += endsOffset;
			}
		}
	});
}
