import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {it} from 'node:test';
import {runInNewContext} from 'node:vm';
import {Window} from 'happy-dom';
import {withSeededRandom} from '../../scripts/withSeededRandom.mjs';

const clock = {now: () => 1700000000123};

function script(file) {
	const html = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
	return Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), m => m[1]).join('\n');
}

// Capture the initial window and three updates at each vendor's public API.
async function frames(file, vendor) {
	const code = script(file);
	const result = [];
	let next;
	await withSeededRandom(() => {
		runInNewContext(code, {
			...vendor(columns => result.push(structuredClone(columns))), Math, Date: clock,
			document: {body: {}, getElementById: () => ({getContext: () => ({})})},
			requestAnimationFrame: callback => { next = callback; },
		});
		next(); next();
	});
	assert.equal(result.length, 4);
	return result;
}

function reference() {
	return frames('demos/sine-stream.html', capture => ({uPlot: class {
		constructor(options, data) {
			assert.deepEqual([...options.scales.y.range], [-6, 6]);
			assert.deepEqual(structuredClone(options.axes), [{space: 300}]);
			this.setData(data);
		}
		setData([xs, ...ys]) { capture([xs.map(t => t * 1000), ...ys]); }
	}}));
}

it('uses native time ticks and fixed Y bounds on the same rolling windows in Chart.js and ECharts', async () => {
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
			assert.deepEqual(structuredClone(this.options.scales), {
				x: {type: 'time', ticks: {autoSkipPadding: 300}, stacked: false},
				y: {type: 'linear', min: -6, max: 6, stacked: false},
			});
			for (const dataset of datasets) {
				assert.equal(dataset.spanGaps, undefined);
				assert.deepEqual(dataset.data.map(p => p.x), xs);
			}
			capture([xs, ...datasets.map(d => d.data.map(p => p.y))]);
		}
	}}));
	const echarts = await frames('bench/ECharts5-sine-stream.html', capture => ({echarts: {
		init() {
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
	document.body.innerHTML = '<canvas id="chart"></canvas><div class="legend"></div>';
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
		assert.equal(hint, Math.floor((right - left) / 300));
		return ticks(hint);
	};
	const ctx = Object.assign(d3.path(), {
		scale() {}, beginPath() {}, stroke() {}, fill() {}, save() {}, restore() {}, clip() {},
		clearRect() { labels.length = 0; }, fillText(label) { labels.push(label); },
	});
	document.querySelector('canvas').getContext = () => ctx;
	await withSeededRandom(() => {
		let next;
		const code = script('bench/D3-sine-stream.html');
		const {yScale, area, draw, columns} = runInNewContext(code + '\n({yScale, area, draw, columns: () => data})', {
			d3: {...d3, scaleTime: () => xScale, scaleLinear: () => linear}, Math, Date: clock, devicePixelRatio: 1.5,
			requestAnimationFrame: fn => { next = fn; },
		});
		// D3 first draws after advancing the window once.
		for (let i = 1; i < expected.length; i++) {
			if (i > 1) next();
			const frame = expected[i];
			const [xs, ...ys] = columns();
			assert.deepEqual(structuredClone([xs.map(x => x * 1000), ...ys]), frame);
			assert.deepEqual(Array.from(xScale.domain(), Number), [frame[0][0], frame[0].at(-1)]);
			assert.deepEqual([...yScale.domain()], [-6, 6]);
			assert.equal(area.y0()(), yScale(0));
			const [left, right] = xScale.range();
			const hint = Math.floor((right - left) / 300);
			assert.equal(yCalls, i);
			assert.deepEqual(labels, [...ticks(hint).map(xScale.tickFormat(hint)), ...yTicks().map(yScale.tickFormat())]);
		}

		// The unmodified walks can also give [-6, 6] with automatic nice bounds.
		columns()[1][0] = -17;
		columns().at(-1)[0] = 140;
		draw();
		assert.deepEqual([...yScale.domain()], [-6, 6]);
		assert.equal(area.y0()(), yScale(0));
	});
});
