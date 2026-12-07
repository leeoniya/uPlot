import { buildExemplarFrame } from './exemplarFrame.js';
import { edgeValue } from './heatmapBuckets.js';
import { heatmapRunEnd } from './heatmapFrame.js';
import { compileGridAxis } from './heatmapGrid.js';

// The labels are source bounds (possibly infinite), not the heatmap's ordinal coordinates.
function ordinalEdges(y) {
	if (!y.ordinal || (y.align !== -1 && y.align !== 1) || y.labels?.length !== y.bins + 1)
		throw new TypeError('Expected an ordinal le or ge grid with bucket edge labels');
	return y.labels;
}

// Return [Time, plotY]. A null Y skips the point but keeps its index in every source column.
export function adaptExemplarFrame({schema: {fields}, data: {values}}, y, positiveLog = false) {
	const column = name => values[fields.findIndex(f => f.name === name)];
	const xs = column('Time'), raw = column('Value'), le = column('le'), bounds = le ?? column('ge');
	if (!xs || !raw || raw.length !== xs.length || (bounds && bounds.length !== xs.length))
		throw new TypeError('Expected equal-length exemplar columns: Time, Value, and optional le or ge');

	if (!y.ordinal)
		return [xs, Array.from(raw, v => Number.isFinite(v) && (!positiveLog || v > 0) ? v : null)];

	const labels = ordinalEdges(y);
	if (bounds) {
		const centers = new Map(), offset = le ? 1 : 0;
		for (let row = 0; row < y.bins; row++) centers.set(labels[row + offset], row + 0.5);
		return [xs, Array.from(bounds, label => centers.get(label) ?? null)];
	}

	// With no bucket label, use the source interval: (lo, hi] for le or [lo, hi) for ge.
	const edges = labels.map(edgeValue);
	return [xs, Array.from(raw, v => {
		if (!Number.isFinite(v)) return null;
		const hi = edges.findIndex(edge => y.align === -1 ? v <= edge : v < edge);
		return hi > 0 ? hi - 0.5 : null;
	})];
}

function classicRows(y) {
	const values = ordinalEdges(y).map(edgeValue);
	for (let i = 1; i < values.length; i++) {
		if (!(values[i] > values[i - 1])) throw new RangeError('Expected increasing numeric bucket bounds');
	}
	// Generate finite observations for open buckets. Start positive latency buckets at zero.
	if (values[0] === -Infinity) {
		const hi = values[1];
		values[0] = hi > 0 ? 0 : hi - (Math.abs(hi) || 1);
	}
	if (values.at(-1) === Infinity) {
		const lo = values.at(-2);
		values[values.length - 1] = lo + (lo - (values.at(-3) ?? lo) || Math.abs(lo) || 1);
	}
	return {values, index: anchor => anchor - y.start};
}

function sampleValue(lo, hi, fraction, geometric, upperInclusive) {
	// Geometric bins use log space on either side of zero. The zero bucket uses linear space.
	const v = geometric && (lo > 0 || hi < 0)
		? Math.sign(lo) * Math.exp((1 - fraction) * Math.log(Math.abs(lo)) + fraction * Math.log(Math.abs(hi)))
		: (1 - fraction) * lo + fraction * hi;
	// Rounding can land on an excluded endpoint, even with a fraction strictly inside (0, 1).
	return upperInclusive ? (v > lo ? Math.min(v, hi) : hi) : (v < hi ? Math.max(v, lo) : lo);
}

function generate(kind, {grid: {x, y}, data}, {seed = 1, count = 40, recentFraction = 0.25} = {}) {
	if (!x.time || x.ordinal || !(x.step > 0)) throw new TypeError('Exemplars need an arithmetic time grid in milliseconds');
	if (!Number.isSafeInteger(count) || count < 0 || !(recentFraction > 0 && recentFraction <= 1))
		throw new RangeError('Expected a nonnegative integer count and a recentFraction in (0, 1]');
	if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Expected an unsigned 32-bit seed');
	const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
	const classic = kind === 'classic';
	if (!classic && y.ordinal) throw new TypeError('Native exemplars need a numeric Y grid');
	const rows = classic ? classicRows(y) : compileGridAxis(y);
		const upper = y.align === -1, bucketKey = upper ? 'le' : 'ge';
	const [xs, ys, counts] = data[1];
	const offset = (x.align - 1) * x.step / 2, span = x.bins * x.step;
	const cutoff = Math.ceil(x.start + offset + span * (1 - recentFraction));
	// Upper-anchored time bins own (lo, hi]; other bins own [lo, hi).
	const firstMs = lo => Math.max(cutoff, x.align === -1 ? Math.floor(lo) + 1 : Math.ceil(lo));
	const lastMs = lo => x.align === -1 ? Math.floor(lo + x.step) : Math.ceil(lo + x.step) - 1;

	const indices = [], cumulative = [];
	let total = 0;
	for (let i = 0; count > 0 && i < xs.length;) {
		const end = heatmapRunEnd(xs, i), lo = xs[i] + offset;
		const available = lastMs(lo) - firstMs(lo) + 1;
		if (available > 0) {
			const share = Math.min(1, available / x.step);
			for (let j = i; j < end; j++) {
				indices.push(j);
				cumulative.push(total += share * counts[j]);
			}
		}
		i = end;
	}

	const events = [];
	for (let i = 0; total > 0 && i < count; i++) {
		const target = random() * total;
		let lo = 0, hi = cumulative.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (cumulative[mid] <= target) lo = mid + 1; else hi = mid;
		}
		const j = indices[lo], left = xs[j] + offset, first = firstMs(left);
		const time = first + Math.floor(random() * (lastMs(left) - first + 1));
		const row = rows.index(ys[j]);
		const value = sampleValue(rows.values[row], rows.values[row + 1], random(), y.factor != null, upper);
		const event = {time, value};
		if (classic) event[bucketKey] = y.labels[upper ? row + 1 : row];
		events.push(event);
	}
	events.sort((a, b) => a.time - b.time);
	return buildExemplarFrame(kind, events, x.step, random, bucketKey);
}

export const generateClassicExemplarFrame = (frame, options) => generate('classic', frame, options);
export const generateNativeExemplarFrame = (frame, options) => generate('native', frame, options);
