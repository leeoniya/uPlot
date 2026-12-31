import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

function makePlot(cache, focus, points) {
	const draws = [];
	const pointDraws = [];
	const data = [[0, 1, 2], [10, 20, 30], [30, 20, 10]];
	const u = new uPlot({
		width: 400,
		height: 200,
		cache, focus,
		axes: [],
		cursor: { show: false },
		legend: { show: false },
		scales: { x: { time: false } },
		series: [{}, { stroke: 'blue', points: { show: true } }, { stroke: 'red', points: { show: true, ...points } }],
		hooks: { draw: [u => {
			draws.push(paths(u));
			pointDraws.push(pointPaths(u));
		}] },
	}, data, document.body);
	return { u, draws, pointDraws, data };
}

const paths = u => u.series.slice(1).map(s => s._paths);
const pointPaths = u => u.series.slice(1).map(s => s.points._paths);
const extrema = u => u.series.map(s => [s.min, s.max]);

describe('cache categories', () => {
	for (const [name, clear, discarded, discardData = false] of [
		['no argument', u => u.clearCache(), true, true],
		['undefined', u => u.clearCache(undefined), true, true],
		['empty selector', u => u.clearCache({}), false],
		['paths selected', u => u.clearCache({ paths: true }), true],
		['paths excluded', u => u.clearCache({ paths: false }), false],
		['data selected', u => u.clearCache({ data: true }), false, true],
		['data excluded', u => u.clearCache({ data: false }), false],
		['both selected', u => u.clearCache({ paths: true, data: true }), true, true],
		['only data selected', u => u.clearCache({ paths: false, data: true }), false, true],
	]) {
		it(`clearCache: ${name}`, async () => {
			const { u, draws } = makePlot({ paths: true });
			try {
				await Promise.resolve();
				const previous = paths(u);
				const previousPoints = pointPaths(u);
				const data = u.data;
				const internalData = u._data;
				const cachedExtrema = extrema(u);
				assert.ok(previous.every(path => path != null));
				assert.ok(previousPoints.every(path => path != null));
				clear(u);
				paths(u).forEach((path, i) => assert.equal(path, discarded ? null : previous[i]));
				pointPaths(u).forEach((path, i) => assert.equal(path, discarded ? null : previousPoints[i]));
				if (discardData) {
					assert.deepEqual(u.data, [[], [], []]);
					assert.equal(u._data, u.data);
					assert.notEqual(u.data, data);
				}
				else {
					assert.equal(u.data, data);
					assert.equal(u._data, internalData);
				}
				assert.deepEqual(data, [[0, 1, 2], [10, 20, 30], [30, 20, 10]], 'caller data is unchanged');
				assert.deepEqual(extrema(u), cachedExtrema, 'path disposal does not invalidate extrema');
				await Promise.resolve();
				assert.equal(draws.length, 1, 'clearing does not schedule a redraw');
				if (discardData)
					u.setData(data, false);
				u.redraw(false);
				await Promise.resolve();
				assert.ok(pointPaths(u).every(path => path != null));
				paths(u).forEach((path, i) => {
					assert.ok(path != null);
					if (discarded || discardData)
						assert.notEqual(path, previous[i], 'discarded or invalidated paths rebuild on the next draw');
					else
						assert.equal(path, previous[i], 'unselected paths remain cached');
				});
			}
			finally {
				u.destroy();
			}
		});
	}

	it('clears point geometry retained across a filtered draw even without a series path', t => {
		let indices = null;
		const u = new uPlot({
			mode: 2, width: 400, height: 200, dom: { uplot: false }, cache: { paths: true },
			scales: { x: { time: false } },
			series: [{}, { paths: () => null, points: { show: true, filter: () => indices } }],
		}, [null, [[0, 1, 2], [10, 20, 30]]]);
		t.after(() => u.destroy());
		u.batch(() => {});
		const s = u.series[1];
		const full = s.points._paths;
		assert.ok(full.fill && full.clip);
		indices = [1];
		u.batch(() => u.redraw(false));
		assert.equal(s._paths, null);
		assert.equal(s.points._paths, full);

		u.clearCache({ paths: true });
		assert.equal(s.points._paths, null);
		u.batch(() => u.redraw(false));
		const filtered = s.points._paths;
		assert.ok(filtered, 'a filtered path can occupy an empty cache');
		indices = null;
		u.batch(() => u.redraw(false));
		assert.notEqual(s.points._paths, filtered, 'an unfiltered path replaces a filtered one');
		assert.notEqual(s.points._paths.fill, full.fill);
		assert.notEqual(s.points._paths.clip, full.clip);
	});

	it('applies each series’ point spacing after resize and X zoom', async t => {
		const visible = [];
		const points = space => ({ space, filter: (u, i, show) => { visible[i - 1] = show; } });
		const u = new uPlot({
			width: 400, height: 200, padding: [0, 0, 0, 0],
			axes: [{ show: false }, { show: false }],
			legend: { show: false }, cursor: { show: false },
			scales: { x: { time: false } },
			series: [{}, { points: points(75) }, { points: points(150) }],
		}, [[0, 1, 2, 3, 4], [1, 2, 3, 4, 5], [5, 4, 3, 2, 1]], document.body);
		t.after(() => u.destroy());
		await Promise.resolve();
		assert.deepEqual(visible, [true, false]);
		u.setSize({ width: 200, height: 200 });
		await Promise.resolve();
		assert.deepEqual(visible, [false, false]);
		u.setScale('x', { min: 1, max: 2 });
		await Promise.resolve();
		assert.deepEqual(visible, [true, true]);
	});

	it('refreshes filtered indices on a redraw that reuses line paths', async () => {
		let indices = null;
		const { u } = makePlot({ paths: true }, undefined, { filter: () => indices });
		try {
			await Promise.resolve();
			// The last series draws the last fill, even when its filter bypasses the cache.
			const p = u.series[2].points;
			const arcs = () => u.ctx.log.findLast(([op]) => op === 'fill').at(-1)[0].log
				.filter(([op]) => op === 'arc').flatMap(entry => entry.slice(1));
			const initial = arcs();
			assert.equal(initial.length, 3);
			const full = p._paths;
			indices = [0];
			u.redraw(false);
			await Promise.resolve();
			assert.deepEqual(arcs().map(a => a[0]), [initial[0][0]]);
			assert.equal(p._paths, full);
			indices = [2];
			u.redraw(false);
			await Promise.resolve();
			assert.deepEqual(arcs().map(a => a[0]), [initial[2][0]]);
			assert.equal(p._paths, full);
			indices = null;
			u.redraw(false);
			await Promise.resolve();
			assert.equal(arcs().length, 3);
			assert.equal(p._paths, full);
		}
		finally { u.destroy(); }
	});

	it('discards paths across data updates, full redraws, and changes that do not request reuse', async t => {
		const { u, data } = makePlot(undefined, { alpha: 1 });
		t.after(() => u.destroy());
		await Promise.resolve();
		for (const update of [
			() => u.setData(data),
			() => u.redraw(),
			() => u.redraw(true, true),
			() => u.setSeries(1, { show: true }),
			() => u.setSeries(1, { focus: true }),
		]) {
			u.batch(update);
			assert.deepEqual(paths(u), [null, null]);
			assert.deepEqual(pointPaths(u), [null, null]);
		}
	});

	for (const [name, focus, repaint] of [
		['redraw', undefined, u => u.redraw(false)],
		['axis refresh', undefined, u => u.redraw(false, true)],
		['dimming', { alpha: 0.3 }, (u, i) => u.setSeries(i, { focus: true })],
		['promotion', { alpha: 1, promote: true }, (u, i) => u.setSeries(i, { focus: true })],
	]) {
		for (const policy of [undefined, false]) {
			it(`${name}: paths=${policy ?? 'auto'}`, async t => {
				const { u, draws, pointDraws, data } = makePlot({ paths: policy }, focus);
				t.after(() => u.destroy());
				await Promise.resolve();
				assert.deepEqual(paths(u), [null, null]);
				assert.deepEqual(pointPaths(u), [null, null]);
				for (const i of [1, 2]) {
					repaint(u, i);
					await Promise.resolve();
					assert.equal(draws.length, i + 1);
					assert.equal(paths(u)[0], policy === false ? null : draws[i][0]);
					assert.equal(pointPaths(u)[0], policy === false ? null : pointDraws[i][0]);
				}
				for (const frames of [draws, pointDraws]) {
					assert.notEqual(frames[0][0], frames[1][0]);
					assert.equal(frames[1][0] === frames[2][0], policy !== false);
				}
				u.setData(data);
				await Promise.resolve();
				assert.notEqual(draws[3][0], draws[2][0]);
				assert.equal(paths(u)[0], policy === false ? null : draws[3][0]);
				assert.equal(pointPaths(u)[0], policy === false ? null : pointDraws[3][0]);
			});
		}
	}

	for (const [name, cache, retainPaths, retainData = true] of [
		['omitted', undefined, false],
		['empty object', {}, false],
		['paths retained', { paths: true }, true],
		['paths discarded', { paths: false }, false],
		['data retained', { data: true }, false],
		['data discarded', { data: false }, false, false],
		['only paths retained', { paths: true, data: false }, true, false],
		['both disabled', { paths: false, data: false }, false, false],
	]) {
		it(`retention: ${name}`, async () => {
			const { u, draws, pointDraws, data } = makePlot(cache, undefined, { filter: [1] });
			try {
				await Promise.resolve();
				const internalData = u._data;
				const cachedExtrema = extrema(u);
				for (let i = 0; i < 2; i++) {
					assert.equal(draws.length, i + 1);
					assert.ok(draws[i].every(path => path != null), 'paths exist during drawing');
					const retained = retainPaths || i == 1 && retainData && cache?.paths == null;
					paths(u).forEach((path, si) => assert.equal(path, retained ? draws[i][si] : null));
					assert.ok(pointDraws[i].every(path => path != null), 'point paths exist during drawing');
					pointPaths(u).forEach((path, si) => assert.equal(path, retained ? pointDraws[i][si] : null));
					if (retainData) {
						assert.equal(u.data, data);
						assert.equal(u._data, internalData);
					}
					else {
						assert.deepEqual(u.data, [[], [], []]);
						assert.equal(u._data, u.data);
						assert.notEqual(u.data, data);
					}
					assert.deepEqual(extrema(u), cachedExtrema);
					if (i == 0) {
						if (retainData)
							u.redraw(false);
						else
							u.setData(data);
						await Promise.resolve();
					}
				}
				draws[1].forEach((path, i) => {
					if (retainPaths && retainData) {
						assert.equal(path, draws[0][i]);
						assert.equal(pointDraws[1][i], pointDraws[0][i]);
					}
					else {
						assert.notEqual(path, draws[0][i]);
						assert.notEqual(pointDraws[1][i], pointDraws[0][i]);
					}
				});
			}
			finally {
				u.destroy();
			}
		});
	}
});
