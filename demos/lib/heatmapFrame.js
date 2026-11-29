// Cap spare row-buffer capacity at the largest supported named grid.
export const maxHeatmapCells = 2 ** 24;

export const cellFields = Object.freeze(['xMax', 'yMin', 'yMax', 'count']);
export const isCanonical = fields => fields.length === cellFields.length && cellFields.every((name, i) => fields[i] === name);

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

function occupiedRange(values, ends, xs) {
	if (values === xs) return [values[0], ends[ends.length - 1]];
	let min = Infinity, max = -Infinity;
	for (let start = 0; start < xs.length;) {
		const end = heatmapRunEnd(xs, start);
		min = Math.min(min, values[start]);
		max = Math.max(max, ends[end - 1]);
		start = end;
	}
	return [min, max];
}


// Use an observed width, not a common divisor that could turn jitter into a fine grid.
export function smallestGap(values, xRuns) {
	let gap = Infinity;
	for (let i = 0; i < values.length;) {
		const next = xRuns ? heatmapRunEnd(values, i) : i + 1;
		if (next === values.length) break;
		const diff = values[next] - values[i];
		if (diff > 0 && diff < gap) gap = diff;
		i = next;
	}
	return gap;
}

// Measure the error in bucket widths, not in the units or magnitude of the Y values.
export function onLogGrid(value, origin, step, index) {
	const row = (Math.log(value) - origin) / step;
	return Math.abs(row - (index ?? Math.round(row))) <= 1e-7;
}

export function inferLogGrid(edges) {
	// Open ends and an initial zero are not evidence for a ratio. Never use drawing bounds here.
	let lo = 0, hi = edges.length - 1;
	if (!Number.isFinite(edges[lo])) lo++;
	if (edges[lo] === 0) lo++;
	if (!Number.isFinite(edges[hi])) hi--;
	if (hi - lo < 2 || !(edges[lo] > 0)) return;

	const origin = Math.log(edges[lo]);
	const step = (Math.log(edges[hi]) - origin) / (hi - lo);
	if (!(step > 0)) return;
	for (let i = lo + 1; i < hi; i++) {
		if (!onLogGrid(edges[i], origin, step, i - lo)) return;
	}
	return {origin, step};
}


export function compileHeatmapAxis(fields, name) {
	const center = fields.indexOf(name), min = fields.indexOf(name + 'Min'), max = fields.indexOf(name + 'Max');
	const anchor = center >= 0 ? center : min >= 0 ? min : max;
	return (columns, {step, extent, categories, edges} = {}, xs = columns[anchor]) => {
		const values = columns[anchor], low = columns[min], high = columns[max];
		if (edges) return {low, high, range: [edges[0] ?? null, edges.at(-1) ?? null]};
		if (categories) {
			if (categories.length) extent = [0, categories.length - 1];
			step = 1;
		}
		else if (low && high && values.length) step = high[0] - low[0];
		else if (step == null) {
			// Y restarts at every X. Order only the distinct levels, never the cells.
			step = !values.length ? 1 : name === 'x' ? smallestGap(values, true) : smallestGap([...new Set(values)].sort((a, b) => a - b));
			if (step === Infinity) throw new RangeError(`A single ${name} anchor needs an explicit step`);
		}
		const [first, last] = extent ?? (values.length ? occupiedRange(values, high ?? values, xs) : []);
		const lowOffset = low ? 0 : center >= 0 ? -step / 2 : -step;
		const highOffset = high ? 0 : center >= 0 ? step / 2 : step;
		return {step, range: first === undefined ? [null, null] : [first + lowOffset, last + highOffset],
			low: low ?? (name === 'y' ? shiftEdges(values, lowOffset) : null), high: high ?? shiftEdges(values, highOffset)};
	};
}

function shiftEdges(values, offset) {
	const edges = new Float64Array(values.length);
	for (let i = 0; i < values.length; i++) edges[i] = values[i] + offset;
	return edges;
}

// Compile column positions once. Frame-specific geometry never survives a call to resolve.
export function compileHeatmapFields(fields) {
	const resolveX = compileHeatmapAxis(fields, 'x'), resolveY = compileHeatmapAxis(fields, 'y');
	const count = fields.indexOf('count');
	const canonical = isCanonical(fields);

	return function resolve({data, grid = {}}) {
		const columns = data[1];
		const x = resolveX(columns, grid.x), y = resolveY(columns, grid.y, x.high);
		const cells = canonical ? columns : [x.high, y.low, y.high, columns[count]];
		return {cells, xSize: x.step, xRange: x.range, yRange: y.range, ...(grid.y?.edges ? {yEdges: grid.y.edges} : {ySize: y.step})};
	};
}
