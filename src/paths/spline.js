import { lineBuilder, needsFill, fillPath, findGaps } from './utils.js';

export function splineInterp(interp, opts) {
	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo) => {
		const { series, paths, xs, ys, first, last, dir } = line;

		let xCoords = [];
		let yCoords = [];
		let hasGap = false;

		for (let i = first, stop = last + dir; i != stop; i += dir) {
			let yVal = ys[i];

			if (yVal != null) {
				xCoords.push(pixelForX(xs[i]));
				yCoords.push(pixelForY(yVal));
			}
			else if (yVal === null)
				hasGap = true;
		}

		paths.stroke = interp(xCoords, yCoords, moveTo, lineTo, bezierCurveTo, series.pxRound);

		if (needsFill(series))
			fillPath(line, pixelForY, lineTo, xCoords[0], xCoords[xCoords.length - 1]);

		if (hasGap && !series.spanGaps)
			findGaps(line, pixelForX);
	});
}
