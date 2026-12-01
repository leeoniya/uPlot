// node scripts/bench-heatmap-ymax-progression.mjs [--pairs]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { generateHeatmapCells } from '../demos/lib/heatmapCellsData.js';
import { adaptHeatmapFrame, inferHeatmapGrid } from '../demos/lib/heatmapFrameAdapters.js';
import { compileGridAxis } from '../demos/lib/heatmapGrid.js';

const ascending = (a, b) => a - b;
const tolerance = 1e-7;
const close = (value, reference) => Math.abs(value - reference) <= tolerance * Math.abs(reference);

function setBounds(yMaxValues) {
	const distinct = new Set(yMaxValues);
	distinct.delete(null);
	const bounds = [];
	for (const value of distinct) if (Number.isFinite(value)) bounds.push(value);
	return bounds.sort(ascending);
}

// Cache hits skip Set.add(). Collisions only cause extra Set insertions.
function cachedSetBounds(values) {
	const cache = new Float64Array(1024).fill(NaN), distinct = new Set();
	const num = new Float64Array(1), words = new Uint32Array(num.buffer);
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (!Number.isFinite(v)) continue;
		num[0] = v;
		const w = words[0] ^ words[1];
		const slot = (w ^ w >>> 10 ^ w >>> 20) & 1023;
		if (cache[slot] !== v) {
			cache[slot] = v;
			distinct.add(v);
		}
	}
	return Array.from(distinct).sort(ascending);
}

function orderedBounds(values) {
	const bounds = [];
	let at = 0, prev = -Infinity, budget = values.length;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (!Number.isFinite(v) || v === prev) continue;
		if (v < prev) at = 0;
		prev = v;
		const from = at;
		while (at < bounds.length && bounds[at] < v) at++;
		budget -= at - from;
		if (at === bounds.length) bounds.push(v || 0); // Match Set's normalization of -0.
		else if (bounds[at] !== v) {
			budget -= bounds.length - at; // Entries the insertion must shift.
			bounds.splice(at, 0, v || 0);
		}
		// Avoid quadratic work on short, disordered runs with many distinct values.
		if (budget < 0) return setBounds(values);
		at++;
	}
	return bounds;
}

// Compare source intervals with adjacent numeric edges, not with consecutive occupied rows.
// These fixtures have no signed-grid spacers. Compile edges in each timed call, never on log display.
function fitsGridPairs(lo, hi, grid) {
	const {bins, labels} = grid, {values} = compileGridAxis(grid);
	const min = new Float64Array(bins + 1), max = new Float64Array(bins + 1);
	for (let j = 0; j <= bins; j++) {
		const edge = values[j], eps = Math.abs(edge) * tolerance;
		min[j] = edge - eps;
		max[j] = edge + eps;
	}
	// Only source labels justify an open endpoint; the display edges themselves are finite.
	if (labels?.[0] === '-Inf') min[0] = max[0] = -Infinity;
	if (labels?.at(-1) === '+Inf' || labels?.at(-1) === 'Inf') min[bins] = max[bins] = Infinity;
	let j = 0;
	for (let i = 0; i < lo.length; i++) {
		const a = lo[i] ?? -Infinity, b = hi[i] ?? Infinity;
		if (a < min[j]) j = 0;
		while (j < bins && a > max[j]) j++;
		if (j === bins || !(a >= min[j] && b >= min[j + 1] && b <= max[j + 1])) return false;
	}
	return true;
}

const candidate = {start: 1, align: 1, factor: 2, bins: 4};
assert.equal(fitsGridPairs([1,2,8,1], [2,4,16,2], candidate), true); // A gap and a new X run.
assert.equal(fitsGridPairs([1,2,5], [2,4,8], candidate), false); // Regular uppers, wrong lower edge.
assert.equal(fitsGridPairs([1,3], [2,6], candidate), false); // Right ratio, off-grid interval.
assert.equal(fitsGridPairs([1,2,4], [2,4,9], candidate), false); // Wrong upper edge.

