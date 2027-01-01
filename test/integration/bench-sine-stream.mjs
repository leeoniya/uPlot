import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {it} from 'node:test';
import {runInNewContext} from 'node:vm';
import {Window} from 'happy-dom';
import {withSeededRandom} from '../../scripts/withSeededRandom.mjs';
import {frames, reference, streamDemo} from '../helpers/sine-stream.mjs';

function bufferCheck() {
	let previous, columns;
	return (data, inPlace) => {
		const current = Object.values(data);
		assert.equal(current.length, 7);
		if (previous) {
			assert.equal(data === previous, inPlace, 'data container');
			current.forEach((col, i) => assert.equal(col === columns[i], inPlace, `column ${i}`));
		}
		previous = data;
		columns = current;
	};
}

it('toggles sine stream buffer reuse without changing the rolling windows', async () => {
	const check = bufferCheck();
	const actual = await frames('demos/sine-stream.html', (capture, isMutable) => ({
		uPlot: class {
			constructor(options, data) { this.setData(data); }
			setData(data) {
				check(data, isMutable());
				const [xs, ...ys] = data;
				capture([xs.map(t => t * 1000), ...ys]);
			}
		},
	}), true);
	assert.deepEqual(actual, await reference());
});

it('switches Chart.js between new arrays and in-place updates to each point', async () => {
	let previous;
	const actual = await frames('bench/Chart.js4-sine-stream.html', (capture, isMutable) => ({Chart: class {
		constructor(ctx, config) { this.data = config.data; this.update(); }
		update(mode) {
			const series = this.data.datasets.map(d => d.data);
			if (previous) {
				assert.equal(mode, 'none');
				series.forEach((points, i) => {
					const {array, refs} = previous[i];
					assert.equal(points === array, isMutable());
					if (isMutable())
						points.forEach((p, j) => assert.equal(p, refs[j]));
					else {
						for (let j = 1; j < refs.length; j++) assert.equal(points[j - 1], refs[j]);
						assert.ok(!refs.includes(points.at(-1)));
					}
				});
			}
			previous = series.map(array => ({array, refs: array.slice()}));
			const xs = series[0].map(p => p.x);
			for (const points of series) assert.deepEqual(points.map(p => p.x), xs);
			capture([xs, ...series.map(points => points.map(p => p.y))]);
		}
	}}), true);
	assert.deepEqual(actual, await reference());
});

it('uses aligned time ticks and fixed Y bounds on the same rolling windows in Chart.js and ECharts', async () => {
	const expected = await reference();
	const chartjs = await frames('bench/Chart.js4-sine-stream.html', capture => ({Chart: class {
		constructor(ctx, config) { Object.assign(this, config); this.update(); }
		update() {
			const datasets = this.data.datasets;
			const xs = datasets[0].data.map(p => p.x);
			assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]));
			assert.equal(this.options.normalized, true);
			assert.equal(this.options.parsing, false);
			assert.equal(this.options.spanGaps, undefined);
			assert.equal(this.options.layout?.padding, undefined);
			const {afterBuildTicks, ...x} = this.options.scales.x;
			assert.deepEqual(structuredClone(x), {type: 'time', time: {unit: 'hour'}, stacked: false});
			assert.deepEqual(structuredClone(this.options.scales.y), {type: 'linear', min: -6, max: 6, stacked: false});
			const first = new Date(xs[0]);
			first.setMinutes(0, 0, 0);
			const ticks = [];
			for (let value = +first; value <= xs.at(-1); value += 3600000)
				if (value >= xs[0]) ticks.push({value});
			const scale = {width: 1890, ticks};
			afterBuildTicks(scale);
			assert.ok(scale.ticks.length === 4 || scale.ticks.length === 5);
			assert.deepEqual(scale.ticks, ticks.filter(t => new Date(t.value).getHours() % 12 === 0));
			for (const dataset of datasets) {
				assert.equal(dataset.spanGaps, undefined);
				assert.deepEqual(dataset.data.map(p => p.x), xs);
			}
			capture([xs, ...datasets.map(d => d.data.map(p => p.y))]);
		}
	}}));
	const echarts = await frames('bench/ECharts5-sine-stream.html', (capture, isMutable) => ({echarts: {
		init() {
			const check = bufferCheck();
			const left = 288, width = 1440;
			let keys, dates, splitNumber;
			return {
				convertToPixel(finder, x) {
					assert.equal(finder.xAxisIndex, 0);
					return left + width * (x - dates[0]) / (dates.at(-1) - dates[0]);
				},
				setOption({series, grid, xAxis, yAxis, dataset}) {
					assert.equal(grid, undefined);
					if (series) {
						assert.deepEqual({...xAxis}, {type: 'time'});
						assert.deepEqual({...yAxis}, {type: 'value', min: -6, max: 6});
						keys = [series[0].encode.x, ...series.map(s => s.encode.y)];
						dates = dataset.source[keys[0]];
					}
					else if (xAxis) {
						assert.deepEqual({...xAxis}, {splitNumber: Math.floor(width / 300)});
						splitNumber = xAxis.splitNumber;
						return;
					}
					else assert.ok(splitNumber);
					check(dataset.source, isMutable());
					capture(keys.map(k => dataset.source[k]));
				},
			};
		},
	}}));
	assert.deepEqual(chartjs, expected);
	assert.deepEqual(echarts, expected);
});

