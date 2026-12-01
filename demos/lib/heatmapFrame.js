// Bracket the next distinct X, then bisect. Long runs need only logarithmic reads.
export function heatmapRunEnd(xs, start) {
	const x = xs[start], n = xs.length;
	let stride = 1;
	while (start + stride < n && xs[start + stride] === x) stride *= 2;
	let lo = start + Math.floor(stride / 2) + 1, hi = Math.min(start + stride, n);
	while (lo < hi) {
		const mid = lo + Math.floor((hi - lo) / 2);
		if (xs[mid] === x) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

// Distinct Y levels from different X runs can interleave. Never sort a source column.
export function orderYLevels(levels) {
	for (let i = 1; i < levels.length; i++) {
		if (levels[i] < levels[i - 1]) return levels.sort((a, b) => a - b);
	}
	return levels;
}

// Measure the error in bucket widths, not in the units or magnitude of the Y values.
export function onLogGrid(value, origin, step) {
	const row = (Math.log(value) - origin) / step;
	return Math.abs(row - Math.round(row)) <= 1e-7;
}
