import { gaps as defaultGaps } from '../opts.js';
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
			const first = dir == 1 ? idx0 : idx1;
			const stop = (dir == 1 ? idx1 : idx0) + dir;
			const _paths = {stroke: new Path2D(), fill: null, clip: null, band: null, gaps: null, flags: BAND_CLIP_FILL};
			const stroke = _paths.stroke;
			let [bandFillDir, bandClipDir] = bandFillClipDirs(u, seriesIdx);
			const filled = series.fill != null || bandFillDir != 0;
			let gaps, cuts, corners;

			const decimate = idx1 - idx0 >= xDim * 4;
			const bucket = decimate ? new Float64Array(4) : null;
			const skipX = u.mode == 1 && dir == 1 && idx1 - idx0 >= xDim * 16;
			let run = first, i = first, end = stop, j = 0, lastColumnX;
			let detect = !series.spanGaps;

			while (true) {
				if (decimate) {
					let x = pixelForX(dataX[i]);
					let startPath = run == first ? lineTo : moveTo;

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
						if (detect && (flags & GAP)) {
							i = start;
							break;
						}
						if (!(flags & PRESENT))
							continue;

						let inY = pixelForY(bucket[0]);
						startPath(stroke, lastColumnX = accX, inY);
						startPath = lineTo;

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
					if (run != first) {
						moveTo(stroke, pixelForX(dataX[i]), pixelForY(dataY[i]));
						i += dir;
					}
					for (; i != end; i += dir) {
						let yVal = dataY[i];
						if (yVal != null)
							lineTo(stroke, pixelForX(dataX[i]), pixelForY(yVal));
						else if (detect && yVal === null)
							break;
					}
				}

				// At the first null, partition the remaining window before emitting its
				// bucket. Gap-free redraws never scan again or allocate run metadata.
				if (i != end) {
					detect = false;
					if (u.mode == 1 && alignGaps == 0 && series.gaps === defaultGaps && bandFillDir == 0 && bandClipDir == 0)
						cuts = [];
					gaps = findGaps(dataX, dataY, dir == 1 ? i : idx0, dir == 1 ? idx1 : i, dir, pixelForX, alignGaps, cuts);
					if (filled && cuts?.length)
						corners = [];
					end = cuts?.[0] ?? stop;
					if (i != end)
						continue;
				}

				if (end == stop)
					break;
				if (corners && run != end - dir) {
					corners.push(
						pixelForX(dataX[run]), pixelForY(dataY[run]),
						decimate ? lastColumnX : pixelForX(dataX[end - dir]), pixelForY(dataY[end - dir]),
					);
				}
				i = run = cuts[j + 1];
				j += 2;
				end = cuts[j] ?? stop;
			}

			if (filled) {
				let fill = _paths.fill = new Path2D(stroke);
				let fillToVal = series.fillTo(u, seriesIdx, series.min, series.max, bandFillDir);
				let base = pixelForY(fillToVal);
				lineTo(fill, corners && decimate ? lastColumnX : pixelForX(dataX[stop - dir]), base);
				lineTo(fill, pixelForX(dataX[run]), base);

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
			}

			if (!series.spanGaps) {
				_paths.gaps = gaps = series.gaps(u, seriesIdx, idx0, idx1, gaps ?? []);
				if (!cuts?.length)
					_paths.clip = clipGaps(gaps, scaleX.ori, xOff, yOff, xDim, yDim);
			}

			_paths.band = clipBandLine(u, seriesIdx, idx0, idx1, stroke, bandClipDir);
			return _paths;
		});
	};
}
