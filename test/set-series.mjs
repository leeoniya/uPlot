import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const data = [[0, 1, 2], [10, 20, 30], [40, 50, 60], [70, 80, 90]];
const frame = () => new Promise(requestAnimationFrame);

async function plot(mode, alpha = 0.25, promote = false) {
	const hooks = [];
	const drawOrder = [];
	const publications = [];
	const ranges = [];
	let draws = 0;
	let legendRenders = 0;
	const u = new uPlot({
		mode, width: 200, height: 200, pxRatio: 1,
		padding: [0, 0, 0, 0],
		axes: [{ show: false }, { show: false }],
		focus: { alpha, promote },
		cursor: { sync: { key: `set-series-${mode}`, filters: { pub(type, self, i, opts) {
			if (type == 'setSeries')
				publications.push([i, opts.show]);
			return false;
		} } } },
		scales: {
			x: { time: false, range: () => { ranges.push('x'); return [0, 2]; } },
			...Object.fromEntries([1, 2, 3].map(i => [`y${i}`, {
				range: () => { ranges.push(`y${i}`); return [0, 100]; },
			}])),
		},
		series: [{}, ...[1, 2, 3].map(i => ({
			label: `Series ${i}`, stroke: 'red', points: { show: false },
			...(mode == 1 ? { scale: `y${i}` } : { facets: [{ scale: 'x' }, { scale: `y${i}` }] }),
		}))],
		hooks: {
			setSeries: [(self, i, opts) => hooks.push([i, opts.show])],
			draw: [() => draws++],
			drawSeries: [(u, si) => drawOrder.push(si)],
		},
	}, mode == 1 ? data : [null, ...data.slice(1).map(y => [data[0], y])], document.body);
	await frame();
	hooks.length = publications.length = ranges.length = drawOrder.length = 0;
	draws = 0;
	const order = u.legend.order;
	Object.defineProperty(u.legend, 'order', { get() { legendRenders++; return order; } });
	return { u, hooks, publications, ranges, drawOrder, get draws() { return draws; }, get legendRenders() { return legendRenders; } };
}

it('uses the published index only when the series matcher is absent', async t => {
	function mount(sync) {
		const u = new uPlot({
			width: 200, height: 200, series: [{}, {}, {}, {}],
			cursor: { sync: { key: t.name, setSeries: true, ...sync } },
		}, data, document.body);
		t.after(u.destroy);
		return u;
	}

	const eq = (a, b) => a === b;
	const source = mount();
	const peer = mount({ match: [eq, eq, undefined] });
	const mapped = mount({ match: [eq, eq, (sub, pub, i) => {
		assert.equal(sub, mapped);
		assert.equal(pub, source);
		return i == 1 ? 2 : i == 2 ? -1 : null;
	}] });
	await frame();
	assert.equal(source.cursor.sync.match.length, 2);
	const received = [];
	mapped.hooks.setSeries = [(u, i) => received.push(i)];
	for (const i of [1, 2, 3]) {
		source.setSeries(i, { focus: true }, true, true);
		assert.equal(peer.focus.idx, i);
	}
	assert.deepEqual(received, [2, null]);
	assert.equal(mapped.focus.idx, null);
});

