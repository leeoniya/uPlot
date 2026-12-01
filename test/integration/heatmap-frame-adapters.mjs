import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {withoutSort} from '../helpers/without-sort.mjs';
import {snapshot1, snapshot2} from '../../demos/data/heatmap-snapshots.js';
import {adaptHeatmapFrame as adapt, heatmapCells, heatmapRows, heatmapTimeSeries, inferHeatmapGrid} from '../../demos/lib/heatmapFrameAdapters.js';
import {canLog, compileGridAxis as compile, factorInfo} from '../../demos/lib/heatmapGrid.js';
import {bucketLabel} from '../../demos/lib/heatmapBuckets.js';

const fixture = name => JSON.parse(readFileSync(new URL(`../../demos/data/heatmap-${name}.json`, import.meta.url)));
const frame = (fields, values, type) => ({schema: type == null ? {fields} : {fields, meta: {type}}, data: {values}});
function cells(lo, hi, counts = lo.map(() => 1)) {
	return frame([{name: 'xMax', config: {interval: 125}}, {name: 'yMin'}, {name: 'yMax'}, {name: 'count'}],
		[lo.map((_, i) => (i + 1) * 125), lo, hi, counts]);
}
function rows(kind, labels, series = labels.map((_, i) => [i + 1])) {
	return frame([{name: 'Time', config: {interval: 250}}, ...labels.map(v => ({labels: {[kind]: v}}))], [[125], ...series], 'heatmap-rows');
}
function assertGridFromDomain(source) {
	const values = source.data.values.slice();
	for (let i = 1; i < values.length; i++) {
		Object.defineProperty(values, i, {get() { throw new Error(`grid inference accessed column ${i}`); }});
	}
	const guarded = {...source, data: {values}};
	assert.deepEqual(inferHeatmapGrid(guarded), adapt(source).grid);
	for (const preferNumericY of [false, true])
		assert.deepEqual(inferHeatmapGrid(guarded, preferNumericY), adapt(source, preferNumericY).grid);
}
function assertXTime(frame, expected) {
	assert.equal(frame.grid.x.time, expected);
	assert.equal('time' in frame.grid.y, false, 'Y has no time flag');
	assert.equal('time' in frame, false, 'the frame has no top-level time flag');
}
const range = axis => { const {values} = compile(axis); return [values[0], values.at(-1)]; };
const near = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) <= Math.abs(b) * tolerance, `${a} != ${b}`);
function tracked(values) {
	let reads = 0;
	const col = new Proxy(values, {get(target, key, receiver) {
		if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
		return Reflect.get(target, key, receiver);
	}});
	return {col, reads: () => reads};
}

// Derive bounds from the emitted grid and anchors so the tests check the frame contract, not Grafana field names.
function bounds(axis, anchors) {
	const {values, index} = compile(axis);
	return Array.from(anchors, v => { const i = index(v); return [values[i], values[i + 1]]; });
}

describe('factorInfo', () => {
	it('recognizes whole powers and subdivisions of an octave or decade', () => {
		assert.deepEqual(factorInfo(4), {base: 2, exp: 2, disp: '2^2'});
		assert.deepEqual(factorInfo(10), {base: 10, exp: 1, disp: '10^1'});
		assert.deepEqual(factorInfo(inferHeatmapGrid(snapshot1).y.factor), {base: 2, exp: 1/16, disp: '2^(1/16)'});
		assert.deepEqual(factorInfo(1.2589254117941677), {base: 10, exp: 0.1, disp: '10^(1/10)'});
	});

	it('does not assign a base to an absent, invalid, or unrecognized factor', () => {
		for (const factor of [undefined, NaN, Infinity, 0, 0.5, 1, 3, 4.001])
			assert.equal(factorInfo(factor), null);
	});
});

describe('compileGridAxis', () => {
	it('uses the first source anchor, including centered and upper-edge grids and empty axes', () => {
		for (const [align, start] of [[-1, 4], [0, 3], [1, 2]]) {
			const axis = {start, bins: 3, align, step: 2};
			assert.deepEqual(compile(axis).values, [2, 4, 6, 8]);
			assert.deepEqual(bounds(axis, [start, start + 4]), [[2, 4], [6, 8]]);
			const emptyAxis = {...axis, bins: 0}, empty = compile(emptyAxis);
			assert.equal(canLog(emptyAxis), false);
			assert.deepEqual(empty.values, []);
			assert.equal(empty.zeroRow, -1);
			assert.equal(empty.index(start), -1);
		}
	});

	it('uses the numeric upper edge, not the next source label, when a bin is unlisted', () => {
		const axis = {start: -1, bins: 4, align: 1, step: 1, labels: ['-1','1','3']};
		assert.deepEqual(compile(axis).values, [-1,0,1,2,3]);
		assert.equal(canLog(axis), false);
	});

	it('uses geometric centers on either side of zero', () => {
		for (const [start, expected] of [[4, [2, 8, 32]], [-16, [-32, -8, -2]]]) {
			const axis = {start, bins: 2, align: 0, factor: 4};
			assert.deepEqual(compile(axis).values, expected);
			assert.deepEqual(bounds(axis, [start, start > 0 ? start * 4 : start / 4]), [expected.slice(0, 2), expected.slice(1)]);
		}
	});

	it('joins asymmetric signed runs without sharing the marker’s movable display edges', () => {
		for (const [lo, hi] of [[-0.125, 0.25], [-2, 0.25], [-0.125, 3], [-2, 3]]) {
			const r = adapt(cells([-8, -4, lo, 3, 6], [-4, -2, hi, 6, 12]));
			assert.deepEqual(r.grid.y.nearZero, [-2, 3]);
			const y = compile(r.grid.y);
			assert.deepEqual(y.values, [-8, -4, -2, lo, hi, 3, 6, 12]);
			assert.equal(y.zeroRow, 3);
			assert.equal(y.threshold, 2);
			assert.equal(r.grid.y.bins, 5);
			assert.equal(canLog(r.grid.y), false);
			assert.deepEqual(bounds(r.grid.y, r.data[1][1]), [[-8,-4], [-4,-2], [lo,hi], [3,6], [6,12]]);
		}
		const mixed = adapt(cells([-16, 2], [-8, 4]));
		assert.deepEqual(mixed.grid.y.nearZero, [-8, 2]);
		assert.deepEqual(compile(mixed.grid.y).values, [-16, -8, 2, 4]);
		assert.equal(compile(mixed.grid.y).zeroRow, -1);
	});

	it('reserves exactly one interval on log for a lone straddling source bucket', () => {
		const r = adapt(cells([-0.5], [0.125]));
		assert.equal('nearZero' in r.grid.y, false);
		assert.equal(canLog(r.grid.y), true);
		assert.deepEqual(r.grid.y.zeroBucket, [-0.5, 0.125]);
		assert.deepEqual(compile(r.grid.y).values, [-0.5, 0.125]);
		for (const base of [2, 10]) {
			const c = compile(r.grid.y, base);
			assert.deepEqual(c.values, [0.125 / base, 0.125]);
			assert.equal(c.zeroRow, 0);
			assert.equal(c.index(-0.5), 0);
			assert.equal(c.threshold, 1);
		}
	});
});