function progression(bounds) {
	if (bounds.length < 3) return 'insufficient';

	const step = bounds[1] - bounds[0], ratio = bounds[1] / bounds[0];
	let arithmetic = Number.isFinite(step);
	// In ascending order a negative-only sequence has 0 < ratio < 1. Do not
	// take absolute values or stitch separate sequences across zero.
	const sameSign = bounds[0] > 0 || bounds.at(-1) < 0;
	let geometric = sameSign && ratio > 0 && Number.isFinite(ratio);
	for (let i = 2; i < bounds.length; i++) {
		const a = bounds[i - 1], b = bounds[i];
		if (!close(b - a, step)) arithmetic = false;
		if (sameSign && !close(b / a, ratio)) geometric = false;
	}
	return arithmetic ? 'arithmetic' : geometric ? 'geometric' : 'irregular';
}

// Expected answers, independent of the production adapter. A missing level or
// a single late defect must not pass just because most pairs fit a grid.
for (const [input, expected] of [
	[[null, Infinity, -Infinity, NaN], 'insufficient'],
	[[4, 4, 4], 'insufficient'],
	[[1, -0, 0, 2], 'arithmetic'],
	[[4, 2, null, 4, 2], 'insufficient'],
	[[10, 2, 6, null, 6, NaN, Infinity], 'arithmetic'],
	[[-4, -2, 0, 2, 4], 'arithmetic'],
	[[100, null, 1, 10, 1, 100, 10], 'geometric'],
	[[-2, -8, -4, -1], 'geometric'],
	[[-4, -2, 1], 'irregular'],
	[[0, 1, 2, 4], 'irregular'],
	[[0, .1, .2, .300000001], 'arithmetic'],
	[[1, 10, 100, 1000.00001], 'geometric'],
	[[1, 10, 100, 1000.001], 'irregular'],
	[[1, 2, 4, 16], 'irregular'],
	[[...Array.from({length: 128}, (_, i) => i), 129], 'irregular'],
	[Array.from({length: 512}, (_, i) => 511 - i), 'arithmetic'],
]) {
	const reference = setBounds(input);
	assert.deepEqual(orderedBounds(input), reference);
	assert.deepEqual(cachedSetBounds(input), reference);
	assert.equal(progression(reference), expected);
}

const [synthetic] = generateHeatmapCells({xGapProbability: .02});
const [nhcb] = JSON.parse(readFileSync(new URL('../demos/data/heatmap-otel-nhcb.json', import.meta.url)));
for (const frame of [synthetic, nhcb]) {
	assert.deepEqual(frame.schema.fields.map(f => f.name), ['xMax', 'yMin', 'yMax', 'count', 'yLayout']);
	assert.ok(frame.data.values.every(col => col.length === frame.data.values[0].length));
}

const withValues = (frame, values) => ({...frame, data: {...frame.data, values}});
function filterNhcb(keep) {
	const cols = nhcb.data.values, [, lo, hi] = cols;
	return withValues(nhcb, cols.map(col => col.filter((_, i) => keep(lo[i], hi[i]))));
}
const noNullUpper = filterNhcb((lo, hi) => hi !== null);
const finite = filterNhcb((lo, hi) => Number.isFinite(lo) && Number.isFinite(hi));
const moveEdge = v => v === 10000 ? 12000 : v;
const irregular = withValues(finite, finite.data.values.map((col, i) => i === 1 || i === 2 ? col.map(moveEdge) : col));
// Check the observed interval dictionary, not per-X adjacency: an X column can omit empty bins.
for (const [frame, edges] of [[finite, [1, 10, 100, 1000, 10000, 100000]], [irregular, [1, 10, 100, 1000, 12000, 100000]]]) {
	const [, lo, hi] = frame.data.values;
	assert.deepEqual(new Set(lo.map((v, i) => `${v}:${hi[i]}`)), new Set(edges.slice(1).map((v, i) => `${edges[i]}:${v}`)));
}