for (const mode of [1, 2]) {
	describe(`setSeries target selection in mode ${mode}`, () => {
		it('targets one Y series and reads unrelated entries only for one synchronous legend render', async () => {
			const f = await plot(mode);
			const { u, hooks, publications, ranges } = f;
			const descriptors = [1, 3].map(i => Object.getOwnPropertyDescriptor(u.series, i));
			const reads = [0, 0];
			try {
				[1, 3].forEach((i, j) => Object.defineProperty(u.series, i, {
					configurable: true, enumerable: true,
					get() { reads[j]++; return descriptors[j].value; },
				}));
				u.setSeries(2, { show: false }, true, true);

				[1, 3].forEach((i, j) => Object.defineProperty(u.series, i, descriptors[j]));
				assert.ok(reads.every(n => n <= 1), 'at most one read per unrelated series');
				assert.equal(f.legendRenders, 1, 'the completed visibility change renders synchronously');
				assert.equal(f.draws, 0, 'canvas drawing still waits for the normal commit');
				assert.deepEqual(u.series.slice(1).map(s => s.show), [true, false, true]);
				assert.deepEqual(hooks, [[2, false]]);
				assert.deepEqual(publications, [[2, false]]);
				await frame();
				assert.equal(f.draws, 1);
				assert.equal(f.legendRenders, 1);
				assert.equal(ranges.includes('y2'), true, 'the selected Y scale is invalidated');
				assert.equal(ranges.includes('x'), mode == 2, 'mode 2 also invalidates the X facet');
				assert.deepEqual([...u.root.querySelectorAll('tbody tr')].slice(-3).map(tr => tr.classList.contains('u-off')), [false, true, false]);
			}
			finally {
				[1, 3].forEach((i, j) => Object.defineProperty(u.series, i, descriptors[j]));
				u.destroy();
			}
		});

		for (const index of [null, undefined]) {
			it(`changes every Y series, but not series zero, for index ${index}`, async () => {
				const f = await plot(mode);
				const { u, hooks, publications } = f;
				const zeroShow = u.series[0].show;
				try {
					u.setSeries(index, { show: false }, true, true);
					assert.equal(u.series[0].show, zeroShow);
					assert.deepEqual(u.series.slice(1).map(s => s.show), [false, false, false]);
					assert.deepEqual(hooks, [[index, false]]);
					assert.deepEqual(publications, [[index, false]]);
					await frame();
					assert.equal(f.draws, 1);
					assert.equal(f.legendRenders, 1);
					u.setSeries(index, { show: true });
					assert.deepEqual(u.series.slice(1).map(s => s.show), [true, true, true]);
					await frame();
					assert.equal(f.draws, 2);
					assert.equal(f.legendRenders, 2);
					u.setSeries(index, { show: true });
					await frame();
					assert.equal(f.draws, 3);
					assert.equal(f.legendRenders, 2, 'an unchanged all-series request needs no legend render');
				}
				finally { u.destroy(); }
			});
		}

		it('ignores zero, fractional, and out-of-range targets without notifications', async () => {
			const f = await plot(mode);
			const { u, hooks, publications, ranges } = f;
			const indices = [0, -1, 1.5, u.series.length, NaN, Infinity];
			try {
				for (const index of indices)
					u.setSeries(index, { show: false }, true, true);
				assert.deepEqual(u.series.slice(1).map(s => s.show), [true, true, true]);
				assert.deepEqual(hooks, []);
				assert.deepEqual(publications, []);
				await frame();
				assert.equal(f.draws, 0);
				assert.equal(f.legendRenders, 0);
				assert.deepEqual(ranges, []);
			}
			finally { u.destroy(); }
		});

		it('syncs shared indices and ignores missing series on either chart', async t => {
			function mount(ys) {
				const u = new uPlot({
					mode, width: 200, height: 200,
					scales: { x: { time: false } },
					cursor: { sync: { key: `unequal-series-${mode}`, setSeries: true } },
					series: [{}, ...ys.map(() => ({ stroke: 'red' }))],
				}, mode == 1 ? [data[0], ...ys] : [null, ...ys.map(y => [data[0], y])], document.body);
				t.after(() => u.destroy());
				return u;
			}

			const small = mount([data[1]]);
			const large = mount([data[1], data[2]]);
			await frame();
			const received = [];
			small.hooks.setSeries = [(u, i) => received.push(i)];

			small.setSeries(2, { show: false }, true, true);
			assert.equal(large.series[2].show, true, 'a missing local target cannot hide a peer series');

			large.setSeries(1, { focus: true }, true, true);
			large.setSeries(2, { focus: true }, true, true);
			large.setSeries(2, { show: false }, true, true);
			assert.equal(large.series[2].show, false);
			assert.equal(small.focus.idx, 1, 'unmatched focus leaves the previous focus intact');
			assert.equal(small.series[1].show, true);
			assert.deepEqual(received, [1]);

			large.setSeries(null, { focus: true }, true, true);
			assert.equal(small.focus.idx, null);
			small.setSeries(1, { show: false }, true, true);
			assert.equal(large.series[1].show, false);
		});

		it('retains hook suppression and opt-in sync publication', async () => {
			const { u, hooks, publications } = await plot(mode);
			try {
				u.setSeries(2, { show: false }, false, true);
				assert.deepEqual(hooks, []);
				assert.deepEqual(publications, [[2, false]]);
				u.setSeries(2, { show: true });
				assert.deepEqual(hooks, [[2, true]]);
				assert.deepEqual(publications, [[2, false]]);
				await frame();
			}
			finally { u.destroy(); }
		});

		it('retains invalidation, drawing, and notifications for unchanged visibility', async () => {
			const f = await plot(mode);
			const { u, hooks, publications, ranges } = f;
			try {
				u.setSeries(2, { show: true }, true, true);
				assert.deepEqual(hooks, [[2, true]]);
				assert.deepEqual(publications, [[2, true]]);
				await frame();
				assert.equal(f.draws, 1);
				assert.equal(ranges.includes('y2'), true);
				assert.equal(ranges.includes('x'), mode == 2);
				assert.equal(f.legendRenders, 0);
			}
			finally { u.destroy(); }
		});

		it('skips legend rendering for a series that is already hidden', async () => {
			const f = await plot(mode);
			const { u, hooks, publications } = f;
			try {
				u.setSeries(2, { show: false }, true, true);
				await frame();
				assert.equal(f.legendRenders, 1);
				u.setSeries(2, { show: false }, true, true);
				await frame();
				assert.equal(f.legendRenders, 1);
				assert.equal(f.draws, 2);
				assert.deepEqual(hooks, [[2, false], [2, false]]);
				assert.deepEqual(publications, hooks);
			}
			finally { u.destroy(); }
		});

		it('dims without changing paint order by default', async () => {
			const f = await plot(mode);
			try {
				f.u.setSeries(1, { focus: true });
				await frame();
				assert.deepEqual(f.drawOrder, [1, 2, 3]);
				assert.deepEqual(f.u.series.slice(1).map(s => s.alpha), [1, 0.25, 0.25]);
			}
			finally { f.u.destroy(); }
		});

		it('redraws changed focus at full opacity when promotion is enabled', async () => {
			const f = await plot(mode, 1, true);
			try {
				for (const [si, order] of [[1, [2, 3, 1]], [2, [1, 3, 2]], [2, []], [null, [1, 2, 3]], [null, []]]) {
					f.drawOrder.length = 0;
					f.u.setSeries(si, { focus: true });
					assert.equal(f.u.focus.idx, si);
					await frame();
					assert.deepEqual(f.drawOrder, order);
					assert.deepEqual(f.u.series.slice(1).map(s => s.alpha), [1, 1, 1]);
				}
				assert.equal(f.draws, 3);
			}
			finally { f.u.destroy(); }
		});

		it('still renders changed focus and explicit values with unchanged visibility', async () => {
			const f = await plot(mode);
			const { u, hooks, publications } = f;
			try {
				u.setSeries(2, { focus: true, show: true }, true, true);
				assert.equal(u.focus.idx, 2);
				assert.deepEqual(hooks, [[2, true]]);
				assert.deepEqual(publications, hooks);
				await frame();
				assert.equal(f.legendRenders, 1);
				assert.deepEqual([...u.root.querySelectorAll('tbody tr')].slice(-3).map(tr => tr.style.opacity), ['', '', '']);
								assert.deepEqual([...u.root.querySelectorAll('tbody tr')].slice(-3).map(tr => tr.classList.contains('u-focus')), [false, true, false]);
				u.setSeries(2, { focus: true, show: true });
				await frame();
				assert.equal(f.legendRenders, 1);
				assert.equal(f.draws, 2);
				u.setLegend({ idx: 1 });
				await frame();
				assert.equal(f.legendRenders, 2);
			}
			finally { u.destroy(); }
		});

		it('renders each visibility change synchronously and skips later no-op requests', async () => {
			const f = await plot(mode);
			const { u } = f;
			try {
				u.setSeries(2, { show: false });
				u.setSeries(2, { show: true });
				u.setSeries(2, { show: true });
				u.setSeries(0, { show: false });
				assert.equal(f.legendRenders, 2);
				await frame();
				assert.equal(f.legendRenders, 2);
				assert.equal(f.draws, 1);
				assert.deepEqual([...u.root.querySelectorAll('tbody tr')].slice(-3).map(tr => tr.classList.contains('u-off')), [false, false, false]);
			}
			finally { u.destroy(); }
		});
	});
}
