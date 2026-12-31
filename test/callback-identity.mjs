import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import uPlot from './helpers/with-path-cache.mjs';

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
const lastFill = u => u.ctx.log.findLast(([op]) => op === 'fill').at(-1)[0];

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
		assert.equal(u.series[1].points._paths, null);
	});

	it('reuses filtered point geometry by array identity, including empty selections', t => {
		let indices = [0, 1, 2];
		const u = chart(t, { series: { points: { show: true, filter: () => indices } } });
		function repaint() {
			u.batch(() => u.redraw(false));
			return lastFill(u);
		}
		const all = lastFill(u);
		assert.ok(all.log.some(([op]) => op === 'arc'));
		assert.equal(repaint(), all);
		indices = indices.slice();
		assert.notEqual(repaint(), all);
		indices = [0];
		const first = repaint();
		indices = [2];
		assert.notDeepEqual(repaint().log, first.log);
		indices = [];
		const empty = repaint();
		assert.equal(empty.log.length, 0);
		assert.equal(repaint(), empty);
	});

	it('reuses native geometry without caching additions from a wrapper', t => {
		const build = uPlot.paths.points();
		const native = [], painted = [];
		const u = chart(t, { series: { stroke: 'red', points: { show: true, paths(...args) {
			const paths = build(...args);
			native.push(paths);
			const fill = new Path2D(paths.fill);
			fill.rect(native.length, 0, 1, 1);
			painted.push(fill);
			return { ...paths, fill, stroke: fill };
		} } } });
		for (let i = 0; i < 3; i++) {
			if (i > 0)
				u.batch(() => u.redraw(false));
			assert.equal(native[i], native[0]);
			assert.equal(lastFill(u), painted[i]);
			assert.deepEqual(painted[i].log.filter(([op]) => op === 'rect'), [['rect', [i + 1, 0, 1, 1]]]);
		}
	});

	it('rebuilds for changed wrapper bounds, filtered indices and a full redraw', t => {
		const build = uPlot.paths.points();
		let lo = 0, hi = 2, indices = null;
		const u = chart(t, { series: { points: { show: true, filter: () => indices,
			paths: (u, si, i0, i1, idxs) => build(u, si, lo, hi, idxs),
		} } });
		const p = u.series[1].points;
		function redraw(count, reuse = false, rebuild = false) {
			const prev = p._paths;
			u.batch(() => u.redraw(rebuild));
			const drawn = lastFill(u);
			if (indices) {
				assert.equal(p._paths, prev);
				assert.notEqual(drawn, prev.fill);
			}
			else {
				assert.equal(drawn, p._paths.fill);
				assert.equal(p._paths === prev, reuse);
			}
			assert.equal(drawn.log.filter(e => e[0] === 'arc').flatMap(e => e.slice(1)).length, count);
		}
		lo = 1; redraw(2);
		hi = 1; redraw(1);
		indices = [0, 2]; redraw(2);
		indices = [0]; redraw(1);
		indices = null; redraw(1, true);
		redraw(1, false, true);
	});

	it('falls back to the series fill for a wrapped null stroke', t => {
		const u = chart(t, { series: { fill: 'red' }, init(u) {
			const p = u.series[1].points;
			p.stroke = wrap(p.stroke);
		} });
		assert.equal(u.series[1].points._stroke, 'red');
	});

	it('resolves a nullish inherited stroke once and still falls back to the fill', t => {
		let calls = 0;
		const u = chart(t, { series: {
			stroke: () => { calls++; }, fill: 'green', points: { show: true },
		} });
		u.batch(() => u.redraw(false));
		assert.equal(calls, 2);
		assert.equal(u.series[1].points._stroke, 'green');
	});

	it('keeps an explicit point stroke independent, even with the same callback', t => {
		let calls = 0;
		const colors = ['red', 'blue', 'blue', undefined];
		const stroke = () => colors[calls++];
		const u = chart(t, { series: { stroke, fill: 'green', points: { show: true, stroke } } });
		const s = u.series[1];
		assert.equal(calls, 2);
		assert.equal(s._stroke, 'red');
		assert.equal(s.points._stroke, 'blue');
		u.batch(() => u.redraw(false));
		assert.equal(calls, 4);
		assert.equal(s._stroke, 'blue');
		assert.equal(s.points._stroke, 'green');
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

function pointPlot(t, series, { mode = 1, cursor = { show: false }, hooks, legend = { show: false }, y = [2, 3, 4] } = {}) {
	const x = y.map((_, i) => i);
	const data = mode === 1 ? [x, ...series.map(() => y)] : [null, ...series.map(() => [x, y])];
	const u = new uPlot({
		width: 200, height: 100, pxRatio: 1, padding: [0, 0, 0, 0], axes: [{ show: false }, { show: false }],
		mode, series: [{}, ...series], scales: { x: { time: false } }, cursor, legend, hooks,
	}, data, document.body);
	t.after(() => u.destroy());
	u.batch(() => {});
	return u;
}

describe('point paint resolution', () => {
	for (const mode of [1, 2]) {
		it(`shares a wrapped default stroke across series and draw hooks in mode ${mode}`, t => {
			for (const si of [1, 2]) {
				let calls = 0, early;
				const source = { stroke: () => ++calls % 2 ? 'red' : 'blue', points: { show: true } };
				const read = u => u.series[si].points.stroke(u, si);
				const reader = { stroke: read, points: { show: true, stroke: read } };
				const u = pointPlot(t, si === 1 ? [source, reader] : [reader, source], { mode, hooks: {
					init: [u => {
						const p = u.series[si].points, original = p.stroke;
						p.stroke = (u, i) => original(u, i);
					}],
					drawClear: [u => { if (calls) early = read(u); }],
				} });
				assert.equal(calls, 1);
				assert.equal(read(u), 'red');
				u.batch(() => u.redraw(false));
				assert.equal(early, 'blue');
				for (const s of u.series.slice(1)) {
					assert.equal(s._stroke, 'blue');
					assert.equal(s.points._stroke, 'blue');
				}
				assert.equal(calls, 2);
			}
		});
	}

	it('skips unused colors but resolves them before a filtered point builder', t => {
		const events = [];
		const colors = { stroke() { events.push('stroke'); }, fill() { events.push('fill'); } };
		const noPoints = { show: false, filter: null, ...colors };
		pointPlot(t, [{ points: noPoints }]);
		pointPlot(t, [{ points: noPoints }], { cursor: { points: { show: false } } });
		pointPlot(t, [{ points: colors }], { y: Array(100).fill(2) });
		assert.deepEqual(events, []);
		pointPlot(t, [{ points: { ...colors,
			show() { events.push('show'); return false; },
			filter() { events.push('filter'); return [1]; },
			paths() { events.push('paths'); return null; },
		} }]);
		assert.deepEqual(events, ['show', 'filter', 'stroke', 'fill', 'paths']);
		pointPlot(t, [{ points: { ...colors, show: false } }], { y: [2, null, 3] });
		assert.deepEqual(events.slice(5), ['stroke', 'fill']);
	});

	it('resolves cursor colors at draw time, not on the first hover', t => {
		for (const one of [false, true]) {
			let calls = 0;
			const points = { show: false, filter: null, fill(u) { calls++; return u.cursor.idx === 0 ? 'blue' : 'red'; } };
			const u = pointPlot(t, [{ points }], { cursor: { points: { one } } });
			assert.equal(calls, 1);
			for (const idx of [0, 2, 0]) {
				u.setCursor({ left: u.valToPos(idx, 'x'), top: 50 });
				assert.equal(u.over.querySelector('.u-cursor-pt').style.background, 'red');
			}
			assert.equal(calls, 1);
			u.batch(() => u.redraw(false));
			assert.equal(calls, 2);
			assert.equal(u.series[1].points._fill, 'blue');
		}
	});

	it('allows the legend to read the stroke before drawing a zero-width series', t => {
		for (const show of [false, true]) {
			let color = 'green';
			const u = pointPlot(t, [{ show, width: 0, stroke: () => color }], {
				legend: { show: true }, hooks: { drawClear: [() => { color = 'red'; }] },
			});
			assert.match(u.root.querySelectorAll('.u-marker')[1].style.border, /green/);
			color = 'blue';
			assert.equal(u.series[1].points.stroke(u, 1), show ? 'red' : 'blue');
		}
	});
});
