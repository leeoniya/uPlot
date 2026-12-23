import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function plot(t, options, ready = []) {
	const draws = [];
	const u = new uPlot({
		width: 600, height: 400, pxRatio: 1,
		cursor: { show: false }, legend: { show: false },
		series: [{}, { stroke: 'blue' }],
		scales: { x: { time: false } },
		...options,
		hooks: {
			draw: [u => draws.push(u.status)],
			ready,
		},
	}, [[0, 50, 100], [0, 50, 100]], document.body);
	t.after(() => u.destroy());
	return { u, draws, canvas: u.root.querySelector('canvas') };
}

describe('ready commit timing', () => {
	it('reports the initial selection and completed path cleanup once, after the first draw', async t => {
		const select = { left: 30, top: 20, width: 100, height: 50 };
		let ready = 0;
		const { u, draws } = plot(t, { select, pxRatio: 2, cache: { paths: false } }, [u => {
			ready++;
			assert.deepEqual(draws, [0]);
			assert.equal(u.status, 1);
			assert.equal(u.series[1]._paths, null);
			const style = u.root.querySelector('.u-select').style;
			for (const [key, value] of Object.entries(select)) {
				assert.equal(u.select[key], value);
				assert.equal(style[key], `${value}px`);
			}
		}]);
		await Promise.resolve();
		assert.equal(ready, 1);
		u.redraw();
		await Promise.resolve();
		assert.deepEqual(draws, [0, 1]);
		assert.equal(ready, 1);
	});

	it('keeps explicit live values while the first layout waits for a size', async t => {
		const { u, draws } = plot(t, {
			width: 0, height: 0,
			cursor: { show: true }, legend: { show: true },
		});
		u.setLegend({ idx: 1 });
		await Promise.resolve();
		const value = u.root.querySelector('.u-legend tbody tr:last-child .u-value');
		assert.equal(value.textContent, '50');
		assert.deepEqual(draws, []);

		u.setSize({ width: 600, height: 400 });
		await Promise.resolve();
		assert.deepEqual(draws, [0]);
		assert.equal(u.status, 1);
		assert.equal(u.cursor.idx, null);
		assert.equal(u.legend.idx, 1);
		assert.equal(value.textContent, '50');
	});

	it('refreshes the bitmap from the window DPR and stops listening on destroy', async t => {
		const ratio = window.devicePixelRatio;
		const { u, draws, canvas } = plot(t, { pxRatio: ratio + 1 });
		await Promise.resolve();
		const change = () => window.dispatchEvent(new CustomEvent('dppxchange'));
		change();
		await Promise.resolve();
		assert.equal(u.pxRatio, ratio);
		assert.deepEqual([canvas.width, canvas.height], [Math.round(u.width * ratio), Math.round(u.height * ratio)]);
		change();
		await Promise.resolve();
		assert.deepEqual(draws, [0, 1]);
		u.setPxRatio(ratio + 1);
		u.destroy();
		change();
		assert.equal(u.pxRatio, ratio + 1);
	});

	it('does not let an obsolete batch callback consume a later resize', async t => {
		const { u, canvas, draws } = plot(t);
		await Promise.resolve();
		u.setPxRatio(2);
		u.batch(() => u.setPxRatio(3));
		const marker = Promise.resolve().then(() => canvas.width);
		u.setPxRatio(4);
		assert.equal(await marker, 1800);
		assert.equal(canvas.width, 2400);
		assert.deepEqual(draws, [0, 1, 1]);
	});
});
