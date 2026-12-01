import { heatmapRunEnd, orderYLevels } from './heatmapFrame.js';
import { bucketAxis, edgeLabel, sampleIndices } from './heatmapBuckets.js';

const isX = f => /^x(Min|Max)?$/.test(f.name);
const isY = f => /^y(Min|Max)?$/.test(f.name);
const seconds = ms => ms / 1000;
const close = (a, b) => Math.abs(a - b) <= Math.abs(b) * 1e-7;
const onGrid = n => Math.abs(n - Math.round(n)) <= 1e-6;
const span = (a, b, factor) => Math.round(Math.log(b / a) / Math.log(factor));

const categoryAxis = labels => ({start: 0, bins: labels.length, align: 0, step: 1, ordinal: true, labels});

function positiveCells(xs, ys, counts, xKey, yKey, runs) {
	const n = counts.length;
	let first = 0;
	while (first < n && counts[first] > 0) first++;
	function prefix(col, read) {
		if (!read) return first === n ? col : Array.prototype.slice.call(col, 0, first);
		const out = new Array(first);
		for (let i = 0; i < first; i++) out[i] = read(i);
		return out;
	}
	let end = 0, x;
	function readX(i) {
		if (!xKey) return xs[i];
		if (!runs) return xKey(xs[i]);
		if (i >= end) { end = heatmapRunEnd(xs, i); x = xKey(xs[i]); }
		return x;
	}
	const readY = i => yKey ? yKey(ys[i]) : ys[i];
	const outY = prefix(ys, yKey && readY), outCounts = prefix(counts);
	if (first === n && xKey && runs) {
		const outX = new Array(n);
		for (let i = 0; i < n; i = end) {
			end = heatmapRunEnd(xs, i);
			const anchor = xKey(xs[i]);
			for (let j = i; j < end; j++) outX[j] = anchor;
		}
		return [outX, outY, outCounts];
	}
	const outX = prefix(xs, xKey && readX);
	for (let i = first + 1; i < n; i++) {
		const count = counts[i];
		if (count > 0) { outX.push(readX(i)); outY.push(readY(i)); outCounts.push(count); }
	}
	return [outX, outY, outCounts];
}

function columns(fields, values, key) {
	const named = name => fields.findIndex(f => f.name === name);
	const center = named(key), min = named(key + 'Min'), max = named(key + 'Max');
	const id = center >= 0 ? center : min >= 0 ? min : max;
	const field = fields[id];
	return {key, anchors: values[id], upper: min >= 0 && max >= 0 ? values[max] : null,
		align: center >= 0 ? 0 : min >= 0 ? 1 : -1, time: key === 'x' && field.type !== 'number',
		interval: field.config?.interval ?? fields[max]?.config?.interval};
}

function lowerBound(v, value, i, end) {
	while (i < end) {
		const mid = Math.floor((i + end) / 2);
		if ((v[mid] ?? -Infinity) < value) i = mid + 1; else end = mid;
	}
	return i;
}

// X may repeat. Within one X run, Y strictly increases, including rows with zero counts.
function extrema(v, isX, runs, signed, neighbors) {
	if (isX && !signed) return {min: 0, max: v.length - 1};
	let min = 0, max = v.length - 1, positive = -1, negative = -1, nextNegative = -1, zero = -1;
	let lo = Infinity, hi = -Infinity, pos = Infinity, neg = -Infinity, nextNeg = -Infinity;
	let previous, remaining = neighbors ? 4 : 0;
	function visit(i) {
		const a = v[i] ?? -Infinity;
		if (remaining && a !== previous) { neighbors.add(i); previous = a; remaining--; }
		if (a < lo) { lo = a; min = i; }
		if (a > hi) { hi = a; max = i; }
		if (signed) {
			if (a === 0) zero = i;
			if (a > 0 && a < pos) { pos = a; positive = i; }
			if (a < 0 && a > neg) { nextNeg = neg; nextNegative = negative; neg = a; negative = i; }
			else if (a < neg && a > nextNeg) { nextNeg = a; nextNegative = i; }
		}
		return a;
	}
	for (let start = 0, end; start < v.length; start = end) {
		end = isX ? v.length : runs ? heatmapRunEnd(runs, start) : start + 1;
		const a = visit(start);
		if (end === start + 1) continue;
		// Supplement the fixed spacing probes with the first few distinct Y anchors.
		for (let i = start + 1; remaining && i < end - 1; i++) visit(i);
		const b = visit(end - 1);
		if (!signed || a > 0 || a === b) continue;
		const split = a === 0 ? start : b < 0 ? end : lowerBound(v, 0, start, end);
		if (split > start) {
			const lastNeg = visit(split - 1);
			if (a < lastNeg) visit(isX ? lowerBound(v, lastNeg, start, split) - 1 : split - 2);
		}
		if (split < end && visit(split) === 0 && b > 0) visit(isX ? heatmapRunEnd(v, split) : split + 1);
	}
	return {min, max, positive, negative, nextNegative, zero};
}

