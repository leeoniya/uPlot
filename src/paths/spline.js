import { nonNullIdxs } from '../utils.js';
import { orient, clipGaps, clipBandLine, linePaths, needsFill, fillPath, findGaps } from './utils.js';

export function splineInterp(interp, opts) {
	return (u, seriesIdx, idx0, idx1) => {
		return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo, rect, arc, bezierCurveTo) => {
			[idx0, idx1] = nonNullIdxs(dataY, idx0, idx1);

			if (idx0 == -1)
				return null;

			let pxRound = series.pxRound;

			let alignGaps = opts?.alignGaps ?? series.alignGaps ?? 0;

			let pixelForX = val => pxRound(valToPosX(val, scaleX, xDim, xOff));
			let pixelForY = val => pxRound(valToPosY(val, scaleY, yDim, yOff));

			const dir = scaleX.dir * (scaleX.ori == 0 ? 1 : -1);


			let xCoords = [];
			let yCoords = [];

			let hasGap = false;

			for (let i = dir == 1 ? idx0 : idx1; i >= idx0 && i <= idx1; i += dir) {
				let yVal = dataY[i];

				if (yVal != null) {
					xCoords.push(pixelForX(dataX[i]));
					yCoords.push(pixelForY(yVal));
				}
				else if (yVal === null)
					hasGap = true;
			}

			const stroke = interp(xCoords, yCoords, moveTo, lineTo, bezierCurveTo, pxRound);
			const _paths = linePaths(stroke, series, alignGaps, idx0, idx1);

			if (needsFill(series))
				fillPath(u, seriesIdx, _paths, pixelForY, lineTo, xCoords[0], xCoords[xCoords.length - 1]);

			if (!series.spanGaps) {
				let gaps = hasGap ? findGaps(dataX, dataY, idx0, idx1, dir, pixelForX, alignGaps, _paths) : [];
				_paths.gaps = gaps = series.gaps(u, seriesIdx, idx0, idx1, gaps);
				_paths.clip = clipGaps(gaps, scaleX.ori, xOff, yOff, xDim, yDim);
			}

			_paths.band = clipBandLine(u, seriesIdx, idx0, idx1, stroke);
			return _paths;
		});
	};
}