it('draws the rolling D3 window with width-based time ticks and a fixed zero baseline', async t => {
	const vendor = new URL('../../.cache/benchmarks/d3-7.9.2-dist-d3.min.js', import.meta.url);
	if (!existsSync(vendor)) return t.skip('Requires cached D3 7.9.2');
	const expected = await reference();
	const window = new Window();
	t.after(() => window.close());
	const {document} = window;
	const demo = streamDemo('bench/D3-sine-stream.html', document);
	const check = bufferCheck();
	const d3 = runInNewContext(readFileSync(vendor, 'utf8') + '\nd3', {document});
	const xScale = d3.scaleTime(), ticks = xScale.ticks;
	const linear = d3.scaleLinear(), yTicks = linear.ticks;
	let yCalls = 0;
	linear.ticks = hint => {
		assert.equal(hint, undefined);
		yCalls++;
		return yTicks();
	};
	const labels = [];
	xScale.ticks = hint => {
		const [left, right] = xScale.range();
		assert.equal(hint, Math.floor((right - left) / 300) - 1);
		return ticks(hint);
	};
	const ctx = Object.assign(d3.path(), {
		scale() {}, beginPath() {}, stroke() {}, fill() {}, save() {}, restore() {}, clip() {},
		clearRect() { labels.length = 0; }, fillText(label) { labels.push(label); },
	});
	document.querySelector('canvas').getContext = () => ctx;
	await withSeededRandom(() => {
		const {yScale, area, draw, columns} = runInNewContext(demo.code + '\n({yScale, area, draw, columns: () => data})', {
			...demo.context, d3: {...d3, scaleTime: () => xScale, scaleLinear: () => linear}, devicePixelRatio: 1.5,
		});
		demo.assertIdle();
		for (let i = 0; i < expected.length; i++) {
			const mutable = i % 2 === 1;
			if (i > 0) demo.advance(mutable);
			check(columns(), mutable);
			const frame = expected[i];
			const [xs, ...ys] = columns();
			assert.deepEqual(structuredClone([xs.map(x => x * 1000), ...ys]), frame);
			assert.deepEqual(Array.from(xScale.domain(), Number), [frame[0][0], frame[0].at(-1)]);
			assert.deepEqual([...yScale.domain()], [-6, 6]);
			assert.equal(area.y0()(), yScale(0));
			const [left, right] = xScale.range();
			const hint = Math.floor((right - left) / 300) - 1;
			const times = ticks(hint);
			assert.ok(times.length === 4 || times.length === 5);
			assert.ok(times.every(t => t.getHours() % 12 === 0));
			assert.equal(yCalls, i + 1);
			assert.deepEqual(labels, [...times.map(xScale.tickFormat(hint)), ...yTicks().map(yScale.tickFormat())]);
		}

		// The unmodified walks can also give [-6, 6] with automatic nice bounds.
		columns()[1][0] = -17;
		columns().at(-1)[0] = 140;
		draw();
		assert.deepEqual([...yScale.domain()], [-6, 6]);
		assert.equal(area.y0()(), yScale(0));
	});
});
