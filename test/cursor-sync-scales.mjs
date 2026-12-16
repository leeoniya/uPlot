import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

for (const { name, mode, x, y, relativeY } of [
	{ name: 'mode 2 default facets', mode: 2, x: 'x', y: 'y' },
	{ name: 'mode 2 custom facets', mode: 2, x: 'distance', y: 'speed' },
	{ name: 'mode 2 explicit relative Y', mode: 2, x: 'distance', y: 'speed', relativeY: true },
	{ name: 'mode 1 custom scales', mode: 1, x: 'distance', y: 'speed' },
]) {
	it(`syncs cursor positions with ${name}`, async () => {
		const sync = relativeY ? { key: name, scales: [x, null] } : { key: name };
		const series = mode == 1 ? [{ scale: x }, { scale: y }] :
			x == 'x' ? [{}, {}] : [{}, { facets: [{ scale: x }, { scale: y }] }];
		const data = mode == 1 ? [[0, 10], [0, 100]] : [null, [[0, 10], [0, 100]]];
		const plot = factor => new uPlot({
			mode, width: 200, height: 200, axes: [], padding: [0, 0, 0, 0],
			legend: { show: false },
			cursor: { sync },
			scales: { [x]: { time: false, range: [0, 10 * factor] }, [y]: { range: [0, 100 * factor] } },
			series,
		}, data, document.body);

		const source = plot(1);
		const peer = plot(2);
		try {
			await Promise.resolve();
			const rect = source.over.getBoundingClientRect();
			const sourceTop = source.valToPos(30, y);
			source.over.dispatchEvent(new MouseEvent('mousemove', {
				clientX: rect.left + source.valToPos(4, x),
				clientY: rect.top + sourceTop,
			}));

			assert.equal(peer.cursor.left, peer.valToPos(4, x));
			assert.equal(peer.cursor.top, relativeY ? sourceTop : peer.valToPos(30, y));
		}
		finally {
			source.destroy();
			peer.destroy();
		}
	});
}