function pairSpacing(pairs) {
	const [a, b] = pairs[0], step = b - a;
	if (pairs.every(([lo, hi]) => close(hi - lo, step) && onGrid((lo - a) / step))) return {step};
	let factor, pos, neg;
	for (const [lo, hi] of pairs) {
		if (lo <= 0 && hi > 0) continue; // The zero interval is not part of either progression.
		if (hi === 0) return;
		const ratio = lo > 0 ? hi / lo : lo / hi;
		factor ??= ratio;
		if (!close(Math.log(ratio), Math.log(factor))) return;
		const origin = lo > 0 ? (pos ??= lo) : (neg ??= lo);
		if (!onGrid(Math.log(lo / origin) / Math.log(factor))) return;
	}
	return {factor};
}

// Probe in X order, including the immediate neighbors of each sampled run.
function sampleX(xs, probes) {
	const vals = [];
	const add = v => { if (v !== vals[vals.length - 1]) vals.push(v); };
	if (probes.length === xs.length) {
		for (const i of probes) add(xs[i]);
		return vals;
	}
	let end = 0;
	for (const i of probes) {
		if (i < end) continue;
		const v = xs[i];
		if (i > end) {
			const first = xs[i - 1] === v ? lowerBound(xs, v, end, i) : i;
			if (first > end) add(xs[first - 1]);
		}
		add(v);
		end = heatmapRunEnd(xs, i);
		if (end < xs.length) add(xs[end]);
	}
	return vals;
}

function anchorSpacing(vals, time) {
	if (vals.length < 2) return;
	const first = vals[0], last = vals.at(-1);
	const rest = vals.slice(1);
	const step = Math.min(...rest.map((v, i) => v - vals[i]));
	const linear = vals.every(v => onGrid((v - first) / step));
	// Geometric anchors such as 1, 2, 4 also fit a sparse arithmetic grid.
	if (!time && vals.length >= 3 && (first > 0 || last < 0) && !(linear && close(last - first, step * (vals.length - 1)))) {
		const factor = Math.min(...rest.map((v, i) => first > 0 ? v / vals[i] : vals[i] / v));
		if (vals.every(v => onGrid(Math.log(v / first) / Math.log(factor)))) return {factor};
	}
	if (linear) return {step};
}

function inferAxis({key, anchors, align, upper, interval, time}, runs) {
	const n = anchors.length;
	if (!n) return {start: 0, bins: 0, align, step: interval ?? 1};
	const first = anchors[0];
	if (upper && first == null) return;
	const probes = interval == null ? sampleIndices(n) : null;
	const neighbors = key === 'y' && !upper && probes && probes.length < n ? new Set() : null;
	const ext = extrema(anchors, key === 'x', runs, upper && interval == null, neighbors);
	const start = ext.min === 0 ? first : anchors[ext.min], last = anchors[ext.max];
	// Open pairs need source labels even when an interval supplies their numeric width.
	if (upper && (start == null || upper[ext.max] == null)) return;
	let spacing;
	if (interval != null) spacing = {step: interval};
	else if (!upper && key === 'x') spacing = anchorSpacing(sampleX(anchors, probes), time);
	else {
		const indices = neighbors ?? new Set();
		for (const i of probes) indices.add(i);
		for (const i of Object.values(ext)) if (i >= 0) indices.add(i);
		if (upper) spacing = pairSpacing(Array.from(indices, i => [anchors[i], upper[i]]));
		else {
			const levels = new Set();
			for (const i of indices) levels.add(anchors[i]);
			spacing = anchorSpacing(orderYLevels([...levels]), time);
		}
	}
	if (!spacing) return;
	if (spacing.step != null) {
		const bins = Math.round((last - start) / spacing.step) + 1;
		const axis = {start, bins, align, ...spacing};
		if (key === 'y' && upper && bins === 1 && start < 0) {
			const hi = upper[ext.max];
			if (hi > 0 && close(hi - start, spacing.step)) axis.zeroBucket = [start, hi];
		}
		return axis;
	}
	const {factor} = spacing;
	if (upper && start <= 0 && (last >= 0 || upper[ext.max] > 0)) {
		const zeroBucket = ext.negative >= 0 && upper[ext.negative] > 0 ? [anchors[ext.negative], upper[ext.negative]] : null;
		const neg = zeroBucket ? ext.nextNegative : ext.negative;
		const negativeEdge = neg < 0 ? null : upper[neg];
		let positiveEdge = ext.positive >= 0 ? anchors[ext.positive] : null;
		if (ext.zero >= 0) {
			const hi = upper[ext.zero];
			if (start !== 0 || !onGrid(Math.log(positiveEdge / hi) / Math.log(factor))) return;
			positiveEdge = hi; // The first regular bins after zero may be empty.
		}

		const negativeBins = negativeEdge == null ? 0 : span(negativeEdge, start, factor);
		const positiveBins = positiveEdge == null ? 0 : span(positiveEdge, last, factor) + 1;

		return {start, bins: negativeBins + positiveBins + (zeroBucket || start === 0 ? 1 : 0), align, factor,
			...((negativeEdge != null || positiveEdge != null) && {nearZero: [negativeEdge, positiveEdge]}), ...(zeroBucket && {zeroBucket})};
	}
	return {start, bins: Math.abs(span(start, last, factor)) + 1, align, factor};
}

