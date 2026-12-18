import {it} from 'node:test';
import assert from 'node:assert/strict';
import {benchmarkMetadata, benchmarkVariants, dashboardVariants, optInRenderers, benchmarkLibraryName, assertBenchmarkAvailable} from '../../bench/demo-dependencies.mjs';
import {prepData as nivo} from '../../bench/nivo.mjs';
import {prepData as timechart} from '../../bench/timechart.mjs';
import * as plot from '../../bench/observable-plot.mjs';
import * as echartsGL from '../../bench/echarts-gl.mjs';
import * as c3 from '../../bench/c3.mjs';
import {prepData as vertexa} from '../../bench/vertexa.mjs';
import {sharedLabels} from '../../bench/server-events.mjs';

const packed = Object.freeze([7, 'epoch', 'idl', 'recv', 'send', 'writ', 'used', 'free',
	10000, 83, 2, 87.95, 1, 25, 75, 10003, 99, 0, 0, 1, 50, 50]);

it('scales only TCP on the single-axis adapters, without changing time spacing or the source fixture', () => {
	for (const series of [nivo(packed), timechart(packed).series]) {
		assert.deepEqual(series.map(s => s.data.map(p => p.y)), [[17, 1], [25, 50], [87.95 * 0.48, 0]]);
		for (const s of series) assert.equal(+s.data[1].x - +s.data[0].x, 180000);
	}
	assert.equal(c3.prepData(packed)[3][1], 87.95);
	assert.deepEqual(vertexa(packed).map(t => t.yaxis), ['y', 'y', 'y2']);
	assert.equal(vertexa(packed)[2].y[0], 87.95);
	assert.deepEqual(Object.keys(benchmarkMetadata).filter(id => benchmarkMetadata[id].yAxis === 'shared').sort(),
		['nivo', 'nivo-canvas', 'observable-plot', 'timechart']);
});

it('uses the sorted C3 input directly and lets the time scale choose ticks', t => {
	const previous = globalThis.c3;
	t.after(() => { if (previous) globalThis.c3 = previous; else delete globalThis.c3; });
	globalThis.c3 = {generate: options => options};
	const columns = c3.prepData(packed);
	const options = c3.makeChart(columns, {});
	assert.equal(options.data.columns, columns);
	assert.equal(options.data.xSort, false);
	assert.deepEqual(options.axis.x.tick, {fit: false, format: '%b %d'});
	assert.equal(options.transition.duration, 0);
	assert.equal(options.point.show, false);
	assert.equal(options.interaction.enabled, false);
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

it('includes only ECharts GL by default among the four single-chart renderer comparisons', () => {
	for (const [id, context] of Object.entries({'echarts-gl': 'webgl', 'deckgl-webgpu': 'webgpu', 'victory-canvas': '2d', 'visx-canvas': '2d'})) {
		assert.equal(Object.hasOwn(optInRenderers, id), id !== 'echarts-gl');
				assert.equal(benchmarkLibraryName(id), id === 'echarts-gl' ? 'echarts' : optInRenderers[id]);
		assert.equal(benchmarkMetadata[id].context, context);
		assert.equal(benchmarkMetadata[id].sampling, 'none');
		assert.equal(benchmarkVariants.includes(id), id === 'echarts-gl');
				assert.ok(!dashboardVariants.includes(id));
		assert.doesNotThrow(() => assertBenchmarkAvailable(id));
		assert.throws(() => assertBenchmarkAvailable(id, undefined, true), /No dashboard benchmark/);
	}
});

it('calculates separate ECharts GL ranges from each replacement without scaling MB or sampling the polylines', () => {
	let spec;
	const calls = [];
	const chart = {native: {clear() { calls.push('clear'); }, setOption(option) { calls.push('set'); spec = option; },
		resize(size) { calls.push(size); }}};
	const initial = echartsGL.prepData([...packed, 10004, 96, 0, 3, 0, 25, 75]);
	// Same point count, shifted time range, larger percent maximum and smaller MB maximum.
	const next = [[4, 97, 2], [7, 61, 5], [1, 14, 0]].map(ys => ys.map((y, i) => [600060000 + i * 120000, y]));
	for (const [paths, domain, maxima] of [
		[initial, [600000000, 600240000], [50, 87.95]],
		[next, [600060000, 600300000], [97, 14]],
	]) {
		let yReads = 0;
		for (const path of paths) {
			for (const point of path) {
				const y = point[1];
				Object.defineProperty(point, 1, {get() { yReads++; return y; }});
			}
		}
		function checkOptions() {
			assert.deepEqual([spec.xAxis.min, spec.xAxis.max], domain);
			assert.deepEqual(spec.yAxis.map(a => [a.min, a.max]), maxima.map(max => [0, max]));
			assert.deepEqual(spec.yAxis.map(a => a.splitLine.show), [true, false]);
			assert.deepEqual(spec.series.map(s => s.yAxisIndex), [0, 0, 1]);
			for (const [i, s] of spec.series.entries()) {
				assert.equal(s.type, 'linesGL');
				assert.equal(s.polyline, true);
				assert.equal(s.data[0].coords, paths[i]);
			}
		}
		echartsGL.updateChart(chart, paths);
		assert.deepEqual(calls.splice(0), ['clear', 'set']);
		checkOptions();
		const readsAfterUpdate = yReads;
		for (const size of [{width: 1200, height: 400}, {width: 1920, height: 600}]) {
			echartsGL.resizeChart(chart, size);
			assert.deepEqual(calls.splice(0), ['clear', size, 'set']);
			checkOptions();
			assert.equal(yReads, readsAfterUpdate, 'resize must reuse the most recent bounds without reading y values');
		}
	}
	assert.equal(benchmarkMetadata['echarts-gl'].axisRanges, 'adapter-calculated');
});

it('rejects single-chart-only adapters for explicit dashboard runs', () => {
	const additions = benchmarkVariants.filter(id => !dashboardVariants.includes(id));
	assert.equal(additions.length, 14);
	for (const id of additions) {
		assert.doesNotThrow(() => assertBenchmarkAvailable(id));
		assert.throws(() => assertBenchmarkAvailable(id, undefined, true), /No dashboard benchmark/);
	}
});
