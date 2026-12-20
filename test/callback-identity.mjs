import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function chart(t, { x = {}, y = {}, axis, series = {}, init }, data = [[0, 1, 2], [2, 7, 8]]) {
	const u = new uPlot({
		width: 100, height: 100, pxRatio: 1, padding: [0, 0, 0, 0], dom: { uplot: false },
		axes: [axis ?? { show: false }, { show: false }],
		series: [{}, series],
		scales: { x: { time: false, ...x }, y },
		hooks: { init: init ? [init] : [] },
	}, data);
	t.after(() => u.destroy());
	u.batch(() => {});
	return u;
}

const wrap = fn => (...args) => fn(...args);

describe('callback identity', () => {
	it('keeps the pixel spacing floor for wrapped numeric splits', t => {
		for (const splits of [uPlot.numSplits, wrap(uPlot.numSplits)]) {
			const u = chart(t, { x: { range: [0, 100] }, axis: { splits, incrs: [.5, 1], space: .5 } });
			assert.deepEqual(u.axes[0]._found, [1, 1]);
			assert.equal(u.axes[0]._splits.length, 101);
		}
	});

	it('leaves raw ordinal bounds available to wrappers but generates only valid indices', t => {
		const u = chart(t, {
			x: { distr: 2, range: [-.5, 2.5] },
			axis: { space: 10, splits(...args) {
				assert.deepEqual(args.slice(2, 4), [-.5, 2.5]);
				return uPlot.numSplits(...args);
			} },
		}, [[11, 22, 33], [1, 2, 3]]);
		assert.deepEqual(u.axes[0]._splits, [0, 1, 2]);
		assert.deepEqual(u.axes[0]._values, ['11', '22', '33']);
	});

	for (const scan of [undefined, true, {}]) {
		it(`keeps raw log X endpoints through a wrapped scanner (${JSON.stringify(scan)})`, t => {
			let calls = 0;
			const u = chart(t, {
				x: { distr: 3, scan, auto: () => false, range(u, min, max) {
					calls++;
					assert.deepEqual([min, max], [-2, 10]);
					return [2, 10];
				} },
				init: u => { u.scales.x.scan = wrap(u.scales.x.scan); },
			}, [[-2, 0, 2, 10], [1, 2, 3, 4]]);
			u.batch(() => u.setRange('x', null, null));
			assert.equal(calls, 2);
			assert.deepEqual(uPlot.scan(u, 'x'), [-2, 10]);
		});
	}

	it('uses the custom scan statistic through a two-argument asinh wrapper', t => {
		let stat = 7;
		const u = chart(t, {
			y: { distr: 4, scan: (u, key, lo, hi) => {
				const [min, max] = uPlot.scan(u, key, lo, hi, true);
				return [min, max, stat];
			} },
			init(u) {
				const { asinh } = u.scales.y;
				u.scales.y.asinh = (u, key) => asinh(u, key);
			},
		});
		assert.equal(u.scales.y._asinh, 7);
		stat = null;
		u.batch(() => u.redraw());
		assert.equal(u.scales.y._asinh, 1);
		u.batch(() => u.setRange('y', -10, 10));
		assert.equal(u.scales.y._asinh, 2, 'explicit bounds do not reuse a previous scan result');
	});

	it('keeps scanning disabled through a wrapper', t => {
		const u = chart(t, {
			y: { distr: 4, scan: false, range: () => [-10, 10] },
			init: u => { u.scales.y.scan = wrap(u.scales.y.scan); },
		});
		assert.equal(u.scales.y._asinh, 1);
		assert.equal(u.series[1].minAbs, undefined);
	});

	it('reuses plain point geometry but still runs per-point callbacks on a repaint', t => {
		for (const opts of [undefined, {}, { batch: true }]) {
			const u = chart(t, { series: { points: { show: true, paths: uPlot.paths.points(opts) } } });
			const paths = u.series[1].points._paths;
			assert.ok(paths);
			u.batch(() => u.redraw(false));
			assert.equal(u.series[1].points._paths, paths);
		}
		let calls = 0;
		const paths = uPlot.paths.points({ each: () => calls++ });
		const u = chart(t, { series: { points: { show: true, paths } } });
		assert.equal(calls, 3);
		u.batch(() => u.redraw(false));
		assert.equal(calls, 6);
	});

	it('falls back to the series fill for a wrapped null stroke', t => {
		const u = chart(t, { series: { fill: 'red' }, init(u) {
			const p = u.series[1].points;
			p.stroke = wrap(p.stroke);
		} });
		assert.equal(u.series[1].points._stroke, 'red');
	});

	it('accepts scan options and paint maps from another realm', t => {
		const path = new Path2D();
		const { scan, fill } = runInNewContext('({ scan: { minAbs: 5 }, fill: new Map([["red", path]]) })', { path });
		const u = chart(t, {
			y: { distr: 4, scan },
			series: { paths: () => ({ fill }), points: { show: false } },
		});
		assert.equal(u.scales.y._asinh, 7);
		assert.ok(u.ctx.log.some(([op, args]) => op == 'fill' && args[0] === path));
	});
});
