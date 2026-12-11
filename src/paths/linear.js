import { nonNullIdxs } from '../utils.js';
import { orient, clipGaps, clipBandLine, BAND_CLIP_FILL, bandFillClipDirs, findGaps } from './utils.js';

const GAP = 1, PRESENT = 2;

// Keep the dense sample loop independent of chart-specific projection and drawing functions.
function scanBucket(dataY, i, end, dir, bucket) {
	let inY;
	let flags = 0;

	for (; i != end; i += dir) {
		inY = dataY[i];
		if (inY != null)
			break;
		if (inY === null)
			flags = GAP;
	}

	if (i == end)
		return flags;

	// Keep the extrema and exit value numeric across iterations, even for nullable columns.
	inY = +inY;
	let minY = inY, maxY = inY, outY = inY;

	while ((i += dir) != end) {
		let y = dataY[i];

		if (y != null) {
			y = +y;
			if (y < minY)
				minY = y;
			else if (y > maxY)
				maxY = y;
			outY = y;
		}
		else if (y === null)
			flags = GAP;
	}

	bucket[0] = inY;
	bucket[1] = minY;
	bucket[2] = maxY;
	bucket[3] = outY;
	return flags | PRESENT;
}

export function linear(opts) {
	return (u, seriesIdx, idx0, idx1) => {
		return orient(u, seriesIdx, (series, dataX, dataY, scaleX, scaleY, valToPosX, valToPosY, xOff, yOff, xDim, yDim, moveTo, lineTo) => {
			[idx0, idx1] = nonNullIdxs(dataY, idx0, idx1);

			if (idx0 == -1)
				return null;

			let pxRound = series.pxRound;

			let alignGaps = opts?.alignGaps ?? series.alignGaps ?? 0;

			let pixelForX = val => pxRound(valToPosX(val, scaleX, xDim, xOff));
			let pixelForY = val => pxRound(valToPosY(val, scaleY, yDim, yOff));

			const dir = scaleX.dir * (scaleX.ori == 0 ? 1 : -1);

			const _paths = {stroke: new Path2D(), fill: null, clip: null, band: null, gaps: null, flags: BAND_CLIP_FILL};
			const stroke = _paths.stroke;

			let hasGap = false;

			// decimate when number of points >= 4x available pixels
			const decimate = idx1 - idx0 >= xDim * 4;

			if (decimate) {
				// Reuse entry, minimum, maximum and exit slots across all columns of this path.
				const bucket = new Float64Array(4);
				let i = dir == 1 ? idx0 : idx1;
				let end = (dir == 1 ? idx1 : idx0) + dir;
				let x = pixelForX(dataX[i]);
				const skipX = u.mode == 1 && dir == 1 && idx1 - idx0 >= xDim * 16;

				// Find each column's index range in X, keeping projections out of the Y extrema scan.
				while (i != end) {
					let start = i, accX = x;
					let limit = u.posToVal(accX + dir, scaleX.key, true);

					// Aligned X is ascending. A probe below the limit also bounds every skipped value.
					if (skipX) {
						while (i + 16 < end && dataX[i + 16] < limit)
							i += 16;
					}

					while ((i += dir) != end) {
						let val = dataX[i];
						if (dir == 1 ? val < limit : val > limit)
							continue;

						x = pixelForX(val);
						if (x != accX)
							break;
					}

					const flags = scanBucket(dataY, start, i, dir, bucket);
					if (flags & GAP)
						hasGap = true;
					if (!(flags & PRESENT))
						continue;

					let inY = pixelForY(bucket[0]);
					lineTo(stroke, accX, inY);

					let minY = bucket[1], maxY = bucket[2];
					if (i != end || minY != maxY) {
						minY = pixelForY(minY);
						maxY = pixelForY(maxY);

						if (minY != maxY) {
							let outY = pixelForY(bucket[3]);
							if (inY != minY && outY != minY)
								lineTo(stroke, accX, minY);
							if (inY != maxY && outY != maxY)
								lineTo(stroke, accX, maxY);
							lineTo(stroke, accX, outY);
						}
					}
				}
			}
			else {
				for (let i = dir == 1 ? idx0 : idx1; i >= idx0 && i <= idx1; i += dir) {
					let yVal = dataY[i];

					if (yVal === null)
						hasGap = true;
					else if (yVal != null)
						lineTo(stroke, pixelForX(dataX[i]), pixelForY(yVal));
				}
			}

			let [ bandFillDir, bandClipDir ] = bandFillClipDirs(u, seriesIdx);

			if (series.fill != null || bandFillDir != 0) {
				let fill = _paths.fill = new Path2D(stroke);

				let fillToVal = series.fillTo(u, seriesIdx, series.min, series.max, bandFillDir);
				let fillToY = pixelForY(fillToVal);

				let frX = pixelForX(dataX[idx0]);
				let toX = pixelForX(dataX[idx1]);

				if (dir == -1)
					[toX, frX] = [frX, toX];

				lineTo(fill, toX, fillToY);
				lineTo(fill, frX, fillToY);
			}

			if (!series.spanGaps) { // skip in mode: 2?
			//	console.time('gaps');
				let gaps = hasGap ? findGaps(dataX, dataY, idx0, idx1, dir, pixelForX, alignGaps) : [];

			//	console.timeEnd('gaps');

			//	console.log('gaps', JSON.stringify(gaps));

				_paths.gaps = gaps = series.gaps(u, seriesIdx, idx0, idx1, gaps);

				_paths.clip = clipGaps(gaps, scaleX.ori, xOff, yOff, xDim, yDim);
			}

			_paths.band = clipBandLine(u, seriesIdx, idx0, idx1, stroke, bandClipDir);

			return _paths;
		});
	};
}