// Source-only prototype: arithmetic or positive geometric bins, optionally with open outer ends.
// A finite pair gives the actual width even when intervening bins never appear in any column.
const onGrid = rank => Math.abs(rank - Math.round(rank)) <= tolerance;
function pairProgression(lo, hi) {
	let seed = 0;
	while (seed < lo.length && (lo[seed] == null || hi[seed] == null)) seed++;
	if (seed === lo.length) return 'insufficient';
	const origin = lo[seed], step = hi[seed] - origin, relativeStep = step / origin;
	const logStep = Math.log1p(relativeStep);
	let arithmetic = step > 0, geometric = arithmetic && origin > 0;
	const linearEdge = v => onGrid((v - origin) / step);
	const logEdge = v => v > 0 && onGrid(Math.log(v / origin) / logStep);
	let min = Infinity, max = -Infinity, openLo, openHi;
	for (let i = 0; i < lo.length; i++) {
		const a = lo[i], b = hi[i];
		if (a == null) {
			if (!Number.isFinite(b) || (openLo != null && openLo !== b)) return 'irregular';
			openLo = b;
		}
		else if (b == null) {
			if (!Number.isFinite(a) || (openHi != null && openHi !== a)) return 'irregular';
			openHi = a;
		}
		else {
			if (!(a < b && Number.isFinite(a) && Number.isFinite(b))) return 'irregular';
			if (a < min) min = a;
			if (b > max) max = b;
			if (arithmetic) arithmetic = close(b - a, step) && linearEdge(a);
			if (geometric) geometric = close(b - a, a * relativeStep) && logEdge(a);
			if (!arithmetic && !geometric) return 'irregular';
		}
	}
	// Only the unknown side of an open pair is exempt. Its finite edge must still fit the lattice.
	if (openLo > min || openHi < max) return 'irregular';
	const endsFit = fits => (openLo == null || fits(openLo)) && (openHi == null || fits(openHi));
	return arithmetic && endsFit(linearEdge) ? 'arithmetic' : geometric && endsFit(logEdge) ? 'geometric' : 'irregular';
}

for (const [lo, hi, kind] of [
	[[1,2,8,1], [2,4,16,2], 'geometric'], // A missing bin and an X restart.
	[[1,2,5], [2,4,8], 'irregular'],       // Regular upper edges, wrong lower edge.
	[[1,3], [2,6], 'irregular'],            // Same ratio, off-grid origin.
	[[1,7], [3,9], 'arithmetic'],           // Same width with missing bins.
	[[1,6], [3,8], 'irregular'],            // Same width, off-grid origin.
	[[null,2,4,16], [1,4,8,null], 'geometric'],
	[[null,2,4], [3,4,8], 'irregular'],    // Open interval overlaps a finite bin.
	[[null,2,4], [1.5,4,8], 'irregular'],  // Open interval ends off-grid.
	[[null,1], [1,null], 'insufficient'],
]) assert.equal(pairProgression(lo, hi), kind);

const warmMs = 500, samples = 51;
function measure(run, expected, batch) {
	function sample() {
		let sum = 0;
		const start = performance.now();
		for (let i = 0; i < batch; i++) sum += run();
		const us = (performance.now() - start) * 1000 / batch;
		assert.equal(sum, expected * batch); // Consume every result, but keep assertions outside the timer.
		return us;
	}
	const end = performance.now() + warmMs;
	do { sample(); } while (performance.now() < end);
	const times = Array.from({length: samples}, sample).sort(ascending);
	return {median: times[(samples - 1) / 2], p95: times[Math.ceil(.95 * samples) - 1]};
}

