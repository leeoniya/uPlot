import {it} from 'node:test';
import assert from 'node:assert/strict';
import {benchmarkMetadata, benchmarkVariants, dashboardVariants, assertBenchmarkAvailable} from '../../bench/demo-dependencies.mjs';
import {prepData as nivo} from '../../bench/nivo.mjs';
import {prepData as timechart} from '../../bench/timechart.mjs';
import * as plot from '../../bench/observable-plot.mjs';
import {prepData as c3} from '../../bench/c3.mjs';
import {prepData as vertexa} from '../../bench/vertexa.mjs';
import {sharedLabels} from '../../bench/server-events.mjs';

const packed = Object.freeze([7, 'epoch', 'idl', 'recv', 'send', 'writ', 'used', 'free',
	10000, 83, 2, 87.95, 1, 25, 75, 10003, 99, 0, 0, 1, 50, 50]);

it('scales only TCP on the single-axis adapters, without changing time spacing or the source fixture', () => {
	for (const series of [nivo(packed), timechart(packed).series]) {
		assert.deepEqual(series.map(s => s.data.map(p => p.y)), [[17, 1], [25, 50], [87.95 * 0.48, 0]]);
		for (const s of series) assert.equal(+s.data[1].x - +s.data[0].x, 180000);
	}
	assert.equal(c3(packed)[3][1], 87.95);
	assert.deepEqual(vertexa(packed).map(t => t.yaxis), ['y', 'y', 'y2']);
	assert.equal(vertexa(packed)[2].y[0], 87.95);
	assert.deepEqual(Object.keys(benchmarkMetadata).filter(id => benchmarkMetadata[id].yAxis === 'shared').sort(),
		['nivo', 'nivo-canvas', 'observable-plot', 'timechart']);
});

it('charges Observable Plot replacement to update and resize, and keeps raw MB for its tooltip', t => {
	const events = [], specs = [];
	const previous = globalThis.Plot;
	t.after(() => { if (previous) globalThis.Plot = previous; else delete globalThis.Plot; });
	globalThis.Plot = {lineY: (data, options) => ({data, options}), plot: spec => {
		specs.push(spec); events.push('build'); return {remove() { events.push('remove'); }};
	}};
	const host = {append() {events.push('append');}}, initial = plot.prepData(packed), full = plot.prepData(packed);
	const chart = plot.makeChart(initial, host);
	plot.updateChart(chart, full, host);
	plot.resizeChart(chart, {width: 1200, height: 400}, host);
	plot.destroyChart(chart);
	assert.deepEqual(events, ['build', 'append', 'remove', 'build', 'append', 'remove', 'build', 'append', 'remove']);
	assert.equal(specs[0].marks[0].data, initial);
	assert.equal(specs[1].marks[0].data, full);
	assert.equal(specs[2].width, 1200);
	assert.deepEqual(specs[2].color.domain, sharedLabels);
	const tcp = specs[2].marks[2];
	assert.equal(tcp.options.y(full[0]), 87.95 * 0.48);
	assert.equal(tcp.options.format.value(full[0][tcp.options.channels.value]), '87.95 MB');
	assert.equal(benchmarkMetadata['observable-plot'].update, 'rebuild');
});

it('rejects single-chart-only adapters for explicit dashboard runs', () => {
	const additions = benchmarkVariants.filter(id => !dashboardVariants.includes(id));
	assert.equal(additions.length, 13);
	for (const id of additions) {
		assert.doesNotThrow(() => assertBenchmarkAvailable(id));
		assert.throws(() => assertBenchmarkAvailable(id, undefined, true), /No dashboard benchmark/);
	}
});