describe('cell frames', () => {
	it('infers the same grid as adaptation without accessing the count column', () => {
		const [nhcb] = fixture('otel-nhcb');
		for (const source of [snapshot2, nhcb, cells([1,2,8], [2,4,16]), cells([1,2,4], [2,4,9])]) {
			const values = source.data.values.slice();
			Object.defineProperty(values, source.schema.fields.findIndex(f => f.name === 'count'), {
				get() { throw new Error('grid inference accessed counts'); },
			});
			const coords = {...source, data: {values}};
			assert.deepEqual(inferHeatmapGrid(coords), adapt(source).grid);
			assert.deepEqual(inferHeatmapGrid(coords, true), adapt(source, true).grid);
		}
	});

	it('preserves the occupied source columns and locates every signed snapshot bucket on its native grid', () => {
		for (const f of [snapshot1, snapshot2]) {
			const before = structuredClone(f), r = adapt(f), [ms, lo, hi, rates] = f.data.values;
			const [xs, ys, counts] = r.data[1];
			assert.strictEqual(xs, ms);
			assert.strictEqual(ys, lo);
			assert.strictEqual(counts, rates);
			assert.deepEqual(r.grid.y.zeroBucket, [-1e-128, 1e-128]);
			near(r.grid.y.factor, 2 ** (1 / 16));
			assert.equal(canLog(r.grid.y), f === snapshot1);
			const y = compile(r.grid.y);
			assert.equal(y.threshold, Math.min(...lo.filter(v => v > 0)));
			assert.equal(y.zeroRow === 0, f === snapshot1);
			bounds(r.grid.y, ys).forEach(([a,b], i) => {
				near(a, lo[i], 64 * Number.EPSILON);
				near(b, hi[i], 64 * Number.EPSILON);
			});
			if (f === snapshot1) {
				const log = compile(r.grid.y, 10);
				assert.equal(log.values[0], y.threshold / r.grid.y.factor);
				assert.equal(log.values[1], y.threshold);
				assert.equal(log.index(-1e-128), 0);
				assert.equal(log.index(y.threshold), 2, 'the regular row keeps its edge when the marker shrinks');
			}
			assert.deepEqual(f, before);
		}
	});

	it('retains empty outer bins of the full dense XY fixture before compaction', () => {
		const [f] = fixture('numeric-xy'), before = structuredClone(f), [xs, ys, counts] = f.data.values;
		const r = adapt(f), occupied = counts.flatMap((n, i) => n > 0 ? [i] : []);
		assert.equal(occupied.length, 12);
		assert.deepEqual(r.data, [null, [xs, ys, counts].map(col => occupied.map(i => col[i]))]);
		const axis = {start: 0, bins: 20, align: 1, step: 40};
		assert.deepEqual(r.grid.x, {...axis, time: false});
		assert.deepEqual(r.grid.y, axis);
		assert.deepEqual(range(r.grid.y), [0, 800]);
		assert.deepEqual(f, before);
	});

	it('infers sparse xMax spacing, independently of paired Y widths and counts', () => {
		const [, f] = fixture('numeric-xy');
		for (const interval of [undefined, 20]) {
			f.schema.fields[0].config.interval = interval;
			const r = adapt(f);
			assert.deepEqual(range(r.grid.x), [interval ? 120 : 100, 620]);
			assert.deepEqual(range(r.grid.y), [120, 620]);
			assert.equal(r.grid.x.step, interval ?? 40);
			assert.equal(r.grid.y.step, 20);
			for (const [out, input] of [[0,0],[1,1],[2,3]]) assert.equal(r.data[1][out], f.data.values[input]);
		}
	});

	it('matches shuffled fields by name; an interval on either paired field overrides the observed width', () => {
		for (const type of ['number', 'time']) for (const hint of ['Min', 'Max']) {
			const fields = ['count','yMax','xMin','yLayout','xMax','yMin'].map(name => ({name, type,
				config: {interval: name.endsWith(hint) ? name[0] === 'x' ? 250 : 2 : undefined}}));
			const f = frame(fields, [[1/285, 0.5], [5, 11], [500, 1250], [0, 0], [510, 1260], [1, 7]]);
			const r = adapt(f);
			assertXTime(r, type === 'time');
			assert.deepEqual(r.data[1], [[500,1250], [1,7], [1/285,0.5]]);
			assert.deepEqual(range(r.grid.x), [500, 1500]);
			assert.deepEqual(range(r.grid.y), [1, 9]);
			assert.equal(r.grid.y.step, 2);
		}
	});

	it('preserves center, min, and max coordinates in source units, including fractional milliseconds', () => {
		for (const type of ['number', 'time']) for (const [x, xv] of [['x',-125.25],['xMin',-250.5],['xMax',0]])
			for (const [y, yv] of [['y',5],['yMin',2],['yMax',8]]) {
				const r = adapt(frame([{name: y, config: {interval: 6}}, {name: 'count'}, {name: x, type, config: {interval: 250.5}}], [[yv],[0.125],[xv]]));
				assert.equal(r.grid.x.start, xv);
				assert.equal(r.grid.x.step, 250.5);
				assert.deepEqual(r.data[1], [[xv],[yv],[0.125]]);
				assert.deepEqual(range(r.grid.x), [-250.5,0]);
				assert.deepEqual(range(r.grid.y), [2,8]);
			}
	});

	it('keeps signed time bucket edges in milliseconds and missing nearZero edges null', () => {
		const fields = [{name: 'xMin', type: 'time'}, {name: 'xMax', type: 'time'}, {name: 'y', config: {interval: 1}}, {name: 'count'}];
		for (const [lo, hi, nearZero] of [
			[[-8000, -125], [-4000, 250], [-4000, null]],
			[[-125, 3000], [250, 6000], [null, 3000]],
			[[-8000, -125, 3000], [-4000, 250, 6000], [-4000, 3000]],
		]) {
			const r = adapt(frame(fields, [lo, hi, lo.map(() => 0), lo.map(() => 1)]));
			assert.deepEqual(r.grid.x.nearZero, nearZero);
			assert.deepEqual(r.grid.x.zeroBucket, [-125, 250]);
			assert.deepEqual(bounds(r.grid.x, r.data[1][0]), lo.map((v, i) => [v, hi[i]]));
		}
	});

	it('uses one geometry for a repeated pair regardless of occupancy; single bins do not imply a progression', () => {
		const a = adapt(cells([2,2], [4,4], [1,7])), b = adapt(cells([2,2], [4,4], [0,7]));
		assert.deepEqual(a.grid, b.grid);
		assert.deepEqual(range(a.grid.y), [2,4]);
		assert.equal(a.grid.y.factor, undefined);
		assert.deepEqual(range(b.grid.x), [0,250]);
		assert.deepEqual(b.data[1], [[250],[2],[7]]);
	});

	it('infers geometric and uniform geometry on either axis, without densifying the data', () => {
		for (const swap of [false, true]) {
			const f = frame(['xMin','xMax','yMin','yMax','count'].map(name => ({name, type: 'number'})),
				[...(swap ? [[3,15],[6,18],[2,16],[4,32]] : [[2,16],[4,32],[3,15],[6,18]]), [0,0.125]]);
			const r = adapt(f), {x,y} = r.grid;
			assert.deepEqual(compile(swap ? y : x).values, [2,4,8,16,32]);
			assert.deepEqual(compile(swap ? x : y).values, [3,6,9,12,15,18]);
			assert.equal(r.data[1][0].length, 1);
		}
	});

	it('omits nearZero for uninterrupted geometric runs of either sign', () => {
		for (const [lo, hi] of [[[-8, -4], [-4, -2]], [[3, 6], [6, 12]]]) {
			const {y} = adapt(cells(lo, hi)).grid;
			assert.deepEqual(y, {start: lo[0], bins: 2, align: 1, factor: 2});
			assert.equal(canLog(y), lo[0] > 0);
		}
	});

	it('uses one ordinal bin for a single distinct unpaired anchor without an interval', () => {
		const fields = [{name: 'xMax', type: 'number'}, {name: 'yMin'}, {name: 'count'}];
		const single = adapt(frame(fields, [[5], [3], [1]]));
		for (const [axis, label] of [[single.grid.x, '5'], [single.grid.y, '3']]) {
			assert.equal(axis.ordinal, true);
			assert.deepEqual(axis.labels, [label]);
			assert.deepEqual(compile(axis).values, [-0.5, 0.5]);
		}
		assert.deepEqual(single.data[1], [[0], [0], [1]]);

		const repeated = adapt(frame(fields, [[5, 6], [3, 3], [1, 2]]));
		assert.deepEqual(repeated.grid.y, single.grid.y);
		assert.deepEqual(repeated.data[1], [[5, 6], [0, 0], [1, 2]]);
	});

	it('infers geometric spacing or ordinal ranks independently for unpaired numeric anchors', () => {
		const regular = [2,4,16], irregular = [2,5,9];
		const fields = [{name:'xMax',type:'number'}, {name:'yMin'}, {name:'count'}];
		for (const key of ['x','y']) {
			const x = key === 'x';
			const r = adapt(frame(fields, [x ? regular : irregular, x ? irregular : regular, [1,2,3]]));
			assert.deepEqual(r.grid[key], {start:2, bins:4, align:x ? -1 : 1, factor:2, ...(x && {time:false})});
			assert.deepEqual(compile(r.grid[key]).values, x ? [1,2,4,8,16] : [2,4,8,16,32]);
			assert.deepEqual(r.grid[x ? 'y' : 'x'].labels, irregular.map(String));
			assert.deepEqual(r.data[1][x ? 1 : 0], [0,1,2]);
		}
	});

	it('retains empty geometric bins between a leading zero bucket and the first occupied positive bin', () => {
		const r = adapt(cells([0,4], [1,8]));
		assert.deepEqual(r.grid.y, {start: 0, bins: 4, align: 1, factor: 2, nearZero: [null, 1]});
		assert.equal(canLog(r.grid.y), true);
		for (const base of [null,10]) {
			const g = compile(r.grid.y, base);
			assert.deepEqual(g.values, [base ? 0.5 : 0,1,2,4,8]);
			assert.deepEqual(r.data[1][1].map(g.index), [0,3]);
		}
		const offGrid = cells([0,3], [1,6]);
		assert.ok(adapt(offGrid).grid.y.ordinal);
		const y = inferHeatmapGrid(offGrid, true).y;
		assert.equal(y.ordinal, true);
	});

	it('requires a positive first lower edge for unlabeled arithmetic cells, even when that bin is empty', () => {
		for (const [name, offset] of [['yMin',0], ['y',1], ['yMax',2]]) for (const lower of [0,1]) {
			const ys = [lower + offset, lower + offset + 2];
			const r = adapt(frame([{name:'xMax',type:'number'}, {name}, {name:'count'}], [[1,2],ys,[0,1]]));
			assert.equal(canLog(r.grid.y), lower > 0);
			assert.equal(r.data[1][2].length, 1);
		}
	});

	it('ranks irregular pairs without losing source closure, gaps, ordering, or empty end bins', () => {
		const f = cells([5,-1.25,0,2,-10,5], [10,0,2,5,-1.25,10], [0,1/285,null,0.125,2.5,0]);
		f.data.values[0] = [150,650,650,650,900,1150];
		const before = structuredClone(f), r = adapt(f);
		assert.deepEqual(r.grid.y.labels, ['-10','-1.25','0','2','5','10']);
		assert.deepEqual(r.data[1], [[650,650,900],[2,4,1],[1/285,0.125,2.5]]);
		assert.equal(bucketLabel(r.grid.y, 4), '(2, 5]');
		assert.deepEqual(range(r.grid.y), [0,5]);
		assert.deepEqual(range(r.grid.x), [25,1150]);
		assert.deepEqual(f, before);
	});

	it('uses the declared interval for open Y pairs and labels their finite numeric anchors', () => {
		for (const [lo, hi] of [[[null,10,12],[10,12,null]], [[null],[10]], [[12],[null]]]) {
			const f = cells(lo, hi);
			f.schema.fields[2].config = {interval: 2};
			const v = adapt(f, true), anchors = v.data[1][1];
			const expected = lo.map((a,i) => [a ?? hi[i]-2, hi[i] ?? a+2]);
			assert.deepEqual(anchors, expected.map(pair => pair[1]));
			assert.deepEqual(bounds(v.grid.y, anchors), expected);
			assert.deepEqual(anchors.map(a => bucketLabel(v.grid.y, a)), lo.map((a,i) => `(${a ?? '-Inf'}, ${hi[i] ?? '+Inf'}]`));
		}
	});

	it('borrows unchanged typed columns for numeric and time cells and compacts them for empty counts', () => {
		const xs = Int32Array.of(125, 250, 375), ys = Uint8Array.of(2, 5, 9), counts = Float32Array.of(1, 2.5, 3);
		const f = frame([{name:'x', type:'number', config:{interval:125}}, {name:'y', config:{interval:1}}, {name:'count'}], [xs,ys,counts]);
		const numeric = adapt(f);
		for (const r of [numeric, adapt(f, false), adapt(f, true)]) {
			assert.deepEqual(r.grid, numeric.grid);
			[xs,ys,counts].forEach((col, i) => assert.strictEqual(r.data[1][i], col));
		}
		delete f.schema.fields[1].config;
		let data = adapt(f).data[1];
		assert.strictEqual(data[0], xs);
		assert.deepEqual(data[1], [0,1,2]);
		assert.strictEqual(data[2], counts);
		f.schema.fields[0].type = 'time';
		f.schema.fields[1].config = {interval:1};
		data = adapt(f).data[1];
		assert.strictEqual(data[0], xs);
		assert.strictEqual(data[1], ys);
		assert.strictEqual(data[2], counts);
		for (const empty of [0,NaN]) {
			counts[1] = empty;
			assert.deepEqual(adapt(f).data[1], [[125,375],[2,9],[1,3]]);
		}
	});

	it('preserves both empty input and all-empty geometry', () => {
		const empty = adapt(cells([],[],[])), unoccupied = adapt(cells([1,2],[2,3],[0,null]));
		assert.deepEqual(empty.data, unoccupied.data);
		assert.deepEqual(empty.data[1], [[],[],[]]);
		assert.equal(empty.grid.x.step, 125);
		assert.deepEqual(compile(empty.grid.x).values, []);
		assert.deepEqual(compile(empty.grid.y).values, []);
		assert.deepEqual(range(unoccupied.grid.x), [0,250]);
		assert.deepEqual(range(unoccupied.grid.y), [1,3]);
	});
});