function ranked({key, anchors, upper}, withAnchors) {
	const ranks = new Map();
	for (let i = 0; i < anchors.length; i = key === 'x' ? heatmapRunEnd(anchors, i) : i + 1) {
		ranks.set(anchors[i] ?? -Infinity, 0);
		if (upper) ranks.set(upper[i] ?? Infinity, 0);
	}
	const values = [...ranks.keys()];
	if (key === 'y') orderYLevels(values);
	const le = upper && key === 'y';
	let rank;
	if (withAnchors) {
		values.forEach((v, i) => ranks.set(v, le ? i + 1 : i));
		rank = upper ? v => ranks.get(v ?? -Infinity) : v => ranks.get(v);
	}
	if (!upper) return {axis: categoryAxis(values.map(String)), key: rank};
	const labels = values.map(edgeLabel);
	return le ? {labels, key: rank} : {axis: categoryAxis(labels.slice(1).map((hi, i) => `(${labels[i]}, ${hi}]`)), key: rank};
}

function axisKeys(col, withAnchors, runs) {
	const axis = inferAxis(col, runs);
	if (!axis) return ranked(col, withAnchors);
	if (!col.time) return {axis};
	axis.start = seconds(axis.start);
	if (axis.step != null) axis.step = seconds(axis.step);
	if (axis.nearZero) axis.nearZero = axis.nearZero.map(edge => edge == null ? null : seconds(edge));
	if (axis.zeroBucket) axis.zeroBucket = axis.zeroBucket.map(seconds);
	return {axis, key: seconds};
}

function cellGeometry(fields, values, preferNumericY, withAnchors = true) {
	const xc = columns(fields, values, 'x'), yc = columns(fields, values, 'y');
	const {axis: x, key: xKey} = axisKeys(xc, withAnchors);
	x.time = xc.time && !x.ordinal;
	// With short X runs, scanning Y directly is cheaper than searching for every run end.
	const runs = xc.anchors.length >= 8 * x.bins ? xc.anchors : null;
	let {axis: y, key: yKey, labels} = axisKeys(yc, withAnchors, runs);
	if (labels) {
		const {axis, anchors} = bucketAxis(labels, true, yc.interval, preferNumericY, withAnchors);
		y = axis;
		if (anchors) {
			const rank = yKey;
			yKey = v => anchors[rank(v) - 1]; // Paired Y buckets use one-based upper-edge ranks.
		}
	}
	else {
		const lower = y.start + (y.align - 1) / 2 * (y.step ?? 0);
		y.canLog = y.bins > 0 && !y.ordinal && (lower > 0 || (y.nearZero != null || y.zeroBucket != null) && y.nearZero?.[0] == null);
	}
	return {grid: {x, y}, xs: xc.anchors, ys: yc.anchors, xKey, yKey, runs};
}

function requireOneFrame(argc, preferNumericY) {
	if (argc !== 1 && !(argc === 2 && typeof preferNumericY === 'boolean'))
		throw new TypeError('Expected one source frame. Align and merge separate series into a wide frame before calling the adapter.');
}

export function heatmapCells({schema: {fields}, data: {values}}, preferNumericY = false) {
	requireOneFrame(arguments.length, preferNumericY);
	const {grid, xs, ys, xKey, yKey, runs} = cellGeometry(fields, values, preferNumericY);
	const counts = values[fields.findIndex(f => f.name === 'count')];
	return {grid, data: [null, positiveCells(xs, ys, counts, xKey, yKey, runs)]};
}

const boundKind = labels => labels?.le != null ? 'le' : labels?.ge != null ? 'ge' : null;

