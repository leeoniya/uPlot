import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import '../../demos/schottky-spectrum/schottky-waterfall.js';

function chart(data) {
	return {data, updates: 0, setData(data) { this.data = data; this.updates++; }};
}

it('reuses trace data for the markers and filters each to its first peak in dB', t => {
	const host = document.createElement('schottky-waterfall');
	host.render();
	host.createSpectrumChart();
	const plot = host.spectrumChart;
	t.after(() => plot.destroy());
	const setData = t.mock.method(plot, 'setData');
	function checkPeaks(...indices) {
		indices.forEach((peak, i) => {
			assert.equal(plot.data[4 + i], plot.data[1 + i]);
			assert.deepEqual(plot.series[4 + i].points.filter(plot, 4 + i, true, null), [peak]);
		});
	}
	host.addSpectra([[-10, -50, -50]]);
	const columns = plot.data.slice();
	assert.deepEqual(columns[0], [0.5, 1.5, 2.5]);
	checkPeaks(0, 0, 0);

	host.addSpectra([[-50, -12, -12]]);
	columns.forEach((col, i) => assert.equal(plot.data[i], col));
	const medium = -60 - (-10 - 40 / 12), slow = -60 - (-10 - 40 / 30);
	assert.deepEqual(plot.data.slice(1, 4), [[-10, -48, -48], [medium, -48, -48], [slow, -48, -48]]);
	checkPeaks(1, 1, 0);

	host.addSpectra([[-50, -50, -5], [-50, -50, -50]]);
	assert.equal(setData.mock.callCount(), 3, 'one spectrum update per batch');
	checkPeaks(0, 2, 2);
	host.addSpectra([[-22]]);
	columns.forEach((col, i) => assert.notEqual(plot.data[i], col));
	assert.deepEqual(plot.data, [[0.5], [-38], [-38], [-38], [-38], [-38], [-38]]);
	checkPeaks(0, 0, 0);
});

it('shares the hold gradient until the amplitude range or canvas endpoints change', t => {
	const host = document.createElement('schottky-waterfall');
	host.render();
	host.createSpectrumChart();
	const chart = host.spectrumChart;
	t.after(() => chart.destroy());
	const [medium, slow] = chart.series.slice(2, 4);
	let width = 150;
	const y = {min: -60, max: 0};
	const u = {ctx: chart.ctx, scales: {y}, valToPos: v => width * (v - y.min) / (y.max - y.min)};
	const seed = medium.stroke(u);
	assert.equal(slow.stroke(u), seed);
	y.min = -40; // Endpoints stay the same, but the interior stops move.
	const zoomed = slow.stroke(u);
	assert.notEqual(zoomed, seed);
	width *= 1.5;
	const resized = medium.stroke(u);
	assert.notEqual(resized, zoomed);
	assert.equal(slow.stroke(u), resized);
});

it('redraws only when the installed full window and both bin dimensions are unchanged', () => {
	const host = document.createElement('schottky-waterfall');
	host.maxHistory = 3;
	const plot = host.waterfallChart = chart([null, [[], [], []]]);
	const redraws = [];
	plot.redraw = rebuild => redraws.push(rebuild);
	host.addSpectra([[0, 1]]);
	host.addSpectra([[2, 3]]);
	host.addSpectra([[4, 5]]);
	const installed = plot.data;
	host.addSpectra([[6, 7]]);
	assert.equal(plot.data, installed);
	assert.equal(plot.updates, 3);
	assert.deepEqual(installed[1][2], [[2, 3], [4, 5], [6, 7]]);
	assert.equal(host.firstColumn, 1);

	host.addSpectra([[8]]); // Newest column changes the Y range before image height changes.
	assert.equal(plot.updates, 4);
	host.addSpectra([[9], [10]]); // Oldest column now changes the image height.
	assert.equal(plot.updates, 5);
	assert.deepEqual(plot.data[1][1], [0, 1]);
	host.clear();
	host.addSpectra([[9], [10], [11]]);
	assert.equal(plot.updates, 7);
	assert.deepEqual(redraws, [false]);
});
