import { isArr } from '../utils.js';
import { lineBuilder, resolveGaps } from './utils.js';

// Monotone Cubic Spline interpolation, adapted from the Chartist.js implementation:
// https://github.com/gionkunz/chartist-js/blob/e7e78201bffe9609915e5e53cfafa29a5d6c49f9/src/scripts/interpolation.js#L240-L369
export function monotoneCubic(opts) {
	return lineBuilder(opts, (line, pixelForX, pixelForY, moveTo, lineTo, bezierCurveTo) => {
		const { series, paths, xs, ys, first, last, dir } = line;
		const plain = isArr(ys);
		let gapStart, path;
		// Initialize and pass segment values explicitly so V8 can keep them unboxed.
		let x0 = 0, y0 = 0, dx = 0, d = 0, m = 0;
		let x1 = line.x0 = pixelForX(xs[first]);
		let y1 = pixelForY(ys[first]);
		let count = 1;

		// One sample of lookahead determines the tangent at the pending segment's end.
		function curve(x0, y0, x1, y1, dx, m, nextM) {
			bezierCurveTo(path, x0 + dx / 3, y0 + m * dx / 3,
				x1 - dx / 3, y1 - nextM * dx / 3, x1, y1);
		}

		for (let i = first + dir, stop = last + dir; i != stop; i += dir) {
			let yVal = ys[i];
			if (plain ? yVal == null : yVal !== yVal) {
				if (yVal !== undefined)
					gapStart ??= i;
				continue;
			}

			let x = pixelForX(xs[i]), y = pixelForY(yVal);
			let nextDx = x - x1;
			let nextD = nextDx == 0 ? 0 : (y - y1) / nextDx;
			if (count == 1) {
				path = paths.stroke = new Path2D();
				moveTo(path, x1, y1);
				m = nextD;
			}
			else {
				let nextM = 0;
				if (d !== 0 && nextD !== 0 && (d > 0) === (nextD > 0)) {
					nextM = 3 * (dx + nextDx) / ((2 * nextDx + dx) / d + (nextDx + 2 * dx) / nextD);
					if (!isFinite(nextM))
						nextM = 0;
				}
				curve(x0, y0, x1, y1, dx, m, nextM);
				m = nextM;
			}
			x0 = x1;
			y0 = y1;
			x1 = x;
			y1 = y;
			dx = nextDx;
			d = nextD;
			count++;
		}

		line.x1 = x1;
		if (count == 2)
			lineTo(path, x1, y1);
		else if (count > 2)
			curve(x0, y0, x1, y1, dx, m, d);

		if (gapStart != null && !series.spanGaps)
			resolveGaps(line, pixelForX, gapStart);
	});
}
