import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {snapshot1, snapshot2} from '../../demos/data/heatmap-snapshots.js';
import {adaptHeatmapFrame, heatmapCells, heatmapRows, heatmapTimeSeries} from '../../demos/lib/heatmapFrameAdapters.js';
import {compileHeatmapFields} from '../../demos/lib/heatmapFrame.js';

const xWidth = r => r.fields ? r.grid.x.step ?? 1 : r.xSize;

function resolve(result) {
	const geometry = compileHeatmapFields(result.fields)(result);
	assert.strictEqual(geometry.cells[3], result.data[1].at(-1));
	assert.equal(geometry.xSize, xWidth(result));
	return geometry;
}

function frame(fields, values) {
	return {schema: {fields}, data: {values}};
}

function trackReads(column, index) {
	const value = column[index];
	let reads = 0;
	Object.defineProperty(column, index, {get() { reads++; return value; }});
	return () => reads;
}

const categories = frame([
	{name: 'Region', type: 'string'}, {name: 'Warn'}, {name: 'OK'}, {name: 'Unknown'},
], [['north', 'east', 'south', 'west'], [null, 0.125, 0, null], [0, 4.5, 0, 0], [0, 0, null, 0]]);

function cells(values, interval = 125) {
	return frame([{name: 'xMax', config: {interval}}, {name: 'yMin'}, {name: 'yMax'}, {name: 'count'}], values);
}

function timed(times, counts, interval = 250) {
	return frame([{type: 'time', config: {interval}}, {name: 'OK'}], [times, counts]);
}

