import { lineBuilder, needsFill, fillPath, findGaps, refineGaps } from './utils.js';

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
	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo) => {
		const { u, series, paths, xs, ys, first, last, dir, xDim, sx } = line;

		const stop = last + dir;
		const stroke = paths.stroke = new Path2D();
		const filled = needsFill(series);
		let cuts, corners;

		const span = (last - first) * dir;
		const decimate = span >= xDim * 4;
		const bucket = decimate ? new Float64Array(4) : null;
		const skipX = u.mode == 1 && dir == 1 && span >= xDim * 16;
		let run = first, i = first, end = stop, j = 0, lastColumnX;
		let detect = !series.spanGaps;

		while (true) {
			if (decimate) {
				let x = pixelForX(xs[i]);
				let startPath = run == first ? lineTo : moveTo;

				// Find each column's index range in X, keeping projections out of the Y extrema scan.
				while (i != end) {
					let start = i, accX = x;
					let limit = u.posToVal(accX + dir, sx.key, true);

					// Aligned X is ascending. A probe below the limit also bounds every skipped value.
					if (skipX) {
						while (i + 16 < end && xs[i + 16] < limit)
							i += 16;
					}

					while ((i += dir) != end) {
						let val = xs[i];
						if (dir == 1 ? val < limit : val > limit)
							continue;

						x = pixelForX(val);
						if (x != accX)
							break;
					}

					const flags = scanBucket(ys, start, i, dir, bucket);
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
					moveTo(stroke, pixelForX(xs[i]), pixelForY(ys[i]));
					i += dir;
				}
				for (; i != end; i += dir) {
					let yVal = ys[i];
					if (yVal != null)
						lineTo(stroke, pixelForX(xs[i]), pixelForY(yVal));
					else if (detect && yVal === null)
						break;
				}
			}

			// At the first null, partition the remaining window before emitting its
			// bucket. Gap-free redraws never scan again or allocate run metadata.
			if (i != end) {
				detect = false;
				if (u.mode == 1 && paths._isolated && !series._bandFill && !series._bandClip)
					cuts = [];
				findGaps(line, pixelForX, cuts, i);
				if (cuts?.length) {
					// Splitting the stroke is irreversible. Changed gaps need a continuous path and a clip.
					refineGaps(line);
					if (!paths._isolated)
						cuts = null;
					else if (filled)
						corners = [];
				}
				end = cuts?.[0] ?? stop;
				if (i != end)
					continue;
			}

			if (end == stop)
				break;
			if (corners && run != end - dir) {
				corners.push(
					pixelForX(xs[run]), pixelForY(ys[run]),
					decimate ? lastColumnX : pixelForX(xs[end - dir]), pixelForY(ys[end - dir]),
				);
			}
			i = run = cuts[j + 1];
			j += 2;
			end = cuts[j] ?? stop;
		}

		if (filled) {
			let x1 = corners && decimate ? lastColumnX : pixelForX(xs[last]);
			let fill = fillPath(line, pixelForY, lineTo, pixelForX(xs[run]), x1);

			// fill() closes each earlier run B -> A. An opposite A -> B edge
			// cancels that chord, leaving the contour down to the baseline.
			if (corners) {
				let base = paths._base;
				for (let j = 0; j < corners.length; j += 4) {
					moveTo(fill, corners[j], corners[j + 1]);
					lineTo(fill, corners[j + 2], corners[j + 3]);
					lineTo(fill, corners[j + 2], base);
					lineTo(fill, corners[j], base);
				}
			}
		}

		return cuts?.length > 0;
	});
}
