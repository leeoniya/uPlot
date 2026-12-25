import assert from 'node:assert/strict';
import {it} from 'node:test';
import * as flot from '../../bench/flot.mjs';
import * as dashboard from '../../bench/dashboard/flot.mjs';

for (const [name, adapter, axes] of [['single', flot, [1, 1, 2]], ['dashboard', dashboard, [1, 1, 1, 1, 1]]]) {
	it(`Flot ${name}: replace XY data without processed buffers and autoscale the axes`, async () => {
		const old = axes.map((n, i) => ({label: `Line ${i}`, color: i, yaxis: {n}, datapoints: {points: [1, 2]}}));
		const input = old.map((_, i) => [[60000, i], [120000, i + 1]]);
		const gridCalls = [];
		const plot = {
			hooks: {drawOverlay: []}, getData: () => old,
			setData(next) {
				assert.equal(next.length, axes.length);
				next.forEach((series, i) => {
					assert.deepEqual(series, {label: old[i].label, color: old[i].color, yaxis: axes[i], data: input[i]});
					assert.equal(series.data, input[i]);
				});
			},
			setupGrid(autoScale) { gridCalls.push(autoScale); },
			draw() {}, triggerRedrawOverlay() { this.hooks.drawOverlay.forEach(fn => fn(this)); },
		};
		assert.equal(await adapter.updateChart(plot, input), plot);
		assert.deepEqual(gridCalls, [true]);
	});
}