function rowGeometry(fields, domain, timeSeries, preferNumericY, withAnchors = true) {
	const xField = fields[0];
	const time = timeSeries || xField.type === 'time' || (xField.type == null && xField.name?.toLowerCase() === 'time');
	const {axis: x, key} = time ? axisKeys({key: 'x', anchors: domain, align: -1, time, interval: xField.config?.interval}, withAnchors) :
		{axis: categoryAxis(Array.from(domain, String))};
	x.time = time && !x.ordinal;
	const kind = !timeSeries && boundKind(fields[1]?.labels);
	const le = kind === 'le', offset = le ? 1 : 0;
	let y, anchors;
	if (kind) {
		const labels = le ? ['-Inf'] : [];
		let interval;
		for (let i = 1; i < fields.length; i++) {
			const f = fields[i];
			labels.push(String(f.labels[kind]));
			interval ??= f.config?.interval;
		}
		if (!le) labels.push('+Inf');
		({axis: y, anchors} = bucketAxis(labels, le, interval, preferNumericY, withAnchors));
	}
	else {
		const labels = [];
		for (let i = 1; i < fields.length; i++) labels.push(fields[i].name);

		y = categoryAxis(labels);
		y.canLog = false;
	}
	return {grid: {x, y}, key, anchors, offset};
}

function rowsFromColumns(fields, values, timeSeries, preferNumericY) {
	const domain = values[0];
	const {grid, key, anchors, offset} = rowGeometry(fields, domain, timeSeries, preferNumericY);
	const rows = fields.length - 1;
	const xs = [], ys = [], counts = [];
	for (let col = 0; col < domain.length; col++) {
		let anchor = col, needsKey = key != null;
		for (let row = 0; row < rows; row++) {
			const count = values[row + 1][col];
			if (count > 0) {
				if (needsKey) { anchor = key(domain[col]); needsKey = false; }
				xs.push(anchor); ys.push(anchors ? anchors[row] : row + offset); counts.push(count);
			}
		}
	}
	return {grid, data: [null, [xs, ys, counts]]};
}

export function heatmapRows({schema, data}, preferNumericY = false) {
	requireOneFrame(arguments.length, preferNumericY);
	return rowsFromColumns(schema.fields, data.values, false, preferNumericY);
}

export function heatmapTimeSeries({schema, data}) {
	requireOneFrame(arguments.length);
	return rowsFromColumns(schema.fields, data.values, true, false);
}

function commonUnit(fields) {
	const units = new Set(fields.map(f => f.config?.unit).filter(Boolean));
	if (units.size === 1) return units.values().next().value;
}

function sourceType({fields, meta}) {
	return meta?.type ?? (fields.some(f => f.name === 'count') && fields.some(isX) ? 'heatmap-cells' : 'heatmap-rows');
}

// A negative-side interval rules out log display. Without paired source bounds the test is unknown.
export function hasNonPositiveYBucket(source) {
	requireOneFrame(arguments.length);
	const {schema} = source;
	if (sourceType(schema) !== 'heatmap-cells') return undefined;
	const min = schema.fields.findIndex(f => f.name === 'yMin'), max = schema.fields.findIndex(f => f.name === 'yMax');
	if (min < 0 || max < 0) return undefined;

	const {values} = source.data, lo = values[min], hi = values[max];
	for (let i = 0; i < hi.length; i++) {
		const upper = hi[i];
		// Null means an open end: -Infinity for the lower edge, +Infinity for the upper.
		if (upper != null && upper <= 0 && (lo[i] ?? -Infinity) < upper) return true;
	}
	return false;
}


// Return the adapter's grid without reading counts or series values.
export function inferHeatmapGrid({schema, data}, preferNumericY = false) {
	requireOneFrame(arguments.length, preferNumericY);
	const type = sourceType(schema);
	if (type === 'heatmap-cells') return cellGeometry(schema.fields, data.values, preferNumericY, false).grid;
	return rowGeometry(schema.fields, data.values[0], type !== 'heatmap-rows', preferNumericY, false).grid;
}

export function adaptHeatmapFrame(frame, preferNumericY = false) {
	requireOneFrame(arguments.length, preferNumericY);
	const {fields} = frame.schema;
	const type = sourceType(frame.schema);
	let result, yUnit, valueUnit;
	if (type === 'heatmap-cells') {
		result = heatmapCells(frame, preferNumericY);
		yUnit = commonUnit(fields.filter(isY));
		valueUnit = fields.find(f => f.name === 'count')?.config?.unit;
	}
	else {
		result = type === 'heatmap-rows' ? heatmapRows(frame, preferNumericY) : heatmapTimeSeries(frame);
		valueUnit = commonUnit(fields.slice(1));
	}

	if (yUnit) result.yUnit = yUnit;
	if (valueUnit) result.valueUnit = valueUnit;
	return result;
}