describe('row frames', () => {
	it('infers tagged histogram and untyped category grids without accessing value columns', () => {
		for (const kind of ['le', 'ge']) assertGridFromDomain(rows(kind, ['2','4','8']));
		assertGridFromDomain(frame([{name:'Region'}, {name:'OK'}], [['West','East'], [1,0]]));
	});

	it('infers the wide grid from the shared time column and series names without reading samples', () => {
		const frames = fixture('timeseries');
		assert.equal(frames.length, 1);
		const [wide] = frames;
		assertGridFromDomain(wide);
		assert.deepEqual(inferHeatmapGrid(wide).y.labels, ['A-series','A-series1','A-series2']);
	});

	const time = {type:'time', config:{interval:250}}, ts = [125,375];
	const wideA = frame([time, {name:'A'}], [ts, [1,0]], 'timeseries-wide');
	const wideB = frame([time, {name:'B'}], [ts, [0,2]], 'timeseries-wide');
	for (const [api, a, b] of [
		[adapt, wideA, wideB], [inferHeatmapGrid, wideA, wideB], [heatmapTimeSeries, wideA, wideB],
		[heatmapCells, snapshot1, snapshot2], [heatmapRows, rows('le',['1','2']), rows('ge',['1','2'])],
	]) {
		it(`${api.name} rejects calls with two source frames`, () => {
			const error = {name:'TypeError', message:/one source frame/i};
			assert.throws(() => api(a, b), error);
			if (api === adapt || api === inferHeatmapGrid)
				assert.throws(() => api(a, b, true), error);
		});
	}

	it('defaults to ranks and rebuilds numeric anchors and occupied cells from the current source', () => {
		const f = rows('ge', ['2','4','6'], [[1],[0],[3]]);
		const ordinal = adapt(f), numeric = adapt(f, true);
		assert.equal(ordinal.grid.y.ordinal, true);
		assert.deepEqual(ordinal.data[1][1], [0,2]);
		assert.deepEqual(adapt(f, false), ordinal);
		for (const r of [ordinal, numeric]) assert.equal('numeric' in r, false);
		assert.equal(numeric.grid.y.step, 2);
		assert.deepEqual(numeric.data[1], [[125,125],[2,6],[1,3]]);

		f.schema.fields[3].labels.ge = '8';
		const [times, first, second] = f.data.values;
		times[0] = 375;
		first[0] = 0;
		second[0] = 7;
		const next = adapt(f, true);
		assert.notStrictEqual(next, numeric);
		assert.equal(next.grid.y.factor, 2);
		assert.deepEqual(next.data[1], [[375,375],[4,8],[7,3]]);
		assert.deepEqual(numeric.grid.y.labels, ['2','4','6','+Inf']);
		assert.deepEqual(numeric.data[1], [[125,125],[2,6],[1,3]]);
	});

	it('maps all 3494 occupied classic cells to their declared upper anchors without differencing or mutating counts', () => {
		const [f] = fixture('classic'), r = adapt(f), [xs, ys, counts] = r.data[1];
		const [ts, ...series] = f.data.values;
		assert.equal(r.grid.y.ordinal, true);
		assert.deepEqual(r.grid.y.labels, ['-Inf','1.0','2.0','4.0','8.0','+Inf']);
		assert.equal(r.grid.y.align, -1);
		assert.deepEqual(range(r.grid.x), [1789840200000,1790727900000]);
		assert.deepEqual(range(r.grid.y), [0,5]);
		assert.equal(counts.length, 3494);
		for (let i = 0; i < counts.length; i++) {
			assert.ok(i === 0 || xs[i-1] < xs[i] || xs[i-1] === xs[i] && ys[i-1] < ys[i]);
			assert.equal(counts[i], series[ys[i]-1][(xs[i] - ts[0]) / 300000]);
			assert.ok(counts[i] > 0);
		}
	});

	it('adapts OTel classic and NHCB to matching ordinal and numeric rows with their original rates and units', () => {
		const [nhcb] = fixture('otel-nhcb'), [classic] = fixture('otel-classic');
		nhcb.schema.fields.find(f => f.name === 'yMax').config.unit = 'bytes';
		nhcb.schema.fields.find(f => f.name === 'count').config.unit = 'reqps';
		const before = structuredClone([nhcb,classic]), r = adapt(nhcb), c = adapt(classic);
		assert.equal(c.grid.y.unit, undefined);
		assert.deepEqual(r.grid, {...c.grid, y: {...c.grid.y, unit: 'bytes'}});
		assert.deepEqual(range(r.grid.x), [1779282780000,1779283740000]);
		const [ts,lo,hi,rates] = nhcb.data.values;
		assert.equal(rates.length,109);
		assert.strictEqual(r.data[1][2], rates);
		assert.strictEqual(r.data[1][0], ts);
		assert.deepEqual(r.data[1].slice(0,2), c.data[1].slice(0,2));
		assert.deepEqual(c.data[1][2], ts.map((t, i) => classic.data.values[r.data[1][1][i]][classic.data.values[0].indexOf(t)]));
		const v = adapt(nhcb, true);
		assert.deepEqual(v.grid.x, r.grid.x);
		assert.deepEqual(v.grid.y.labels, r.grid.y.labels);
		assert.deepEqual(v.grid.y.labels, adapt(classic, true).grid.y.labels);
		assert.equal(v.grid.y.ordinal, undefined);
		assert.deepEqual(compile(v.grid.y).values, [0.1,1,10,100,1000,10000,100000,1000000]);
		for (const [numeric, view] of [[false,r], [true,v]]) {
			assertXTime(view, true);
			assert.deepEqual(inferHeatmapGrid(nhcb, numeric), view.grid);
			assert.equal(view.grid.y.unit, 'bytes');
			assert.equal('yUnit' in view, false);
			assert.equal(view.valueUnit, 'reqps');
			assert.strictEqual(view.data[1][2], rates);
			for (let i = 0; i < rates.length; i++) assert.equal(bucketLabel(view.grid.y, view.data[1][1][i]), `(${lo[i] ?? '-Inf'}, ${hi[i] ?? '+Inf'}]`);
		}
		assert.deepEqual([nhcb,classic], before);
	});

	it('classifies NHCB bucket pairs even when either or both open intervals are absent', () => {
		const [nhcb] = fixture('otel-nhcb'), [, lo, hi] = nhcb.data.values;
		for (const [openLo, openHi] of [[true,false], [false,true], [false,false]]) {
			const keep = (_, i) => (openLo || lo[i] != null) && (openHi || hi[i] != null);
			const finite = nhcb.data.values.map(col => col.filter(keep));
			for (const irregular of [false,true]) {
				// Move the shared edge in both columns, so adjacent buckets still meet.
				const move = v => irregular && v === 10000 ? 12000 : v;
				const [ts, lower, upper, counts, layout] = finite;
				const source = {...nhcb, data: {values: [ts, lower.map(move), upper.map(move), counts, layout]}};
				const {grid, data} = adapt(source, true), {y} = grid;
				assert.deepEqual(inferHeatmapGrid(source, true), grid);
				assert.equal(!!y.ordinal, irregular);
				if (!irregular) assert.equal(y.factor, 10);
				assert.equal(y.labels?.includes('-Inf') ?? false, openLo);
				assert.equal(y.labels?.includes('+Inf') ?? false, openHi);
				assert.deepEqual(data[1][2], counts);
				if (irregular) data[1][1].forEach((anchor, i) => assert.equal(bucketLabel(y, anchor),
					`(${move(lower[i]) ?? '-Inf'}, ${move(upper[i]) ?? '+Inf'}]`));
			}
		}
	});

	it('keeps a leading ge zero as an ordinary source row on linear and log scales', () => {
		const f = rows('ge', ['0.0','3.00','12','48'], [[7],[null],[2],[1]]);
		const r = adapt(f), v = adapt(f, true);
		assert.equal(r.grid.y.ordinal, true);
		assert.deepEqual(r.grid.y.labels, ['0.0','3.00','12','48','+Inf']);
		assert.equal(r.grid.y.align, 1);
		assert.equal(bucketLabel(r.grid.y, 0), '[0.0, 3.00)');
		for (const base of [null,2,10]) {
			const y = compile(v.grid.y, base);
			assert.deepEqual(y.values, [base ? 0.75 : 0,3,12,48,192]);
			assert.equal(y.zeroRow, -1);
			assert.equal(y.index(0), 0);
			assert.equal(y.index(12), 2);
			assert.deepEqual(v.data[1][1], [0,12,48]);
			assert.equal(bucketLabel(v.grid.y, 0), '[0.0, 3.00)');
			assert.deepEqual(v.grid.y.nearZero, [null, 3]);
		}
		assert.deepEqual(v.data[1][0], r.data[1][0]);
		assert.deepEqual(v.data[1][2], r.data[1][2]);
	});

	it('maps rounded geometric memory bounds to their declared rows', () => {
		const [memory] = fixture('classic-memory'), v = adapt(memory, true);
		near(v.grid.y.factor, 10 ** 0.1);
		const labels = memory.schema.fields.slice(1).map(f => f.labels.ge), y = compile(v.grid.y);
		labels.forEach((label,i) => {
			const anchor = Number(label);
			assert.equal(y.index(anchor), i);
			near(y.values[i], anchor, 8 * Number.EPSILON);
			assert.equal(bucketLabel(v.grid.y, anchor), `[${label}, ${labels[i+1] ?? '+Inf'})`);
		});
	});

	it('reconstructs every finite declared edge of the classic and classic-log fixtures exactly', () => {
		for (const name of ['classic','classic-log']) {
			const [f] = fixture(name), v = adapt(f, true), y = compile(v.grid.y);
			f.schema.fields.slice(1).forEach(({labels}, i) => {
				const label = labels.le ?? labels.ge;
				if (label !== '+Inf') assert.equal(y.values[i + (labels.le == null ? 0 : 1)], Number(label));
			});
		}
	});

	it('uses an arithmetic step when just two finite boundaries fit both a step and a factor', () => {
		for (const kind of ['le', 'ge']) {
			const f = rows(kind, ['10.0','14']);
			const r = adapt(f), v = adapt(f, true);
			assert.equal(r.grid.y.ordinal, true);
			assert.equal(v.grid.y.step, 4);
			assert.equal(v.grid.y.bins, 2);
			assert.deepEqual(compile(v.grid.y).values, kind === 'le' ? [6,10,14] : [10,14,18]);
			assert.deepEqual(v.data[1][1], [10,14]);
			assert.deepEqual(inferHeatmapGrid(f, true), v.grid);
		}
	});

	it('gives equivalent upper-bound rows and sparse cells the same log-eligible numeric grid', () => {
		const histogram = frame([{name:'Time'}, ...['1','3','5'].map(le => ({labels:{le}}))],
			[[125,250,375], [1,0,0], [0,2,0], [0,0,3]], 'heatmap-rows');
		const sparse = cells([null,1,3], [1,3,5], [1,2,3]);
		const numeric = adapt(histogram, true).grid;
		assert.deepEqual(adapt(sparse, true).grid, numeric);
		assert.deepEqual(compile(numeric.y).values, [-1,1,3,5]);
		assert.equal(canLog(numeric.y), true);
		for (const source of [histogram, sparse]) {
			const {y} = adapt(source).grid;
			assert.equal(y.ordinal, true);
			assert.equal(canLog(y), false);
		}
	});

	it('permits log when the first upper edge is positive, even if the lower edge is not', () => {
		for (const [kind, labels, edges] of [
			['le', ['1.0','3','5','+Inf'], [-1,1,3,5,7]],
			['le', ['2.0','4','6'], [0,2,4,6]],
			['ge', ['-Inf','1.0','3','5'], [-1,1,3,5,7]],
			['ge', ['-1.0','1','3'], [-1,1,3,5]],
			['ge', ['0.0','2','4'], [0,2,4,6]],
		]) {
			const f = rows(kind, labels), v = adapt(f, true);
			const le = kind === 'le', source = le ? ['-Inf', ...labels] : [...labels, '+Inf'];
			const anchors = v.data[1][1];
			assert.equal(canLog(v.grid.y), true);
			assert.deepEqual(inferHeatmapGrid(f, true), v.grid);
			assert.deepEqual(compile(v.grid.y).values, edges);
			assert.deepEqual(anchors, le ? edges.slice(1) : edges.slice(0, -1));
			for (const base of [2,10]) {
				const log = compile(v.grid.y, base);
				assert.ok(Number.isFinite(log.values[0]) && log.values[0] > 0 && log.values[0] < edges[1]);
				assert.deepEqual(log.values.slice(1), edges.slice(1));
				anchors.forEach((a, i) => {
					assert.equal(log.index(a), i);
					assert.equal(bucketLabel(v.grid.y, a), le ? `(${source[i]}, ${source[i+1]}]` : `[${source[i]}, ${source[i+1]})`);
				});
			}
		}
	});

	it('rejects log for a nonpositive first upper edge even if only later rows have counts', () => {
		for (const [kind, labels] of [
			['le', ['0','2','4']], ['le', ['-1','1','3']],
			['ge', ['-2','0','2']], ['ge', ['-3','-1','1']],
		]) {
			const f = rows(kind, labels, [[null],[0],[5]]);

			const v = adapt(f, true);
			assert.equal(v.grid.y.step, 2);
			assert.equal(v.grid.y.bins, labels.length);
			assert.equal(canLog(v.grid.y), false);
			assert.deepEqual(v.data[1], [[125],[Number(labels[2])],[5]]);
			f.data.values[3][0] = 0;
			const empty = adapt(f, true);
			assert.deepEqual(empty.grid, v.grid);
			assert.deepEqual(empty.data[1], [[],[],[]]);
		}
	});

	it('recognizes a leading ge zero and two positive geometric bounds', () => {
		const f = rows('ge', ['0','3','12']);
		const v = adapt(f, true);
		assert.equal(v.grid.y.factor, 4);
		assert.equal(canLog(v.grid.y), true);
		assert.deepEqual(compile(v.grid.y).values, [0,3,12,48]);
		assert.deepEqual(v.data[1][1], [0,3,12]);
	});

	it('detects an irregular interior boundary even when its row has no counts', () => {
		const n = 64, i = 32; // The old spacing probes skipped this boundary.
		for (const kind of ['le','ge']) for (const geometric of [false,true]) {
			const edges = Array.from({length:n}, (_, i) => geometric ? 2 ** i : i + 1);
			const counts = edges.map((_, i) => [i === 0 || i === n-1 ? 1 : 0]);
			const f = rows(kind, edges.map(String), counts);
			const v = adapt(f, true);
			assert.equal(v.grid.y.bins, n);
			assert.equal(v.grid.y[geometric ? 'factor' : 'step'], geometric ? 2 : 1);
			assert.deepEqual(v.data[1][1], [edges[0], edges.at(-1)]);
			f.schema.fields[i+1].labels[kind] = String(geometric ? edges[i] * 1.25 : edges[i] + 0.25);
			const ordinal = adapt(f);
			assert.equal(ordinal.grid.y.ordinal, true);

			assert.deepEqual(adapt(f, true), ordinal);
			assert.deepEqual(inferHeatmapGrid(f, true), ordinal.grid);
		}
	});

	it('leaves a single finite boundary or irregular sequential boundaries ordinal only', () => {
		const [caddy] = fixture('caddy');
		assert.equal(adapt(caddy).valueUnit, 'reqps');
		for (const f of [caddy, rows('le',['5.0']), rows('ge',['5.0']), rows('le',['5','+Inf']), rows('ge',['-Inf','5']),
			rows('le',['1','2','3','5']), rows('ge',['1','2','8','16'])]) {
			const r = adapt(f);
			assert.ok(r.grid.y.labels.length >= 2);
			assert.equal(r.grid.y.ordinal, true);
			assert.deepEqual(adapt(f, true), r);
		}
	});

	it('centers declared categories, even numeric codes, empty columns, and empty rows', () => {
		const f = frame([{name:'Region'}, {name:'Warn'}, {name:'OK'}, {name:'Unknown'}],
			[[20,3,10,5],[null,0.125,0,null],[0,4.5,0,0],[0,0,null,0]]);
		const r = adapt(f);
		assertXTime(r, false);
		assert.deepEqual(r.grid.x.labels, ['20','3','10','5']);
		assert.deepEqual(r.grid.y.labels,['Warn','OK','Unknown']);
		assert.deepEqual(adapt(f, true), r);
		assert.deepEqual(range(r.grid.x), [-0.5,3.5]);
		assert.deepEqual(range(r.grid.y), [-0.5,2.5]);
		assert.deepEqual(r.data[1], [[1,1],[0,1],[0.125,4.5]]);
	});

	it('preserves sample values, order, units, empty series and time endpoints for a wide frame', () => {
		const time = {type:'time',config:{interval:250}};
		const fields = ['West','East','North','Idle'].map(name => ({name,labels:{le:'1'},config:{unit:'kW'}}));
		const ts = [125.5,625.5,1125.5,2625.5,3125.5];
		const columns = [[8.125,null,0,6.25,null],[3.75,0,null,null,null],[null,1.625,null,14.5,null],[0,0,0,0,0]];
		const wide = frame([time,...fields], [ts,...columns], 'timeseries-wide');
		const before = structuredClone(wide), r = adapt(wide);
		assert.deepEqual(heatmapTimeSeries(wide).data, r.data);
		assertXTime(r, true);
		assert.equal(r.valueUnit,'kW');
		assert.deepEqual(r.grid.y.labels,['West','East','North','Idle']);
		assert.deepEqual(r.data[1], [[125.5,125.5,625.5,2625.5,2625.5],[0,1,2,0,2],[8.125,3.75,1.625,6.25,14.5]]);
		assert.deepEqual(range(r.grid.x), [-124.5,3125.5]);
		assert.deepEqual(range(r.grid.y), [-0.5,3.5]);
		assert.deepEqual(wide, before);
	});
});

