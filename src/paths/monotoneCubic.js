import { splineInterp } from "./spline.js";

export function monotoneCubic(opts) {
	return splineInterp(_monotoneCubic, opts);
}

// Monotone Cubic Spline interpolation, adapted from the Chartist.js implementation:
// https://github.com/gionkunz/chartist-js/blob/e7e78201bffe9609915e5e53cfafa29a5d6c49f9/src/scripts/interpolation.js#L240-L369
function _monotoneCubic(xs, ys, moveTo, lineTo, bezierCurveTo) {
	const n = xs.length;

	if (n < 2)
		return null;

	const path = new Path2D();

	moveTo(path, xs[0], ys[0]);

	if (n == 2)
		lineTo(path, xs[1], ys[1]);
	else {
		// Each interior tangent depends only on the two adjacent secants.
		// Rounded X coordinates can coincide, so vertical segments use a zero slope.
		let dx = xs[1] - xs[0];
		let d = dx == 0 ? 0 : (ys[1] - ys[0]) / dx;
		let m = d;

		for (let i = 1; i < n; i++) {
			let nextDx = dx, nextD = d, nextM = d;
			if (i < n - 1) {
				nextDx = xs[i + 1] - xs[i];
				nextD = nextDx == 0 ? 0 : (ys[i + 1] - ys[i]) / nextDx;
				nextM = 0;
				if (d !== 0 && nextD !== 0 && (d > 0) === (nextD > 0)) {
					nextM = 3 * (dx + nextDx) / ((2 * nextDx + dx) / d + (nextDx + 2 * dx) / nextD);
					if (!isFinite(nextM))
						nextM = 0;
				}
			}

			bezierCurveTo(
				path,
				xs[i - 1] + dx / 3,
				ys[i - 1] + m * dx / 3,
				xs[i] - dx / 3,
				ys[i] - nextM * dx / 3,
				xs[i],
				ys[i],
			);
			dx = nextDx;
			d = nextD;
			m = nextM;
		}
	}

	return path;
}