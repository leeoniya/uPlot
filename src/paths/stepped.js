import { EMPTY_OBJ, nonNullIdxs } from '../utils.js';
import { orient, clipGaps, clipBandLine, linePaths, needsFill, fillPath, findGaps } from './utils.js';

// BUG: align: -1 behaves like align: 1 when scale.dir: -1
export function stepped(opts = EMPTY_OBJ) {
	const align = opts.align ?? 1;
	// whether to draw ascenders/descenders at null/gap bondaries
	const ascDesc = opts.ascDesc ?? false;
	const extend = opts.extend ?? false;

	return (u, seriesIdx, idx0, idx1) => {
		let { pxRatio } = u;

		return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo) => {
			[idx0, idx1] = nonNullIdxs(dataY, idx0, idx1);

			if (idx0 == -1)
				return null;

			let pxRound = series.pxRound;

			let alignGaps = opts.alignGaps ?? series.alignGaps ?? 0;

			let pixelForX = val => pxRound(valToPosX(val, scaleX, xDim, xOff));
			let pixelForY = val => pxRound(valToPosY(val, scaleY, yDim, yOff));

			const _paths = linePaths(new Path2D(), series, alignGaps, idx0, idx1);
			const stroke = _paths.stroke;

			const dir = scaleX.dir * (scaleX.ori == 0 ? 1 : -1);

			let hasGap = false;

			let prevYPos  = pixelForY(dataY[dir == 1 ? idx0 : idx1]);
			let firstXPos = pixelForX(dataX[dir == 1 ? idx0 : idx1]);
			let prevXPos = firstXPos;

			let firstXPosExt = firstXPos;

			if (extend && align == -1) {
				firstXPosExt = xOff;
				lineTo(stroke, firstXPosExt, prevYPos);
			}

			lineTo(stroke, firstXPos, prevYPos);

			for (let i = dir == 1 ? idx0 : idx1; i >= idx0 && i <= idx1; i += dir) {
				let yVal1 = dataY[i];

				if (yVal1 == null) {
					if (yVal1 === null)
						hasGap = true;

					continue;
				}

				let x1 = pixelForX(dataX[i]);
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
				fillPath(u, seriesIdx, _paths, pixelForY, lineTo, firstXPosExt, prevXPosExt);

			if (!series.spanGaps) {
				let gaps = hasGap ? findGaps(dataX, dataY, idx0, idx1, dir, pixelForX, alignGaps, _paths) : [];

				// expand/contract clips for ascenders/descenders
				let halfStroke = (series.width * pxRatio) / 2;
				let startsOffset = (ascDesc || align ==  1) ?  halfStroke : -halfStroke;
				let endsOffset   = (ascDesc || align == -1) ? -halfStroke :  halfStroke;

				for (let i = 0; i < gaps.length; i++) {
					gaps[i][0] += startsOffset;
					gaps[i][1] += endsOffset;
				}

				_paths.gaps = gaps = series.gaps(u, seriesIdx, idx0, idx1, gaps);
				_paths.clip = clipGaps(gaps, scaleX.ori, xOff, yOff, xDim, yDim);
			}

			_paths.band = clipBandLine(u, seriesIdx, idx0, idx1, stroke);
			return _paths;
		});
	};
}