describe('sparse emission and source reads', () => {
	it('reads distinct cell timestamps only for geometry and positive counts', () => {
		const n = 8192, ts = tracked(Array.from({length:n}, (_, i) => 125*i));
		const counts = tracked(Array.from({length:n}, (_, i) => i === 0 || i === n-2 ? 3 : 0));
		const f = frame([{name:'xMax',config:{interval:125}}, {name:'y',config:{interval:1}}, {name:'count'}],
			[ts.col, new Uint8Array(n), counts.col]);
		const r = adapt(f);
		assert.equal(r.grid.x.bins, n);
		assert.deepEqual(r.data[1], [[0, (n-2)*125], [0,0], [3,3]]);
		assert.ok(ts.reads() <= 4, `${ts.reads()} timestamp reads`);
		assert.ok(counts.reads() <= n+1, 'only the retained prefix may be read again');
	});

	it('emits rows and time series with one count read per slot and one timestamp per occupied column', () => {
		const n = 4096;
		const time = {type:'time',config:{interval:250}};
		for (const [type, fields, expectedY] of [
			['heatmap-rows', [time, {labels:{le:'1'}}, {labels:{le:'2'}}], [1,2,2]],
			['timeseries-wide', [time, {name:'A'}, {name:'B'}], [0,1,1]],
		]) {
			const ts = tracked(Array.from({length:n}, (_, i) => (i-1)*250));
			const a = tracked(Array.from({length:n}, (_, i) => i === 1 ? 3 : 0));
			const b = tracked(Array.from({length:n}, (_, i) => i === 1 || i === n-2 ? 4 : 0));
			const r = adapt(frame(fields,[ts.col,a.col,b.col],type));
			assert.deepEqual(r.data[1], [[0,0,(n-3)*250],expectedY,[3,4,4]]);
			assert.equal(r.grid.x.bins,n);
			assert.ok(ts.reads() <= 4, `${type}: ${ts.reads()} timestamp reads`);
			assert.deepEqual([a.reads(),b.reads()], [n,n]);
		}
	});

	it('finds signed join edges inside sorted Y runs and borrows the repeated timestamps', () => {
		const factor = 2 ** (1/16);
		const neg = Array.from({length:96}, (_, i) => -(2 ** ((96-i)/16)));
		const pos = Array.from({length:97}, (_, i) => 2 ** (i/16));
		const a = [...neg.slice(1), -0.125, ...pos.slice(1)];
		const b = [...neg.slice(0,-2), ...pos.slice(0,-1)];
		const lo = tracked([...a,...b]), hi = tracked([...a,...b].map(v => v === -0.125 ? 0.25 : v < 0 ? v/factor : v*factor));
		const ts = tracked([...Array(a.length).fill(125), ...Array(b.length).fill(250)]);
		const counts = new Uint8Array(ts.col.length).fill(1);
		const f = frame([{name:'xMax',config:{interval:125}}, {name:'yMin'}, {name:'yMax'}, {name:'count'}], [ts.col,lo.col,hi.col,counts]);
		const r = adapt(f);
		const {factor: inferred, ...axis} = r.grid.y;
		near(inferred, factor);
		assert.deepEqual(axis, {start:-64,bins:194,align:1,nearZero:[-1,1],zeroBucket:[-0.125,0.25]});
		assert.strictEqual(r.data[1][1],lo.col);
		assert.strictEqual(r.data[1][2],counts);
		assert.strictEqual(r.data[1][0],ts.col);
		assert.ok(ts.reads() < 128 && lo.reads() < 128 && hi.reads() < 64, `X/lower/upper: ${[ts.reads(),lo.reads(),hi.reads()]}`);
	});

	it('skips the extrema scan when the first paired lower edge is open', () => {
		const hi = Array.from({length:256}, (_, i) => i), lo = [null, ...hi.slice(0,-1)];
		const counts = new Uint8Array(lo.length); counts[1] = 2;
		const f = cells(lo,hi,counts), lower = tracked(lo);
		f.data.values[1] = lower.col;
		const r = adapt(f);
		assert.deepEqual(r.grid.y.labels, ['-Inf',...hi.map(String)]);
		assert.deepEqual(r.data[1], [[250],[2],[2]]);
		assert.ok(lower.reads() <= lo.length+2, 'only the first edge, rank discovery, and one retained anchor need reads');
	});

	it('finds open bounds on empty cells and ranks only the retained anchors after edge discovery', () => {
		const n = 256, regular = Array.from({length:n}, (_, i) => 2*i);
		const xs = [...Array(n).fill(0), ...Array(n+1).fill(1), ...Array(n).fill(2)];
		for (const lowerOpen of [true,false]) {
			const middle = lowerOpen ? [null,...regular] : [...regular,2*n];
			const lo = [...regular,...middle,...regular], counts = new Uint8Array(lo.length);
			counts[lo.length-n+3] = 5; // Only [6,8] at the last X is occupied.
			const lower = tracked(lo), upper = tracked(lo.map(v => v === null ? 0 : v === 2*n ? null : v+2));
			const f = frame([{name:'x',type:'number',config:{interval:1}}, {name:'yMin',config:{interval:2}}, {name:'yMax'}, {name:'count'}],
				[xs,lower.col,upper.col,counts]);
			const r = adapt(f);
			const labels = [...regular,2*n].map(String);
			assert.deepEqual(r.grid.y.labels, lowerOpen ? ['-Inf',...labels] : [...labels,'+Inf']);
			assert.deepEqual(r.data[1], [[2],[lowerOpen ? 5 : 4],[5]]);
			assert.ok(lower.reads() < lo.length+16 && upper.reads() <= lo.length+1, `lower/upper: ${[lower.reads(),upper.reads()]}`);
			assert.deepEqual(adapt(f, true).data[1], [[2],[8],[5]]);
		}
	});

	it('keeps empty end bins and finds the same join on repeated X and strictly increasing Y', () => {
		const pos = Array.from({length:12}, (_, i) => 2 ** i);
		const upper = v => v === -0.25 ? 0.25 : v === 0 ? 1 : v < 0 ? v/2 : 2*v;
		for (const leadingZero of [true,false]) {
			const lo = leadingZero ? [0,...pos.slice(2)] : [-8,-4,-0.25,...pos];
			const xs = lo.flatMap(v => Array(lo.length).fill(v)), ys = lo.flatMap(() => lo);
			const counts = xs.map((x, i) => x === 4 && ys[i] === 4 ? 1 : 0);
			const fields = ['xMin','xMax','yMin','yMax','count'].map(name => ({name,type:'number'}));
			const r = adapt(frame(fields, [xs,xs.map(upper),ys,ys.map(upper),counts]));
			const axis = {start:lo[0], bins:leadingZero ? 13 : 15, align:1, factor:2, nearZero:[leadingZero ? null : -2, 1]};
			if (!leadingZero) axis.zeroBucket = [-0.25,0.25];
			assert.deepEqual(r.grid, {x:{...axis, time:false}, y:axis});
			assert.deepEqual(r.data[1], [[4],[4],[1]]);
		}
	});

	it('ranks irregular X runs in source order for sparse and fully occupied cells', () => {
		const n = 1024, xs = [...Array(n).fill(0), ...Array(n).fill(2), ...Array(n).fill(5)];
		const lo = tracked(xs), hi = tracked(xs.map(v => v === 0 ? 2 : v === 2 ? 5 : 9));
		const counts = new Uint8Array(xs.length); counts[0] = 1; counts[2*n] = 2;
		const f = frame([{name:'xMin'}, {name:'xMax'}, {name:'yMin',config:{interval:1}}, {name:'count'}],
			[lo.col,hi.col,xs.map((_, i) => i%n),counts]);
		const r = withoutSort(() => adapt(f));
		assertXTime(r, false);
		assert.deepEqual(r.grid.x.labels, ['(0, 2]','(2, 5]','(5, 9]']);
		assert.deepEqual(r.data[1], [[0,2],[0,0],[1,2]]);
		assert.ok(lo.reads() < 256 && hi.reads() < 40, `lower/upper: ${[lo.reads(),hi.reads()]}`);

		counts.fill(1);
		const [ranks, ys, weights] = adapt(f).data[1];
		assert.deepEqual(ranks, xs.map((_, i) => Math.floor(i/n)));
		assert.strictEqual(ys, f.data.values[2]);
		assert.strictEqual(weights, counts);
	});

	it('samples and ranks unpaired X runs and a single ascending Y run without sorting', () => {
		const levels = Array.from({length: 96}, (_, i) => i < 48 ? i : i + 0.5);
		const xs = levels.flatMap(v => [v, v]), ys = xs.map((_, i) => i % 2);
		const x = {name: 'x', type: 'number'}, y = {name: 'y'}, count = {name: 'count'};
		const a = withoutSort(() => adapt(frame([x, {...y, config: {interval: 1}}, count], [xs, ys, xs.map(() => 1)])));
		const b = withoutSort(() => adapt(frame([{...x, config: {interval: 1}}, y, count], [levels.map(() => 0), levels, levels.map(() => 1)])));
		assert.deepEqual(a.grid.x.labels, levels.map(String));
		assert.deepEqual(b.grid.y.labels, levels.map(String));
	});

	it('probes adjacent Y rows when most cells skip every other arithmetic bin', () => {
		const n = 1024, ys = tracked(Array.from({length:n}, (_, i) => i === 2 ? 3 : 2*i));
		const f = frame([{name:'x',type:'number',config:{interval:1}}, {name:'yMin'}, {name:'count'}],
			[new Uint8Array(n),ys.col,new Uint8Array(n).fill(1)]);
		assert.deepEqual(adapt(f).grid.y, {start:0,bins:2*n-1,align:1,step:1});
		assert.ok(ys.reads() < 48, `${ys.reads()} Y reads`);
	});

});

