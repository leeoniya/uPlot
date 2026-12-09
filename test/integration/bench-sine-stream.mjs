import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'node:test';
import {runInNewContext} from 'node:vm';
import {withSeededRandom} from '../../scripts/withSeededRandom.mjs';

// Capture the initial window and three updates at each vendor's public API.
async function frames(file, vendor) {
	const html = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
	const code = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), m => m[1]).join('\n');
	const result = [];
	let next;
	await withSeededRandom(() => {
		runInNewContext(code, {
			...vendor(columns => result.push(structuredClone(columns))), Math, Date: {now: () => 1700000000123},
			document: {body: {}, getElementById: () => ({getContext: () => ({})})},
			requestAnimationFrame: callback => { next = callback; },
		});
		next(); next();
	});
	assert.equal(result.length, 4);
	return result;
}

it('submits the same rolling windows in milliseconds to Chart.js and ECharts', async () => {
	const expected = await frames('demos/sine-stream.html', capture => ({uPlot: class {
		constructor(options, data) { this.setData(data); }
		setData([xs, ...ys]) { capture([xs.map(t => t * 1000), ...ys]); }
	}}));
	const chartjs = await frames('bench/Chart.js4-sine-stream.html', capture => ({Chart: class {
		constructor(ctx, config) { Object.assign(this, config); this.update(); }
		update() {
			const datasets = this.data.datasets;
			const xs = datasets[0].data.map(p => p.x);
			assert.deepEqual([this.options.scales.x.min, this.options.scales.x.max], [xs[0], xs.at(-1)]);
			for (const dataset of datasets) assert.deepEqual(dataset.data.map(p => p.x), xs);
			capture([xs, ...datasets.map(d => d.data.map(p => p.y))]);
		}
	}}));
	const echarts = await frames('bench/ECharts5-sine-stream.html', capture => ({echarts: {
		init() {
			let keys;
			return {setOption({series, dataset: {source}}) {
				if (series) keys = [series[0].encode.x, ...series.map(s => s.encode.y)];
				capture(keys.map(k => source[k]));
			}};
		},
	}}));
	assert.deepEqual(chartjs, expected);
	assert.deepEqual(echarts, expected);
});
