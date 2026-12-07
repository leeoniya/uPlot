export const edgeLabel = v => v === -Infinity ? '-Inf' : v === Infinity ? '+Inf' : String(v);
export const edgeValue = s => s === '-Inf' ? -Infinity : s === '+Inf' || s === 'Inf' ? Infinity : Number(s);

// Check adjacent observations at both ends and throughout the domain. Confidence checks are
// bounded, not a validation pass over every cell or every label in a trusted producer's frame.
export function sampleIndices(n) {
	if (n <= 32) return Array.from({length: n}, (_, i) => i);
	const indices = [];
	for (let j = 0; j < 16; j++) {
		const i = Math.floor(j * (n - 2) / 15);
		indices.push(i, i + 1);
	}
	return indices;
}

function progression(edge, bins, dense) {
	const first = edge(0) === -Infinity ? 1 : 0;
	const end = bins + 1 - (edge(bins) === Infinity ? 1 : 0);
	function fit(from, geometric) {
		if (end - from < (dense ? 2 : 3)) return;
		const a = edge(from), b = edge(from + 1);
		const step = b - a, ratio = b / a;
		function matches(i) {
			const v = edge(from + i);
			const rank = geometric ? Math.log(v / a) / Math.log(ratio) : (v - a) / step;
			return Math.abs(rank - i) <= 1e-6;
		}
		// Dense fields enumerate every bucket. A skipped interior edge could misplace a whole row.
		if (dense) {
			for (let i = 0; i < end - from; i++) if (!matches(i)) return;
		}
		else if (!sampleIndices(end - from).every(matches)) return;
		return geometric ? {factor: a > 0 ? ratio : 1 / ratio} : {step};
	}
	return fit(first, false) ?? fit(first === 0 && edge(0) === 0 ? 1 : first, true);
}

// Use the source anchor, not a projected edge: log clipping and unlisted numeric bins do not change the source interval.
export function bucketLabel({labels, align, ordinal, start}, anchor) {
	if (!labels) return;
	if (align === 0) return labels[anchor];
	const le = align === -1;
	let row;
	if (ordinal) row = anchor - start;
	else {
		let lo = 0, hi = labels.length - 2;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1, edge = edgeValue(labels[mid + 1]);
			if (anchor > edge || !le && anchor === edge) lo = mid + 1;
			else hi = mid;
		}
		row = lo;
	}
	return le ? `(${labels[row]}, ${labels[row + 1]}]` : `[${labels[row]}, ${labels[row + 1]})`;
}

function bucketGeometry(labels, cellY) {
	const interval = cellY?.interval;
	const bins = labels.length - 1;
	if (bins < 1 || interval != null && !(Number.isFinite(interval) && interval > 0)) return;
	const edge = i => edgeValue(labels[i]);
	const spacing = interval == null ? progression(edge, bins, cellY == null) : {step: interval};
	if (spacing == null) return;

	const {step, factor} = spacing;
	const extend = (v, dir) => factor ? v * factor ** (Math.sign(v) * dir) : v + dir * step;
	const min = edge(0) === -Infinity ? extend(edge(1), -1) : edge(0);
	const max = edge(bins) === Infinity ? extend(edge(bins - 1), 1) : edge(bins);
	if (Number.isFinite(min) && Number.isFinite(max) && min < max) return {spacing, min, max};
}

export function bucketAxis(labels, le, preferNumericY, withAnchors = true, cellY) {
	const bins = labels.length - 1, align = le ? -1 : 1, offset = le ? 1 : 0;
	const geometry = preferNumericY && bucketGeometry(labels, cellY);
	if (!geometry)
		return {axis: {start: offset, bins, align, step: 1, ordinal: true, labels}};

	const {spacing, min, max} = geometry;
	const anchorAt = rank => rank === 0 ? min : rank === bins ? max : edgeValue(labels[rank]);
	const start = anchorAt(offset);
	let anchors;
	if (withAnchors) {
		anchors = new Array(bins);
		anchors[0] = start;
		for (let row = 1; row < bins; row++) anchors[row] = anchorAt(row + offset);
	}
	// Only a sparse cell frame can declare an interval with unlisted bins.
	const numericBins = cellY?.interval == null ? bins : Math.round((max - min) / cellY.interval);
	return {axis: {start, bins: numericBins, align, ...spacing, labels,
		...(min === 0 && spacing.factor != null && {nearZero: [null, edgeValue(labels[1])]})}, anchors};
}