describe('bounded spacing inference', () => {
	it('marks X as non-time when irregular timestamps fall back to category ranks', () => {
		const ts = [1000, 2500, 2500, 5000], counts = [1, 1, 1, 1];
		const cellSource = frame([{name: 'xMax', type: 'time'}, {name: 'y', config: {interval: 1}}, {name: 'count'}], [ts, [0, 0, 1, 0], counts]);
		const time = {name: 'Time', type: 'time'};
		const rowSource = frame([time, {labels:{le:'1'}}], [ts, counts], 'heatmap-rows');
		const wideSource = frame([time, {name:'A'}], [ts, counts], 'timeseries-wide');
		for (const r of [heatmapCells(cellSource), heatmapRows(rowSource), heatmapTimeSeries(wideSource)]) {
			assertXTime(r, false);
			assert.equal(r.grid.x.ordinal, true);
			assert.deepEqual(r.grid.x.labels, ['1000', '2500', '5000']);
			assert.deepEqual(r.data[1][0], [0, 1, 1, 2]);
		}
	});

	it('infers time spacing from distinct timestamps across gaps', () => {
		for (const kind of ['cells','rows']) {
			const ts = kind === 'cells' ? [125,125,3125,4125,4125,6125] : [125,3125,4125,6125];
			const f = kind === 'cells' ? cells([1,3,1,1,3,1], [3,5,3,3,5,3]) : rows('le',['3'],[ts.map(() => 1)]);
			f.data.values[0] = ts;
			delete f.schema.fields[0].config;
			const r = adapt(f);
			assert.equal(r.grid.x.start, 125);
			assert.equal(r.grid.x.step, 1000);
			assert.deepEqual(r.data[1][0], ts);
		}
		for (const name of ['parity','parity-zero']) {
			const [f] = fixture(name), t = tracked(f.data.values[0]); f.data.values[0] = t.col;
			const r = adapt(f);
			assert.equal(r.grid.x.step,30000);
			assert.ok(t.reads() < 2 * t.col.length, `${name}: ${t.reads()} reads`);
		}
	});

	it('finds adjacent distinct anchors between long repeated runs on either axis with bounded probes', () => {
		for (const length of [512,8192]) {
			const runs = [...Array(length).fill(0), 30, 31, ...Array(length).fill(60)];
			const sequence = runs.map((_, i) => i), counts = runs.map(() => 1);
			for (const key of ['x','y']) {
				const t = tracked(runs);
				const fields = ['x','y'].map(axis => ({name: axis + 'Min', type: 'number', config: axis === key ? {} : {interval: 1}}));
				const r = adapt(frame([...fields, {name:'count'}], key === 'x' ? [t.col,sequence,counts] : [sequence,t.col,counts]));
				const grid = r.grid[key];
				assert.equal(grid.step, 1);
				assert.equal(grid.bins, 61);
				assert.equal(compile(grid).index(31), 31);
				assert.ok(t.reads() <= (key === 'x' ? 256 : runs.length + 100), `${key}: ${t.reads()} reads`);
			}
		}
	});

	it('reads only bounded paired widths on each axis; the full Y extent costs one source-anchor scan', () => {
		for (const n of [1024,8192]) {
			const seq = fn => tracked(Array.from({length:n}, (_,i) => fn(i)));
			const all = [seq(i => 2*i), seq(i => 2*i+2), seq(i => i%32), seq(i => i%32+1), seq(() => 1)];
			const f = frame(['xMin','xMax','yMin','yMax','count'].map(name => ({name,type:'number'})), all.map(c => c.col));
			const r = adapt(f);
			assert.deepEqual([r.grid.x.bins,r.grid.y.bins],[n,32]);
			assert.ok(all[0].reads() < 64 && all[1].reads() < 64 && all[3].reads() < 64, 'spacing work must not grow with cell count');
			assert.ok(all[2].reads() < n+64);
			assert.equal(all[4].reads(), n, 'compaction alone reads counts');
			assert.strictEqual(r.data[1][2], all[4].col);
		}
	});

	it('reads only the time endpoints and borrows X when paired intervals are declared', () => {
		const xs = tracked(Array.from({length:1024}, (_,i) => i*125));
		const xMax = tracked(Array.from({length:1024}, (_,i) => (i+1)*125)), yMax = tracked(Array(1024).fill(3));
		const f = frame(['xMin','xMax','yMin','yMax','count'].map(name => ({name,config:{interval:name[0] === 'x' ? 125 : 2}})),
			[xs.col,xMax.col,Array(1024).fill(1),yMax.col,Array(1024).fill(1)]);
		const r = adapt(f);
		assert.equal(r.grid.x.step,125); assert.equal(r.grid.y.step,2);
		assert.strictEqual(r.data[1][0], xs.col);
		assert.deepEqual([xMax.reads(),yMax.reads()], [1,1], 'only the outer endpoints are needed to detect open ends');
		assert.ok(xs.reads() <= 2, `${xs.reads()} timestamp reads`);
	});

	it('samples sparse cell pairs across the domain rather than committing to their first plausible widths', () => {
		const n = 100, lo = Array.from({length:n}, (_,i) => 2*i), hi = lo.map(v => v+2);
		hi[n-1]++;
		const f = cells(lo,hi);
		assert.ok(adapt(f).grid.y.ordinal, 'incompatible final width must force ordinal rows');
		assert.ok(adapt(f, true).grid.y.ordinal);
	});
});
