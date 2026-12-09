import assert from 'node:assert/strict';
import {it} from 'node:test';
import * as highcharts from '../../bench/highcharts.mjs';
import * as dashboard from '../../bench/dashboard/highcharts.mjs';

for (const [name, adapter, count] of [['single', highcharts, 3], ['dashboard', dashboard, 5]]) {
	it(`Highcharts ${name}: init readiness ignores later Boost redraws`, async t => {
		const chart = {series: Array.from({length: count}, () => ({boosted: true}))};
		let options;
		const previous = Object.getOwnPropertyDescriptor(globalThis, 'Highcharts');
		t.after(() => {
			if (previous) Object.defineProperty(globalThis, 'Highcharts', previous);
			else delete globalThis.Highcharts;
		});
		globalThis.Highcharts = {chart(host, config) { options = config; return chart; }};
		const input = chart.series.map(() => ({columns: {x: [0, 1], y: [1, 2]}}));
		const wait = {textContent: 'Initializing'};
		const ready = adapter.makeChart(input, {}, wait);
		const rendered = options.plotOptions.series.events.renderedCanvas;
		chart.series.slice(1).forEach(s => rendered.call(s));
		options.chart.events.load.call(chart);
		assert.equal(wait.textContent, 'Initializing');
		rendered.call(chart.series[0]);
		assert.equal(await ready, chart);
		assert.equal(wait.textContent, 'Done!');

		wait.textContent = 'Updating';
		rendered.call(chart.series[0]);
		assert.equal(wait.textContent, 'Updating');
	});
}
