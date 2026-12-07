import {it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adaptHeatmapFrame} from '../../demos/lib/heatmapFrameAdapters.js';
import {adaptExemplarFrame, generateClassicExemplarFrame as classic, generateNativeExemplarFrame as native} from '../../demos/lib/heatmapExemplarData.js';

const nativeFields = 'Time Value __name__ cluster container instance job method namespace pod route status_code traceID trace_id ws'.split(' ');
const classicFields = ('Time Value __name__ asserts_env asserts_metric_latency asserts_request_context asserts_request_type asserts_source ' +
	'cluster container instance job le method namespace pod route status_code traceID trace_id ws').split(' ');

function columns({schema, data}, fields, count) {
	assert.equal(schema.name, 'exemplar');
	assert.equal(schema.meta.dataTopic, 'annotations');
	assert.equal(schema.meta.custom.resultType, 'exemplar');
	assert.match(JSON.stringify(schema.meta), /synthetic/i);
	assert.deepEqual(schema.fields.map(f => f.name), fields);
	assert.deepEqual(schema.fields.map(f => f.type), fields.map((_, i) => i === 0 ? 'time' : i === 1 ? 'number' : 'string'));
	assert.equal(data.values.length, fields.length);
	const cols = Object.fromEntries(fields.map((name, i) => {
		const col = data.values[i];
		assert.equal(col.length, count, name);
		if (i >= 2) for (const value of col) assert.equal(typeof value, 'string', name);
		return [name, col];
	}));
	for (let i = 0; i < count; i++) {
		assert.ok(Number.isInteger(cols.Time[i]) && (i === 0 || cols.Time[i - 1] <= cols.Time[i]), 'chronological integer milliseconds');
		assert.ok(Number.isFinite(cols.Value[i]), 'finite raw Value');
		assert.match(cols.traceID[i], /^[0-9a-f]{32}$/i);
		assert.equal(cols.traceID[i], cols.trace_id[i]);
	}
	return cols;
}

