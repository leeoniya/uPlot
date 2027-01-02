import { sample } from '../utils.js';
import { lineBuilder, resolveGaps } from './utils.js';

export function splineInterp(interp, opts) {
	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo) => {
		const { series, paths, xs, ys, first, last, dir } = line;

		let xCoords = [];
		let yCoords = [];
		let gapStart;

		for (let i = first, stop = last + dir; i != stop; i += dir) {
			let yVal = sample(ys, i);

			if (yVal != null) {
				xCoords.push(pixelForX(xs[i]));
				yCoords.push(pixelForY(yVal));
			}
			else if (yVal === null)
				gapStart ??= i;
		}

		paths.stroke = interp(xCoords, yCoords, moveTo, lineTo, bezierCurveTo, series.pxRound);

		line.x0 = xCoords[0];
		line.x1 = xCoords[xCoords.length - 1];

		if (gapStart != null && !series.spanGaps)
			resolveGaps(line, pixelForX, gapStart);
	});
}
