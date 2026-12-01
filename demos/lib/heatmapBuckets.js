export const edgeLabel = v => v === -Infinity ? '-Inf' : v === Infinity ? '+Inf' : String(v);
const edgeValue = s => s === '-Inf' ? -Infinity : s === '+Inf' || s === 'Inf' ? Infinity : Number(s);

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

function progression(edge, bins) {
	const first = edge(0) === -Infinity ? 1 : 0;
	const end = bins + 1 - (edge(bins) === Infinity ? 1 : 0);
	function fit(from, geometric) {
		if (end - from < 3) return;
		const a = edge(from), b = edge(from + 1);
		const step = b - a, ratio = b / a;
		if (sampleIndices(end - from).every(i => {
			const v = edge(from + i);
			const rank = geometric ? Math.log(v / a) / Math.log(ratio) : (v - a) / step;
			return Math.abs(rank - i) <= 1e-6;
		})) return geometric ? {factor: a > 0 ? ratio : 1 / ratio} : {step};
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

function bucketGeometry(labels, interval) {
	const bins = labels.length - 1;
	if (bins < 1 || interval != null && !(Number.isFinite(interval) && interval > 0)) return;
	const edge = i => edgeValue(labels[i]);
	const spacing = interval == null ? progression(edge, bins) : {step: interval};
	if (spacing == null) return;

	const {step, factor} = spacing;
	const extend = (v, dir) => factor ? v * factor ** (Math.sign(v) * dir) : v + dir * step;
	const min = edge(0) === -Infinity ? extend(edge(1), -1) : edge(0);
	const max = edge(bins) === Infinity ? extend(edge(bins - 1), 1) : edge(bins);
	if (Number.isFinite(min) && Number.isFinite(max) && min < max) return {spacing, min, max};
}

export function bucketAxis(labels, le, interval, preferNumericY, withAnchors = true) {
	const bins = labels.length - 1, align = le ? -1 : 1, offset = le ? 1 : 0;
	const geometry = bucketGeometry(labels, interval);
	const leadingZero = geometry?.min === 0 && geometry.spacing.factor != null;
	const canLog = geometry != null && (geometry.min > 0 || leadingZero);
	if (!preferNumericY || !geometry)
		return {axis: {start: offset, bins, align, step: 1, ordinal: true, labels, canLog}};

	const {spacing, min, max} = geometry;
	const anchorAt = rank => rank === 0 ? min : rank === bins ? max : edgeValue(labels[rank]);
	const start = anchorAt(offset);
	let anchors;
	if (withAnchors) {
		anchors = new Array(bins);
		anchors[0] = start;
		for (let row = 1; row < bins; row++) anchors[row] = anchorAt(row + offset);
	}
	// A declared arithmetic grid can have unlisted bins between source labels.
	const numericBins = interval == null ? bins : Math.round((max - min) / interval);
	return {axis: {start, bins: numericBins, align, ...spacing, labels, canLog,
		...(leadingZero && {nearZero: [null, edgeValue(labels[1])]})}, anchors};
}