describe('heatmapCells', () => {
	it('reads the frames from both repository snapshots without changing their signed edges or rates', () => {
		for (const s of [snapshot1, snapshot2]) {
			const before = structuredClone(s);
			const [t, lo, hi, counts] = before.data.values;
			const result = heatmapCells(s);
			for (const i of [1, 2, 3]) assert.strictEqual(result.data[1][i], s.data.values[i]);
			assert.deepEqual(result, {
				data: [null, [t.map(ms => ms / 1000), lo, hi, counts]], xSize: 60,
			});
			assert.deepEqual(s, before);
		}
	});

	it('matches frame fields by name and reuses sparse Y and count columns', () => {
		const f = frame([
			{name: 'count', type: 'number'}, {name: 'yMin', type: 'number'}, {name: 'yLayout'}, {name: 'xMax', config: {interval: 125}}, {name: 'yMax', type: 'number'},
		], [[1/285, 0.5], [-1, 0], [0, 0], [500, 875], [0, 1]]);
		const before = structuredClone(f);
		const result = heatmapCells(f);
		const [count, lo, , times, hi] = f.data.values;
		assert.deepEqual(result, {xSize: 0.125, data: [null, [[0.5, 0.875], lo, hi, count]]});
		assert.notStrictEqual(result.data[1][0], times);
		assert.strictEqual(result.data[1][1], lo);
		assert.strictEqual(result.data[1][2], hi);
		assert.strictEqual(result.data[1][3], count);
		assert.deepEqual(f, before);
	});

	it('exposes known linear bounds without guessing the geometry of unranked cells', () => {
		const input = cells([[500, 875], [-1, 0], [0, 1], [1/285, 0.5]]);
		const r = heatmapCells(input, {linear: true});
		const {cells: canonical, xRange, yRange} = resolve(r);
		assert.deepEqual(xRange, [0.375, 0.875]);
		assert.deepEqual(yRange, [-1, 1]);
		assert.strictEqual(canonical, r.data[1]);
		for (const i of [1, 2, 3]) assert.strictEqual(r.data[1][i], input.data.values[i]);
		input.data.values[2][1] = 2;
		assert.equal(heatmapCells(input).fields, undefined);
		assert.equal(heatmapCells(input, {geometric: true}).fields, undefined);
	});

	it('uses the same ordinal grid for the OTel classic and NHCB fixtures without rounding either rate series', () => {
		const [classic, nhcb] = ['classic', 'nhcb'].map(kind =>
			JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-otel-${kind}.json`, import.meta.url), 'utf8'))[0]);
		const before = structuredClone([classic, nhcb]);
		const rows = heatmapRows(classic);
		const cells = heatmapCells(nhcb, {ordinal: true});
		const labels = ['-Inf', '1', '10', '100', '1000', '10000', '100000', '+Inf'];
		assert.deepEqual(cells.axes, [null, {values: labels, align: -1}]);
		assert.equal(cells.time, true);
		const {xRange, yRange} = resolve(cells);
		assert.deepEqual(xRange, [1779282780, 1779283740]);
		assert.deepEqual(yRange, [0, 7]);
		assert.equal(cells.grid.x.step, 60);
		for (const key of ['fields', 'axes', 'time', 'grid']) assert.deepEqual(rows[key], cells[key]);

		const [xs, lo, hi, counts] = cells.data[1];
		const [ts, lower, upper, rates] = nhcb.data.values;
		assert.strictEqual(counts, rates);
		assert.equal(xs.length, 109);
		assert.deepEqual(xs, ts.map(t => t / 1000));
		assert.deepEqual(lo.map(i => labels[i]), lower.map(v => v === null ? '-Inf' : String(v)));
		assert.deepEqual(hi.map(i => labels[i]), upper.map(v => v === null ? '+Inf' : String(v)));
		assert.deepEqual(rows.data[1].slice(0, 3), [xs, lo, hi]);
		const [times, ...series] = classic.data.values;
		assert.deepEqual(rows.data[1][3], ts.map((t, i) => series[lo[i]][times.indexOf(t)]));
		assert.deepEqual([classic, nhcb], before);
	});

	it('ranks distinct edges, including empty cells, without filling gaps or reordering cells', () => {
		const s = cells([
			[150, 650, 650, 650, 900, 1150], [5, -1.25, 0, 2, -10, 5], [10, 0, 2, 5, -1.25, 10], [0, 1/285, null, 0.125, 2.5, -1],
		]);
		const before = structuredClone(s);
		const r = heatmapCells(s, {ordinal: true});
		assert.deepEqual(r.data, [null, [[0.65, 0.65, 0.9], [1, 3, 0], [2, 4, 1], [1/285, 0.125, 2.5]]]);
		assert.deepEqual(r.axes[1].values, ['-10', '-1.25', '0', '2', '5', '10']);

		const {xRange, yRange} = resolve(r);
		assert.ok(Math.abs(xRange[0] - 0.025) < Number.EPSILON);
		assert.equal(xRange[1], 1.15);
		assert.deepEqual(yRange, [0, 5]);

		assert.deepEqual(s, before);
	});

	it('keeps the positive prefix when compacting ordinal counts and includes the empty final timestamp in the X extent', () => {
		const f = cells([[125, 250, 375, 500, 625], [0, 1, 2, 1, 3], [1, 2, 3, 2, 4], [2, 0.5, 0, 3, null]]);
		const before = structuredClone(f);
		const r = heatmapCells(f, {ordinal: true});
		assert.deepEqual(r.data[1], [[0.125, 0.25, 0.5], [0, 1, 1], [1, 2, 2], [2, 0.5, 3]]);
		assert.deepEqual(r.grid.x.extent, [0.125, 0.625]);
		assert.deepEqual(r.axes[1].values, ['0', '1', '2', '3', '4']);
		assert.deepEqual(f, before);
	});

	it('ranks open and finite bounds without reading the yLayout column', () => {
		const f = frame([{name: 'count'}, {name: 'yLayout'}, {name: 'xMax', config: {interval: 125}}, {name: 'yMax'}, {name: 'yMin'}],
			[[1, 2, 3], [3, 0, 0], [125, 125, 250], [1, null, null], [null, 1, 1]]);
		const reads = trackReads(f.data.values, 1);
		const r = heatmapCells(f, {ordinal: true});
		assert.equal(reads(), 0);
		assert.deepEqual(r.axes[1].values, ['-Inf', '1', '+Inf']);
		assert.deepEqual(r.data[1], [[0.125, 0.125, 0.25], [0, 1, 1], [1, 2, 2], [1, 2, 3]]);
	});

	it('reads the native histogram factor from either signed snapshot', () => {
		for (const s of [snapshot1, snapshot2]) {
			const {factor} = heatmapCells(s, {geometric: true});
			assert.ok(Math.abs(factor - 2 ** (1 / 16)) < 1e-12, `unexpected factor: ${factor}`);
		}
	});

	it('uses the first regular same-sign bucket, not zero or open buckets or a later ratio', () => {
		for (const [lo, hi] of [[2, 6], [-6, -2]]) {
			const f = cells([
				Array.from({length: 8}, (_, i) => (i + 1) * 125),
				[null, -4, -1e-128, -1, 0, 2, lo, 8],
				[-4, 0, 1e-128, 1, 2, null, hi, 16],
				Array(8).fill(1),
			]);
			assert.equal(heatmapCells(f, {geometric: true}).factor, 3);
		}
	});

	it('skips overflowing ratios from finite bounds on either side of zero', () => {
		for (const [lo, hi, nextLo, nextHi] of [[1e-200, 1e200, -6, -2], [-1e200, -1e-200, 2, 6]]) {
			const only = cells([[125], [lo], [hi], [1]]);
			const sparse = cells([[125, 375], [lo, nextLo], [hi, nextHi], [1, 0.5]]);
			assert.deepEqual([only, sparse].map(f => heatmapCells(f, {geometric: true}).factor), [undefined, 3]);
		}
	});

	it('omits the factor without a regular finite interval or with ordinal edges', () => {
		const f = cells([[125, 125, 125, 125], [-Infinity, -1, 0, 1], [-1, 0, 1, Infinity], [1, 1, 1, 1]]);
		assert.equal(heatmapCells(f, {geometric: true}).factor, undefined);
		const ordinal = cells([[125, 125], [1, 2], [2, 4], [1, 1]]);
		assert.equal(heatmapCells(ordinal, {ordinal: true, geometric: true}).factor, undefined);
	});

	it('does not scan Y or count columns on the default 250k-cell path', () => {
		const times = Array.from({length: 250000}, (_, i) => 500 + i * 125);
		const columns = [0, 1, 2].map(v => Array(times.length).fill(v));
		const reads = columns.map(col => trackReads(col, 1));
		const r = heatmapCells(cells([times, ...columns]));
		for (const readCount of reads) assert.equal(readCount(), 0);
		assert.equal(r.data[1][0].length, times.length);
		assert.equal(r.data[1][0].at(-1), times.at(-1) / 1000);
		columns.forEach((col, i) => assert.strictEqual(r.data[1][i+1], col));
	});
});

describe('numeric heatmapCells', () => {
	const [dense, sparse, paired] = JSON.parse(readFileSync(new URL('../../demos/data/heatmap-numeric-xy.json', import.meta.url), 'utf8'));
	const fields = ['xMax', 'yMin', 'yMax', 'count'];

	it('infers the full dense grid before dropping zero counts, including its empty outer bins', () => {
		const before = structuredClone(dense);
		const r = heatmapCells(dense);
		const [xs, ys, counts] = dense.data.values;
		const occupied = counts.flatMap((n, i) => n > 0 ? [i] : []);
		assert.equal(occupied.length, 12);
		assert.deepEqual(r, {
			time: false, ySize: 40, fields, canLog: false,
			data: [null, [occupied.map(i => xs[i] + 40), occupied.map(i => ys[i]), occupied.map(i => ys[i] + 40), occupied.map(i => counts[i])]],
			grid: {x: {step: 40, extent: [40, 800]}, y: {extent: [0, 800]}},
		});
		const {xRange, yRange} = resolve(r);
		assert.deepEqual(xRange, [0, 800]);
		assert.deepEqual(yRange, [0, 800]);
		assert.deepEqual(dense, before);
	});

	it('infers sparse xMax spacing unless its field supplies an interval in source units', () => {
		for (const interval of [undefined, 20]) {
			const f = structuredClone(sparse);
			if (interval !== undefined) f.schema.fields[0].config.interval = interval;
			const r = heatmapCells(f);
			assert.strictEqual(r.data[1], f.data.values);
			assert.equal(r.time, false);
			assert.deepEqual(r.fields, fields);
			assert.equal(r.grid.x.step, interval ?? 40);
			assert.equal(r.ySize, 20);
			const {xRange, yRange} = resolve(r);
			assert.deepEqual(xRange, [interval === undefined ? 100 : 120, 620]);
			assert.deepEqual(yRange, [120, 620]);
		}
	});

	it('uses paired bounds rather than gaps or interval hints and reuses the reordered columns', () => {
		const order = [4, 3, 1, 0, 2];
		const f = frame(order.map(i => ({...paired.schema.fields[i], config: {interval: 80}})), order.map(i => paired.data.values[i]));
		const r = heatmapCells(f);
		assert.deepEqual(r.fields, fields);
		assert.equal(r.grid.x.step, 20);
		assert.equal(r.ySize, 20);
		const {cells, xRange, yRange} = resolve(r);
		assert.deepEqual(xRange, [120, 620]);
		assert.deepEqual(yRange, [120, 620]);
		cells.forEach((col, i) => assert.strictEqual(col, paired.data.values[i + 1]));
	});

	it('converts centered X and Y anchors to canonical edges without changing units', () => {
		const f = frame([{name: 'y'}, {name: 'count'}, {name: 'x', type: 'number', config: {interval: 0.5}}], [[-1, 3], [1, 2], [-2, 2]]);
		const r = heatmapCells(f);
		assert.deepEqual(r.fields, fields);
		assert.deepEqual(r.data[1].map(c => Array.from(c)), [[-1.75, 2.25], [-3, 1], [1, 5], [1, 2]]);
		assert.strictEqual(r.data[1][3], f.data.values[1]);
		const {xRange, yRange} = resolve(r);
		assert.deepEqual(xRange, [-2.25, 2.25]);
		assert.deepEqual(yRange, [-3, 5]);
	});
});

describe('single-cell frame bounds', () => {
	const bounds = {xMin: 1000, xMax: 1250, yMin: 2, yMax: 8, count: 0.125};
	const variants = axis => [[axis + 'Min'], [axis + 'Max'], [axis + 'Min', axis + 'Max']];
	for (const type of ['number', 'time']) {
		it(`resolves independent lower, upper, and paired bounds on ${type} X`, () => {
			for (const x of variants('x')) for (const y of variants('y')) {
				// Paired edges give the width even if interval metadata differs.
				const fields = [...y.map(name => ({name, config: {interval: y.length === 1 ? 6 : 99}})),
					{name: 'count'}, ...x.map(name => ({name, type, config: {interval: x.length === 1 ? 250 : 99}}))];
				const f = frame(fields, fields.map(({name}) => [bounds[name]]));
				const r = adaptHeatmapFrame(f), scale = type === 'time' ? 1000 : 1;
				assert.equal(xWidth(r), 250 / scale);
				assert.deepEqual(r.data[1].map(c => [...c]), [[1250 / scale], [2], [8], [0.125]]);
				assert.strictEqual(r.data[1][3], f.data.values[y.length]);
				if (r.fields) {
					const {xRange, yRange} = resolve(r);
					assert.deepEqual(xRange, [1000 / scale, 1250 / scale]);
					assert.deepEqual(yRange, [2, 8]);
				}
			}
		});
	}

	it('infers single-bound time and Y widths across sparse runs when no interval is supplied', () => {
		const f = frame([{name: 'xMin', type: 'time'}, {name: 'yMax'}, {name: 'count'}],
			[[1000, 1000, 1500, 1750], [4, 8, 6, 8], [1, 2, 3, 4]]);
		const r = adaptHeatmapFrame(f);
		assert.deepEqual([r.grid.x.step, r.ySize], [0.25, 2]);
		assert.deepEqual(r.data[1].map(c => [...c]), [[1.25, 1.25, 1.75, 2], [2, 6, 4, 6], [4, 8, 6, 8], [1, 2, 3, 4]]);
	});
});

describe('heatmap X interval', () => {
	for (const kind of ['cells', 'ordinal cells', 'rows']) {
		const rows = kind === 'rows';
		function adapt(times, config) {
			const counts = Array(times.length).fill(1);
			// Distinct adjacent buckets keep repeated cell timestamps valid for ordinal Y.
			const f = rows ? timed(times, counts) : cells([times, counts.map((_, i) => i), counts.map((_, i) => i + 1), counts]);
			if (config === undefined) delete f.schema.fields[0].config;
			else f.schema.fields[0].config = config;
			return rows ? heatmapRows(f) : heatmapCells(f, {ordinal: kind === 'ordinal cells'});
		}

		it(`${kind}: infers the smallest observed step across a leading gap and later gaps`, () => {
			const times = rows ? [125, 3125, 4125, 6125] : [125, 125, 3125, 4125, 4125, 6125];
			for (const config of [undefined, {interval: undefined}]) {
				const r = adapt(times, config);
				assert.equal(xWidth(r), 1);
				assert.deepEqual(r.data[1][0], times.map(t => t / 1000));
				if (kind !== 'cells')
					assert.deepEqual(resolve(r).xRange, [-0.875, 6.125]);
			}
		});

		it(`${kind}: needs an explicit interval for a single distinct timestamp`, () => {
			const times = rows ? [125] : [125, 125];
			assert.throws(() => adapt(times), /single.*(step|interval)/i);
			const r = adapt(times, {interval: 250});
			assert.equal(xWidth(r), 0.25);
			assert.deepEqual(r.data[1][0], times.map(t => t / 1000));
		});

		it(`${kind}: with an explicit step, reads interior timestamps only for conversion`, () => {
			const times = [125, 1125, 3125, 4125];
			const reads = [1, 2].map(i => trackReads(times, i));
			const r = adapt(times, {interval: 250});
			assert.equal(xWidth(r), 0.25);
			assert.deepEqual(r.data[1][0], [0.125, 1.125, 3.125, 4.125]);
			for (const readCount of reads) assert.equal(readCount(), 1);
		});
	}

	for (const name of ['parity', 'parity-zero']) {
		it(`infers the ${name} fixture's interval without a second full timestamp scan`, () => {
			const [f] = JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-${name}.json`, import.meta.url), 'utf8'));
			const x = f.schema.fields.findIndex(field => field.name === 'xMax');
			assert.equal(f.schema.fields[x].config?.interval, undefined);
			const times = f.data.values[x];
			const reads = times.map((_, i) => trackReads(times, i));
			assert.equal(heatmapCells(f, {geometric: true}).xSize, 30);
			assert.ok(reads.reduce((sum, read) => sum + read(), 0) < 2 * times.length);
		});
	}

	it('permits empty default sparse cells with an explicit interval', () => {
		const f = cells([[], [], [], []]);
		assert.deepEqual(heatmapCells(f), {xSize: 0.125, data: [null, [[], [], [], []]]});
	});

	it('ignores time interval metadata on categorical X', () => {
		const f = structuredClone(categories);
		f.schema.fields[0].config = {interval: NaN};
		assert.deepEqual(heatmapRows(f), heatmapRows(categories));
	});
});

describe('heatmapRows', () => {
	it('adapts every populated cell from heatmap-classic.json without differencing cumulative bounds', () => {
		const [f] = JSON.parse(readFileSync(new URL('../../demos/data/heatmap-classic.json', import.meta.url), 'utf8'));
		const result = heatmapRows(f);
		assert.equal(result.grid.x.step, 300);
		const {xRange, yRange} = resolve(result);
		assert.deepEqual(xRange, [1789840200, 1790727900]);
		assert.deepEqual(yRange, [0, 5]);
		assert.equal(result.time, true);
		assert.deepEqual(result.axes, [null, {values: ['-Inf', '1.0', '2.0', '4.0', '8.0', '+Inf'], align: -1}]);
		const [ts, ...series] = f.data.values;
		const [xs, lo, hi, counts] = result.data[1];
		assert.equal(counts.length, 3494);
		for (let i = 0; i < counts.length; i++) {
			assert.ok(i === 0 || xs[i-1] < xs[i] || (xs[i-1] === xs[i] && lo[i-1] < lo[i]));
			assert.equal(hi[i], lo[i] + 1);
			assert.equal(counts[i], series[lo[i]][(xs[i] - ts[0] / 1000) / 300]);
			assert.ok(counts[i] > 0);
		}
	});

	for (const kind of ['ge', 'le']) {
		const edges = ['-Inf', '1.0', '2', '10', '+Inf'];
		const labels = kind === 'le' ? edges.slice(1) : edges.slice(0, -1);
		const f = frame([
			{type: 'string'}, ...labels.map(label => ({name: 'unused', labels: {[kind]: label}})),
		], [['a'], [1.25], [0], [3.25], [2.25]]);

		it(`keeps numerically ordered ${kind} labels and their counts in field order`, () => {
			const before = structuredClone(f);
			const r = heatmapRows(f);
			assert.deepEqual(r.fields, ['x', 'yMin', 'yMax', 'count']);
			assert.deepEqual(r.grid.x, {categories: ['a']});
			assert.deepEqual(r.data, [null, [[0, 0, 0], [0, 2, 3], [1, 3, 4], [1.25, 3.25, 2.25]]]);
			assert.deepEqual(r.axes[1], {align: kind === 'le' ? -1 : 1, values: edges});
			assert.deepEqual(f, before);
		});
	}

	it('centers categories in declared order and includes empty columns and rows in the domain', () => {
		const r = heatmapRows(categories);
		const {xRange, yRange} = resolve(r);
		assert.deepEqual(xRange, [-0.5, 3.5]);
		assert.deepEqual(yRange, [-0.5, 2.5]);
		assert.deepEqual(r, {
			fields: ['x', 'y', 'count'],
			data: [null, [[1, 1], [0, 1], [0.125, 4.5]]],
			grid: {x: {categories: ['north', 'east', 'south', 'west']}, y: {categories: ['Warn', 'OK', 'Unknown']}},
			time: false,
		});
	});

	it('retains empty time endpoints and skipped intervals', () => {
		const r = heatmapRows(timed([125, 375, 1125], [null, 0.125, 0]));
		assert.equal(r.grid.x.step, 0.25);
		assert.deepEqual(resolve(r).xRange, [-0.125, 1.125]);
		assert.deepEqual(r.data, [null, [[0.375], [0], [0.125]]]);
		const empty = heatmapRows(timed([125, 375], [0, null]));
		assert.deepEqual(empty.data, [null, [[], [], []]]);
		const {xRange, yRange} = resolve(empty);
		assert.deepEqual(xRange, [-0.125, 0.375]);
		assert.deepEqual(yRange, [-0.5, 0.5]);
	});
});

describe('numeric heatmapRows', () => {
	function rows(kind, labels, columns) {
		return frame([{type: 'time', config: {interval: 250}}, ...labels.map(label => ({labels: {[kind]: label}}))], columns);
	}

	it('clips both open le ends and keeps empty bins and aligned time endpoints', () => {
		const f = rows('le', ['1.0', '8.0', '+Inf'], [[125, 375, 1125], [0, 1.25, 0], [0, null, 0], [0, 0.5, 0]]);
		const r = heatmapRows(f, {y: {drawBounds: [0, 16]}});
		assert.deepEqual(r, {
			fields: ['xMax', 'yMin', 'yMax', 'count'], time: true,
			data: [null, [[0.375, 0.375], [0, 8], [1, 16], [1.25, 0.5]]],
			grid: {x: {step: 0.25, extent: [0.125, 1.125]}, y: {edges: [0, 1, 8, 16]}},
			yBucketLabels: new Map([[0, '(-Inf, 1.0]'], [1, '(1.0, 8.0]'], [8, '(8.0, +Inf]']]),
		});
	});

	it('clips a finite ge zero for log drawing without changing the interval labels', () => {
		const f = rows('ge', ['0.000000', '1.000000', '4.000000'], [[1000], [7], [0], [2]]);
		const r = heatmapRows(f, {y: {drawBounds: [0.25, 16]}});
		assert.deepEqual(r.grid.y.edges, [0.25, 1, 4, 16]);
		assert.equal(r.grid.y.logGrid, undefined, 'two positive declared edges are not enough');
		assert.deepEqual(r.data[1], [[1, 1], [0.25, 4], [1, 16], [7, 2]]);
		assert.deepEqual(r.yBucketLabels, new Map([
			[0.25, '[0.000000, 1.000000)'], [1, '[1.000000, 4.000000)'], [4, '[4.000000, +Inf)'],
		]));
	});

	it('keeps the exact finite memory bucket edges rather than fitting a geometric progression', () => {
		const labels = ['1995262314.968889', '2511886431.509593', '3162277660.168395', '3981071705.534992'];
		const f = rows('ge', labels, [[1000], [2], [3], [1], [7]]);
		const edges = [1995262314.968889, 2511886431.509593, 3162277660.168395, 3981071705.534992, 5e9];
		const r = heatmapRows(f, {y: {drawBounds: [edges[0], 5e9]}});
		assert.deepEqual(r.grid.y.edges, edges);
		assert.deepEqual(r.data[1], [[1, 1, 1, 1], edges.slice(0, -1), edges.slice(1), [2, 3, 1, 7]]);
		assert.equal(r.yBucketLabels.get(edges[3]), '[3981071705.534992, +Inf)');
		assert.equal(r.grid.y.logGrid.origin, Math.log(edges[0]));
		assert.ok(Math.abs(r.grid.y.logGrid.step - Math.LN10 / 10) < 1e-12, 'drawing limits do not affect the inferred log spacing');
	});
});

describe('heatmapTimeSeries', () => {
	it('preserves sample values, gaps, and series order for wide and aligned multi frames', () => {
		const time = {type: 'time', config: {interval: 250}};
		const series = [
			{name: 'West', type: 'number', labels: {le: '1'}},
			{name: 'East', type: 'number'},
			{name: 'North', type: 'number'},
		];
		const times = [125.5, 625.5, 1125.5, 2625.5, 3125.5];
		const columns = [[8.125, null, 0, 6.25, null], [3.75, -1, null, null, null], [null, 1.625, null, 14.5, null]];
		const wide = frame([time, ...series], [times, ...columns]);
		const multi = series.map((field, i) => structuredClone(frame([time, field], [times, columns[i]])));
		const before = structuredClone([wide, multi]);

		const result = heatmapTimeSeries(wide);
		assert.deepEqual(result, {
			fields: ['xMax', 'y', 'count'], time: true,
			grid: {x: {step: 0.25, extent: [0.1255, 3.1255]}, y: {categories: ['West', 'East', 'North']}},
			data: [null, [[0.1255, 0.1255, 0.6255, 2.6255, 2.6255], [0, 1, 2, 0, 2], [8.125, 3.75, 1.625, 6.25, 14.5]]],
		});
		assert.deepEqual(heatmapTimeSeries(...multi), result);
		assert.deepEqual([wide, multi], before);
	});

	it('retains an empty series and infers the time step when no interval is supplied', () => {
		const f = frame([{type: 'time'}, {name: 'Idle', labels: {ge: '0'}}], [[125, 2125, 2375], [null, 0, -1]]);
		const result = heatmapTimeSeries(f);
		assert.deepEqual(result.data, [null, [[], [], []]]);
		assert.deepEqual(result.grid, {x: {step: 0.25, extent: [0.125, 2.375]}, y: {categories: ['Idle']}});
	});
});

describe('adaptHeatmapFrame', () => {
	function typed(type, f) {
		f.schema.meta = {type};
		return f;
	}
	function fixture(name) {
		return JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-${name}.json`, import.meta.url), 'utf8'))[0];
	}
	function rows(kind, labels) {
		return typed('heatmap-rows', frame([{name: 'Time', config: {interval: 250}}, ...labels.map(v => ({labels: {[kind]: v}}))],
			[[500], ...labels.map((_, i) => [i + 1])]));
	}
	function sparse(lo, hi, counts = lo.map(() => 1)) {
		return typed('heatmap-cells', cells([lo.map((_, i) => 125 * (i + 1)), lo, hi, counts]));
	}

	it('projects source bounds, not display text or occupied ranks, on both numeric scales', () => {
		const f = rows('ge', ['0.0', '3.00', '12', '48']);
		f.data.values[2][0] = null;
		const r = adaptHeatmapFrame(f);
		assert.equal(r.time, true);
		assert.deepEqual(r.axes[1].values, ['0.0', '3.00', '12', '48', '+Inf']);
		assert.equal(r.yBucketLabels.get(0), '[0.0, 3.00)');
		assert.equal(r.logFloor, 0.75);
		for (const log of [false, true]) {
			const v = r.numeric(log), min = log ? 0.75 : 0;
			assert.deepEqual(resolve(v).yEdges, [min, 3, 12, 48, 192]);
			assert.deepEqual(v.data[1].slice(1, 3), [[min, 12, 48], [3, 48, 192]]);
			for (const i of [0, 3]) assert.strictEqual(v.data[1][i], r.data[1][i]);
			assert.equal(v.yBucketLabels.get(min), '[0.0, 3.00)');
			assert.equal(v.grid.y.logGrid.origin, Math.log(3));
		}
		const offGrid = rows('ge', ['0.5', '2', '4']);
		assert.equal(heatmapRows(offGrid, {y: {drawBounds: [1, 8]}}).grid.y.logGrid, undefined);
	});

	it('keeps open ends ordinal without a finite neighbor or explicit drawBounds', () => {
		const f = rows('le', ['5', '+Inf']), c = sparse([null, 5], [5, null]);
		for (const source of [f, c]) {
			const r = adaptHeatmapFrame(source);
			assert.deepEqual(r.axes[1].values, ['-Inf', '5', '+Inf']);
			assert.equal(r.numeric, undefined);
			assert.equal(r.canLog, false);
		}
		for (const r of [heatmapRows(f, {y: {drawBounds: [-2, 7]}}), heatmapCells(c, {ordinal: true, y: {drawBounds: [-2, 7]}})]) {
			assert.deepEqual(r.grid.y.edges, [-2, 5, 7]);
			assert.equal(r.yBucketLabels.get(-2), '(-Inf, 5]');
		}
	});

	it('adapts classic and NHCB from their declarations, including closure, units, and empty bins', () => {
		const f = fixture('otel-nhcb'), classic = adaptHeatmapFrame(fixture('otel-classic'));
		f.schema.fields.find(v => v.name === 'yMax').config.unit = 'bytes';
		f.schema.fields.find(v => v.name === 'count').config.unit = 'reqps';
		const r = adaptHeatmapFrame(f), v = r.numeric(false);
		assert.deepEqual(r.yBucketLabels, classic.yBucketLabels);
		assert.deepEqual(r.axes, classic.axes);
		assert.deepEqual(v.yBucketLabels, classic.numeric(false).yBucketLabels);
		assert.deepEqual(resolve(v).yEdges, [0.1, 1, 10, 100, 1000, 10000, 100000, 1000000]);
		assert.deepEqual([r.yUnit, r.valueUnit, v.yUnit, v.valueUnit], ['bytes', 'reqps', 'bytes', 'reqps']);
		assert.strictEqual(v.data[1][3], f.data.values[3]);
		const caddy = adaptHeatmapFrame(fixture('caddy'));
		assert.equal(caddy.valueUnit, 'reqps');
		assert.equal(caddy.yUnit, undefined);
		assert.equal(caddy.numeric(true).grid.y.logGrid, undefined);
	});

	for (const type of ['time', 'number']) {
		it(`selects Y geometry from the bounds with ${type} X`, () => {
			const source = (lo, hi, counts) => frame([{name: 'xMin', type, config: {interval: 250}},
				{name: 'yMin'}, {name: 'yMax'}, {name: 'count'}], [[1000, 1250], lo, hi, counts]);
			const time = type === 'time', xs = time ? [1.25, 1.5] : [1250, 1500];
			const uniform = source([1, 2], [2, 3], [0, 7]);
			const linear = adaptHeatmapFrame(uniform);
			assert.equal(linear.time, time);
			const {xRange, yRange} = resolve(linear);
			assert.deepEqual(yRange, [1, 3]);
			assert.deepEqual(xRange, [time ? 1 : 1000, xs[1]]);
			assert.deepEqual(linear.data[1], [[xs[1]], [2], [3], [7]]);

			const sparse = source([2, 8], [4, 16], [3, 7]);
			for (const r of [adaptHeatmapFrame(sparse), heatmapCells(sparse, {geometric: true})]) {
				assert.equal(r.time, time);
				assert.equal(r.factor, 2);
				assert.deepEqual([...r.data[1][0]], xs);
				for (const i of [1, 2, 3]) assert.strictEqual(r.data[1][i], sparse.data.values[i]);
			}

			const open = source([null, 5], [5, null], [3, 7]);
			for (const r of [adaptHeatmapFrame(open), heatmapCells(open, {ordinal: true})]) {
				assert.equal(r.time, time);
				assert.deepEqual([...r.data[1][0]], xs);
				assert.deepEqual(r.data[1].slice(1), [[0, 1], [1, 2], [3, 7]]);
				assert.deepEqual(r.axes[1].values, ['-Inf', '5', '+Inf']);
			}
		});
	}

	it('keeps a single repeated bin raw without declaring a tick progression', () => {
		for (const low of [2, 3]) {
			const f = sparse([low, low], [2 * low, 2 * low]), r = adaptHeatmapFrame(f);
			assert.equal(r.fields, undefined, 'still accepts legacy setData');
			assert.equal(r.factor, 2, 'one measured drawing width');

			assert.strictEqual(r.data[1][1], f.data.values[1]);
		}
	});

	it('retains an empty X column when the same Y bucket repeats', () => {
		const r = adaptHeatmapFrame(sparse([2, 2], [4, 4], [0, 7]));
		assert.deepEqual(resolve(r).xRange, [0, 0.25]);
		assert.deepEqual(r.data[1], [[0.25], [2], [4], [7]]);
	});

	it('keeps sparse geometric rows and reuses their source columns', () => {
		const f = sparse([2, 16], [4, 32]), r = adaptHeatmapFrame(f);
		assert.equal(r.fields, undefined);
		assert.equal(r.factor, 2);

		for (const i of [1, 2, 3]) assert.strictEqual(r.data[1][i], f.data.values[i]);

	});

	it('uses the signed grid for mirrored rows or a shared straddling bucket', () => {
		for (const [f, zero] of [[snapshot1, true], [snapshot2, true],
			[sparse([-16, 2], [-8, 4]), false], [sparse([-4, -0.5, 2], [-2, 0.5, 4]), true]]) {
			const r = adaptHeatmapFrame(f);
			assert.equal(r.fields, undefined);
			assert.equal(r.factor, undefined);
			assert.deepEqual(r.grid.y, {distr: 3, factor: heatmapCells(f, {geometric: true}).factor});
			assert.equal(r.canLog, f === snapshot1);
			assert.equal(r.hasZeroBucket, zero);
		}
	});

	it('takes log capability from the full numeric XY range, before compaction', () => {
		for (const [name, anchors, canLog] of [['yMin', [-1, 1], false], ['yMax', [2, 4], false],
			['y', [1, 3], false], ['yMax', [3, 5], true]]) {
			const f = frame([{name: 'xMax', type: 'number', config: {interval: 1}}, {name}, {name: 'count'}], [[1, 2], anchors, [0, 1]]);
			const r = adaptHeatmapFrame(f);
			assert.equal(r.canLog, canLog, `${name} ${anchors}`);
			assert.equal(r.data[1][3].length, 1);
		}
		for (const min of [-1, 0, 1]) {
			const f = sparse([min, min + 1], [min + 1, min + 2], [0, 1]);
			f.schema.fields[0].type = 'number';
			assert.equal(adaptHeatmapFrame(f).canLog, min > 0);
		}
	});

	it('draws a lone straddling bucket at its actual bounds without a geometric factor', () => {
		const r = adaptHeatmapFrame(sparse([-0.5], [0.5], [7]));
		assert.equal(r.factor, undefined);
		assert.equal(r.canLog, true);
		assert.equal(r.hasZeroBucket, true);
		assert.deepEqual(resolve(r).yRange, [-0.5, 0.5]);
	});

	it('keeps a lone open row ordinal unless the caller supplies its drawing limits', () => {
		for (const kind of ['le', 'ge']) {
			const f = rows(kind, ['5.0']);
			assert.equal(adaptHeatmapFrame(f).numeric, undefined);
			const v = heatmapRows(f, {y: {drawBounds: kind === 'le' ? [1, 5] : [5, 10]}});
			assert.deepEqual(v.data[1].slice(1), kind === 'le' ? [[1], [5], [1]] : [[5], [10], [1]]);
			assert.equal(v.grid.y.logGrid, undefined);
		}
	});

	it('dispatches untyped aligned time series by metadata without mistaking histogram labels for rows', () => {
		const series = ['A', 'B'].map((name, i) => typed('timeseries-multi', frame([{name: 'T', config: {interval: 250}},
			{name, labels: {le: String(i)}, config: {unit: 'kW'}}], [[250, 500], [0, i + 1]])));
		const r = adaptHeatmapFrame(...series);
		assert.equal(r.time, true);
		assert.equal(r.valueUnit, 'kW');
		assert.deepEqual(r.grid.y, {categories: ['A', 'B']});
		assert.deepEqual(r.data[1], [[0.5, 0.5], [0, 1], [1, 2]]);
		assert.deepEqual(adaptHeatmapFrame(categories), heatmapRows(categories));
		const codes = typed('heatmap-rows', frame([{name: 'Code'}, {name: 'Volume'}], [[10, 20], [3, 4]]));
		assert.equal(adaptHeatmapFrame(codes).time, false);
		assert.deepEqual(adaptHeatmapFrame(codes).grid.x.categories, ['10', '20']);
		const wide = fixture('timeseries');
		assert.deepEqual(adaptHeatmapFrame(wide), heatmapTimeSeries(wide));
	});
});