console.log(`${process.release.name} ${process.version}; ${cpus()[0].model}; relative tolerance ${tolerance}`);
console.log(`${warmMs} ms warmup per operation, ${samples} serial batches; median / p95 of batch means in µs/call.`);
const timings = t => `${t.median.toFixed(3)} / ${t.p95.toFixed(3)}`;
const cases = [
	['synthetic (default seed, xGapProbability=.02)', synthetic, 'geometric'],
	['OTel NHCB', nhcb, 'geometric'],
	['NHCB, no null upper', noNullUpper, 'geometric'],
	['NHCB, finite at both ends', finite, 'geometric'],
	['NHCB, finite; shared edge 10000 -> 12000', irregular, 'irregular'],
];
const pairsOnly = process.argv.includes('--pairs');
if (pairsOnly) {
	// Two late bins share a moved edge between the adapter's probes; all source bounds stay finite.
	const edges = Array.from({length: 513}, (_, i) => i === 500 ? 500.25 : i);
	const make = fn => Array.from({length: 512}, (_, i) => fn(i));
	cases.push(['512 finite arithmetic bins, late irregular edge', withValues(synthetic,
		[make(() => 60000), edges.slice(0, -1), edges.slice(1), make(() => 1), make(() => 0)]), 'irregular']);
}
for (const [name, frame, expected] of cases) {
	const [xs, lo, hi] = frame.data.values;
	const batch = hi.length > 1000 ? 4 : 1024;
	if (pairsOnly) {
		assert.equal(pairProgression(lo, hi), expected, name);
		const pairs = () => pairProgression(lo, hi) === expected;
		const adapt = () => adaptHeatmapFrame(frame, true);
		const consume = out => out.data[1][2].length + out.grid.y.bins;
		const initial = adapt(), grid = initial.grid.y, checksum = consume(initial);
		const infer = () => inferHeatmapGrid(frame, true);
		assert.deepEqual(infer(), initial.grid, name);
		const uppers = measure(() => progression(setBounds(hi)) === expected, 1, batch);
		const scan = measure(pairs, 1, batch);
		const inferred = measure(() => infer().y.bins, grid.bins, batch);
		const base = measure(() => consume(adapt()), checksum, batch);
		const kind = grid.ordinal ? 'ordinal' : grid.factor != null ? 'geometric' : 'arithmetic';
		console.log(`${name}: ${hi.length} pairs, ${expected}, batch ${batch}; Set on uppers ${timings(uppers)}; raw pair check ${timings(scan)}; inferHeatmapGrid (grid only, ${kind}) ${timings(inferred)}; numeric adapter ${timings(base)}`);
		if (grid.ordinal) console.log('  adapter already returned ordinal; no numeric candidate to validate');
		else {
			const valid = expected !== 'irregular';
			assert.equal(fitsGridPairs(lo, hi, grid), valid, name);
			const validate = measure(() => fitsGridPairs(lo, hi, grid), Number(valid), batch);
			// Time both operations in the same call. No renderer or fallback rebuild after a mismatch.
			const combined = measure(() => {
				const out = adapt();
				return consume(out) + Number(fitsGridPairs(lo, hi, out.grid.y));
			}, checksum + Number(valid), batch);
			console.log(`  candidate ${valid ? 'accepted' : 'rejected'}; pair validation ${timings(validate)}; adapter + validation ${timings(combined)}`);
		}
		continue;
	}
	const bounds = setBounds(hi);
	assert.deepEqual(orderedBounds(hi), bounds, name);
	assert.deepEqual(cachedSetBounds(hi), bounds, name);
	assert.equal(progression(bounds), expected, name);
	const detail = bounds.length <= 10 ? bounds.join(', ') : `${bounds[0]} … ${bounds.at(-1)}`;
	const nulls = col => col.reduce((n, v) => n + (v === null), 0);
	console.log(`\n${name}: ${hi.length} rows, ${new Set(xs).size} X, null lo/hi ${nulls(lo)}/${nulls(hi)}, ${bounds.length} finite distinct uppers [${detail}]; ${expected}`);

	const set = measure(() => progression(setBounds(hi)) === expected, 1, batch);
	const ordered = measure(() => progression(orderedBounds(hi)) === expected, 1, batch);
	const cached = measure(() => progression(cachedSetBounds(hi)) === expected, 1, batch);
	const adapt = () => {
		const out = adaptHeatmapFrame(frame);
		return out.grid.y.bins + out.data[1][2].length;
	};
	const adapter = measure(adapt, adapt(), batch);
	console.log(`  batch ${batch}: Set ${timings(set)}; ordered ${timings(ordered)}; cached Set ${timings(cached)}; whole adapter ${timings(adapter)}`);
	if (frame === synthetic) {
		const grid = adaptHeatmapFrame(frame).grid.y;
		const pairs = measure(() => fitsGridPairs(lo, hi, grid), 1, batch);
		console.log(`  all (lo, hi) pairs against inferred positive geometric grid: ${timings(pairs)} (validation only)`);
	}
}
