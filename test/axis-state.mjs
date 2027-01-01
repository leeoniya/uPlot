import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

describe('axis options and normalized readback', () => {
	it('normalizes visible axes and nested strokes, but not hidden axes or options', async () => {
		const early = [];
		const dynamicStroke = () => '#aaa';
		const opts = {
			width: 400, height: 300, pxRatio: 2,
			legend: { show: false }, cursor: { show: false },
			series: [{}, {}], scales: { x: { time: false } },
			axes: [
				{ font: '12px serif', label: 'X', labelFont: 'bold 1em serif',
					size: 40, space: 50, incrs: [1], splits: [0, 1], values: ['zero', 'one'],
					grid: { stroke: '#ccc' }, ticks: { stroke: dynamicStroke }, border: { stroke: '#222' } },
				{ show: false, font: '13px serif', size: 37, grid: { stroke: '#999' } },
				{ scale: 'y', side: 1, size: 50, font: '11px serif', labelFont: 'bold 14px serif',
					emph: { show: true, font: '15px serif' }, grid: { stroke: dynamicStroke } },
			],
			hooks: { addSeries: [(self) => early.push([self.axes[0].font, self.axes[0].grid.stroke])] },
		};
		const plot = new uPlot(opts, [[0, 1], [1, 2]], document.body);
		try {
			await Promise.resolve();
			assert.deepEqual(early, [['12px serif', '#ccc'], ['12px serif', '#ccc']]);
			const [x, hidden, y] = plot.axes;
			assert.deepEqual(x.font, ['24px serif', 24, 12]);
			assert.deepEqual(x.labelFont, ['bold 1em serif']);
			assert.deepEqual(y.labelFont, ['bold 28px serif', 28, 14]);
			assert.deepEqual(y.emph.font, ['30px serif', 30, 15]);
			for (const key of ['size', 'space', 'rotate', 'incrs', 'splits', 'values', 'stroke', 'filter'])
				assert.equal(typeof x[key], 'function', key);
			assert.equal(x.size(plot, [], 0), 40);
			assert.equal(x.space(plot, 0, 0, 1, 400), 50);
			assert.deepEqual(x.values(plot, [0, 1], 0, 50, 1), ['zero', 'one']);
			assert.equal(x.grid.stroke(plot, 0), '#ccc');
			assert.equal(x.ticks.stroke, dynamicStroke);
			assert.equal(x.border.stroke(plot, 0), '#222');
			assert.equal(y.grid.stroke, dynamicStroke);
			assert.equal(x.label, 'X');
			assert.equal(hidden.font, '13px serif');
			assert.equal(hidden.size, 37);
			assert.equal(hidden.grid.stroke, '#999');
			assert.equal(opts.axes[0].font, '12px serif');
			assert.equal(opts.axes[0].grid.stroke, '#ccc');
			plot.setPxRatio(1.5);
			await Promise.resolve();
			assert.deepEqual(x.font, ['18px serif', 18, 12]);
			assert.equal(hidden.font, '13px serif');

			// Hiding and showing a normalized axis do not restore input-shaped values.
			for (const show of [false, undefined, true]) {
				x.show = show;
				plot.redraw(false, true);
				await Promise.resolve();
				assert.equal(x._show, show);
				assert.deepEqual(x.font, ['18px serif', 18, 12]);
				assert.equal(x.grid.stroke(plot, 0), '#ccc');
			}
		} finally {
			plot.destroy();
		}
	});

	it('normalizes explicitly undefined option values to callbacks returning undefined', async () => {
		const plot = new uPlot({
			width: 400, height: 300,
			legend: { show: false }, cursor: { show: false },
			series: [{}, {}], scales: { x: { time: false } },
			axes: [{
				space: undefined, rotate: undefined, stroke: undefined,
				grid: { show: false, stroke: undefined },
				ticks: { show: false, stroke: undefined },
				border: { show: false, stroke: undefined },
			}],
		}, [[0, 1], [1, 2]], document.body);
		try {
			await Promise.resolve();
			const axis = plot.axes[0];
			assert.equal(axis.show, true);
			assert.equal(axis.space(plot, 0, 0, 1, 400), undefined);
			assert.equal(axis.rotate(plot, [], 0, 50), undefined);
			assert.equal(axis.stroke(plot, 0), undefined);
			assert.equal(axis.grid.stroke(plot, 0), undefined);
			assert.equal(axis.ticks.stroke(plot, 0), undefined);
			assert.equal(axis.border.stroke(plot, 0), undefined);
		} finally {
			plot.destroy();
		}
	});
});
