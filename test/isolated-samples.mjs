import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import uPlot from './helpers/with-path-cache.mjs';

const indices = ys => ys.map((_, i) => i);
const calls = (log, method) => log.flatMap(([name, ...args]) => name === method ? args : []);
const filled = (u, shape) => calls(u.ctx.log, 'fill').flatMap(([path]) => calls(path?.log ?? [], shape));
const pos = (u, val, scale) => Math.round(u.valToPos(val, scale, true));

async function plot(t, data, series, { width = 20, ori = 0, dir = 1, bands, mode = 1, scales } = {}) {
	const xs = mode == 2 ? data[1][0] : data[0];
	const u = new uPlot({
		mode, width, height: 50, pxRatio: 2, padding: [0, 0, 0, 0],
		axes: [{ show: false }, { show: false }], cursor: { show: false }, legend: { show: false },
		scales: { x: { time: false, range: [xs[0], xs.at(-1)], ori, dir }, y: { range: [0, 10], ori: 1 - ori }, ...scales },
		series: [{}, ...series], bands,
	}, data, document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	return u;
}

async function checkPoints(t, ys, expected, series = {}, options) {
	const xs = indices(ys);
	const data = options?.mode == 2 ? [null, [xs, ys]] : [xs, ys];
	const u = await plot(t, data, [{ stroke: 'blue', ...series }], options);
	const centers = filled(u, 'arc').map(([x, y]) => [x, y]);
	const byX = (a, b) => a[0] - b[0];
	assert.deepEqual(centers.sort(byX), expected.map(i => [pos(u, xs[i], 'x'), pos(u, ys[i], 'y')]).sort(byX));
}

const builders = ['linear', 'spline', 'stepped'];
const samples = [2, null, 3, 4, null, 0, null, 5, 6, null, 7];
const noPoints = { show: false, filter: null };

describe('line path callback order', () => {
	it('shares one immutable empty gap input across builders and rebuilds', async t => {
		const inputs = [];
		const ys = [1, 2, 3];
		const u = await plot(t, [indices(ys), ...builders.map(() => ys)], builders.map(name => ({
			paths: uPlot.paths[name](),
			gaps(u, si, lo, hi, gaps) {
				inputs.push(gaps);
				return gaps;
			},
		})));
		u.batch(() => u.redraw());
		assert.equal(inputs.length, 2 * builders.length);
		assert.deepEqual(inputs[0], []);
		assert.ok(Object.isFrozen(inputs[0]));
		assert.ok(inputs.every(gaps => gaps === inputs[0]));
	});

	for (const name of builders) {
		it(name + ': resolves gaps before fillTo, with or without nulls', async t => {
			const xs = [0, 1, 2, 3, 4];
			const order = [];
			let resolved;
			const u = await plot(t, [xs, [1, 2, 3, 4, 5]], [{
				paths: uPlot.paths[name](), width: 2, stroke: 'blue', fill: 'red',
				gaps(u, si, lo, hi, gaps) {
					order.push('gaps');
					return resolved = gaps.map(pair => pair.slice());
				},
				fillTo() { order.push('fillTo'); return 0; },
				points: {
					show(u, si, lo, hi, gaps) { order.push('show'); assert.equal(gaps, resolved); return false; },
					filter(u, si, show, gaps) { order.push('filter'); assert.equal(gaps, resolved); return null; },
				},
			}]);
			const expected = ['gaps', 'fillTo', 'show', 'filter'];
			assert.deepEqual(order, expected);
			assert.deepEqual(resolved, []);

			order.length = 0;
			u.batch(() => u.setData([xs, [1, 2, null, 4, 5]]));
			assert.deepEqual(order, expected);
			const offset = name == 'stepped' ? 2 : 0;
			assert.deepEqual(resolved, [[pos(u, 1, 'x') + offset, pos(u, 3, 'x') + offset]]);

			order.length = 0;
			u.batch(() => u.redraw(false));
			assert.deepEqual(order, ['show', 'filter']);
		});
	}
});

it('uses adjacent valid samples for spline tangents and draws a straight line for just two', async t => {
	const xs = [0, 1, 2, 3, 4, 5, 6];
	const u = await plot(t, [xs, [null, 1, undefined, 2.5, null, 7, undefined]], [{
		paths: uPlot.paths.spline(), stroke: 'blue', points: noPoints,
	}], { width: 18 });

	// Projected points (6, 90), (18, 75), (30, 30) have unequal slopes of the same sign.
	assert.deepEqual(calls(u.series[1]._paths.stroke.log, 'bezierCurveTo'), [
		[10, 85, 14, 82.5, 18, 75],
		[22, 67.5, 26, 45, 30, 30],
	]);

	u.batch(() => u.setData([xs, [null, 1, undefined, null, null, 7, undefined]]));
	assert.deepEqual(u.series[1]._paths.stroke.log, [['moveTo', [6, 90]], ['lineTo', [30, 30]]]);
});

describe('gap scans across path rebuilds', () => {
	for (const name of builders) {
		for (const dir of [1, -1]) {
			it(`${name}, direction ${dir}: limits gap searches to the visible window`, async t => {
				let reads = 0, hide = false;
				const ys = [1, null, 2, 3, null, 4, 5, 6, 7, 8, null, 9, 9, null, 8];
				const data = [indices(ys), ys];
				Object.defineProperty(ys, dir == 1 ? 12 : 2, { get() { reads++; return 2; } });
				const paths = uPlot.paths[name]();
				const u = await plot(t, data, [{ paths, stroke: 'blue', gaps: (u, si, lo, hi, gaps) => hide ? [] : gaps }], {dir});
				const order = (a, b) => dir == 1 ? [a, b] : [b, a];
				assert.deepEqual(u.series[1]._paths.isolated, order(0, 14));

				u.batch(() => u.setSize({width: 100, height: 50}));
				u.clearCache({paths: true});
				reads = 0;
				const zoom = paths(u, 1, 3, 11);
				assert.equal(reads, 0, 'the search stops before the next offscreen sample');
				assert.deepEqual(zoom.isolated, order(3, 11));
				const offset = name == 'stepped' ? dir * u.series[1].width * u.pxRatio / 2 : 0;
				assert.deepEqual(zoom.gaps, order(4, 10).map(i => [pos(u, i - dir, 'x') + offset, pos(u, i + dir, 'x') + offset]));
				hide = true;
				assert.equal(paths(u, 1, 3, 11).isolated, null);
				hide = false;
				assert.deepEqual(paths(u, 1, 3, 11).isolated, order(3, 11));

				ys[4] = 2;
				ys[8] = null;
				u.setData(data, false);
				assert.deepEqual(paths(u, 1, 3, 11).isolated, order(9, 11));
			});
		}
	}
});

describe('default series points at isolated samples', () => {
	for (const name of builders) {
		it(`${name}: marks only the interior and edge singletons at high density`, t =>
			checkPoints(t, samples, [0, 5, 10], { paths: uPlot.paths[name]() }));
		it(`${name}: marks the only survivor after trimming nulls`, t =>
			checkPoints(t, [null, null, 4, null, null], [2], { paths: uPlot.paths[name]() }));
		for (const alignGaps of [-1, 1]) {
			for (const spanGaps of [false, true]) {
				it(`${name}: marks a lone sample with alignGaps: ${alignGaps}, spanGaps: ${spanGaps}`, async t => {
					const series = { paths: uPlot.paths[name](), alignGaps, spanGaps, points: { show: false } };
					await checkPoints(t, [4], [0], series, { scales: { x: { time: false, range: [-1, 1] } } });
					await checkPoints(t, [null, 4, null], [1], series);
					await checkPoints(t, [2, null, 3, 4], [], series);
				});
			}
		}
		it(`${name}: show: false keeps only isolated samples at any density`, async t => {
			const series = { paths: uPlot.paths[name](), points: { show: false } };
			await checkPoints(t, samples, [0, 5, 10], series);
			await checkPoints(t, samples, [0, 5, 10], series, { width: 300 });
			await checkPoints(t, [null, null, 4, null, null], [2], series);
		});
	}

	for (const name of builders) {
		it(`${name}: wrappers around visibility and gaps preserve isolated markers`, async t => {
			const u = await plot(t, [indices(samples), samples], [{ stroke: 'blue', paths: uPlot.paths[name]() }]);
			const { gaps, points: { show } } = u.series[1];
			await checkPoints(t, samples, [0, 5, 10], {
				paths: uPlot.paths[name](), gaps: (...args) => gaps(...args), points: { show: (...args) => show(...args) },
			});
		});
		it(`${name}: accepts a new gap around a single survivor`, t =>
			checkPoints(t, [null, null, 4, null, null], [], {
				paths: uPlot.paths[name](),
				gaps(u, si, lo, hi, gaps) {
					assert.deepEqual(gaps, []);
					return [[0, 40]];
				},
			}));
	}

	it('reuses isolated marker geometry on cached redraw and rebuilds it after a resize', async t => {
		const u = await plot(t, [indices(samples), samples], [{ stroke: 'blue', points: { show: false } }]);
		const markers = calls(u.ctx.log, 'fill').at(-1)[0];
		assert.equal(filled(u, 'arc').length, 3);
		u.batch(() => u.redraw(false));
		assert.equal(calls(u.ctx.log, 'fill').at(-1)[0], markers);
		assert.equal(filled(u, 'arc').length, 6);
		u.batch(() => u.setSize({ width: 300, height: 50 }));
		assert.notEqual(calls(u.ctx.log, 'fill').at(-1)[0], markers);
		assert.equal(filled(u, 'arc').length, 9);
	});

	it('marks all actual samples when sparse', t => checkPoints(t, samples, [0, 2, 3, 5, 7, 8, 10], {}, { width: 300 }));
	it('has no markers for all-null data', t => checkPoints(t, Array(11).fill(null), []));
	it('leaves custom gap policies in control', t => checkPoints(t, samples, [], { gaps: () => [] }));
	it('does not add markers to aligned gap interpolation', t => checkPoints(t, samples, [], { alignGaps: 1 }));
	it('does not mark connected samples when spanning gaps', t => checkPoints(t, samples, [], { spanGaps: true }));
	it('does not treat undefined as a break in an interpolated line', t =>
		checkPoints(t, [2, 3, null, 4, undefined, 5, undefined, 6, null, 7, 8], []));
	it('retains the actual index even when both gaps round to the same pixel on reversed dense X', t => {
		const ys = Array(129).fill(3);
		ys.splice(63, 3, null, 9, null);
		return checkPoints(t, ys, [64], {}, { width: 8, dir: -1 });
	});

	for (const [name, points, expected] of [
		['show: true', { show: true }, [0, 2, 3, 5, 7, 8, 10]],
		['custom show returning false', { show: () => false }, [0, 5, 10]],
		['custom drawing', { show: () => undefined }, []],
		['show: false with filter: null', noPoints, []],
		['custom filter returning null', { filter: () => null }, []],
		['custom filter selecting a non-isolated point', { filter: () => [3] }, [3]],
	])
		it(`respects ${name}`, t => checkPoints(t, samples, expected, { points }));

	it('marks only isolated samples on faceted lines by default and with show: false', async t => {
		await checkPoints(t, samples, [0, 5, 10], {}, { mode: 2 });
		await checkPoints(t, samples, [0, 5, 10], { points: { show: false } }, { mode: 2 });
	});
});

// With zero stroke width the fill draws in device coordinates, without a half-pixel translation.
// Check rectangular gap clips: a correctly sized strip submitted inside one of the gaps is invisible.
function fillRects(log) {
	const rects = [], stack = [];
	let clips = [], current = [], color;
	for (const [op, ...entries] of log) {
		for (const args of entries) {
			if (op === 'save') stack.push([clips, color]);
			else if (op === 'restore') [clips, color] = stack.pop();
			else if (op === 'fillStyle') color = args;
			else if (op === 'beginPath') current = [];
			else if (op === 'rect') current.push(args);
			else if (op === 'clip' && args[0]?.log.every(([cmd]) => cmd === 'rect'))
				clips = [...clips, calls(args[0].log, 'rect')];
			else if (op === 'fill' || op === 'fillRect') {
				const boxes = op === 'fillRect' ? [args] : args[0] ? calls(args[0].log, 'rect') : current;
				for (const r of boxes) {
					const x = r[0] + r[2] / 2, y = r[1] + r[3] / 2;
					const contains = ([l, t, w, h]) => l <= x && x < l + w && t <= y && y < t + h;
					assert.equal(color, 'red');
					assert.ok(clips.every(clip => clip.some(contains)), `clipped fill rectangle ${r}`);
					rects.push(r);
				}
			}
		}
	}
	return rects;
}

async function checkBand(t, upper, lower, expected, { name = 'linear', xs = indices(upper), hidden, bandDir = -1, ori = 0, lowerOpts } = {}) {
	const edge = si => ({ paths: uPlot.paths[name](), width: 0, show: si !== hidden, points: noPoints, ...(si == 2 && lowerOpts) });
	const bands = [{ series: [1, 2], dir: bandDir, fill: 'red' }];
	const u = await plot(t, [xs, upper, lower], [edge(1), edge(2)], { bands, ori });
	assert.deepEqual(filled(u, 'arc'), [], 'disabled points do not supply the band mark');
	checkStrips(fillRects(u.ctx.log), expected.map(i => [pos(u, xs[i], 'x'), pos(u, upper[i], 'y'), pos(u, lower[i], 'y')]), ori);
}

function checkStrips(rects, expected, ori = 0) {
	// Identical contours in one nonzero fill cover the same interval when both band edges are isolated.
	const matched = rects.map(r => expected.find(([x, a, b]) => {
		const w = r[2 + ori], y = r[1 - ori], h = r[3 - ori];
		return Number.isInteger(r[ori]) && Math.abs(w) === 1 && Math.abs(r[ori] + w / 2 - x) <= .5 &&
			Math.min(y, y + h) === Math.min(a, b) && Math.max(y, y + h) === Math.max(a, b);
	}));
	assert.deepEqual(new Set(matched), new Set(expected), `one-device-pixel fill rectangles: ${JSON.stringify(rects)}`);
}

describe('aligned bands at isolated samples', () => {
	const upper = [8, 8, null, 7, null, 6, 6, 6];
	const lower = [1, 1, 1, 1, 1, null, 0, null];
	for (const name of builders)
		it(`${name}: paints where just the upper or just the lower edge is isolated`, t => checkBand(t, upper, lower, [3, 6], { name }));

	it('combines a frozen custom edge with the native edge without modifying either result', async t => {
		const paths = Object.freeze({ fill: new Path2D(), isolated: Object.freeze([3]), flags: 1 });
		const u = await plot(t, [indices(upper), upper, lower], [
			{ paths: () => paths, width: 0, stroke: 'blue', points: { show: false } },
			{ width: 0, points: noPoints },
		], { bands: [{ series: [1, 2], fill: 'red' }] });
		assert.equal(filled(u, 'arc').length, 1);
		checkStrips(filled(u, 'rect'), [3, 6].map(i => [pos(u, i, 'x'), pos(u, upper[i], 'y'), pos(u, lower[i], 'y')]));
		assert.deepEqual(paths.fill.log, []);
	});

	it('uses the baseline strip only for the unbounded band of a shared owner', async t => {
		const u = await plot(t, [[0, 1, 2], [null, 8, null], [3, 3, 3]], [
			{ width: 0, points: noPoints }, { width: 0, points: noPoints },
		], { bands: [{ series: [1, null], fill: 'red' }, { series: [1, 2], fill: 'red' }] });
		const rects = fillRects(u.ctx.log);
		assert.equal(rects.length, 2, 'do not repeat the baseline strip inside the bounded band');
		checkStrips(rects, [0, 3].map(y => [pos(u, 1, 'x'), pos(u, 8, 'y'), pos(u, y, 'y')]));
	});

	it('replaces baseline and bounded strips on redraw(false) without retaining either contour', async t => {
		const u = await plot(t, [[0, 1, 2], [null, 8, null], [3, 3, 3], [5, 6, 5]], [
			{ width: 0, fill: 'red', points: noPoints }, { width: 0, points: noPoints }, { width: 0, points: noPoints },
		], { bands: [{ series: [3, 2], fill: 'red' }] });
		const bounded = { series: [1, 2] };
		const unbounded = { series: [1, null] };
		for (const [bands, bases] of [
			[[bounded], [3]], [[unbounded], [0]], [[{ ...unbounded, dir: 1 }], [10]],
			[[bounded, unbounded], [3, 0]], [[bounded], [3]], [[], [0]],
		]) {
			const start = fillRects(u.ctx.log).length;
			u.setBands(bands);
			u.batch(() => u.redraw(false));
			const rects = fillRects(u.ctx.log).slice(start);
			assert.equal(rects.length, bases.length);
			checkStrips(rects, bases.map(y => [pos(u, 1, 'x'), pos(u, 8, 'y'), pos(u, y, 'y')]));
		}
	});

	it('rotates the thin dimension and respects positive band direction', t =>
		checkBand(t, lower, upper, [3, 6], { ori: 1, bandDir: 1 }));
	for (const hidden of [1, 2])
		it(`skips the band when edge ${hidden} is hidden`, t => checkBand(t, upper, lower, [], { hidden }));

	it('keeps two disjoint Y intervals in one X pixel; never pairs values from different indices', t =>
		checkBand(t, [null, 9, null, 4, null, 8, null, null, null], [null, 7, null, 1, null, undefined, null, 2, null], [1, 3],
			{ xs: [0, 4, 4.01, 4.02, 4.03, 4.04, 4.05, 4.06, 10] }));
	it('preserves isolated strips on the other edge with unchanged gaps', t =>
		checkBand(t, upper, lower, [3, 6], { lowerOpts: { gaps: (_u, _si, _lo, _hi, gaps) => gaps } }));
	it('does not bypass a custom gap clip on the other edge', t =>
		checkBand(t, upper, lower, [], { lowerOpts: { gaps: () => [[0, 40]] } }));
	for (const name of builders) {
		it(`${name}: checks both band edges even if the edited edge has no singletons`, t =>
			checkBand(t, upper, [1, 1, 1, 1, 1, null, 1, 1], [], {
				name, lowerOpts: { gaps(u, si, lo, hi, gaps) {
					return [[0, gaps[0][1]]];
				} },
			}));
	}
	it('paints the only surviving sample against a continuous edge', t =>
		checkBand(t, [null, null, 7, null, null], [1, 2, 3, 4, 5], [2]));
	it('fills to a lone sample on an edge with nonzero gap alignment', t =>
		checkBand(t, [8, 8, 8], [null, 4, null], [1], { lowerOpts: { alignGaps: -1 } }));
	it('skips the band when the other edge is all null', t => checkBand(t, upper, Array(upper.length).fill(null), []));
	it('skips an inverted interval even when both edges are isolated', t =>
		checkBand(t, [null, 2, null], [null, 6, null], []));
});

describe('plain series.fill at isolated samples', () => {
	const ys = [4, 4, null, 8, null, 2, null, 4, 4], xs = indices(ys);
	const area = (t, name, series = {}, { ori = 0, mode = 1 } = {}) => {
		const y = mode == 2 ? 'amount' : 'y';
		return plot(t, mode == 2 ? [null, [xs, ys]] : [xs, ys], [{
			paths: uPlot.paths[name](), fill: 'red', width: 0, points: noPoints,
			...(mode == 2 && { facets: [{ scale: 'x' }, { scale: y }] }), ...series,
		}], { ori, mode, scales: { [y]: { range: [-2, 10], ori: 1 - ori } } });
	};
	const intervals = (u, base, y = 'y') => [3, 5].map(i => [pos(u, xs[i], 'x'), pos(u, ys[i], y), pos(u, base, y)]);

	for (const name of builders) {
		it(`${name}: only keeps a fill contour when a cached redraw can paint it`, async t => {
			let color = null;
			const u = await plot(t, [xs, ys, ys], [
				{ paths: uPlot.paths[name](), stroke: 'blue' },
				{ paths: uPlot.paths[name](), fill: () => color, points: noPoints },
			]);
			assert.equal(u.series[1]._paths.fill, null);
			const path = u.series[2]._paths;
			assert.equal(path.stroke, null, 'the fill-only series does not retain an open contour');
			assert.equal(calls(path.fill.log, 'rect').length, 2, 'the builder includes the strips before the first paint');
			color = 'red';
			u.redraw(false);
			await Promise.resolve();
			assert.equal(u.series[2]._paths, path);
			assert.equal(calls(u.ctx.log, 'fill').at(-1)[0], path.fill);
			checkStrips(fillRects(u.ctx.log), intervals(u, 0));
		});
		it(`${name}: preserves open contours for dynamic strokes and lower band clips`, async t => {
			let stroke = null;
			const edge = { paths: uPlot.paths[name](), fill: 'red', points: noPoints };
			const u = await plot(t, [xs, ys, ys], [{ ...edge, stroke: () => stroke }, edge], { bands: [{ series: [1, 2] }] });
			const top = u.series[1]._paths, lower = u.series[2]._paths;
			assert.ok(top.stroke && lower.stroke && lower.band);
			assert.notEqual(top.stroke, top.fill);
			assert.notEqual(lower.stroke, lower.fill);
			stroke = 'blue';
			u.redraw(false);
			await Promise.resolve();
			assert.ok(calls(u.ctx.log, 'stroke').some(([path]) => path === top.stroke));
		});
		it(`${name}: fills to zero with points disabled`, async t => {
			const u = await area(t, name);
			assert.deepEqual(filled(u, 'arc'), []);
			checkStrips(fillRects(u.ctx.log), intervals(u, 0));
		});
		it(`${name}: fills both sides of a custom baseline without recalling fillTo on cached redraw`, async t => {
			let count = 0;
			const u = await area(t, name, { fillTo: () => { count++; return 5; } });
			const first = fillRects(u.ctx.log);
			const firstPath = calls(u.ctx.log, 'fill').at(-1)[0];
			u.redraw(false);
			await Promise.resolve();
			assert.equal(count, 1, 'one fillTo call for the initial draw and cached redraw together');
			assert.equal(calls(u.ctx.log, 'fill').at(-1)[0], firstPath, 'reuse the augmented fill on cached redraw');
			const expected = intervals(u, 5);
			checkStrips(first, expected);
			checkStrips(fillRects(u.ctx.log).slice(first.length), expected);
		});
	}

	it('does not open a gap in the stroke clip for an isolated fill', async t => {
		const u = await area(t, 'spline', { stroke: 'blue', width: 1 });
		const { clip, fillClip } = u.series[1]._paths;
		assert.deepEqual(calls(fillClip.log, 'rect').slice(0, -2), calls(clip.log, 'rect'));
		const paints = u.ctx.log.filter(([op]) => ['clip', 'fill', 'stroke', 'restore'].includes(op));
		assert.deepEqual(paints.map(([op]) => op), ['clip', 'clip', 'fill', 'restore', 'clip', 'stroke', 'restore']);
		assert.equal(paints[1][1][0], fillClip);
		assert.equal(paints[4][1][0], clip);
	});

	it('realigns isolated strips when the pixel ratio changes', async t => {
		const u = await area(t, 'linear', { width: 1 });
		const stripX = () => calls(u.series[1]._paths.fill.log, 'rect')[0][0];
		assert.equal(stripX(), pos(u, 3, 'x'));
		u.batch(() => u.setPxRatio(1));
		assert.equal(stripX(), pos(u, 3, 'x') - 0.5);
	});

	it('paints both the isolated markers and their fill strips with show: false', async t => {
		const u = await area(t, 'linear', { points: { show: false } });
		assert.equal(filled(u, 'arc').length, 2);
		checkStrips(fillRects(u.ctx.log), intervals(u, 0));
	});

	it('fills isolated samples to the maximum of a reversed log scale', async t => {
		const u = await plot(t, [xs, ys], [{ fill: 'red', width: 0, points: noPoints }], {
			scales: { y: { distr: 3, dir: -1, range: [1, 100] } },
		});
		checkStrips(fillRects(u.ctx.log), intervals(u, 100));
	});

	it('keeps the ordinary area under the last connected run', async t => {
		const u = await area(t, 'linear');
		assert.ok(calls(u.ctx.log, 'fill').some(([path]) => {
			const vertices = [...calls(path.log, 'moveTo'), ...calls(path.log, 'lineTo')];
			return [[7, 4], [8, 4], [8, 0]].every(([i, val]) =>
				vertices.some(([x, y]) => x === pos(u, xs[i], 'x') && y === pos(u, val, 'y')));
		}), 'the filled contour includes the connected segment and reaches its baseline');
	});

	it('paints a coincident spline island and run in one fill with finite control points', async t => {
		const u = await plot(t, [[0, 4, 4.01, 4.02, 6, 8], [null, 9, null, 6, 6, 6]], [{
			paths: uPlot.paths.spline(), fill: 'red', width: 0, points: noPoints,
		}]);
		assert.equal(pos(u, 4, 'x'), pos(u, 4.02, 'x'));
		const paints = calls(u.ctx.log, 'fill');
		assert.equal(paints.length, 1, 'do not blend a translucent strip twice where it overlaps the run');
		const log = paints[0][0].log;
		assert.equal(calls(log, 'rect').length, 1);
		const curves = calls(log, 'bezierCurveTo');
		assert.ok(curves.length > 0 && curves.every(coords => coords.every(Number.isFinite)));
	});

	it('uses a flat spline tangent where a faceted trace retraces a segment', async t => {
		const u = await plot(t, [null, [[0, 1, 0, 2], [2, 8, 2, 5]]], [{
			paths: uPlot.paths.spline(), fill: 'red', width: 0, points: noPoints,
		}], { mode: 2 });
		const curves = filled(u, 'bezierCurveTo');
		assert.equal(curves.length, 3);
		assert.ok(curves.every(coords => coords.every(Number.isFinite)));
		const turnY = pos(u, 8, 'y');
		assert.deepEqual(curves[0].slice(4), [pos(u, 1, 'x'), turnY]);
		assert.equal(curves[0][3], turnY);
		assert.equal(curves[1][1], turnY);
	});

	it('rotates the strips on faceted axes', async t => {
		const u = await area(t, 'linear', {}, { ori: 1, mode: 2 });
		checkStrips(fillRects(u.ctx.log), intervals(u, 0, 'amount'), 1);
	});

	for (const [policy, series] of [
		['custom gaps', { gaps: () => [[0, 40]] }], ['aligned gaps', { alignGaps: 1 }], ['spanGaps', { spanGaps: true }],
	])
		it(`does not add strips with ${policy}`, async t => {
			for (const name of builders) {
				const u = await area(t, name, series);
				assert.deepEqual(fillRects(u.ctx.log), [], name);
			}
		});

	it('retains isolated strips for copied gaps but respects replacement intervals', async t => {
		for (const name of builders) {
			const copy = await area(t, name, { gaps: (_u, _si, _lo, _hi, gaps) => structuredClone(gaps) });
			checkStrips(fillRects(copy.ctx.log), intervals(copy, 0));
			const edit = await area(t, name, { gaps: (_u, _si, _lo, _hi, gaps) =>
				[[gaps[0][0] + 1, gaps[0][1]], ...gaps.slice(1)] });
			assert.deepEqual(fillRects(edit.ctx.log), []);
		}
	});

	it('does not paint when fill is null', async t => {
		const u = await area(t, 'linear', { fill: null });
		for (const op of ['fill', 'fillRect'])
			assert.deepEqual(calls(u.ctx.log, op), []);
	});
});
