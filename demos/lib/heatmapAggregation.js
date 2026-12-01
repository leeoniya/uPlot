function axis(min, max, bins) {
	const span = max - min, size = span / bins;
	return {min, size, inv: bins / span, last: bins - 1, edge: i => i === bins ? max : min + i * size};
}

function bucketId(xVal, yVal, x, y, ny) {
	// The last bin on each axis includes the sample maximum.
	const col = Math.min(Math.floor((xVal - x.min) * x.inv), x.last);
	const row = Math.min(Math.floor((yVal - y.min) * y.inv), y.last);
	return col * ny + row;
}

function extent(values) {
	let min = values[0], max = min;
	for (let i = 1; i < values.length; i++) {
		const v = values[i];
		if (v < min) min = v;
		else if (v > max) max = v;
	}
	return [min, max];
}

// xs and ys must be nonempty, equal-length arrays of finite coordinates.
export function getSampleBounds(xs, ys) {
	const [xmin, xmax] = extent(xs), [ymin, ymax] = extent(ys);
	return {xmin, xmax, ymin, ymax};
}

// Supply bounds from getSampleBounds only while the sample is unchanged.
// Both sample axes must have a positive span. nx and ny are positive bin counts.
export function aggregateHeatmap(xs, ys, nx, ny, bounds = getSampleBounds(xs, ys)) {
	const n = xs.length, cells = nx * ny;
	const {xmin, xmax, ymin, ymax} = bounds;
	const x = axis(xmin, xmax, nx), y = axis(ymin, ymax, ny);

	const dense = new Uint32Array(cells);
	let used = 0;
	for (let i = 0; i < n; i++) {
		const id = bucketId(xs[i], ys[i], x, y, ny);
		used += dense[id]++ === 0;
	}

	return emitCells(dense, used, nx, ny, x, y);
}

function emitCells(dense, used, nx, ny, x, y) {
	const xs = new Float64Array(used), ys = new Float64Array(used), counts = new Uint32Array(used);
	const rowAnchors = new Float64Array(ny);
	for (let row = 0; row < ny; row++)
		rowAnchors[row] = y.edge(row);

	for (let col = 0, base = 0, pos = 0; col < nx; col++, base += ny) {
		const start = pos;
		for (let row = 0; row < ny; row++) {
			const count = dense[base + row];
			if (count === 0) continue;
			ys[pos] = rowAnchors[row];
			counts[pos++] = count;
		}
		if (pos > start)
			xs.fill(x.edge(col + 1), start, pos);
	}

	return {
		data: [null, [xs, ys, counts]],
		grid: {
			x: {start: x.edge(1), bins: nx, align: -1, step: x.size},
			y: {start: rowAnchors[0], bins: ny, align: 1, step: y.size},
		},
		scratchBytes: dense.byteLength + rowAnchors.byteLength,
	};
}