function fixtureSamples(name, generate, fields) {
	const [source] = JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-${name}.json`, import.meta.url)));
	const frame = adaptHeatmapFrame(source), result = generate(frame);
	assert.deepEqual(result, generate(frame, {seed: 1, count: 40, recentFraction: 0.25}));
	assert.notDeepEqual(result.data.values.slice(0, 2), generate(frame, {seed: 2}).data.values.slice(0, 2));
	const cols = columns(result, fields, 40);
	const [ms] = source.data.values, step = source.schema.fields[0].config.interval;
	const end = ms.at(-1), cutoff = end - (end - (ms[0] - step)) / 4;
	for (const t of cols.Time) assert.ok(t >= cutoff && t <= end, `outside recent window: ${t}`);
	return {source, cols, step};
}

it('classic fixture: each le and raw Value identify an occupied source bucket at that time', () => {
	const {source, cols, step} = fixtureSamples('classic', classic, classicFields);
	const [ms, ...counts] = source.data.values, labels = source.schema.fields.slice(1).map(f => f.labels.le);
	cols.Time.forEach((t, i) => {
		const row = labels.indexOf(cols.le[i]), col = ms.findIndex(end => t <= end);
		assert.ok(row >= 0 && col >= 0 && t > ms[col] - step && counts[row][col] > 0);
		const lo = row === 0 ? -Infinity : Number(labels[row - 1]), hi = labels[row] === '+Inf' ? Infinity : Number(labels[row]);
		assert.ok(cols.Value[i] > lo && cols.Value[i] <= hi);
	});
});

const geFields = classicFields.map(name => name === 'le' ? 'ge' : name);
for (const name of ['classic-log', 'classic-memory']) it(`${name}: each ge exemplar belongs to its occupied source cell`, () => {
	const {source, cols, step} = fixtureSamples(name, classic, geFields);
	const [ms, ...counts] = source.data.values, labels = source.schema.fields.slice(1).map(f => f.labels.ge);
	cols.Time.forEach((t, i) => {
		const row = labels.indexOf(cols.ge[i]), col = ms.findIndex(end => t <= end);
		assert.ok(row >= 0 && col >= 0 && t > ms[col] - step && counts[row][col] > 0);
		assert.ok(cols.Value[i] >= Number(labels[row]) && cols.Value[i] < Number(labels[row + 1] ?? Infinity));
	});
});

it('native fixture: each raw Value falls in a populated signed histogram bucket at that time', () => {
	const {source, cols, step} = fixtureSamples('snapshot2', native, nativeFields);
	const [ms, lo, hi, counts] = source.data.values;
	cols.Time.forEach((t, i) => assert.ok(ms.some((end, j) => counts[j] > 0 && t > end - step && t <= end &&
		lo[j] <= cols.Value[i] && cols.Value[i] <= hi[j]), `no source cell for ${t}, ${cols.Value[i]}`));
});

function rawExemplars(columns) {
	return {schema: {fields: Object.keys(columns).map(name => ({name}))}, data: {values: Object.values(columns)}};
}

const epoch = 1_700_000_000_000;
const leY = {start: 1, bins: 3, align: -1, step: 1, ordinal: true, labels: ['-Inf', '-2.00', '3e-1', '+Inf']};
const signedY = {start: -8, bins: 5, align: 1, factor: 2, nearZero: [-2, 2], zeroBucket: [-0.25, 0.25]};
const sparse = (x, y, xs = [], ys = [], counts = []) => ({grid: {x, y}, data: [null, [xs, ys, counts]]});

it('ordinal classic uses the exact upper-edge label, not the value or a normalized label', () => {
	const times = [epoch, epoch, epoch + 1, epoch + 2, epoch + 3];
	const raw = rawExemplars({le: ['+Inf', '-2.00', '-2', '-Inf', '3e-1'], Time: times, Value: [0, 0, 0, 0, 0]});
	const [xs, ys] = adaptExemplarFrame(raw, leY);
	assert.strictEqual(xs, times);
	assert.deepEqual(ys, [2.5, 0.5, null, null, 1.5]);
});

it('ordinal ge uses the exact lower-edge label and excludes the final upper edge', () => {
	const y = {...leY, start: 0, align: 1};
	const raw = rawExemplars({Time: [1, 2, 3, 4, 5], Value: [0, 0, 0, 0, 0], ge: ['-Inf', '-2.00', '-2', '3e-1', '+Inf']});
	assert.deepEqual(adaptExemplarFrame(raw, y)[1], [0.5, 1.5, null, 2.5, null]);
});

it('numeric classic and native preserve raw values and row indices across log gaps', () => {
	const times = [epoch, epoch, epoch + 1, epoch + 2, epoch + 3, epoch + 4];
	const values = Float64Array.of(0.25, -1, 0, Infinity, NaN, 2.75);
	for (const extra of [{}, {le: Array(times.length).fill('+Inf')}, {ge: Array(times.length).fill('0.00')}]) {
		const raw = rawExemplars({Value: values, ...extra, Time: times});
		assert.deepEqual(adaptExemplarFrame(raw, signedY), [times, [0.25, -1, 0, null, null, 2.75]]);
		const positiveY = {start: 1, bins: 4, align: -1, factor: 2};
		assert.deepEqual(adaptExemplarFrame(raw, positiveY, true), [times, [0.25, null, null, null, null, 2.75]]);
	}
});

it('ordinal native locates values in source intervals, including open buckets and exact edges', () => {
	const values = [-3, -2, 0, 0.3, 0.31, null];
	const raw = rawExemplars({Time: values.map((_, i) => epoch + i), Value: values});
	assert.deepEqual(adaptExemplarFrame(raw, leY)[1], [0.5, 0.5, 1.5, 1.5, 2.5, null]);
	const bounded = {...leY, labels: ['-3', '-2.00', '0', '3e-1']};
	assert.deepEqual(adaptExemplarFrame(raw, bounded)[1], [null, 0.5, 1.5, 2.5, null, null]);
});

for (const [name, generate, fields, y, anchors, align] of [
	['classic', classic, classicFields, leY, [1, 2, 3], -1],
	['native', native, nativeFields, signedY, [-8, -0.25, 4], 1],
]) {
	const x = {time: true, start: epoch + (align === -1 ? 1 : 0), bins: 12, step: 1, align};

	for (const edge of [-1, 1]) it(`${name}: sparse one-ms bins keep timestamps and values together (X align ${edge})`, () => {
		// Each occupied bin contains exactly its anchor as an integer: (t-1,t] or [t,t+1).
		const axis = {...x, align: edge, start: epoch + (edge === -1 ? 1 : 0)};
		const times = [0, 5, 8, 10].map(i => axis.start + i);
		const frame = sparse(axis, y, times, [anchors[0], ...anchors], [1000, 1, 1, 1]);
		const cols = columns(generate(frame, {count: 96, recentFraction: 0.625}), fields, 96);
		const bounds = y === leY ? [[-Infinity, -2], [-2, 0.3], [0.3, Infinity]] : [[-8, -4], [-0.25, 0.25], [4, 8]];
		for (let i = 0; i < cols.Time.length; i++) {
			const row = times.indexOf(cols.Time[i]) - 1;
			assert.ok(row >= 0, `not a recent occupied millisecond: ${cols.Time[i]}`);
			const [lo, hi] = bounds[row], v = cols.Value[i];
			if (y === leY) {
				assert.equal(cols.le[i], y.labels[row + 1]);
				assert.ok(v > lo && v <= hi);
			}
			else assert.ok(v >= lo && v <= hi);
		}
		bounds.forEach(([lo, hi], row) => {
			const t = times[row + 1], raw = cols.Value.filter((_, i) => cols.Time[i] === t);
			assert.ok(raw.length > 0, `missing occupied bucket at ${t}`);
			if (y === signedY) assert.ok(new Set(raw.filter(v => v > lo && v < hi)).size > 1, 'distinct interior values');
		});
	});

	it(`${name}: clip a partially eligible cell to the recent window of the declared grid`, () => {
		// Domain [epoch, epoch+40], cutoff epoch+28.5, only occupied cell spans +20 to +30.
		const wide = {...x, bins: 4, step: 10, start: epoch + (align === -1 ? 10 : 0)};
		const frame = sparse(wide, y, [wide.start + 20], [anchors[1]], [1]);
		const cols = columns(generate(frame, {recentFraction: 0.2875}), fields, 40);
		for (const t of cols.Time) assert.ok(t >= epoch + 29 && t <= epoch + (align === -1 ? 30 : 29));
	});

	it(`${name}: sample hot rows more often than cold rows in the same time bin`, () => {
		const t = x.start + 11, frame = sparse(x, y, [t, t], [anchors[0], anchors[2]], [0.5, 8]);
		const cols = columns(generate(frame, {count: 512}), fields, 512);
		const hot = cols.Value.filter(v => v > (y === leY ? 0.3 : 0)).length;
		assert.ok(hot > 384 && hot < 512, `expected weighted sampling of both rows, got ${hot}/512 hot`);
	});

	it(`${name}: empty input, an empty recent window and zero count preserve the exemplar schema`, () => {
		columns(generate(sparse(x, y)), fields, 0);
		columns(generate(sparse(x, y, [x.start + 1], [anchors[0]], [1])), fields, 0);
		columns(generate(sparse(x, y, [x.start + 11], [anchors[0]], [1]), {count: 0}), fields, 0);
	});

	it(`${name}: reject non-time, ordinal and non-arithmetic X grids`, () => {
		for (const invalid of [{...x, time: false}, {...x, ordinal: true}, {time: true, start: epoch, bins: 2, align, factor: 2}])
			assert.throws(() => generate(sparse(invalid, y, [invalid.start], [anchors[0]], [1])));
	});
}

it('keeps the ge schema when there are no exemplars', () => {
	const x = {time: true, start: epoch, bins: 1, step: 1000, align: -1};
	columns(classic(sparse(x, {...leY, start: 0, align: 1})), geFields, 0);
});

it('rejects classic numeric or categorical Y grids and native ordinal Y grids', () => {
	const x = {time: true, start: epoch, bins: 1, step: 1000, align: -1};
	const category = {...leY, start: 0, align: 0, labels: ['a', 'b', 'c']};
	for (const y of [signedY, category]) assert.throws(() => classic(sparse(x, y, [epoch], [y.start], [1])));
	assert.throws(() => native(sparse(x, leY, [epoch], [1], [1])));
});
