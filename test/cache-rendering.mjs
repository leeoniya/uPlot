import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function makePlot(kind, paths) {
	const x = [0, 1, 2, 3, 4, 5];
	const y = [1, null, 4, 2, null, 1];
	const faceted = kind == 'mode 2';
	const data = faceted ? [null, [x, y], [[0, 2, 4, 5], [2, 6, 3, 2]]] : [x, y, [2, 3, 6, 4, 3, 2]];
	const opts = {
		width: 400, height: 200, pxRatio: 1, mode: faceted ? 2 : 1,
		dom: { uplot: false }, cursor: { show: false }, legend: { show: false },
		scales: { x: { time: false }, y: { range: [0, 10] } },
		focus: { alpha: 0.3, promote: true },
		series: [{}, ...['blue', 'red'].map(stroke => {
			const s = { stroke, points: { show: kind == 'points' } };
			if (faceted)
				s.facets = [{ scale: 'x' }, { scale: 'y' }];
			if (kind == 'bars')
				s.paths = uPlot.paths.bars();
			if (kind == 'bars' || kind == 'stacks')
				s.fill = stroke;
			return s;
		})],
	};
	if (paths !== undefined)
		opts.cache = { paths };
	if (kind == 'bands')
		opts.bands = [{ series: [2, 1], fill: 'green' }];
	if (kind == 'stacks')
		opts.stack = { groups: [{ series: [1, 2], dir: 1 }] };
	return new uPlot(opts, data);
}

function frame(u, start, label) {
	const log = u.ctx.log.slice(start);
	assert.ok(log.some(([op, args]) => (op == 'stroke' || op == 'fill') && args[0]?.log?.length), `${label}: painted series geometry`);
	assert.equal(u.ctx.globalAlpha, 1, `${label}: restored opacity`);

	// Rebuilding paths can temporarily change alpha. Compare it at paint time instead.
	let alpha = 1;
	const commands = [];
	for (const entry of log) {
		const op = entry[0];
		if (op == 'globalAlpha')
			alpha = entry.at(-1);
		else if (op == 'stroke' || op == 'fill')
			commands.push([op, alpha, ...entry.slice(1)]);
		else
			commands.push(entry);
	}
	return commands;
}

describe('rendering across path cache policies', () => {
	for (const kind of ['lines with gaps', 'points', 'bars', 'bands', 'stacks', 'mode 2']) {
		for (const [name, trigger] of [
			['redraw', u => u.redraw(false)],
			['axis refresh', u => u.redraw(false, true)],
			['focus', (u, i) => u.setSeries(i, { focus: true })],
			['visibility', (u, i) => u.setSeries(2, { show: i == 2 })],
		]) {
			it(`${kind}: ${name}`, async t => {
				const plots = [undefined, true, false].map(paths => {
					const u = makePlot(kind, paths);
					t.after(() => u.destroy());
					return u;
				});
				for (const [label, update] of [
					['initial draw', null],
					['first trigger', u => trigger(u, 1)],
					['second trigger', u => trigger(u, 2)],
					['resize', u => u.setSize({ width: 450, height: 240 })],
					['zoom', u => u.setScale('x', { min: 1, max: 4 })],
					['redraw after zoom', u => u.redraw(false)],
				]) {
					const starts = plots.map(u => u.ctx.log.length);
					if (update)
						plots.forEach(update);
					await Promise.resolve();
					assert.deepEqual(plots.map(u => u.series[1]._paths != null), [update != null, true, false], `${label}: retention`);
					const [auto, eager, disabled] = plots.map((u, i) => frame(u, starts[i], label));
					assert.deepEqual(auto, disabled, `${label}: automatic vs disabled`);
					assert.deepEqual(eager, disabled, `${label}: eager vs disabled`);
				}
			});
		}
	}
});
