import { cellFields, inferLogGrid } from './heatmapFrame.js';

export const edgeLabel = v => v === -Infinity ? '-Inf' : v === Infinity ? '+Inf' : String(v);
export const edgeValue = s => s === '-Inf' ? -Infinity : s === '+Inf' || s === 'Inf' ? Infinity : Number(s);

// Ordinal ranks and numeric views share the producer's labels, even at clipped open ends.
export function bucketViews({time, x, cells}, edges, labels, le, drawBounds) {
	const fields = x.categories ? ['x', 'yMin', 'yMax', 'count'] : cellFields;
	const intervals = labels.slice(1).map((hi, i) => le ? `(${labels[i]}, ${hi}]` : `[${labels[i]}, ${hi})`);
	function view(columns, y) {
		return {time, fields, data: [null, columns], grid: {x, y},
			yBucketLabels: new Map(intervals.map((label, i) => [y.edges?.[i] ?? i, label]))};
	}
	const logGrid = inferLogGrid(edges);
	function project([min, max]) {
		const draw = edges.slice();
		draw[0] = min;
		draw[draw.length - 1] = max;
		const [xs, lo, hi, counts] = cells, atRank = i => draw[i];
		return view([xs, lo.map(atRank), hi.map(atRank), counts], logGrid ? {edges: draw, logGrid} : {edges: draw});
	}
	if (drawBounds) return project(drawBounds);

	// An open end needs a neighboring finite bucket. A lone open bucket stays ordinal.
	const extend = (a, b) => a > 0 && b > 0 && b < Infinity ? a * (a / b) : NaN;
	const first = edges[0], last = edges.at(-1);
	const below = extend(edges[1], edges[2]);
	const min = first === -Infinity ? below : first;
	const max = last === Infinity ? extend(edges.at(-2), edges.at(-3)) : last;
	const result = view(cells, {extent: [0, edges.length - 1]});
	result.axes = [null, {values: labels, align: le ? -1 : 1}];
	result.canLog = false;
	if (Number.isFinite(min) && Number.isFinite(max) && min < max) {
		result.logFloor = first === 0 && below > 0 ? below : null;
		result.canLog = min > 0 || result.logFloor !== null;
		result.numeric = (log = false) => project([log && result.logFloor !== null ? result.logFloor : min, max]);
	}
	return result;
}
