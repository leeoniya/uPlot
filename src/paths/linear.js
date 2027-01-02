import { sample, isArr } from '../utils.js';
import { getVal, lineBuilder, resolveGaps } from './utils.js';

const GAP = 1, PRESENT = 2;

// Keep the dense sample loop independent of chart-specific projection and drawing functions.
function scanBucket(dataY, i, end, dir, bucket) {
	const plain = isArr(dataY);
	// A numeric initializer keeps V8 from boxing the first sample of each bucket.
	let inY = 0;
	let flags = 0;

	for (; i != end; i += dir) {
		inY = dataY[i];
		if (plain ? inY != null : inY === inY)
			break;
		if (inY !== undefined)
			flags = GAP;
	}

	if (i == end)
		return flags;

	// Keep the extrema and exit value numeric across iterations, even for nullable columns.
	inY = +inY;
	let minY = inY, maxY = inY, outY = inY;

	while ((i += dir) != end) {
		let y = dataY[i];

		if (y === null)
			flags = GAP;
		// Unlike !== undefined, != null keeps holey doubles unboxed in V8.
		else if (y != null) {
			y = +y;
			if (y < minY)
				minY = y;
			else if (y > maxY)
				maxY = y;
			// A typed gap sets neither extremum. Keep the last valid exit.
			else if (!plain && y !== y) {
				flags = GAP;
				y = outY;
			}
			outY = y;
		}
	}

	bucket[0] = inY;
	bucket[1] = minY;
	bucket[2] = maxY;
	bucket[3] = outY;
	return flags | PRESENT;
}

export function linear(opts) {
	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
		const { u, series, paths, xs, ys, first, last, dir, xDim, xOff, sx, filled } = line;

		const plain = isArr(ys);
		const stop = last + dir;
		const stroke = paths.stroke = new Path2D();

		// Decide once at the first null, before committing to a stroke break.
		let split = series.spanGaps ? false : null;

		const span = (last - first) * dir;
		const decimate = span >= xDim * 4;
		const bucket = decimate ? new Float64Array(4) : null;
		const stride = u.mode == 1 && dir == 1 ? (span / xDim | 0) - 1 : 0;
		let run = first, i = first, lastColumnX;

		while (true) {
			if (decimate) {
				let x = pixelForX(xs[i]);
				let startPath = run == first ? lineTo : moveTo;

				// Find each column's index range in X, keeping projections out of the Y extrema scan.
				while (i != stop) {
					let start = i, accX = x;
					let limit = getVal(accX + dir - xOff, sx, xDim);

					// Aligned X is ascending. A probe below the limit also bounds every skipped value.
					if (stride >= 8) {
						// Try near the end of a typical column before probing in fixed steps.
						let probe = i + stride;
						if (probe < stop && xs[probe] < limit)
							i = probe;
						while (i + 8 < stop && xs[i + 8] < limit)
							i += 8;
					}

					while ((i += dir) != stop) {
						let val = xs[i];
						if (dir == 1 ? val < limit : val > limit)
							continue;

						x = pixelForX(val);
						if (x != accX)
							break;
					}

					const flags = scanBucket(ys, start, i, dir, bucket);
					// Only leading and trailing nulls break the stroke between columns.
					if (flags & GAP) {
						split ??= resolveGaps(line, pixelForX, start);
						if (split && sample(ys, start) === null) {
							i = start;
							break;
						}
					}
					if (!(flags & PRESENT))
						continue;

					let entry = bucket[0], exit = bucket[3];
					let inY = pixelForY(entry);
					startPath(stroke, lastColumnX = accX, inY);
					startPath = lineTo;

					let minY = bucket[1], maxY = bucket[2];
					if (minY != maxY) {
						// The endpoints often supply both extrema.
						let outY = pixelForY(exit);
						minY = minY == entry ? inY : minY == exit ? outY : pixelForY(minY);
						maxY = maxY == entry ? inY : maxY == exit ? outY : pixelForY(maxY);

						if (minY != maxY) {
							if (inY != minY && outY != minY)
								lineTo(stroke, accX, minY);
							if (inY != maxY && outY != maxY)
								lineTo(stroke, accX, maxY);
							lineTo(stroke, accX, outY);
						}
					}

					if (split && (flags & GAP) && sample(ys, i - dir) === null) {
						i -= dir;
						break;
					}
				}
			}
			else {
				if (run != first) {
					moveTo(stroke, pixelForX(xs[i]), pixelForY(ys[i]));
					i += dir;
				}
				for (; i != stop; i += dir) {
					let yVal = ys[i];
					if (plain ? yVal != null : yVal === yVal)
						lineTo(stroke, pixelForX(xs[i]), pixelForY(yVal));
					else if (yVal !== undefined && (split ??= resolveGaps(line, pixelForX, i)))
						break;
				}
			}

			if (i == stop)
				break;

			if (filled) {
				let end = i - dir;
				while (sample(ys, end) === null)
					end -= dir;
				if (run != end) {
					(line.corners ??= []).push(
						pixelForX(xs[run]), pixelForY(ys[run]),
						decimate ? lastColumnX : pixelForX(xs[end]), pixelForY(ys[end]),
					);
				}
			}
			do i += dir; while (sample(ys, i) === null);
			run = i;
		}

		if (filled) {
			line.x0 = pixelForX(xs[run]);
			line.x1 = run != first && decimate ? lastColumnX : pixelForX(xs[last]);
		}

		return split;
	});
}
