import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { barRects as rects, drawnPaths, recordPaths } from '../helpers/bar-paths.mjs';
import { rangeY } from '../../src/rangeY.js';

import { barChartPlugin } from '../../demos/lib/barChartPlugin.js';
import { distr, SPACE_BETWEEN, SPACE_AROUND, SPACE_EVENLY } from '../../demos/lib/distr.js';

describe('barChartPlugin', () => {
	const measureHook = Symbol.for('uplot.test.axisMeasure');
	let plots, originalOffscreenCanvas;

	// The commit rebuilds bar geometry, then the plugin refreshes stationary hits in a microtask.
	const settleHover = () => new Promise(queueMicrotask);

	beforeEach(() => {
		plots = new Set();

		originalOffscreenCanvas = globalThis.OffscreenCanvas;
		globalThis.OffscreenCanvas = class {
			constructor(width, height) {
				this.width = width;
				this.height = height;
				this.ctx = {
					canvas: this,
					clearRect() {},
					fillRect() {},
					getImageData() {
						const data = { royalblue: [65, 105, 225, 255], darkorange: [255, 140, 0, 255] }[this.fillStyle];
						assert.ok(data, `missing color fixture: ${this.fillStyle}`);
						return { data };
					},
					log: [],
					set font(value) { this.log.push(['font', value]); },
					get font() { return this.log.at(-1)[1]; },
					measureText(text) {
						const font = this.log.at(-1)[1];
						globalThis[measureHook]?.({ text: String(text), font, ctx: this });
						const size = parseFloat(font);
						return { width: String(text).length * size / 2, actualBoundingBoxAscent: size * .8, actualBoundingBoxDescent: size * .2 };
					},
				};

			}
			getContext(type) {
				assert.equal(type, '2d');
				return this.ctx;
			}
		};
	});
	afterEach(() => {
		try {
			for (const u of plots)
				u.destroy();
		}
		finally {
			delete globalThis[measureHook];
			if (originalOffscreenCanvas === undefined)
				delete globalThis.OffscreenCanvas;
			else
				globalThis.OffscreenCanvas = originalOffscreenCanvas;
		}
	});

	function mount(data, options = {}, chartOptions = {}, plugin = barChartPlugin(options)) {
		const measurements = [];
		const u = new uPlot({
			width: 700,
			height: 450,
			pxRatio: 1,
			series: [{}, { fill: 'royalblue' }],
			legend: { show: false },
			...chartOptions,
			plugins: [plugin, {
				hooks: {
					draw: recordPaths,
					init(u) {
						// Select the current chart before measurement on every layout, even with cached global contexts.
						for (const axis of u.axes) {
							const space = axis.space;
							axis.space = (...args) => {
								globalThis[measureHook] = entry => measurements.push(entry);
								return space(...args);
							};
						}
					},
				},
			}],
		}, data, document.body);
		plots.add(u);
		return { u, plugin, measurements };
	}

	function destroy(u) {
		u.destroy();
		plots.delete(u);
	}

	const width = (u, label, axisIdx = 0) => label == null ? 0 : Math.max(...String(label).split('\n').map(line => line.length)) * parseFloat(u.axes[axisIdx].font[0]) / 2 / u.pxRatio;
	const fullLabels = u => u.data[0];


	function assertCategories(u, labels, horizontal = false) {
		assert.equal(u.mode, 1);
		assert.equal(u.scales.x.time, false);
		assert.equal(u.scales.x.distr, 2);
		assert.equal(u.scales.x.ori, horizontal ? 1 : 0);
		assert.equal(u.scales.x.dir, horizontal ? -1 : 1);
		assert.equal(u.axes[0].side, horizontal ? 3 : 2);
		assert.equal(u.axes[1].scale, 'y');
		const { min, max } = u.scales.x;
		assert.ok(Number.isFinite(min) && Number.isFinite(max) && max > min);
		if (labels.length == 0)
			assert.deepEqual([min, max], [-.5, .5]);
		else {
			const firstCenter = labels.length === 1 ? .5
							: Math.round(.2 / labels.length * 1e6) / 1e6 + Math.round(.6 / labels.length * 1e6) / 2e6;
			assert.ok(Math.abs(-min / (max - min) - firstCenter) < 1e-12);
			if (labels.length > 1)
				assert.ok(Math.abs((labels.length - 1 - min) / (max - min) - (1 - firstCenter)) < 1e-12);
		}
		assert.deepEqual(u.axes[0]._splits ?? [], labels.map((_, i) => i));
		assert.deepEqual(u.axes[0]._values ?? [], labels);
	}

	function assertMetrics(u, plugin) {
		const labels = u.axes[0]._values ?? [];
		const label = labels.reduce((longest, next) => width(u, next) > width(u, longest) ? next : longest, '');
		assert.deepEqual(plugin._controls.getLabelMetrics(), { label, width: width(u, label) });
	}

	function assertLayout(u, inset = 8) {
		const axis = u.axes[0];
		const rotation = axis._rotate;
		const radians = Math.abs(rotation) * Math.PI / 180;
		const sin = Math.sin(radians);
		const cos = Math.cos(radians);
		const height = axis.font[1] / u.pxRatio;
		const labels = axis._values ?? [];
		const longest = Math.max(0, ...labels.map(label => width(u, label)));
		const labelHeight = rotation === 0 ? height : longest * sin + height / 2 * cos;
		assert.equal(axis._size, Math.ceil(axis.ticks.size + axis.gap + labelHeight));
		assert.ok(u._padding.every(pad => pad >= inset));
		for (const [i, label] of labels.entries()) {
			const near = height / 2 * sin;
			const far = width(u, label) * cos + near;
			const left = rotation === 0 ? width(u, label) / 2 : rotation > 0 ? far : near;
			const right = rotation === 0 ? width(u, label) / 2 : rotation < 0 ? far : near;
			const center = u.valToPos(axis._splits[i], 'x', true) / u.pxRatio;
			assert.ok(center >= left + inset - .5 / u.pxRatio, `label ${i} clears the left edge`);
			assert.ok(u.width - center >= right + inset - .5 / u.pxRatio, `label ${i} clears the right edge`);
		}
		assert.ok(u.bbox.width > 0 && u.bbox.height > 0);
	}

	const drawnValues = u => u.ctx.log.slice(u.ctx.log.findLastIndex(entry => entry[0] === 'clearRect'))
		.filter(entry => entry[0] === 'fillText').flatMap(entry => entry.slice(1).map(args => args[0]));

	for (const orientation of ['vertical', 'horizontal']) {
		for (const percent of [false, true]) {
			it(`draws native mixed-sign segment values ${percent ? 'without percent totals' : 'and accumulated totals'} (${orientation})`, async () => {
				const data = [['A', 'B'], [4, -4], [5, -6], [-3, 2]];
				const original = structuredClone(data);
				const { u, plugin } = mount(data, { orientation, showValues: true }, {
					width: 900, height: 800,
					axes: [{ show: false }, { show: false }],
					series: [{}, {}, {}, {}],
					stack: { groups: [{ series: [1, 3, 2], dir: 0 }], percent },
					scales: { y: { range: percent ? [-1, 1] : [-20, 20] } },
				});
				await Promise.resolve();
				const expected = percent ? ['44.4%', '-40%', '55.6%', '-60%', '-100%', '100%']
					: ['4', '-4', '5', '-6', '-3', '2', '9', '-3', '2', '-10'];
				assert.deepEqual(drawnValues(u).sort(), expected.sort());
				u.setSeries(2, { show: false });
				await Promise.resolve();
				const hidden = percent ? ['100%', '-100%', '-100%', '100%']
					: ['4', '-4', '-3', '2', '4', '-3', '2', '-4'];
				assert.deepEqual(drawnValues(u).sort(), hidden.sort(), 'hidden series change native shares and totals');
				plugin._controls.setShowValues(false);
				await Promise.resolve();
				assert.deepEqual(drawnValues(u), []);
				plugin._controls.setShowValues(true);
				await Promise.resolve();
				assert.deepEqual(drawnValues(u).sort(), hidden.sort());
				assert.equal(u.data, data);
				assert.deepEqual(data, original);
				u.setData([[], [], [], []]);
				await Promise.resolve();
				assert.deepEqual(drawnValues(u), []);
			});
		}
	}

	for (const orientation of ['vertical', 'horizontal']) {
		for (const mode of ['grouped', 'value', 'percent']) {
			it(`draws native ${mode} labels and totals with arbitrary stack order, sparse data, and hidden members (${orientation})`, async () => {
				const data = [['A', 'B', 'C'], [2, null, -4], [3, 6, null], [6, 2, -4], [1, undefined, -2]];
				const original = structuredClone(data);
				const { u } = mount(data, { orientation, showValues: true }, {
					width: 1200, height: 1200,
					axes: [{ show: false }, { show: false }],
					series: [{}, {}, {}, { show: false }, {}],
					stack: { groups: mode == 'grouped' ? [] : [{ series: [4, 2], dir: 0 }, { series: [3, 1], dir: 0 }], percent: mode == 'percent' },
					scales: { y: { range: mode == 'percent' ? [-1, 1] : [-12, 12] } },
				});
				await Promise.resolve();
				const hidden = mode == 'percent' ? ['100%', '-100%', '75%', '100%', '25%', '-100%']
					: ['2', '-4', '3', '6', '1', '-2'];
				if (mode == 'value')
					hidden.push('4', '6', '-2', '2', '-4');
				assert.deepEqual(drawnValues(u).sort(), hidden.sort(), 'each visible stack has its own shares or totals');
				u.setSeries(3, { show: true });
				await Promise.resolve();
				const visible = mode == 'percent' ? ['25%', '-50%', '75%', '100%', '75%', '100%', '-50%', '25%', '-100%']
					: ['2', '-4', '3', '6', '6', '2', '-4', '1', '-2'];
				if (mode == 'value')
					visible.push('4', '6', '-2', '8', '2', '-8');
				assert.deepEqual(drawnValues(u).sort(), visible.sort(), 'showing a member updates only its stack totals and shares');
				assert.equal(u.data, data);
				assert.deepEqual(data, original);
			});
		}
	}

	for (const orientation of ['vertical', 'horizontal']) {
		for (const sign of [1, -1]) {
			it(`retains native totals for zero-pixel end segments (${orientation}, sign ${sign})`, async () => {
				const { u } = mount([['A', 'B'], [100.4 * sign, .1 * sign], [.2 * sign, .1 * sign]], { orientation, showValues: true }, {
					axes: [{ show: false }, { show: false }], series: [{}, {}, {}],
					stack: { groups: [{ series: [1, 2], dir: 0 }] },
					scales: { y: { range: [-1000, 1000] } },
				});
				await Promise.resolve();
				const size = orientation === 'horizontal' ? 2 : 3;
				assert.ok(rects(u, 2).every(rect => rect[size] === 0), 'outer segments round to zero pixels');
				assert.deepEqual(drawnValues(u).sort(), sign > 0 ? ['0.2', '101'] : ['-0.2', '-101']);
			});
		}
	}

	it('validates show values, supports pre-mount changes, and skips unchanged or destroyed redraws', async () => {
		for (const showValues of [null, 0, 1, 'true'])
			assert.throws(() => barChartPlugin({ showValues }), TypeError);
		const plugin = barChartPlugin();
		plugin._controls.setShowValues(true);
		const { u } = mount([['A'], [5]], {}, {
			axes: [{ show: false }, { show: false }], scales: { y: { range: [0, 10] } },
		}, plugin);
		await Promise.resolve();
		assert.deepEqual(drawnValues(u), ['5']);
		let redraws = 0;
		u.redraw = () => redraws++;
		plugin._controls.setShowValues(true);
		assert.throws(() => plugin._controls.setShowValues(1), TypeError);
		assert.equal(redraws, 0);
		destroy(u);
		plugin._controls.setShowValues(false);
		assert.equal(redraws, 0);
	});

	describe('bar hover', () => {

		const enter = u => u.over.dispatchEvent(new MouseEvent('mouseenter'));
		const leave = u => u.over.dispatchEvent(new MouseEvent('mouseleave'));
		function hoverRect(u, seriesIdx, rectIdx) {
			const [x, y, width, height] = rects(u, seriesIdx)[rectIdx];
			const left = (x - u.bbox.left) / u.pxRatio;
			const top = (y - u.bbox.top) / u.pxRatio;
			u.setCursor({ left: left + width / u.pxRatio / 2, top: top + height / u.pxRatio / 2 });
			return { left, top, width: width / u.pxRatio, height: height / u.pxRatio };
		}

		for (const orientation of ['vertical', 'horizontal']) {
			for (const mode of ['grouped', 'value', 'percent']) {
				it(`keeps trailing ignored lines out of ${mode} slots, labels, stacks, and bar hover (${orientation})`, async () => {
					const horizontal = orientation === 'horizontal';
					const data = [['A', 'B'], [2, -3], [4, -5], [8, 9], [7, 6]];
					const original = structuredClone(data);
					const chartOptions = () => ({
						axes: [{ show: false }, { show: false }], series: [{}, {}, {}],
						stack: { groups: mode === 'grouped' ? [] : [{ series: [2, 1], dir: 0 }], percent: mode === 'percent' },
						scales: { y: { range: mode === 'percent' ? [-1, 1] : [-10, 10] }, line: { ori: horizontal ? 0 : 1, range: [0, 10] } },
					});
					const reference = mount(data.slice(0, 3), { orientation, showValues: true }, chartOptions()).u;
					const opts = chartOptions();
					const linePaths = uPlot.paths.linear();
					opts.cache = { paths: true };
					opts.series.push({ scale: 'line', paths: linePaths, stroke: 'darkorange', width: 2, points: { show: true } }, { scale: 'line', stroke: 'royalblue' });
					const { u } = mount(data, { orientation, ignore: [3, 4], showValues: true }, opts);
					await Promise.resolve();
					const line = drawnPaths.get(u.series[3]);
					u.redraw(false);
					await Promise.resolve();
					assert.notEqual(drawnPaths.get(u.series[3]), line, 'redraw(false) also rebuilds the ignored line');
					enter(u);
					assert.equal(u.series[3].paths, linePaths);
					assert.equal(u.series[3].points.show(u, 3), true);
					assert.ok(drawnPaths.get(u.series[3]).stroke.log.some(entry => entry[0] === 'lineTo'), 'ignored series still renders its line');
					assert.ok(drawnPaths.get(u.series[3].points).fill.log.some(entry => entry[0] === 'arc'), 'ignored points still render');
					assert.ok(u.series.slice(1).every(s => s._paths === null && s.points._paths === null), 'the plugin disables path retention chart-wide');
					assert.deepEqual(drawnValues(u), drawnValues(reference), 'ignored lines have no bar value labels or totals');
					for (const si of [1, 2]) {
						assert.deepEqual(rects(u, si), rects(reference, si), 'ignored lines consume no bar or stack slots');
						assert.deepEqual(u._data[si], reference._data[si]);
						if (mode !== 'grouped')
							assert.deepEqual(u._base[si], reference._base[si]);
						for (const di of [0, 1]) {
							hoverRect(u, si, di);
							assert.deepEqual(u.cursor.idxs, [di, si === 1 ? di : null, si === 2 ? di : null, null, null]);
						}
					}
					for (const si of [3, 4]) {
						assert.deepEqual(u._data[si], data[si], 'ignored data is not stacked or normalized');
						const category = u.valToPos(0, 'x'), value = u.valToPos(data[si][0], 'line');
						u.setCursor(horizontal ? { left: value, top: category } : { left: category, top: value });
						assert.equal(u.cursor.idxs[si], null);
						assert.equal(u.cursor.points.bbox(u, si).width, 0);
						assert.equal(u.cursor.points.bbox(u, si).height, 0);
						u.setSeries(si, { show: false });
					}
					await Promise.resolve();
					for (const si of [1, 2])
						assert.deepEqual(rects(u, si), rects(reference, si), 'hiding ignored lines does not redistribute bars');
					assert.equal(u.data, data);
					assert.deepEqual(data, original);
				});
			}
		}

		it('supports programmatic hover before pointer entry and after pointer leave', async () => {
			const { u } = mount([['A', 'B'], [4, 2]]);
			await Promise.resolve();
			hoverRect(u, 1, 0);
			assert.deepEqual(u.cursor.idxs, [0, 0]);
			enter(u);
			leave(u);
			hoverRect(u, 1, 1);
			assert.deepEqual(u.cursor.idxs, [1, 1]);
		});

		it('tracks entry before an earlier non-capturing handler redraws under a stationary cursor', async () => {
			const { u, plugin } = mount([['A'], [4]], {}, {
				scales: { y: { range: [0, 10] } },
				hooks: { init: [u => {
					u.over.addEventListener('mouseenter', () => {
						u.setCursor({ left: u.bbox.width / u.pxRatio * .25, top: u.valToPos(2, 'y') });
						assert.deepEqual(u.cursor.idxs, [0, 0]);
						plugin._controls.setGroupWidth(.1);
					});
				}] },
			});
			await Promise.resolve();
			enter(u);
			await settleHover();
			assert.deepEqual(u.cursor.idxs, [null, null]);
			assert.ok(u.over.querySelector('.u-cursor-pt').classList.contains('u-off'));
		});

		for (const orientation of ['vertical', 'horizontal']) {
			for (const pxRatio of [1, 1.5, 2]) {
				it(`matches ${orientation} bar bounds at DPR ${pxRatio}, preserving sparse data IDs`, async () => {
					const { u } = mount([['A', 'B', 'C', 'D'], [4, null, -6, 0]], { orientation }, { pxRatio });
					await Promise.resolve();
					enter(u);
					const emptyBox = u.cursor.points.bbox(u, 1);
					const hits = [];
					for (const [rectIdx, dataIdx] of [[0, 0], [1, 2]]) {
						const bbox = hoverRect(u, 1, rectIdx);
						assert.deepEqual(u.cursor.idxs, [dataIdx, dataIdx]);
						const actual = u.cursor.points.bbox(u, 1);
						hits.push([actual, { ...actual }]);
						for (const key of Object.keys(bbox))
							assert.equal(actual[key], bbox[key]);
					}
					u.setCursor({ left: 0, top: 0 });
					assert.deepEqual(u.cursor.idxs, [null, null], 'zero-sized placeholders cannot hover');
					for (const [box, before] of hits)
						assert.deepEqual(box, before, 'later hits and misses preserve published bounds');
					assert.equal(u.cursor.points.bbox(u, 1), emptyBox, 'misses reuse the empty bounding box');
					assert.equal(emptyBox.width, 0);
					assert.equal(u.over.querySelector('.u-cursor-pt').style.borderRadius, 'unset');
				});
			}
		}

		for (const orientation of ['vertical', 'horizontal']) {
			for (const pxRatio of [1, 2]) {
				it(`refreshes stationary highlight geometry after resize, width, visibility, and DPR changes (${orientation}, DPR ${pxRatio})`, async () => {
					const { u, plugin } = mount([['A', 'B', 'C'], [4, 4, 4], [4, 4, 4]], { orientation }, {
						pxRatio, series: [{}, {}, {}], scales: { y: { range: [0, 10] } },
					});
					await Promise.resolve();
					enter(u);
					hoverRect(u, 1, 1);
					const pt = u.over.querySelector('.u-cursor-pt');
					function assertHighlight() {
						const [x, y, width, height] = rects(u, 1)[1];
						assert.deepEqual(u.cursor.idxs, [1, 1, null]);
						assert.ok(!pt.classList.contains('u-off'));
						assert.equal(parseFloat(pt.style.width), width / u.pxRatio);
						assert.equal(parseFloat(pt.style.height), height / u.pxRatio);
						assert.equal(pt.style.transform, `translate(${(x - u.bbox.left) / u.pxRatio}px,${(y - u.bbox.top) / u.pxRatio}px)`);
					}
					assertHighlight();
					for (const change of [
						() => u.setSize({ width: 760, height: 480 }),
						() => plugin._controls.setGroupWidth(.8),
						() => u.setSeries(2, { show: false }),
						() => u.setPxRatio(pxRatio === 1 ? 2 : 1),
					]) {
						change();
						await settleHover();
						assertHighlight();
						hoverRect(u, 1, 1);
						assertHighlight();
					}
				});
			}
		}

		function assertHit(u, x, y, seriesIdx = null, dataIdx = null) {
			u.setCursor({ left: (x - u.bbox.left) / u.pxRatio, top: (y - u.bbox.top) / u.pxRatio });
			assert.deepEqual(u.cursor.idxs, u.series.map((_, si) => si === 0 || si === seriesIdx ? dataIdx : null));
		}

		for (const orientation of ['vertical', 'horizontal']) {
			for (const pxRatio of [1, 1.5, 2]) {
				const pos = orientation === 'horizontal' ? 1 : 0;
				for (const neighbor of [2, null, 0]) {
					it(`hits the full-width trailing edge beside a ${neighbor} neighbor (${orientation}, DPR ${pxRatio})`, async () => {
						const { u } = mount([['A', 'B'], [8, neighbor]], { orientation, bars: { size: [1] } }, {
							pxRatio, scales: { y: { range: [0, 10] } },
						});
						await Promise.resolve();
						const first = rects(u, 1)[0];
						const point = [0, 0];
						point[pos] = first[pos] + first[pos + 2];
						point[1 - pos] = u.valToPos(4, 'y', true);
						assertHit(u, ...point, 1, 0);
					});
				}

				it(`prefers the nearest category at an exact full-width shared edge (${orientation}, DPR ${pxRatio})`, async () => {
					const { u } = mount([['A', 'B'], [8, 2]], { orientation, bars: { size: [1] } }, {
						pxRatio, scales: { y: { range: [0, 10] } },
					});
					await Promise.resolve();
					const [first, second] = rects(u, 1);
					const point = [0, 0];
					point[pos] = first[pos] + first[pos + 2];
					assert.equal(point[pos], second[pos], 'the native rectangles share this edge exactly');
					point[1 - pos] = u.valToPos(1, 'y', true);
					// Equidistant category centers round toward the later category, which wins if it contains the point.
					assertHit(u, ...point, 1, 1);
				});

				it(`hits just inside the full-width middle bar despite category rounding (${orientation}, DPR ${pxRatio})`, async () => {
					const { u } = mount([['A', 'B', 'C'], [2, 8, 2]], { orientation, bars: { size: [1] } }, {
						pxRatio, scales: { y: { range: [0, 10] } },
					});
					await Promise.resolve();
					const middle = rects(u, 1)[1];
					const point = [0, 0];
					point[pos] = middle[pos] + .00001;
					point[1 - pos] = u.valToPos(4, 'y', true);
					assertHit(u, ...point, 1, 1);
				});
			}
		}

		for (const orientation of ['vertical', 'horizontal']) {
			for (const [distribution, barDistribution, pxRatio] of [
				[SPACE_BETWEEN, SPACE_EVENLY, 1],
				[SPACE_AROUND, SPACE_BETWEEN, 1.5],
				[SPACE_EVENLY, SPACE_AROUND, 2],
			]) {
				it(`hits edges but not gaps for distributions ${distribution}/${barDistribution} (${orientation}, DPR ${pxRatio})`, async () => {
					const { u } = mount([[], [], []], {
						orientation, distribution, barDistribution, barWidth: .55, bars: { size: [.65] },
					}, { pxRatio, series: [{}, {}, {}], scales: { y: { range: [0, 10] } } });
					await Promise.resolve();
					enter(u);
					const pos = orientation === 'horizontal' ? 1 : 0;
					const size = pos + 2;
					for (const count of [4, 1]) {
						u.setData([Array.from({ length: count }, (_, i) => `Category ${i}`), Array(count).fill(4), Array(count).fill(6)]);
						await Promise.resolve();
						const groups = [rects(u, 1), rects(u, 2)];
						for (let di = 0; di < count; di++) {
							for (const si of [1, 2]) {
								const rect = groups[si - 1][di];
								const point = [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2];
								assertHit(u, ...point, si, di);
								for (const edge of [rect[pos], rect[pos] + rect[size]]) {
									point[pos] = edge;
									assertHit(u, ...point, si, di);
								}
								for (const outside of [rect[pos] - 1, rect[pos] + rect[size] + 1]) {
									point[pos] = outside;
									assertHit(u, ...point);
								}
							}
							const first = groups[0][di], last = groups[1][di];
							const point = [first[0] + first[2] / 2, first[1] + first[3] / 2];
							point[pos] = (first[pos] + first[size] + last[pos]) / 2;
							assertHit(u, ...point);
							if (di + 1 < count) {
								point[pos] = (last[pos] + last[size] + groups[0][di + 1][pos]) / 2;
								assertHit(u, ...point);
							}
						}
						const [x, y, w, h] = groups[0][0];
						const point = [x + w / 2, y + h / 2];
						point[1 - pos] = (orientation === 'horizontal' ? u.bbox.left : u.bbox.top) + u.valToPos(9, 'y') * pxRatio;
						assertHit(u, ...point);
					}
				});
			}

			it(`hits plot-edge bars and rejects coordinates outside the plot (${orientation})`, async () => {
				const { u } = mount([['A', 'B', 'C'], [4, 4, 4]], {
					orientation, distribution: SPACE_BETWEEN,
				}, { scales: { y: { range: [0, 10] } } });
				await Promise.resolve();
				enter(u);
				const pos = orientation === 'horizontal' ? 1 : 0;
				const origin = pos === 0 ? u.bbox.left : u.bbox.top;
				const extent = pos === 0 ? u.bbox.width : u.bbox.height;
				for (const di of [0, 2]) {
					const [x, y, w, h] = rects(u, 1)[di];
					const point = [x + w / 2, y + h / 2];
					point[pos] = origin + (di === 0 ? 0 : extent);
					assertHit(u, ...point, 1, di);
					point[pos] += di === 0 ? -1 : 1;
					assertHit(u, ...point);
				}
			});

			it(`finds hundreds of sparse rectangles without mixing categories (${orientation})`, async () => {
				const xs = Array.from({ length: 120 }, (_, i) => `Item ${i}`);
				const data = [xs, ...Array.from({ length: 4 }, (_, si) => xs.map((_, di) => (di + si) % 11 === 0 ? null : si + 2))];
				const { u } = mount(data, { orientation, distribution: SPACE_EVENLY }, {
					width: orientation === 'vertical' ? 3600 : 700,
					height: orientation === 'horizontal' ? 3600 : 450,
					pxRatio: 1.5, series: [{}, {}, {}, {}, {}],
				});
				await Promise.resolve();
				enter(u);
				let hits = 0;
				for (let si = 1; si < data.length; si++) {
					let ri = 0;
					for (let di = 0; di < xs.length; di++) {
						if (data[si][di] == null)
							continue;
						hoverRect(u, si, ri++);
						assert.deepEqual(u.cursor.idxs, u.series.map((_, idx) => idx === 0 || idx === si ? di : null));
						hits++;
					}
				}
				assert.ok(hits > 400);
			});
		}

		it('updates stationary hits when width changes move a bar away from or under the pointer', async () => {
			const { u, plugin } = mount([['A'], [4]], {}, { scales: { y: { range: [0, 10] } } });
			await Promise.resolve();
			enter(u);
			u.setCursor({ left: u.bbox.width / u.pxRatio * .25, top: u.valToPos(2, 'y') });
			const pt = u.over.querySelector('.u-cursor-pt');
			assert.deepEqual(u.cursor.idxs, [0, 0]);
			for (const width of [.1, .6]) {
				plugin._controls.setGroupWidth(width);
				await settleHover();
				assert.deepEqual(u.cursor.idxs, width === .1 ? [null, null] : [0, 0]);
				assert.equal(pt.classList.contains('u-off'), width === .1);
			}
		});

		it('refreshes stationary hits after bar-width changes, sparse data replacements, and visibility changes', async () => {
			const { u, plugin } = mount([['A'], [4]], {}, { scales: { y: { range: [0, 10] } } });
			await Promise.resolve();
			enter(u);
			u.setCursor({ left: u.bbox.width / u.pxRatio * .25, top: u.valToPos(2, 'y') });
			const cursor = { left: u.cursor.left, top: u.cursor.top };
			const pt = u.over.querySelector('.u-cursor-pt');
			for (const [change, hit] of [
				[() => plugin._controls.setBarWidth(.2), false],
				[() => plugin._controls.setBarWidth(1), true],
				[() => u.setData([['A'], [null]]), false],
				[() => u.setData([['A'], [4]]), true],
				[() => u.setData([['A'], [0]]), false],
				[() => u.setData([['A'], [4]]), true],
				[() => u.setSeries(1, { show: false }), false],
				[() => u.setSeries(1, { show: true }), true],
			]) {
				change();
				await settleHover();
				assert.deepEqual({ left: u.cursor.left, top: u.cursor.top }, cursor);
				assert.deepEqual(u.cursor.idxs, hit ? [0, 0] : [null, null]);
				assert.equal(pt.classList.contains('u-off'), !hit);
			}
		});

		it('does not refresh a stationary cursor on redraw after pointer leave', async () => {
			const { u, plugin } = mount([['A'], [4]]);
			await Promise.resolve();
			enter(u);
			hoverRect(u, 1, 0);
			leave(u);
			assert.equal(u.cursor.points.bbox(u, 1).width, 0);
			const setCursor = u.setCursor;
			let updates = 0;
			u.setCursor = (...args) => {
				updates++;
				return setCursor(...args);
			};
			u.redraw(false);
			await settleHover();
			assert.equal(updates, 0);
			enter(u);
			hoverRect(u, 1, 0);
			updates = 0;
			plugin._controls.setBarWidth(.5);
			await settleHover();
			assert.ok(updates > 0);
			assert.deepEqual(u.cursor.idxs, [0, 0]);
		});

		it('clears stale rectangles when data shrinks, grows, or becomes sparse', async () => {
			const { u } = mount([['A', 'B', 'C', 'D'], [4, 4, 4, 4]], {}, { scales: { y: { range: [0, 10] } } });
			await Promise.resolve();
			enter(u);
			const points = rects(u, 1).map(([x, y, w, h]) => [x + w / 2, y + h / 2]);
			u.setData([['A', 'B', 'C', 'D'], [null, 0, undefined, 4]]);
			await Promise.resolve();
			for (let di = 0; di < points.length; di++)
				assertHit(u, ...points[di], di === 3 ? 1 : null, di === 3 ? di : null);
			u.setData([['Only'], [4]]);
			await Promise.resolve();
			hoverRect(u, 1, 0);
			assert.deepEqual(u.cursor.idxs, [0, 0]);
			assertHit(u, ...points[3]);
			u.setData([['A', 'B', 'C', 'D'], [4, null, 4, null]]);
			await Promise.resolve();
			for (let di = 0; di < points.length; di++)
				assertHit(u, ...points[di], di % 2 === 0 ? 1 : null, di % 2 === 0 ? di : null);
			u.setData([[], []]);
			await Promise.resolve();
			for (const point of points)
				assertHit(u, ...point);
		});

		it('keeps hover state independent across charts and redraws', async () => {
			const { u: a } = mount([['A', 'B'], [4, 2]]);
			const { u: b } = mount([['C', 'D'], [3, 5]], { orientation: 'horizontal' }, { pxRatio: 1.5 });
			await Promise.resolve();
			enter(a);
			enter(b);
			hoverRect(a, 1, 0);
			hoverRect(b, 1, 1);
			assert.deepEqual(a.cursor.idxs, [0, 0]);
			assert.deepEqual(b.cursor.idxs, [1, 1]);
			a.redraw(false);
			await Promise.resolve();
			hoverRect(a, 1, 1);
			assert.deepEqual(a.cursor.idxs, [1, 1]);
			hoverRect(b, 1, 0);
			assert.deepEqual(b.cursor.idxs, [0, 0]);
			assert.deepEqual(a.cursor.idxs, [1, 1]);
		});

		for (const orientation of ['vertical', 'horizontal']) {
			for (const pxRatio of [1, 2]) {
				for (const mode of ['grouped', 'value', 'percent']) {
					it(`distributes and hovers ${mode} bars across multiple groups in ${orientation} orientation at DPR ${pxRatio}`, async () => {
						const data = [['A', 'B', 'C', 'D'], [2, -4, 3, null], [6, -2, -1, 5], [3, null, -3, 1], [1, 2, -1, undefined]];
						const original = structuredClone(data);
						const { u } = mount(data, { orientation }, {
							pxRatio, series: [{}, {}, {}, {}, {}],
							legend: { show: true },
							stack: { groups: mode == 'grouped' ? [] : [{ series: [4, 3], dir: 0 }, { series: [1, 2], dir: 0 }], percent: mode == 'percent' },
						});
						await Promise.resolve();
						enter(u);
						const pos = orientation == 'horizontal' ? 1 : 0;
						const size = pos + 2;
						const first = rects(u, 1)[0];
						const second = rects(u, 2)[0];
						const third = rects(u, 3)[0];
						const fourth = rects(u, 4)[0];
						assertCategories(u, data[0], orientation == 'horizontal');
						assert.ok(second[pos] + second[size] <= third[pos] + 1, 'independent groups occupy separate category slots');
						if (mode == 'grouped') {
							assert.ok(first[pos] + first[size] <= second[pos] + 1, 'series occupy separate category slots');
							assert.ok(third[pos] + third[size] <= fourth[pos] + 1);
						}
						else {
							assert.equal(first[pos], second[pos]);
							assert.equal(first[size], second[size]);
							assert.equal(third[pos], fourth[pos]);
							assert.equal(third[size], fourth[size]);
							assert.equal(first[size], third[size]);
							assert.deepEqual(u._base[3], mode == 'percent' ? [.25, null, -.25, 0] : [1, null, -1, 0]);
							assert.deepEqual(u._data[3], mode == 'percent' ? [1, null, -1, 1] : [4, null, -4, 1]);
							assert.deepEqual(u._base[2], mode == 'percent' ? [.25, -2 / 3, 0, 0] : [2, -4, 0, 0]);
							assert.deepEqual(u._data[2], mode == 'percent' ? [1, -1, -1, 1] : [8, -6, -1, 5]);
						}
						for (const si of [1, 2, 3, 4]) {
							const ids = data[si].map((_, i) => i).filter(i => data[si][i] != null);
							for (const [ri, di] of ids.entries()) {
								const rect = rects(u, si)[ri];
								const base = mode == 'grouped' ? 0 : u._base[si][di];
								const end = u._data[si][di];
								const p0 = u.valToPos(base, 'y', true), p1 = u.valToPos(end, 'y', true);
								const valuePos = 1 - pos;
								assert.ok(Math.abs(rect[valuePos] - Math.min(p0, p1)) <= 1);
								assert.ok(Math.abs(rect[valuePos] + rect[valuePos + 2] - Math.max(p0, p1)) <= 1);
								hoverRect(u, si, ri);
								assert.deepEqual(u.cursor.idxs, u.series.map((_, i) => i == 0 || i == si ? di : null));
							}
						}
						u.setLegend({ idx: 1 });
						assert.deepEqual(u.legend.values.map(value => value._), ['B', '-4', '-2', '', '2']);
						u.setSeries(1, { show: false });
						await Promise.resolve();
						if (mode == 'grouped')
							assert.ok(rects(u, 2)[0][size] > second[size], 'visible groups reclaim hidden slots');
						else
							assert.deepEqual(u._base[2], [0, 0, 0, 0]);
						hoverRect(u, 2, 0);
						assert.deepEqual(u.cursor.idxs, [0, null, 0, null, null]);
						u.setSeries(4, { show: false });
						await Promise.resolve();
						if (mode != 'grouped')
							assert.deepEqual(u._base[3], [0, null, 0, 0], 'hidden first stack members no longer contribute');
						hoverRect(u, 3, 1);
						assert.deepEqual(u.cursor.idxs, [2, null, null, 2, null], 'sparse data IDs survive hidden stack members');
						const before = rects(u, 2)[0][size];
						u.setSeries(3, { show: false });
						await Promise.resolve();
						assert.ok(rects(u, 2)[0][size] > before, 'fully hidden groups release their slot');
						hoverRect(u, 2, 3);
						assert.deepEqual(u.cursor.idxs, [3, null, 3, null, null]);
						assert.equal(u.data, data);
						assert.deepEqual(data, original);
						u.setData([[], [], [], [], []]);
						await Promise.resolve();
					});
				}
			}
		}

		it('positions independent stack groups side by side, including a single category', async () => {
			const { u } = mount([['A'], [2], [3], [4]], {}, {
				series: [{}, {}, {}, {}], stack: { groups: [{ series: [1, 2], dir: 0 }, { series: [3], dir: 0 }] },
			});
			await Promise.resolve();
			const [a, b, c] = [1, 2, 3].map(si => rects(u, si)[0]);
			assert.equal(a[0], b[0]);
			assert.equal(a[2], b[2]);
			assert.ok(b[0] + b[2] <= c[0] + 1);
			assert.ok(a[0] >= u.bbox.left && c[0] + c[2] <= u.bbox.left + u.bbox.width + 1);
			enter(u);
			for (const si of [1, 2, 3]) {
				hoverRect(u, si, 0);
				assert.equal(u.cursor.idxs[si], 0);
			}
		});

		for (const orientation of ['vertical', 'horizontal']) {
			for (const pxRatio of [1, 2]) {
				it(`selects the last drawn series at a shared stack edge and ignores hidden series (${orientation}, DPR ${pxRatio})`, async () => {
					const xs = Array.from({ length: 20 }, (_, i) => `Item ${i}`);
					const { u } = mount([xs, xs.map(() => 4), xs.map(() => 2)], { orientation }, {
						pxRatio, series: [{}, {}, {}], stack: { groups: [{ series: [2, 1], dir: 0 }] },
						scales: { y: { range: [0, 8] } },
					});
					await Promise.resolve();
					enter(u);
					const pos = orientation === 'horizontal' ? 1 : 0;
					const valuePos = 1 - pos;
					for (const idx of [0, 10, 19]) {
						const first = rects(u, 1)[idx];
						const second = rects(u, 2)[idx];
						const edge = orientation === 'horizontal' ? first[valuePos] : second[valuePos];
						assert.equal(edge, orientation === 'horizontal'
							? second[valuePos] + second[valuePos + 2]
							: first[valuePos] + first[valuePos + 2]);
						const point = [0, 0];
						point[pos] = first[pos] + first[pos + 2] / 2;
						point[valuePos] = edge;
						assertHit(u, ...point, 2, idx);
					}
					u.setSeries(2, { show: false });
					await Promise.resolve();
					hoverRect(u, 1, 10);
					assert.deepEqual(u.cursor.idxs, [10, 10, null]);
				});
			}
		}

		it('preserves data IDs across sparse, hidden leading, and hidden middle series', async () => {
			const xs = Array.from({ length: 20 }, (_, i) => `Item ${i}`);
			const { u } = mount([xs, xs.map(() => 8), xs.map(() => 6), xs.map((_, i) => i == 0 ? null : 2)], {}, {
				series: [{}, {}, { show: false }, {}],
			});
			await Promise.resolve();
			enter(u);
			for (const idx of [1, 10, 19]) {
				hoverRect(u, 3, idx - 1);
				assert.deepEqual(u.cursor.idxs, [idx, null, null, idx]);
			}
			u.setSeries(1, { show: false });
			await Promise.resolve();
			hoverRect(u, 3, 9);
			assert.deepEqual(u.cursor.idxs, [10, null, null, 10]);
			u.setSeries(2, { show: true });
			await Promise.resolve();
			hoverRect(u, 3, 9);
			assert.deepEqual(u.cursor.idxs, [10, null, null, 10]);
			hoverRect(u, 2, 0);
			assert.deepEqual(u.cursor.idxs, [0, null, 0, null]);
		});

		it('supports programmatic hover after redraw, data, size, and DPR changes without entry', async () => {
			const { u } = mount([['A', 'B'], [4, 2]]);
			await Promise.resolve();
			for (const change of [
				() => u.redraw(false),
				() => u.setData([['C', 'D', 'E'], [null, -3, 5]]),
				() => u.setSize({ width: 900, height: 500 }),
				() => u.setPxRatio(2),
			]) {
				change();
				await Promise.resolve();
				hoverRect(u, 1, 0);
				assert.equal(u.cursor.idxs[1], u.data[1][0] == null ? 1 : 0);
			}
			u.redraw(false);
			await Promise.resolve();
			hoverRect(u, 1, 1);
			assert.deepEqual(u.cursor.idxs, [2, 2]);
		});

		it('handles empty and all-skipped data and removes the entry listener on destroy', async () => {
			const { u } = mount([[], []]);
			await Promise.resolve();
			enter(u);
			u.setCursor({ left: 10, top: 10 });
			assert.deepEqual(u.cursor.idxs, [null, null]);
			u.setData([['A', 'B', 'C'], [null, 0, undefined]]);
			await Promise.resolve();
			for (let di = 0; di < 3; di++) {
				u.setCursor({ left: u.valToPos(di, 'x'), top: u.valToPos(0, 'y') });
				assert.deepEqual(u.cursor.idxs, [null, null], 'null, undefined, and zero-height bars cannot hover');
			}
			u.setCursor({ left: 0, top: 0 });
			assert.deepEqual(u.cursor.idxs, [null, null]);
			leave(u);
			u.setData([['A'], [3]]);
			await Promise.resolve();
			const over = u.over;
			const removed = [];
			const remove = over.removeEventListener.bind(over);
			over.removeEventListener = (type, handler, capture) => {
				removed.push([type, capture]);
				remove(type, handler, capture);
			};
			destroy(u);
			assert.equal(removed.filter(([type, capture]) => type == 'mouseenter' && capture === true).length, 1);
			assert.equal(removed.filter(([type, capture]) => type == 'mouseleave' && capture === undefined).length, 1);
			over.dispatchEvent(new MouseEvent('mouseenter'));
			over.dispatchEvent(new MouseEvent('mouseleave'));
		});
	});

	describe('group hover', () => {
		const enter = u => u.over.dispatchEvent(new MouseEvent('mouseenter'));
		const leave = u => u.over.dispatchEvent(new MouseEvent('mouseleave'));
		const span = (u, horizontal) => (horizontal ? u.bbox.height : u.bbox.width) / u.pxRatio;
		const point = (horizontal, category, value) => horizontal ? { left: value, top: category } : { left: category, top: value };

		function bounds(u, horizontal, di, distribution = SPACE_AROUND, groupWidth = .6) {
			const count = u.data[0].length;
			const extent = span(u, horizontal);
			if (count === 1)
				return [0, extent];
			const centers = [];
			distr(count, groupWidth, distribution, null, (_, off, size) => centers.push(off + size / 2));
			// Lookup uses a regular pitch between the rounded first and last distribution centers.
			const pitch = (centers.at(-1) - centers[0]) / (count - 1);
			const start = di === 0 ? 0 : Math.max(0, (centers[0] + (di - .5) * pitch) * extent);
			const end = di === count - 1 ? extent : Math.min(extent, (centers[0] + (di + .5) * pitch) * extent);
			return [start, end - start];
		}

		function band(u) {
			const elements = u.root.querySelectorAll('.u-bar-group-hover');
			assert.equal(elements.length, 1);
			assert.equal(elements[0].tagName, 'DIV');
			assert.equal(elements[0].parentNode, u.under);
			assert.ok(u.under.compareDocumentPosition(u.root.querySelector('canvas')) & Node.DOCUMENT_POSITION_FOLLOWING);
			assert.equal(elements[0].style.pointerEvents, 'none');
			assert.equal(elements[0].style.background.replace(/\s/g, ''), 'rgba(51,204,255,0.3)');
			return elements[0];
		}

		function assertBand(u, horizontal, di, distribution = SPACE_AROUND, groupWidth = .6) {
			const el = band(u);
			assert.notEqual(el.style.display, 'none');
			const [start, size] = bounds(u, horizontal, di, distribution, groupWidth);
			assert.equal(el.style[horizontal ? 'width' : 'height'], '100%');
			const dimension = el.style[horizontal ? 'height' : 'width'];
			assert.ok(dimension.endsWith('px'));
			assert.ok(Math.abs(parseFloat(dimension) - size) < 1e-6, `band size: ${dimension}, expected ${size}px`);
			const transform = el.style.transform.match(horizontal ? /^translateY\(([-\d.e]+)px\)$/ : /^translateX\(([-\d.e]+)px\)$/);
			assert.ok(transform, `unexpected band transform: ${el.style.transform}`);
			assert.ok(Math.abs(Number(transform[1]) - start) < 1e-6, `band start: ${transform[1]}, expected ${start}`);
		}

		function assertSelection(u, di) {
			assert.deepEqual(u.cursor.idxs, u.series.map((s, si) => si === 0 || s.show ? di : null));
			for (let si = 0; si < u.series.length; si++) {
				const box = u.cursor.points.bbox(u, si);
				assert.equal(box.width, 0, `series ${si} has no bar highlight`);
				assert.equal(box.height, 0, `series ${si} has no bar highlight`);
			}
			if (di == null)
				assert.equal(band(u).style.display, 'none');
		}

		for (const orientation of ['vertical', 'horizontal']) {
			const horizontal = orientation === 'horizontal';
			it(`selects midpoint regions, plot edges, and single categories across distributions (${orientation}, fractional DPR)`, async () => {
				const { u, plugin } = mount([[], [], []], { orientation, hoverMode: 'group', barWidth: .2 }, {
					pxRatio: 1.5, series: [{}, {}, {}], scales: { y: { range: [0, 10] } },
				});
				await Promise.resolve();
				enter(u);
				u.setCursor({ left: 10, top: 10 });
				assertSelection(u, null);
				for (const distribution of [SPACE_BETWEEN, SPACE_AROUND, SPACE_EVENLY]) {
					plugin._controls.setDistribution(distribution);
					for (const count of [4, 1]) {
						u.setData([Array.from({ length: count }, (_, i) => `Category ${i}`), Array(count).fill(2), Array(count).fill(3)]);
						await Promise.resolve();
						const extent = span(u, horizontal), cross = span(u, !horizontal);
						for (let di = 0; di < count; di++) {
							const [start, size] = bounds(u, horizontal, di, distribution);
							for (const category of [di === 0 ? 0 : start + .0001, start + size / 2, start + size - (di === count - 1 ? 0 : .0001)]) {
								for (const value of [0, cross / 2, cross]) {
									u.setCursor(point(horizontal, category, value));
									assertSelection(u, di);
									assertBand(u, horizontal, di, distribution);
								}
							}
						}
						for (const [category, value] of [[-1, cross / 2], [extent + 1, cross / 2], [extent / 2, -1], [extent / 2, cross + 1], [NaN, 10], [10, Infinity]]) {
							u.setCursor(point(horizontal, extent / 2, cross / 2));
							u.setCursor(point(horizontal, category, value));
							assertSelection(u, null);
						}
					}
				}
			});

			for (const mode of ['grouped', 'stacked', 'groupSeries']) {
				it(`excludes trailing ignored lines from ${mode} group hover, including when all bars are hidden (${orientation})`, async () => {
					const { u, plugin } = mount([['A', 'B'], [8, null], [2, 0], [9, 9], [7, 7]], {
						orientation, ignore: [3, 4], hoverMode: 'group', groupSeries: mode === 'groupSeries' ? [1] : [],
					}, {
						series: [{}, {}, {}, { stroke: 'darkorange' }, { stroke: 'royalblue' }],
						stack: { groups: mode === 'stacked' ? [{ series: [1, 2], dir: 0 }] : [] },
						scales: { y: { range: [0, 12] } },
					});
					await Promise.resolve();
					enter(u);
					for (const di of [0, 1]) {
						u.setCursor(point(horizontal, u.valToPos(di, 'x'), span(u, !horizontal) / 2));
						assert.deepEqual(u.cursor.idxs, [di, di, di, null, null], 'missing and zero bars remain selected, but lines do not');
						assertBand(u, horizontal, di);
						for (let si = 0; si < u.series.length; si++) {
							assert.equal(u.cursor.points.bbox(u, si).width, 0);
							assert.equal(u.cursor.points.bbox(u, si).height, 0);
						}
					}
					u.setSeries(1, { show: false });
					await settleHover();
					assert.deepEqual(u.cursor.idxs, [1, null, 1, null, null]);
					u.setSeries(2, { show: false });
					await settleHover();
					assertSelection(u, null);
					assert.ok(u.series[3].show && u.series[4].show, 'visible ignored lines do not keep group hover active');
					u.setSeries(2, { show: true });
					await settleHover();
					assert.deepEqual(u.cursor.idxs, [1, null, 1, null, null]);
					assertBand(u, horizontal, 1);
					plugin._controls.setHoverMode('bar');
					plugin._controls.setHoverMode('group');
					assert.deepEqual(u.cursor.idxs, [1, null, 1, null, null]);
				});
			}

			it(`refreshes stationary band geometry without changing the category (${orientation})`, async () => {
				const { u, plugin } = mount([['A', 'B', 'C', 'D'], [2, 3, 4, 5]], {
					orientation, hoverMode: 'group', distribution: SPACE_BETWEEN,
				}, { pxRatio: 1.5 });
				await Promise.resolve();
				enter(u);
				u.setCursor(point(horizontal, span(u, horizontal) * .36, span(u, !horizontal) / 2));
				let distribution = SPACE_BETWEEN, groupWidth = .6;
				assertSelection(u, 1);
				assertBand(u, horizontal, 1, distribution, groupWidth);
				for (const change of [
					() => u.setSize({ width: 760, height: 480 }),
					() => plugin._controls.setGroupWidth(groupWidth = .9),
					() => u.setPxRatio(1.25),
					() => plugin._controls.setDistribution(distribution = SPACE_EVENLY),
					() => plugin._controls.setBarDistribution(SPACE_BETWEEN),
					() => plugin._controls.setBarWidth(.25),
					() => u.setData([['A', 'B', 'C', 'D', 'E'], [2, null, 4, 5, 6]]),
				]) {
					change();
					await settleHover();
					// Core may rescale cursor coordinates during layout; selection and band must refresh without pointer movement.
					assertSelection(u, 1);
					assertBand(u, horizontal, 1, distribution, groupWidth);
				}
			});
		}

		it('selects shown stack members including missing and zero values, but not hidden series or empty data', async () => {
			const { u } = mount([['A', 'B'], [8, 8], [null, 2], [0, -3], [undefined, 4]], { hoverMode: 'group' }, {
				series: [{}, { show: false }, {}, {}, {}],
				legend: { show: true },
				stack: { groups: [{ series: [1, 2], dir: 1 }, { series: [3, 4], dir: -1 }] },
			});
			await Promise.resolve();
			enter(u);
			u.setCursor({ left: 1, top: 1 });
			assertSelection(u, 0);
			assertBand(u, false, 0);
			assert.deepEqual(u.legend.values.slice(2).map(value => value._), ['', '0', '']);
			u.setSeries(3, { show: false });
			await Promise.resolve();
			assertSelection(u, 0);
			for (const si of [2, 4])
				u.setSeries(si, { show: false });
			await Promise.resolve();
			assertSelection(u, null);
			u.setSeries(2, { show: true });
			await Promise.resolve();
			assertSelection(u, 0);
			assertBand(u, false, 0);
			u.setData([[], [], [], [], []]);
			await Promise.resolve();
			assertSelection(u, null);
			u.setData([['Only'], [8], [null], [0], [undefined]]);
			await Promise.resolve();
			assertSelection(u, 0);
			assertBand(u, false, 0);
		});

		it('validates hover modes and applies pre-mount changes', async () => {
			const error = { name: 'RangeError', message: 'Hover mode must be bar or group.' };
			for (const hoverMode of [null, '', 'bars', 'GROUP', 0, false, {}])
				assert.throws(() => barChartPlugin({ hoverMode }), error);
			const plugin = barChartPlugin();
			for (const mode of [undefined, null, '', 'bars', 0, false])
				assert.throws(() => plugin._controls.setHoverMode(mode), error);
			plugin._controls.setHoverMode('group');
			const { u } = mount([['A'], [2]], {}, {}, plugin);
			await Promise.resolve();
			u.setCursor({ left: 1, top: 1 });
			assertSelection(u, 0);
			assert.equal(band(u).style.display, 'none', 'programmatic selection alone does not show the band');
			enter(u);
			assertBand(u, false, 0);
			assert.throws(() => plugin._controls.setHoverMode('invalid'), error);
			assertSelection(u, 0);
			assertBand(u, false, 0);
		});

		it('switches modes under a stationary pointer and gates the band on entry without canvas redraws', async () => {
			const { u, plugin } = mount([['A', 'B'], [4, 2]], {}, { scales: { y: { range: [0, 10] } } });
			await Promise.resolve();
			const el = band(u);
			const canvasLog = structuredClone(u.ctx.log);
			let redraws = 0;
			const redraw = u.redraw;
			u.redraw = (...args) => { redraws++; return redraw(...args); };
			u.setCursor({ left: 1, top: 1 });
			assert.deepEqual(u.cursor.idxs, [null, null], 'bar is the default mode');
			assert.equal(el.style.display, 'none');
			plugin._controls.setHoverMode('group');
			assertSelection(u, 0);
			assert.equal(el.style.display, 'none');
			enter(u);
			assertBand(u, false, 0);
			plugin._controls.setHoverMode('bar');
			assert.deepEqual(u.cursor.idxs, [null, null]);
			assert.equal(el.style.display, 'none');
			const [x, y, w, h] = rects(u, 1)[0];
			u.setCursor({ left: (x + w / 2 - u.bbox.left) / u.pxRatio, top: (y + h / 2 - u.bbox.top) / u.pxRatio });
			assert.deepEqual(u.cursor.idxs, [0, 0]);
			assert.equal(u.cursor.points.bbox(u, 1).width, w / u.pxRatio);
			plugin._controls.setHoverMode('group');
			assertSelection(u, 0);
			assertBand(u, false, 0);
			plugin._controls.setHoverMode('bar');
			assert.deepEqual(u.cursor.idxs, [0, 0]);
			assert.equal(u.cursor.points.bbox(u, 1).width, w / u.pxRatio);
			assert.equal(el.style.display, 'none');
			plugin._controls.setHoverMode('group');
			assertBand(u, false, 0);
			leave(u);
			assert.equal(el.style.display, 'none');
			u.setCursor({ left: span(u, false) - 1, top: 1 });
			assertSelection(u, 1);
			assert.equal(el.style.display, 'none');
			enter(u);
			assertBand(u, false, 1);
			await Promise.resolve();
			assert.equal(redraws, 0);
			assert.deepEqual(u.ctx.log, canvasLog, 'cursor and mode changes do not draw on canvas');

			const over = u.over, under = u.under;
			const removed = [];
			const remove = over.removeEventListener.bind(over);
			over.removeEventListener = (type, handler, capture) => {
				removed.push([type, capture]);
				remove(type, handler, capture);
			};
			destroy(u);
			assert.equal(el.parentNode, null);
			assert.equal(under.querySelector('.u-bar-group-hover'), null);
			assert.equal(removed.filter(([type, capture]) => type === 'mouseenter' && capture === true).length, 1);
			assert.equal(removed.filter(([type, capture]) => type === 'mouseleave' && capture === undefined).length, 1);
			over.dispatchEvent(new MouseEvent('mouseenter'));
			over.dispatchEvent(new MouseEvent('mouseleave'));
			plugin._controls.setHoverMode('bar');
			plugin._controls.setHoverMode('group');
			await Promise.resolve();
			assert.equal(redraws, 0);
			assert.equal(el.parentNode, null);
		});

		it('refreshes the band on entry after an outside redraw clears hover geometry', async () => {
			const { u } = mount([['A', 'B'], [2, 3]], { hoverMode: 'group' });
			await Promise.resolve();
			u.setCursor({ left: span(u, false) - 1, top: 1 });
			assertSelection(u, 1);
			u.redraw(false);
			await Promise.resolve();
			assert.equal(band(u).style.display, 'none');
			enter(u);
			assertSelection(u, 1);
			assertBand(u, false, 1);
		});

		it('does not repeat band style writes while moving within a category', async () => {
			const { u, plugin } = mount([['A', 'B'], [2, 3]], { hoverMode: 'group' });
			await Promise.resolve();
			enter(u);
			u.setCursor({ left: 1, top: 1 });
			assertBand(u, false, 0);
			const observer = new MutationObserver(() => {});
			observer.observe(band(u), { attributes: true, attributeFilter: ['style'] });
			try {
				for (const left of [2, 3, span(u, false) / 4])
					u.setCursor({ left, top: span(u, true) / 2 });
				plugin._controls.setHoverMode('group');
				assert.equal(observer.takeRecords().length, 0);
				u.setCursor({ left: span(u, false) - 1, top: 1 });
				assertBand(u, false, 1);
				assert.ok(observer.takeRecords().length > 0, 'the observer detects band geometry writes');
				u.setCursor({ left: span(u, false) - 2, top: 2 });
				assert.equal(observer.takeRecords().length, 0);
			}
			finally {
				observer.disconnect();
			}
		});
	});

	describe('group series', () => {
		const data = () => [['A', 'B', 'C'], [12, 15, 18], [-10, -12, -14], [4, 5, 6], [-3, -4, -5], [6, 7, 8]];
		const series = () => Array.from({ length: 6 }, () => ({}));
		const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1, `${message}: ${actual}, expected ${expected}`);

		function assertGeometry(u, horizontal, groupSeries = [1, 2], distribution = SPACE_AROUND, groupWidth = .6, barDistribution = SPACE_AROUND, barWidth = 1) {
			const pos = horizontal ? 1 : 0;
			const origin = horizontal ? u.bbox.top : u.bbox.left;
			const extent = horizontal ? u.bbox.height : u.bbox.width;
			const components = u.series.flatMap((s, si) => si > 0 && s.show && !groupSeries.includes(si) ? [si] : []);
			distr(u.data[0].length, groupWidth, distribution, null, (di, off, size) => {
				const center = u.valToPos(di, 'x', true);
				near(center, origin + (off + size / 2) * extent, 'category center');
				for (const si of groupSeries.filter(si => u.series[si].show)) {
					const rect = rects(u, si)[di];
					near(rect[pos], origin + off * extent, `total ${si} start`);
					near(rect[pos + 2], size * extent, `total ${si} full group width`);
					near(rect[pos] + rect[pos + 2] / 2, center, `total ${si} center`);
				}
				distr(components.length, barWidth, barDistribution, null, (slot, barOff, barSize) => {
					const rect = rects(u, components[slot])[di];
					near(rect[pos], origin + (off + size * barOff) * extent, 'component start excludes totals from slot count');
					near(rect[pos + 2], size * barSize * extent, 'component width excludes totals from slot count');
				});
			});
		}

		function assertValue(u, horizontal, si, ri, value) {
			const pos = horizontal ? 0 : 1;
			const rect = rects(u, si)[ri];
			const zero = u.valToPos(0, 'y', true), end = u.valToPos(value, 'y', true);
			near(rect[pos], Math.min(zero, end), `series ${si} value start`);
			near(rect[pos] + rect[pos + 2], Math.max(zero, end), `series ${si} value end`);
		}

		function assertHit(u, horizontal, category, value, si = null, di = null) {
			const numeric = u.valToPos(value, 'y');
			u.setCursor(horizontal ? { left: numeric, top: category } : { left: category, top: numeric });
			assert.deepEqual(u.cursor.idxs, u.series.map((_, i) => i === 0 || i === si ? di : null));
			if (si != null) {
				const ri = u.data[si].slice(0, di).filter(value => value != null && value !== 0).length;
				const [x, y, width, height] = rects(u, si)[ri];
				const box = u.cursor.points.bbox(u, si);
				assert.deepEqual([box.left, box.top, box.width, box.height], [
					(x - u.bbox.left) / u.pxRatio, (y - u.bbox.top) / u.pxRatio, width / u.pxRatio, height / u.pxRatio,
				]);
			}
		}

		function assertGroup(u, di) {
			assert.deepEqual(u.cursor.idxs, u.series.map((s, si) => si === 0 || s.show ? di : null));
			for (let si = 1; si < u.series.length; si++) {
				const box = u.cursor.points.bbox(u, si);
				assert.deepEqual([box.width, box.height], [0, 0]);
			}
			assert.equal(u.under.querySelector('.u-bar-group-hover').style.display === 'none', di == null);
		}

		for (const orientation of ['vertical', 'horizontal']) {
			const horizontal = orientation === 'horizontal';
			for (const pxRatio of [1, 2]) {
				const suffix = `(${orientation}, DPR ${pxRatio})`;

				it(`separates group distribution/width from individual distribution/width ${suffix}`, async () => {
					const { u, plugin } = mount(data(), { orientation, groupSeries: [1, 2] }, {
						pxRatio, series: series(), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					for (const count of [3, 1]) {
						u.setData(data().map(values => values.slice(0, count)));
						for (const distribution of [SPACE_AROUND, SPACE_BETWEEN, SPACE_EVENLY]) {
							plugin._controls.setDistribution(distribution);
							for (const groupWidth of [.4, .85]) {
								plugin._controls.setGroupWidth(groupWidth);
								for (const barDistribution of [SPACE_AROUND, SPACE_BETWEEN, SPACE_EVENLY]) {
									plugin._controls.setBarDistribution(barDistribution);
									for (const barWidth of [1, .35]) {
										plugin._controls.setBarWidth(barWidth);
										await Promise.resolve();
										assertGeometry(u, horizontal, [1, 2], distribution, groupWidth, barDistribution, barWidth);
									}
								}
							}
						}
					}
				});

				it(`prioritizes components over totals, but selects exposed total regions ${suffix}`, async () => {
					const { u, plugin } = mount(data(), { orientation, groupSeries: [1, 2], barWidth: .5 }, {
						pxRatio, series: series(), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					u.over.dispatchEvent(new MouseEvent('mouseenter'));
					const pos = horizontal ? 1 : 0, origin = horizontal ? u.bbox.top : u.bbox.left;
					for (let di = 0; di < 3; di++) {
						for (const si of [3, 4, 5]) {
							const rect = rects(u, si)[di];
							const category = (rect[pos] + rect[pos + 2] / 2 - origin) / pxRatio;
							assertHit(u, horizontal, category, u.data[si][di] / 2, si, di);
						}
						const category = u.valToPos(di, 'x');
						assertHit(u, horizontal, category, u.data[1][di] - 1, 1, di);
						assertHit(u, horizontal, category, u.data[2][di] + 1, 2, di);
						const a = rects(u, 3)[di], b = rects(u, 4)[di];
						const gap = (a[pos] + a[pos + 2] + b[pos]) / 2;
						assertHit(u, horizontal, (gap - origin) / pxRatio, 2, 1, di);
					}
					plugin._controls.setHoverMode('group');
					assertGroup(u, 2);
					u.setSeries(4, { show: false });
					await settleHover();
					assertGroup(u, 2);
				});

				it(`group hover includes shown totals and components, even with missing values ${suffix}`, async () => {
					const supplied = data();
					supplied[1][1] = null;
					supplied[3][1] = undefined;
					const { u } = mount(supplied, { orientation, groupSeries: [1, 2], hoverMode: 'group' }, {
						pxRatio, series: series(), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					u.over.dispatchEvent(new MouseEvent('mouseenter'));
					const category = u.valToPos(1, 'x'), numeric = u.valToPos(19, 'y');
					u.setCursor(horizontal ? { left: numeric, top: category } : { left: category, top: numeric });
					assertGroup(u, 1);
					for (const si of [3, 4, 5, 2]) {
						u.setSeries(si, { show: false });
						await settleHover();
						assertGroup(u, 1);
					}
					// The only shown series is a total with a null value at this category.
					u.redraw(false);
					await settleHover();
					assertGroup(u, 1);
					u.setSeries(1, { show: false });
					await settleHover();
					assertGroup(u, null);
					u.setSeries(2, { show: true });
					await settleHover();
					assertGroup(u, 1);
				});

				it(`refreshes total paths and stationary hover bounds on redraw(false) ${suffix}`, async () => {
					const { u } = mount(data(), { orientation, groupSeries: [1, 2] }, {
						pxRatio, series: series(), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					u.over.dispatchEvent(new MouseEvent('mouseenter'));
					for (const si of [1, 2]) {

						const pos = horizontal ? 1 : 0, rect = rects(u, si)[1];
						const category = (rect[pos] + rect[pos + 2] / 2 - (horizontal ? u.bbox.top : u.bbox.left)) / pxRatio;
						assertHit(u, horizontal, category, u.data[si][1] / 2, si, 1);
						const before = [1, 2].map(i => drawnPaths.get(u.series[i]));
						const box = { ...u.cursor.points.bbox(u, si) };
						u.redraw(false);
						await settleHover();
						for (const total of [1, 2])
							assert.notEqual(drawnPaths.get(u.series[total]), before[total - 1], `total ${total} rebuilds its paths`);
						assert.deepEqual(u.cursor.idxs, [1, si === 1 ? 1 : null, si === 2 ? 1 : null, null, null, null]);
						assert.deepEqual(u.cursor.points.bbox(u, si), box);
						assertHit(u, horizontal, category, u.data[si][1] / 2, si, 1);
					}
				});

				it(`uses supplied totals for autoscale and setData without recomputing them when components hide ${suffix}`, async () => {
					const initial = data(), original = structuredClone(initial);
					const { u } = mount(initial, { orientation, groupSeries: [1, 2] }, { pxRatio, series: series() });
					await Promise.resolve();
					// Deliberately not component sums: these are caller-owned, precomputed series.
					const replacement = [['D', 'E'], [90, 75], [-80, -60], [2, 3], [-1, -2], [4, 5]];
					const expected = structuredClone(replacement);
					for (const supplied of [initial, replacement]) {
						if (supplied === replacement) {
							u.setData(supplied);
							await Promise.resolve();
						}
						assert.equal(u.data, supplied);
						assert.ok(u.scales.y.max >= Math.max(...supplied[1]), 'positive totals participate in autoscale');
						assert.ok(u.scales.y.min <= Math.min(...supplied[2]), 'negative totals participate in autoscale');
						for (const si of [1, 2]) {
							assert.equal(u.data[si], supplied[si]);
							for (let di = 0; di < supplied[0].length; di++)
								assertValue(u, horizontal, si, di, supplied[si][di]);
						}
					}
					const totals = [rects(u, 1), rects(u, 2)];
					const range = [u.scales.y.min, u.scales.y.max];
					for (const si of [3, 4, 5]) {
						u.setSeries(si, { show: false });
						await Promise.resolve();
						assert.deepEqual([rects(u, 1), rects(u, 2)], totals, 'hiding components does not resize or recalculate totals');
						assert.deepEqual([u.scales.y.min, u.scales.y.max], range);
					}
					assert.deepEqual(initial, original);
					assert.deepEqual(replacement, expected);
				});

				it(`lays out and hovers totals when no components are visible ${suffix}`, async () => {
					const { u, plugin } = mount(data(), { orientation, groupSeries: [1, 2], barWidth: .2 }, {
						pxRatio, series: series().map((s, si) => ({ ...s, show: si < 3 })), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					u.over.dispatchEvent(new MouseEvent('mouseenter'));
					for (const count of [3, 1]) {
						u.setData(data().map(values => values.slice(0, count)));
						await settleHover();
						assertGeometry(u, horizontal);
						for (let di = 0; di < count; di++) {
							plugin._controls.setHoverMode('bar');
							assertHit(u, horizontal, u.valToPos(di, 'x'), 2, 1, di);
							assertHit(u, horizontal, u.valToPos(di, 'x'), -2, 2, di);
							u.redraw(false);
							await settleHover();
							assert.deepEqual(u.cursor.idxs, [di, null, di, null, null, null]);
							plugin._controls.setHoverMode('group');
							assertGroup(u, di);
						}
					}
					u.setSeries(1, { show: false });
					await settleHover();
					assertGroup(u, 0);
					assertGeometry(u, horizontal);
					u.setSeries(2, { show: false });
					await settleHover();
					assertGroup(u, null);
					u.setSeries(1, { show: true });
					await settleHover();
					assertGroup(u, 0);
					plugin._controls.setHoverMode('bar');
					assertHit(u, horizontal, u.valToPos(0, 'x'), 2, 1, 0);
				});

				it(`clears absent signs, null totals, and empty data without stale hits ${suffix}`, async () => {
					const { u, plugin } = mount(data(), { orientation, groupSeries: [1, 2] }, {
						pxRatio, series: series(), scales: { y: { range: [-20, 20] } },
					});
					await Promise.resolve();
					u.over.dispatchEvent(new MouseEvent('mouseenter'));
					const sparse = [['Positive', 'Negative', 'Neither'], [12, null, null], [null, -10, undefined], [4, null, null], [null, -3, 0], [6, null, undefined]];
					u.setData(sparse);
					await Promise.resolve();
					assert.equal(rects(u, 1).length, 1);
					assert.equal(rects(u, 2).length, 1);
					assertValue(u, horizontal, 1, 0, 12);
					assertValue(u, horizontal, 2, 0, -10);
					assertHit(u, horizontal, u.valToPos(0, 'x'), 9, 1, 0);
					assertHit(u, horizontal, u.valToPos(0, 'x'), -7);
					assertHit(u, horizontal, u.valToPos(1, 'x'), -7, 2, 1);
					assertHit(u, horizontal, u.valToPos(1, 'x'), 9);
					assertHit(u, horizontal, u.valToPos(2, 'x'), 0);
					plugin._controls.setHoverMode('group');
					assertGroup(u, 2);
					u.setData(series().map(() => []));
					await Promise.resolve();
					assertGroup(u, null);
					assert.deepEqual([u.scales.x.min, u.scales.x.max], [-.5, .5]);
					plugin._controls.setHoverMode('bar');
					u.setCursor({ left: 10, top: 10 });
					assert.deepEqual(u.cursor.idxs, Array(6).fill(null));
					u.setData([['Only'], [null], [-8], [null], [-2], [null]]);
					await Promise.resolve();
					assertHit(u, horizontal, u.valToPos(0, 'x'), -6, 2, 0);
					assertHit(u, horizontal, u.valToPos(0, 'x'), 6);
				});
			}

			it(`accepts arbitrary unsorted group indices without reordering native draws (${orientation})`, async () => {
				const draws = [];
				const { u } = mount(data(), { orientation, groupSeries: [5, 2] }, {
					series: series(), hooks: { drawSeries: [(u, si) => draws.push(si)] },
				});
				await Promise.resolve();
				draws.length = 0;
				u.redraw(false);
				await Promise.resolve();
				assert.deepEqual(draws, [1, 2, 3, 4, 5]);
				const fills = u.ctx.log.slice(u.ctx.log.findLastIndex(entry => entry[0] === 'clearRect'))
					.filter(entry => entry[0] === 'fill').flatMap(entry => entry.slice(1))
					.map(args => u.series.findIndex(s => drawnPaths.get(s)?.fill === args[0])).filter(si => si > 0);
				assert.deepEqual(fills, [1, 2, 3, 4, 5], 'canvas fills retain caller series order');
				assertGeometry(u, horizontal, [5, 2]);
				// A late total is topmost too: the plugin must not sort group series behind components.
				assertHit(u, horizontal, u.valToPos(0, 'x'), 2, 5, 0);
			});
		}

		it('fills the group despite individual bar gap and min/max width constraints', async () => {
			const { u, plugin } = mount([['Only'], [12], [4]], {
				groupSeries: [1], bars: { size: [.6, 20, 10], gap: 6 },
			}, { pxRatio: 2, series: [{}, {}, {}], scales: { y: { range: [0, 15] } } });
			await Promise.resolve();
			u.over.dispatchEvent(new MouseEvent('mouseenter'));
			// Exercise the maximum, gap alone, and minimum without changing the bar options.
			for (const cssWidth of [100, 22, 5]) {
				plugin._controls.setGroupWidth(cssWidth * u.pxRatio / u.bbox.width);
				await Promise.resolve();
				const total = rects(u, 1)[0], component = rects(u, 2)[0];
				near(total[2], cssWidth * u.pxRatio, 'total ignores both width limits and gap');
				near(total[0] + total[2] / 2, u.valToPos(0, 'x', true), 'total remains centered');
				near(component[2], Math.max(10, Math.min(20, cssWidth - 6)) * u.pxRatio, 'component retains gap and width limits');
				assertHit(u, false, u.valToPos(0, 'x'), 10, 1, 0);
				u.redraw(false);
				await Promise.resolve();
				assert.deepEqual(u.cursor.idxs, [0, 0, null]);
				assertHit(u, false, u.valToPos(0, 'x'), 10, 1, 0);
			}
		});

		it('retains native draw and reverse hover order for overlapping totals listed in reverse order', async () => {
			const draws = [];
			const { u } = mount([['A'], [12], [10], [4], [3], [6]], { groupSeries: [2, 1] }, {
				series: series(), hooks: { drawSeries: [(u, si) => draws.push(si)] },
			});
			await Promise.resolve();
			assert.deepEqual(draws, [1, 2, 3, 4, 5]);
			assertHit(u, false, u.valToPos(0, 'x'), 9, 2, 0);
			assertHit(u, false, u.valToPos(0, 'x'), 11, 1, 0);
		});

		for (const groupSeries of [[1], [5], [3], [5, 3, 1, 4, 2]]) {
			it(`accepts valid groupSeries [${groupSeries}] with empty stack groups`, async () => {
				const { u } = mount(data(), { groupSeries }, { series: series(), stack: { groups: [] } });
				await Promise.resolve();
				assertGeometry(u, false, groupSeries);
			});
		}

		it('defaults to no group series and accepts an explicit empty list with or without stacks', async () => {
			for (const stack of [undefined, { groups: [{ series: [1, 2, 3, 4, 5], dir: 0 }] }]) {
				const a = mount(data(), {}, { series: series(), stack });
				const b = mount(data(), { groupSeries: [] }, { series: series(), stack });
				await Promise.resolve();
				for (let si = 1; si < 6; si++)
					assert.deepEqual(rects(a.u, si), rects(b.u, si));
				if (stack == null)
					assertGeometry(b.u, false, []);
			}
		});

		for (const groupSeries of [null, false, 1, '1,2', {}, new Set([1, 2]), new Uint8Array([1, 2])]) {
			it(`rejects non-array groupSeries (${String(groupSeries)})`, () => {
				assert.throws(() => {
					const plugin = barChartPlugin({ groupSeries });
					plugin.opts({ data: data() }, { axes: [{}, {}], series: series() });
				});
			});
		}

		for (const groupSeries of [[1, 1], [2, 1, 2], [0], [-1], [1.5], ['1'], [NaN], [Infinity], [null], [undefined], [6], [1, 9]]) {
			it(`rejects invalid groupSeries indices (${groupSeries.map(String).join(',')})`, () => {
				assert.throws(() => {
					const plugin = barChartPlugin({ groupSeries });
					plugin.opts({ data: data() }, { axes: [{}, {}], series: series() });
				});
			});
		}

		for (const groups of [[{ series: [1, 2, 3, 4, 5], dir: 0 }], [{ series: [1, 3, 5], dir: 1 }, { series: [2, 4], dir: -1 }]]) {
			it(`rejects groupSeries with ${groups.length} stack groups, even when totals are hidden`, () => {
				for (const show of [true, false]) {
					assert.throws(() => {
						const plugin = barChartPlugin({ groupSeries: [1, 2] });
						plugin.opts({ data: data() }, {
							axes: [{}, {}], series: series().map((s, si) => si === 1 || si === 2 ? { show } : s), stack: { groups },
						});
					});
				}
			});
		}
	});

	describe('ignored trailing series', () => {
		const data = () => [['A', 'B'], [2, 3], [4, 5], [8, 9], [7, 6]];
		const series = () => Array.from({ length: 5 }, () => ({}));

		for (const ignore of [null, false, 1, '3,4', {}, new Set([3, 4]), new Uint8Array([3, 4])]) {
			it(`rejects non-array ignore (${String(ignore)})`, () => {
				assert.throws(() => {
					const plugin = barChartPlugin({ ignore });
					plugin.opts({ data: data() }, { axes: [{}, {}], series: series() });
				}, TypeError);
			});
		}

		for (const ignore of [[0], [0, 1, 2, 3, 4], [-1], [1.5], ['4'], [NaN], [Infinity], [null], [undefined], [5], [3], [2, 3], [1, 4], [4, 3], [3, 4, 4], [4, 4], Array(1), [, 4], [3, , 4]]) {
			it(`rejects ignore indices that are not an ordered contiguous value-series suffix (${ignore.map(String).join(',')})`, () => {
				assert.throws(() => {
					const plugin = barChartPlugin({ ignore });
					plugin.opts({ data: data() }, { axes: [{}, {}], series: series() });
				});
			});
		}

		for (const ignore of [[], [4], [3, 4], [2, 3, 4]]) {
			it(`accepts suffix [${ignore}] and leaves excluded series options untouched`, () => {
				const supplied = series();
				for (const si of ignore) {
					supplied[si] = {
						paths: uPlot.paths.linear(), width: 3, stroke: 'darkorange', fill: null,
						points: { show: true, size: 7 }, scale: 'line', spanGaps: true,
						value: (u, value) => `line ${value}`,
					};
				}
				const before = supplied.map(s => ({ ...s }));
				const plugin = barChartPlugin({ ignore: Object.freeze([...ignore]) });
				const opts = { axes: [{}, {}], series: supplied };
				const configured = plugin.opts({ data: data() }, opts) ?? opts;
				for (let si = 1; si < supplied.length; si++) {
					if (ignore.includes(si)) {
						assert.equal(configured.series[si], supplied[si]);
						assert.deepEqual(configured.series[si], before[si]);
						assert.equal(configured.series[si].points, before[si].points);
					}
					else {
						assert.equal(typeof configured.series[si].paths, 'function');
						assert.equal(configured.series[si].points.show, false);
					}
				}
			});
		}

		it('does not add bar defaults to an unconfigured ignored line', () => {
			const opts = { axes: [{}, {}], series: series() };
			const plugin = barChartPlugin({ ignore: [4] });
			const configured = plugin.opts({ data: data() }, opts) ?? opts;
			assert.deepEqual(configured.series[4], {});
		});

		it('treats an explicit empty ignore list like the default', async () => {
			const a = mount(data(), {}, { series: series() }).u;
			const b = mount(data(), { ignore: [] }, { series: series() }).u;
			await Promise.resolve();
			for (let si = 1; si < 5; si++)
				assert.deepEqual(rects(a, si), rects(b, si));
		});

		for (const groups of [[{ series: [1], dir: 0 }], [{ series: [1, 2, 3], dir: 0 }], [{ series: [1, 2], dir: 0 }, { series: [4], dir: 0 }]]) {
			it(`rejects stack membership that omits a bar or includes an ignored line (${JSON.stringify(groups)})`, () => {
				assert.throws(() => {
					const plugin = barChartPlugin({ ignore: [3, 4] });
					plugin.opts({ data: data() }, { axes: [{}, {}], series: series(), stack: { groups } });
				}, RangeError);
			});
		}
	});

	it('releases stack groups and custom bar options when the destroyed plugin is retained', async function(t) {
		if (!globalThis.gc)
			return t.skip();
		const { plugin, refs } = (() => {
			const groups = Object.freeze([Object.freeze({ series: Object.freeze([1, 2]), dir: 0 })]);
			const radius = () => [0, 0];
			const bars = Object.freeze({ radius, size: Object.freeze([.6, 30]) });
			const { u, plugin } = mount([['A', 'B'], [1, 2], [3, 4]], { bars }, {
				stack: { groups }, series: [{}, {}, {}],
			});
			const refs = [groups, groups[0], bars, bars.size, radius].map(value => new WeakRef(value));
			destroy(u);
			assert.deepEqual(groups, [{ series: [1, 2], dir: 0 }], 'caller-owned groups remain intact');
			assert.deepEqual(bars.size, [.6, 30], 'caller-owned bar options remain intact');
			const empty = { data: [[]] };
			assert.deepEqual(u.axes[0].values(empty, []), []);
			assert.deepEqual(u.axes[0].splits(empty, 0, -.5, .5, 1), []);
			return { plugin, refs };
		})();
		for (let i = 0; i < 3; i++) {
			await new Promise(setImmediate);
			globalThis.gc();
		}
		assert.ok(refs.every(ref => ref.deref() === undefined));
		assert.deepEqual(plugin._controls.getLabelMetrics(), { label: '', width: 0 });
	});

	for (const hidden of [false, true]) {
		for (const members of [[[3, 1]], [[3], [1]]]) {
			it(`rejects partial membership across ${members.length} stack groups with a missing ${hidden ? 'hidden' : 'visible'} series`, () => {
				const plugin = barChartPlugin();
				const opts = {
					axes: [{}, {}], series: [{}, {}, { show: !hidden }, {}],
					stack: { groups: members.map(series => ({ series, dir: 0 })) },
				};
				assert.throws(() => plugin.opts({ data: [['A'], [1], [2], [3]] }, opts), RangeError);
			});
		}
	}

	for (const disp of [
		...['x0', 'size', 'y0', 'y1', 'other'].map(key => ({ [key]: { values: () => [0] } })),
		{ fill: { values: () => ['royalblue'] }, x0: undefined },
		false, true, 0, 1, '', 'fill', [], ['fill'], () => {},
	]) {
		it(`rejects unsupported bars.disp keys or types (${String(disp)})`, () => {
			assert.throws(() => {
				const plugin = barChartPlugin({ bars: { disp } });
				plugin.opts({ data: [['A'], [1]] }, { axes: [{}, {}], series: [{}, {}] });
			}, { name: 'TypeError', message: 'Only bar fill and stroke display options are supported.' });
		});
	}

	it('accepts empty, null, and undefined bars.disp', () => {
		for (const disp of [{}, null, undefined]) {
			const plugin = barChartPlugin({ bars: { disp } });
			assert.doesNotThrow(() => plugin.opts({ data: [['A'], [1]] }, { axes: [{}, {}], series: [{}, {}] }));
		}
	});

	it('forwards fill and stroke descriptors to both component and group bar paths without mutating them', () => {
		const original = uPlot.paths.bars;
		const calls = [];
		const fill = Object.freeze({ kind: 3, values: () => ['royalblue', 'darkorange'] });
		const stroke = Object.freeze({ kind: 1, values: () => 'darkorange' });
		const disp = Object.freeze({ fill, stroke });
		const bars = Object.freeze({ disp });
		uPlot.paths.bars = options => {
			calls.push(options);
			return () => {};
		};
		try {
			const plugin = barChartPlugin({ bars, groupSeries: [1] });
			plugin.opts({ data: [['A', 'B'], [6, 8], [2, 3]] }, { axes: [{}, {}], series: [{}, {}, {}] });
			assert.equal(calls.length, 2);
			for (const options of calls) {
				assert.equal(options.disp.fill, fill);
				assert.equal(options.disp.stroke, stroke);
				assert.equal(options.disp.x0.unit, 2);
				assert.equal(options.disp.size.unit, 2);
				assert.equal(typeof options.disp.x0.values, 'function');
				assert.equal(typeof options.disp.size.values, 'function');
			}
			assert.deepEqual(Object.keys(disp), ['fill', 'stroke']);
			assert.equal(bars.disp, disp);
		}
		finally {
			uPlot.paths.bars = original;
		}
	});

	for (const orientation of ['vertical', 'horizontal']) {
		for (const channels of [['fill'], ['stroke'], ['fill', 'stroke']]) {
			it(`renders per-category ${channels.join('/')} colors on component and group bars (${orientation})`, async () => {
				const colors = { fill: ['royalblue', 'darkorange'], stroke: ['darkorange', 'royalblue'] };
				const disp = Object.fromEntries(channels.map(channel => [channel, { kind: 3, values: () => colors[channel] }]));
				const data = [['A', 'B'], [8, 9], [2, 3]];
				const chartOptions = () => ({
					axes: [{ show: false }, { show: false }],
					series: [{}, { width: 2, fill: 'royalblue', stroke: 'darkorange' }, { width: 2, fill: 'royalblue', stroke: 'darkorange' }],
					scales: { y: { range: [0, 10] } },
				});
				const reference = mount(data, { orientation, groupSeries: [1] }, chartOptions()).u;
				const { u } = mount(data, { orientation, groupSeries: [1], bars: { disp } }, chartOptions());
				await Promise.resolve();
				for (const si of [1, 2]) {
					for (const channel of channels) {
						const paths = drawnPaths.get(u.series[si])[channel];
						assert.ok(paths instanceof Map);
						assert.deepEqual([...paths.keys()].sort(), [...colors[channel]].sort());
						for (const [di, color] of colors[channel].entries()) {
							const path = paths.get(color);
							assert.deepEqual(path.log.filter(entry => entry[0] === 'rect').flatMap(entry => entry.slice(1)), [rects(reference, si)[di]], 'color descriptors do not replace plugin geometry');
							let style;
							let painted = false;
							for (const [name, ...args] of u.ctx.log) {
								if (name === `${channel}Style`)
									style = args.at(-1);
								if (name === channel && args.some(args => args[0] === path)) {
									assert.equal(style, color);
									painted = true;
								}
							}
							assert.ok(painted, `${channel} paints series ${si}, category ${di}`);
						}
					}
				}
			});
		}
	}

	it('installs bar paths through opts and forwards bars options', () => {
		const original = uPlot.paths.bars;
		const calls = [];
		const path = () => {};
		const bars = { size: [.65, 35], align: 0, radius: .2 };
		uPlot.paths.bars = options => {
			calls.push(options);
			return path;
		};
		try {
			const plugin = barChartPlugin({ bars });
			const opts = { axes: [{}, {}], series: [{}, {}, {}], cache: { data: false } };
			const configured = plugin.opts({ data: [['A', 'B'], [1, 2], [3, 4]] }, opts) ?? opts;
			assert.deepEqual(configured.cache, { data: false, paths: false });
			assert.ok(calls.length > 0);
			for (const options of calls) {
				for (const key of Object.keys(bars))
					assert.deepEqual(options[key], bars[key]);
			}
			for (const series of configured.series.slice(1))
				assert.equal(series.paths, path);
			assert.equal(configured.scales.x.distr, 2);
			assert.equal(configured.scales.x.time, false);
			assert.equal(configured.scales.y.axis, 1);
			assert.equal(configured.scales.y.range.min.soft, 0);
			assert.equal(configured.scales.y.range.max.soft, 0);
		}
		finally {
			uPlot.paths.bars = original;
		}
	});

	for (const orientation of ['vertical', 'horizontal']) {
		for (const seriesCount of [1, 2]) {
			it(`updates distribution, width, ticks, and hover for ${seriesCount}-bar groups (${orientation})`, async () => {
				const horizontal = orientation === 'horizontal';
				const { u, plugin, measurements } = mount(Array.from({ length: seriesCount + 1 }, () => []), {
					orientation, labelRotation: horizontal ? 0 : -30,
				}, { series: Array.from({ length: seriesCount + 1 }, () => ({})), pxRatio: 2 });
				await Promise.resolve();
				u.over.dispatchEvent(new MouseEvent('mouseenter'));
				for (const count of [1, 4]) {
					const data = [Array.from({ length: count }, (_, i) => `Long category ${i}`),
						...Array.from({ length: seriesCount }, () => Array(count).fill(5))];
					u.setData(data);
					await Promise.resolve();
					const labelMeasures = () => measurements.filter(({ text }) => data[0].includes(text)).length;
					const before = labelMeasures();
					for (const mode of [SPACE_AROUND, SPACE_EVENLY, SPACE_BETWEEN]) {
						plugin._controls.setDistribution(mode);
						for (const width of [.1, .35, 1]) {
							plugin._controls.setGroupWidth(width);
							await Promise.resolve();
							assert.equal(u.data, data);
							assert.equal(labelMeasures(), before, 'spacing changes reuse label measurements');
							if (!horizontal)
								assertLayout(u);
							const gap = mode === SPACE_BETWEEN ? (count === 1 ? 0 : (1 - width) / (count - 1))
								: (1 - width) / (mode === SPACE_AROUND ? count : count + 1);
							const offset = mode === SPACE_BETWEEN ? 0 : mode === SPACE_AROUND ? gap / 2 : gap;
							const origin = horizontal ? u.bbox.top : u.bbox.left;
							const extent = horizontal ? u.bbox.height : u.bbox.width;
							for (let i = 0; i < count; i++) {
								const start = offset + i * (width / count + gap);
								assert.ok(Math.abs(u.valToPos(i, 'x', true) - origin - (start + width / count / 2) * extent) < 1);
								for (let si = 1; si <= seriesCount; si++) {
									const [x, y, w, h] = rects(u, si)[i];
									const expected = origin + (start + (si - 1) * width / count / seriesCount) * extent;
									assert.ok(Math.abs((horizontal ? y : x) - expected) <= 1);
									assert.ok(Math.abs((horizontal ? h : w) - width / count / seriesCount * extent) <= 1);
									u.setCursor({ left: (x + w / 2 - u.bbox.left) / u.pxRatio, top: (y + h / 2 - u.bbox.top) / u.pxRatio });
									assert.equal(u.cursor.idxs[si], i);
									if (seriesCount === 2)
										assert.equal(u.cursor.idxs[3 - si], null);
								}
							}
						}
					}
				}
			});
		}
	}

	it('validates distribution and width and skips unchanged or destroyed layout requests', async () => {
		for (const value of [0, 4, '2', null, NaN]) {
			assert.throws(() => barChartPlugin({ distribution: value }), RangeError);
			assert.throws(() => barChartPlugin({ barDistribution: value }), RangeError);
		}
		for (const value of [0, -1, 1.1, '0.5', NaN, Infinity]) {
			assert.throws(() => barChartPlugin({ bars: { size: [value] } }), RangeError);
			assert.throws(() => barChartPlugin({ barWidth: value }), RangeError);
		}
		const plugin = barChartPlugin();
		plugin._controls.setDistribution(SPACE_AROUND);
		plugin._controls.setGroupWidth(.4);
		plugin._controls.setBarDistribution(SPACE_EVENLY);
		plugin._controls.setBarWidth(.5);
		const { u } = mount([['Only'], [5]], {}, {}, plugin);
		await Promise.resolve();
		assert.deepEqual([u.scales.x.min, u.scales.x.max], [-1, 1]);
		assert.ok(Math.abs(rects(u, 1)[0][2] - u.bbox.width * .2) <= 1);
		let requests = 0;
		u.setScale = u.redraw = () => requests++;
		plugin._controls.setDistribution(SPACE_AROUND);
		plugin._controls.setGroupWidth(.4);
		plugin._controls.setBarDistribution(SPACE_EVENLY);
		plugin._controls.setBarWidth(.5);
		assert.throws(() => plugin._controls.setBarDistribution('2'), RangeError);
		assert.throws(() => plugin._controls.setBarWidth(0), RangeError);
		assert.throws(() => plugin._controls.setDistribution('2'), RangeError);
		assert.throws(() => plugin._controls.setGroupWidth(0), RangeError);
		assert.equal(requests, 0);
		destroy(u);
		plugin._controls.setDistribution(SPACE_EVENLY);
		plugin._controls.setGroupWidth(.8);
		plugin._controls.setBarDistribution(SPACE_BETWEEN);
		plugin._controls.setBarWidth(.8);
		assert.equal(requests, 0);
	});

	for (const layout of ['grouped', 'stacked', 'group-wide']) {
		it(`preserves nested distribution results after loop reordering (${layout})`, () => {
			const original = uPlot.paths.bars;
			const descriptors = [];
			uPlot.paths.bars = options => {
				descriptors.push(options.disp);
				return () => {};
			};
			try {
				const groupWidth = .6, barWidth = .55;
				const plugin = barChartPlugin({bars: {size: [groupWidth]}, barWidth, groupSeries: layout == 'group-wide' ? [1] : []});
				const opts = {
					series: Array.from({length: 5}, () => ({show: true})), axes: [{}, {}],
					stack: layout == 'stacked' ? {groups: [{series: [1, 3], dir: 0}, {series: [2, 4], dir: 0}]} : undefined,
				};
				plugin.opts({}, opts);
				const u = {series: opts.series, data: [[]], bbox: {width: 600, height: 400}};
				const members = layout == 'stacked' ? [[1, 3], [2, 4]] : layout == 'group-wide' ? [[2], [3], [4]] : [[1], [2], [3], [4]];
				for (const count of [0, 1, 5]) {
					u.data = [Array(count)];
					for (const distribution of [SPACE_BETWEEN, SPACE_AROUND, SPACE_EVENLY]) {
						plugin._controls.setDistribution(distribution);
						for (const barDistribution of [SPACE_BETWEEN, SPACE_AROUND, SPACE_EVENLY]) {
							plugin._controls.setBarDistribution(barDistribution);
							for (const hidden of [[], [1], [1, 2, 3, 4]]) {
								for (let si = 1; si < u.series.length; si++)
									u.series[si].show = !hidden.includes(si);
								const slots = members.map(group => group.filter(si => u.series[si].show))
									.filter(group => group.length > 0).sort((a, b) => a[0] - b[0]);
								const offsets = slots.map(() => Array(count));
								const groupOffsets = [];
								let expectedWidth = 0, expectedGroupWidth = 0;
								// Reference the original category-first nested distribution.
								distr(count, groupWidth, distribution, null, (di, groupOff, size) => {
									groupOffsets[di] = groupOff;
									expectedGroupWidth = size;
									if (slots.length > 0) {
										distr(slots.length, barWidth, barDistribution, null, (slot, off, width) => {
											expectedWidth = size * width;
											offsets[slot][di] = groupOff + size * off;
										});
									}
								});
								plugin.hooks.drawClear(u);
								assert.equal(descriptors[0].size.kind, 1);
																assert.equal(descriptors[0].size.values(u), expectedWidth);
								for (let slot = 0; slot < slots.length; slot++) {
									for (const si of slots[slot])
										assert.deepEqual(descriptors[0].x0.values(u, si), offsets[slot]);
								}
								if (layout == 'group-wide') {
									assert.deepEqual(descriptors[1].x0.values(u), groupOffsets);
									assert.equal(descriptors[1].size.kind, 1);
																		assert.equal(descriptors[1].size.values(u), expectedGroupWidth);
								}
							}
						}
					}
				}
			}
			finally { uPlot.paths.bars = original; }
		});
	}

	it('shares one uniform width and per-stack offsets across layout rebuilds', async () => {
		const original = uPlot.paths.bars;
		let disp, u;
		uPlot.paths.bars = options => {
			disp = options.disp;
			return original(options);
		};
		try {
			({ u } = mount([['A', 'B', 'C'], [2, 3, 4], [5, 6, 7], [1, 2, 3]], {}, {
				series: [{}, {}, {}, {}], stack: { groups: [{ series: [1, 3], dir: 0 }, { series: [2], dir: 0 }] },
			}));
		}
		finally {
			uPlot.paths.bars = original;
		}
		await Promise.resolve();
		const width = disp.size.values(u, 1);
		assert.equal(disp.size.kind, 1);
		assert.equal(width, .1);
		assert.equal(disp.size.values(u, 2), width);
		assert.equal(disp.size.values(u, 3), width);
		const offsets = disp.x0.values(u, 1);
		assert.equal(offsets, disp.x0.values(u, 3), 'non-adjacent stack members share offsets');
		assert.notEqual(offsets, disp.x0.values(u, 2));
		u.setSeries(2, { show: false });
		await Promise.resolve();
		assert.equal(disp.size.values(u, 1), .2);
		assert.equal(disp.size.values(u, 3), .2);
		assert.equal(disp.x0.values(u, 1), disp.x0.values(u, 3));
		u.setData([[], [], [], []]);
		await Promise.resolve();
		assert.equal(disp.size.values(u, 1), 0);
		assert.equal(offsets.length, 3, 'empty data leaves the previous offsets intact');
	});

	for (const orientation of ['vertical', 'horizontal']) {
		for (const groupWidth of [.6, 1]) {
			for (const seriesCount of [1, 2]) {
				it(`aligns distributed groups and ticks inside the plot (${orientation}, width ${groupWidth}, ${seriesCount} series)`, async () => {
					const horizontal = orientation === 'horizontal';
					const { u, plugin } = mount(Array.from({ length: seriesCount + 1 }, () => []), {
						orientation, distribution: SPACE_BETWEEN, bars: { size: [groupWidth] },
					}, { series: Array.from({ length: seriesCount + 1 }, () => ({})) });
					await Promise.resolve();
					assert.deepEqual([u.scales.x.min, u.scales.x.max], [-.5, .5]);
					for (const count of [1, 2, 7]) {
						u.setData([
							Array.from({ length: count }, (_, i) => `Long category label ${i}`),
							...Array.from({ length: seriesCount }, () => Array(count).fill(5)),
						]);
						await Promise.resolve();
						if (count === 1 && groupWidth === 1)
							assert.deepEqual([u.scales.x.min, u.scales.x.max], [-1, 1]);
						for (const pxRatio of [1, 2]) {
							u.setPxRatio(pxRatio);
							u.setSize({ width: pxRatio === 1 ? 480 : 900, height: 500 });
							if (!horizontal)
								plugin._controls.setLabelRotation(pxRatio === 1 ? -30 : 30);
							await Promise.resolve();
							if (!horizontal)
								assertLayout(u);
							const origin = horizontal ? u.bbox.top : u.bbox.left;
							const extent = horizontal ? u.bbox.height : u.bbox.width;
							const pos = horizontal ? 1 : 0;
							const size = horizontal ? 3 : 2;
							const groups = Array.from({ length: seriesCount }, (_, i) => rects(u, i + 1));
							for (let i = 0; i < count; i++) {
								const start = groups[0][i][pos];
								const last = groups.at(-1)[i];
								const end = last[pos] + last[size];
								const off = count === 1 ? 0 : i * (groupWidth / count + (1 - groupWidth) / (count - 1));
								assert.ok(Math.abs(start - (origin + off * extent)) <= 1);
								assert.ok(Math.abs(end - start - groupWidth / count * extent) <= 2);
								assert.ok(Math.abs((start + end) / 2 - u.valToPos(i, 'x', true)) <= 1);
								if (i === 0)
									assert.ok(Math.abs(start - origin) <= 1, 'first group reaches the plot edge');
								if (i === count - 1 && (count > 1 || groupWidth === 1))
									assert.ok(Math.abs(end - origin - extent) <= 1, 'last group reaches the plot edge');
							}
						}
					}
				});
			}
		}
	}

	it('uses original string and numeric X labels, every category tick, and bars on every Y series', async () => {
		const data = [['Long category A', 'B', 'Final category'], [2, 4, 3], [1, 3, 2]];
		const { u } = mount(data, {}, { series: [{}, { fill: 'red' }, { fill: 'blue' }] });
		await Promise.resolve();
		assertCategories(u, data[0]);
		assert.deepEqual(fullLabels(u), data[0]);
		assert.equal(u.data, data);
		assert.equal(u.axes[0]._rotate, 0);
		for (const seriesIdx of [1, 2]) {
			const bars = rects(u, seriesIdx);
			assert.equal(bars.length, 3);
			for (const [x, , w] of bars) {
				assert.ok(w > 0);
				assert.ok(x >= u.bbox.left && x + w <= u.bbox.left + u.bbox.width);
			}
		}
		for (const xs of [['Replacement', 'New'], [10, 75, 1000, 2000]]) {
			u.setData([xs, xs.map(() => 2), xs.map(() => 1)]);
			await Promise.resolve();
			assertCategories(u, xs.map(String));

			assert.deepEqual(u.data[0], xs, 'ordinal positions do not replace caller data');
		}
	});

	describe('minimum label spacing', () => {
		const pitch = u => Math.abs(u.valToPos(1, 'x', true) - u.valToPos(0, 'x', true)) / u.pxRatio;
		const indices = u => u.data[0].map((_, i) => i);
		const visible = u => u.axes[0]._splits ?? [];
		const layout = u => ({
			bbox: { ...u.bbox }, padding: u._padding.slice(),
			sizes: u.axes.map(axis => axis._size),
			ranges: Object.values(u.scales).map(scale => [scale.min, scale.max]),
		});
		const lines = u => u.ctx.log.slice(u.ctx.log.findLastIndex(entry => entry[0] === 'clearRect'))
			.filter(entry => entry[0] === 'moveTo' || entry[0] === 'lineTo');

		function assertDensity(u, threshold, labels = u.data[0].map(value => String(value ?? ''))) {
			const axis = u.axes[0];
			const stride = threshold === 0 ? 1 : Math.max(1, Math.ceil(axis._found?.[0] ?? 1));
			const selected = axis._found?.[1] === 0 ? [] : indices(u).filter(i => i % stride === 0);
			assert.deepEqual(axis._splits ?? [], selected, 'splits honor the core-selected increment');
			assert.deepEqual(axis._values ?? [], selected.map(i => labels[i]), 'only selected labels are formatted');
			assert.equal(axis.space(u, 0), Math.max(1, threshold));
			assert.deepEqual(axis._valueWidths ?? [], selected.map(i => width(u, labels[i])), 'widths match the selected labels');
			return stride;
		}

		for (const orientation of ['vertical', 'horizontal']) {
			it(`defaults to all labels and sizes only selected labels (${orientation})`, async () => {
				const data = [['repeat', 'repeat', 123456789, 'not a number', 'category E', 'F', 'G', 'Longest final category label'],
					[2, 3, 4, 5, 3, 2, 4, 5], [1, 2, 1, 2, 1, 2, 1, 2]];
				const original = structuredClone(data);
				const { u, plugin, measurements } = mount(data, {
					orientation, labelRotation: orientation === 'vertical' ? -35 : 0,
				}, {
					pxRatio: 1.25, series: [{}, {}, {}], axes: [{ grid: { show: true } }, {}],
					legend: { show: true },
				});
				await Promise.resolve();
				assertDensity(u, 0);
				u.setLegend({ idx: 1 });
				const baseline = {
					layout: layout(u), bars: [rects(u, 1), rects(u, 2)], lines: structuredClone(lines(u)),
					legend: structuredClone(u.legend.values), metrics: plugin._controls.getLabelMetrics(),

				};
				assert.equal(baseline.metrics.label, data[0].at(-1), 'the selected last label controls sizing');
				for (const threshold of [pitch(u) * 2.25, 10000.5, 0]) {
					plugin._controls.setMinLabelSpacing(threshold);
					await Promise.resolve();
					assertDensity(u, threshold);
					assert.deepEqual(u.legend.values, baseline.legend);
					assertMetrics(u, plugin);
					if (threshold === 0) {
						assert.deepEqual(layout(u), baseline.layout);
						assert.deepEqual([rects(u, 1), rects(u, 2)], baseline.bars);
						assert.deepEqual(lines(u), baseline.lines);
					}
					else {
						assert.ok(u.axes[0]._size < baseline.layout.sizes[0], 'unselected longest label reserves no space');
						assert.notDeepEqual(lines(u), baseline.lines, 'ticks and grid follow the selection');
					}
					const measured = measurements.length;
					u.redraw(false, true);
					await Promise.resolve();
					assert.equal(measurements.length, measured, 'unchanged selection reuses core measurements');
					assert.equal(u.data, data);
					assert.deepEqual(data, original);
					const drawn = drawnValues(u);
					for (const label of ['not a number', 'G', data[0].at(-1)])
						assert.equal(drawn.includes(label), u.axes[0]._values.includes(label));
				}
			});

			it(`recomputes density after resize, data, distribution, width, and DPR changes (${orientation})`, async () => {
				const makeData = count => [Array.from({ length: count }, (_, i) => `C${i}`), Array(count).fill(5)];
				const { u, plugin } = mount(makeData(8), { orientation, minLabelSpacing: 130.25 }, { pxRatio: 1.5 });
				await Promise.resolve();
				let threshold = 130.25;
				assertDensity(u, threshold);
				let before = visible(u);
				// Cross the 5-to-10 increment boundary for horizontal category ticks.
				u.setSize({ width: 360, height: 200 });
				await Promise.resolve();
				assertDensity(u, threshold);
				assert.notDeepEqual(visible(u), before, 'resize must update the stride');
				u.setData(makeData(11));
				await Promise.resolve();
				assertDensity(u, threshold);
				u.setSize({ width: 900, height: 700 });
				await Promise.resolve();
				assertDensity(u, threshold);

				threshold = pitch(u) * 2.02;
				plugin._controls.setMinLabelSpacing(threshold);
				await Promise.resolve();
				const beforeDistribution = assertDensity(u, threshold);
				plugin._controls.setDistribution(SPACE_BETWEEN);
				await Promise.resolve();
				assert.ok(assertDensity(u, threshold) <= beforeDistribution, 'distribution changes group-center pitch');
				plugin._controls.setGroupWidth(.1);
				await Promise.resolve();
				assertDensity(u, threshold);
				threshold = pitch(u) * 1.98;
				plugin._controls.setMinLabelSpacing(threshold);
				await Promise.resolve();
				const beforeWidth = assertDensity(u, threshold);
				plugin._controls.setGroupWidth(1);
				await Promise.resolve();
				assert.ok(assertDensity(u, threshold) >= beforeWidth, 'group width changes pitch under SPACE_BETWEEN');
				before = visible(u);
				u.setPxRatio(1.25);
				await Promise.resolve();
				assertDensity(u, threshold);
				assert.deepEqual(visible(u), before, 'threshold is CSS pixels, not canvas pixels');
			});
		}

		for (const orientation of ['vertical', 'horizontal']) {
			it(`delegates auto sizing and overflow padding to core and formats raw selected categories (${orientation})`, () => {
				const plugin = barChartPlugin({ orientation, inset: 12, maxLabelLength: 5, ellipsis: 'middle' });
				const u = { data: [['unused'], [1]] };
				const opts = { axes: [{ font: '16px serif' }, {}], series: [{}, {}] };
				plugin.opts(u, opts);
				const horizontalIdx = orientation === 'vertical' ? 0 : 1;
				assert.equal(opts.axes[horizontalIdx].size, uPlot.axisSize);
				assert.equal(opts.axes[1 - horizontalIdx].size, undefined);
				assert.equal(opts.axes[0].font, '16px serif');
				assert.deepEqual(opts.padding, [12, [12, Infinity], 12, [12, Infinity]]);
				assert.deepEqual(opts.axes[0].values(u, ['abcdefghij', 1234567890, false, null, undefined, '']),
					['ab…ij', '12…90', 'false', '', '', '']);
				assert.deepEqual(u.data, [['unused'], [1]], 'formatting uses its arguments without changing raw data');
			});
		}

		it('honors chosen increments and returns only integer category positions within range', () => {
			const plugin = barChartPlugin({ minLabelSpacing: 20 });
			const u = { data: [Array(8).fill('category')] };
			const opts = { axes: [{}, {}], series: [{}, {}] };
			plugin.opts(u, opts);
			const axis = opts.axes[0];
			for (const [min, max, incr, expected] of [
				[-.5, 7.5, 1, [0, 1, 2, 3, 4, 5, 6, 7]],
				[-.5, 7.5, 2, [0, 2, 4, 6]],
				[.5, 6.5, 2, [2, 4, 6]],
				[-20, 20, 2.1, [0, 3, 6]],
				[8, 10, 1, []],
			])
				assert.deepEqual(axis.splits(u, 0, min, max, incr), expected);
			plugin._controls.setMinLabelSpacing(0);
			assert.equal(axis.space(u, 0), 1);
			assert.deepEqual(axis.splits(u, 0, .5, 6.5, 100), [1, 2, 3, 4, 5, 6]);
		});

		it('formats supplied raw category values, including blank values', async () => {
			const data = [['abcdefghij', 'abcdefghij', 1234567890, 'non-numeric', 'uvwxyzabcd', false, 'last label'], Array(7).fill(2)];
			const { u, plugin } = mount(data, { maxLabelLength: 5, ellipsis: 'middle' });
			await Promise.resolve();
			const threshold = pitch(u) * 1.5;
			plugin._controls.setMinLabelSpacing(threshold);
			await Promise.resolve();
			assertDensity(u, threshold, ['ab…ij', 'ab…ij', '12…90', 'no…ic', 'uv…cd', 'false', 'la…el']);
			const raw = [data[0][3], null, data[0][2], undefined, '', data[0][5]];
			assert.deepEqual(u.axes[0].values(u, raw, 0), ['no…ic', '', '12…90', '', '', 'false']);
			plugin._controls.setLabelTruncation(5, 'end');
			await Promise.resolve();
			assertDensity(u, threshold, ['abcd…', 'abcd…', '1234…', 'non-…', 'uvwx…', 'false', 'last…']);
			plugin._controls.setMinLabelSpacing(0);
			await Promise.resolve();
			assertDensity(u, 0, ['abcd…', 'abcd…', '1234…', 'non-…', 'uvwx…', 'false', 'last…']);
			assert.deepEqual(u.data, data);
		});

		it('measures selected labels after resize and freezes ticks before overflow padding', async () => {
			const data = [['A', 'B', 'C', 'D', 'E', 'F', 'G', 'A very long final category label that needs padding'], Array(8).fill(5)];
			const { u, plugin, measurements } = mount(data, { labelRotation: -45, minLabelSpacing: 100 }, { width: 420 });
			await Promise.resolve();
			assertDensity(u, 100);
			assertMetrics(u, plugin);
			assert.ok(!measurements.some(({ text }) => text === data[0].at(-1)), 'unselected labels are not measured');
			const selected = u.axes[0]._splits.slice();
			const previous = new Set(u.axes[0]._values);
			const before = measurements.length;
			u.setSize({ width: 1400, height: 450 });
			await Promise.resolve();
			assertDensity(u, 100);
			assert.notDeepEqual(u.axes[0]._splits, selected);
			const newlyVisible = [...new Set(u.axes[0]._values)].filter(text => !previous.has(text));
			assert.deepEqual(measurements.slice(before).filter(({ text }) => data[0].includes(text)).map(({ text }) => text), newlyVisible);
			assertMetrics(u, plugin);
			assertLayout(u);
			const final = layout(u);
			const measured = measurements.length;
			u.redraw(false, true);
			await Promise.resolve();
			assert.deepEqual(layout(u), final, 'overflow padding does not feed back into tick selection');
			assert.equal(measurements.length, measured);
		});

		it('accepts finite nonnegative thresholds without a 300px cap and validates setters without side effects', async () => {
			const invalid = [-1, -.01, NaN, Infinity, -Infinity, '20', null, true, {}, []];
			for (const minLabelSpacing of invalid)
				assert.throws(() => barChartPlugin({ minLabelSpacing }), RangeError);
			const options = Object.freeze({ minLabelSpacing: 500.5 });
			const plugin = barChartPlugin(options);
			plugin._controls.setMinLabelSpacing(1000.25);
			const { u } = mount([['A', 'B', 'C', 'D'], [1, 2, 3, 4]], {}, {}, plugin);
			await Promise.resolve();
			assertDensity(u, 1000.25);
			assert.deepEqual(visible(u), [0]);
			let requests = 0;
			const redraw = u.redraw;
			const setScale = u.setScale;
			const setSize = u.setSize;
			for (const method of ['redraw', 'setScale', 'setSize']) {
				const original = u[method];
				u[method] = (...args) => { requests++; return original(...args); };
			}
			plugin._controls.setMinLabelSpacing(1000.25);
			for (const value of [...invalid, undefined])
				assert.throws(() => plugin._controls.setMinLabelSpacing(value), RangeError);
			await Promise.resolve();
			assert.equal(requests, 0, 'invalid and unchanged values must not request layout or redraw');
			assertDensity(u, 1000.25);
			plugin._controls.setMinLabelSpacing(.25);
			await Promise.resolve();
			assertDensity(u, .25);
			plugin._controls.setMinLabelSpacing(Number.MAX_VALUE);
			await Promise.resolve();
			assertDensity(u, Number.MAX_VALUE);
			assert.deepEqual(visible(u), [], 'no tick increment can meet this spacing');
			plugin._controls.setMinLabelSpacing(0);
			await Promise.resolve();
			assertDensity(u, 0);
			u.redraw = redraw;
			u.setScale = setScale;
			u.setSize = setSize;
			destroy(u);
			requests = 0;
			u.redraw = u.setScale = u.setSize = () => requests++;
			plugin._controls.setMinLabelSpacing(1234.5);
			await Promise.resolve();
			assert.equal(requests, 0, 'retained controls must not update a destroyed chart');
			assert.deepEqual(options, { minLabelSpacing: 500.5 });
		});

		it('keeps empty and single-category data valid at arbitrarily large spacing in both orientations', async () => {
			for (const orientation of ['vertical', 'horizontal']) {
				const { u, plugin } = mount([[], []], { orientation, minLabelSpacing: Number.MAX_VALUE });
				await Promise.resolve();
				assertDensity(u, Number.MAX_VALUE);
				for (const data of [[['Only category'], [5]], [[], []], [['Replacement'], [-3]]]) {
					u.setData(data);
					await Promise.resolve();
					assertDensity(u, Number.MAX_VALUE);
					assertMetrics(u, plugin);
					assert.ok(Object.values(u.bbox).every(Number.isFinite));
					assert.equal(u.data, data);
				}
			}
		});
	});

	it('refreshes native X labels on ordinary setData, including changed counts', async () => {
		const labels = ['First category label', 'Second category label'];
		const { u, plugin } = mount([labels, [1, 2]]);
		await Promise.resolve();
		assertCategories(u, labels);
		plugin._controls.setLabelTruncation(3);
		await Promise.resolve();
		assert.deepEqual(u.axes[0]._values, ['Fi…', 'Se…']);

		assert.deepEqual(u.data[0], labels);
		plugin._controls.setLabelTruncation(null);
		await Promise.resolve();
		for (const labels of [['Same count', 'Different names'], ['One', 'Two', 'Three', 'Four'], ['Only one']]) {
			const data = [labels, labels.map((_, i) => i + 1)];
			u.setData(data);
			await Promise.resolve();
			assertCategories(u, labels);
			assert.deepEqual(fullLabels(u), labels);
			assert.equal(u.data, data);
			assertMetrics(u, plugin);
		}

	});

	for (const orientation of ['vertical', 'horizontal']) {
		const horizontal = orientation === 'horizontal';

		it(`preserves a custom numeric axis scale and range functions while orienting every bar scale (${orientation})`, async () => {
			const amountRange = () => [-10, 10];
			const countRange = () => [-100, 100];
			const lineRange = () => [0, 1];
			const values = (u, ticks) => ticks.map(value => `amount ${value}`);
			const chartOptions = () => ({
				axes: [{}, { scale: 'amount', values }],
				series: [{}, { scale: 'amount' }, { scale: 'count' }, { scale: 'line', stroke: 'darkorange' }],
				scales: {
					amount: { ori: horizontal ? 1 : 0, range: amountRange },
					count: { ori: horizontal ? 1 : 0, range: countRange },
					line: { ori: horizontal ? 0 : 1, range: lineRange },
				},
			});
			const data = [['A', 'B'], [4, -6], [30, -50], [.25, .75]];
			const opts = chartOptions();
			const lineScale = { ...opts.scales.line };
			const plugin = barChartPlugin({ orientation, ignore: [3] });
			const configured = plugin.opts({ data }, opts) ?? opts;
			assert.equal(configured.axes[1].scale, 'amount');
			assert.equal(configured.axes[1].values, values);
			for (const [key, range] of [['amount', amountRange], ['count', countRange]]) {
				assert.equal(configured.scales[key].ori, horizontal ? 0 : 1);
				assert.equal(configured.scales[key].range, range);
			}
			assert.deepEqual(configured.scales.line, lineScale, 'a scale used only by ignored lines is unchanged');
			const { u } = mount(data, { orientation, ignore: [3] }, chartOptions());
			await Promise.resolve();
			assert.equal(u.axes[1].scale, 'amount');
			assert.ok(u.axes[1]._values.every(value => value.startsWith('amount ')));
			for (const si of [1, 2]) {
				const key = u.series[si].scale;
				const range = si === 1 ? amountRange : countRange;
				assert.equal(u.scales[key].range, range);
				assert.equal(u.scales[key].ori, horizontal ? 0 : 1);
				assert.deepEqual([u.scales[key].min, u.scales[key].max], range());
				for (const [di, rect] of rects(u, si).entries()) {
					const pos = horizontal ? 0 : 1;
					const zero = u.valToPos(0, key, true), end = u.valToPos(data[si][di], key, true);
					assert.ok(Math.abs(rect[pos] - Math.min(zero, end)) <= 1);
					assert.ok(Math.abs(rect[pos] + rect[pos + 2] - Math.max(zero, end)) <= 1, 'each bar uses its own numeric scale');
				}
			}
			u.setData([['A', 'B'], [8, -2], [70, -10], [.1, .9]]);
			await Promise.resolve();
			assert.equal(u.scales.amount.range, amountRange);
			assert.equal(u.scales.count.range, countRange);
			assert.deepEqual([u.scales.amount.min, u.scales.amount.max], [-10, 10]);
			assert.deepEqual([u.scales.count.min, u.scales.count.max], [-100, 100]);
		});

		it(`creates orientation defaults for undeclared custom bar scales without replacing the numeric axis scale (${orientation})`, () => {
			const opts = { axes: [{}, { scale: 'amount' }], series: [{}, { scale: 'amount' }, { scale: 'count' }, {}] };
			const plugin = barChartPlugin({ orientation });
			const configured = plugin.opts({ data: [['A'], [2], [3], [4]] }, opts) ?? opts;
			assert.equal(configured.axes[1].scale, 'amount');
			for (const key of ['amount', 'count', 'y'])
				assert.equal(configured.scales[key].ori, horizontal ? 0 : 1);
		});
	}

	it('preserves caller fonts, formatted Y values, fills, and explicit Y range configurations', async () => {
		const values = (u, splits) => splits.map(value => `${value.toFixed(2)} widgets`);
		const fill = () => 'orange';
		const labels = ['Alpha', 'Beta'];
		const { u, measurements } = mount([labels, [2, 7]], {}, {
			axes: [{ font: '18px serif' }, { font: '14px monospace', values }],
			series: [{}, { fill }],
			scales: { y: { range: [-5, 15] } },
		});
		await Promise.resolve();
		assertCategories(u, labels);
		assert.equal(u.axes[0].font[0], '18px serif');
		assert.equal(u.axes[1].font[0], '14px monospace');
		assert.equal(u.axes[1].values, values);
		assert.equal(u.series[1].fill, fill);
		assert.deepEqual([u.scales.y.min, u.scales.y.max], [-5, 15]);
		assert.ok(measurements.some(({ text, font }) => text.endsWith(' widgets') && font === '14px monospace'));

		for (const range of [[-5, 15], [0, null], () => [-7, 21], { min: { soft: -20, pad: .2 }, max: { hard: 50 } }]) {
			const opts = { axes: [{}, {}], series: [{}, {}], scales: { y: { range } } };
			const expected = typeof range === 'function' ? range : structuredClone(range);
			const configured = barChartPlugin().opts({ data: [[0, 1], [2, 7]] }, opts) ?? opts;
			assert.deepEqual(configured.scales.y.range, expected);
		}
	});

	it('measures on offscreen contexts shared by font without repeated font assignments or save/restore', async () => {
		const plugin = barChartPlugin();
		let revision = 0;
		const chartOptions = {
			axes: [
				{ font: '14px serif' },
				{ font: '14px serif', values: (u, splits) => splits.map(value => `Y${revision}: ${value}`) },
			],
		};
		const { u, measurements } = mount([['Alpha', 'Beta'], [1, 2]], {}, chartOptions, plugin);
		assert.equal(measurements.length, 0, 'measurement runs during layout');
		await Promise.resolve();

		function assertContexts(expected) {
			assert.ok(measurements.length > 0);
			assert.ok(measurements.every(({ ctx }) => ctx !== u.ctx), 'measurement never uses the drawing context');
			assert.deepEqual(new Set(measurements.map(({ ctx }) => ctx)), new Set(expected));
			for (const ctx of expected) {
				const canvas = ctx.canvas;
				assert.ok(!(canvas instanceof HTMLCanvasElement));
				assert.deepEqual([canvas.width, canvas.height], [1, 1]);
				assert.equal(ctx.log.filter(entry => entry[0] === 'font').length, 1);
				assert.ok(ctx.log.every(entry => entry[0] !== 'save' && entry[0] !== 'restore'));
			}
		}

		const shared = measurements.find(({ text }) => text === 'Alpha').ctx;
		assert.ok(measurements.some(({ text, ctx }) => text.startsWith('Y0:') && ctx === shared), 'same-font axes share a context');
		assertContexts([shared]);

		const other = mount([['Other font', 'Category'], [1, 2]], {}, {
			axes: [{ font: '18px monospace' }, { font: '18px monospace' }],
		});
		await Promise.resolve();
		const separate = other.measurements[0].ctx;
		assert.notEqual(separate, shared, 'different initial fonts use separate contexts');
		assert.ok(other.measurements.every(({ font, ctx }) => font === '18px monospace' && ctx === separate));
		assertContexts([shared]);

		for (const nextRevision of [1, 2, 3]) {
			revision = nextRevision;
			const before = measurements.length;
			const labels = [`Alpha ${revision}`, `Beta ${revision}`];
			u.setData([labels, [revision, revision * 2]]);
			await Promise.resolve();
			const recent = measurements.slice(before);
			assert.deepEqual(recent.filter(({ text }) => labels.includes(text)).map(({ text }) => text), labels);
			assert.ok(recent.some(({ text, ctx }) => text.startsWith(`Y${revision}:`) && ctx === shared));
			assertContexts([shared]);
		}

		const beforeReuse = measurements.length;
		u.redraw(false, true);
		await Promise.resolve();
		assert.equal(measurements.length, beforeReuse, 'unchanged labels reuse core widths');
		assertContexts([shared]);

		destroy(u);
		const next = mount([['Gamma', 'Delta'], [3, 4]], {}, chartOptions, plugin);
		await Promise.resolve();
		const nextContexts = new Set(next.measurements.map(({ ctx }) => ctx));
		assert.equal(nextContexts.size, 1);
		assert.ok(nextContexts.has(shared) && !nextContexts.has(separate), 'global font contexts survive destroy');
		assert.ok(!nextContexts.has(next.u.ctx));
	});

	it('sizes Y from formatted ticks and retains tick-aware zero soft defaults across data changes', async () => {
		const values = (u, splits) => splits.map(value => `${value.toFixed(3)} units`);
		const { u, measurements } = mount([['A', 'B', 'C'], [20, 40, 60]], {}, { axes: [{}, { values }] });
		await Promise.resolve();
		const sizes = [];
		for (const ys of [[20, 40, 60], [-60, -40, -20], [-1e7, 0, 2e7], [-.002, 0, .004]]) {
			u.setData([u.data[0], ys]);
			await Promise.resolve();
			const axis = u.axes[1];
			assert.equal(u.scales.y.axis, 1);
			assert.deepEqual([axis._splits[0], axis._splits.at(-1)], [u.scales.y.min, u.scales.y.max]);
			assert.ok(u.scales.y.min <= Math.min(0, ...ys));
			assert.ok(u.scales.y.max >= Math.max(0, ...ys));
			if (ys.every(y => y > 0)) assert.equal(u.scales.y.min, 0);
			if (ys.every(y => y < 0)) assert.equal(u.scales.y.max, 0);
			const labels = axis._values.filter(label => label != null);
			assert.ok(labels.length > 0);
			assert.deepEqual(axis._values, values(u, axis._splits));
			for (const label of labels)
				assert.ok(measurements.some(({ text, font }) => text === label && font === axis.font[0]));
			assert.equal(axis._size, Math.ceil(Math.max(...labels.map(label => width(u, label, 1))) + axis.ticks.size + axis.gap));
			sizes.push(axis._size);
		}
		assert.ok(new Set(sizes).size > 1);
		assert.equal(measurements.filter(({ text }) => ['A', 'B', 'C'].includes(text)).length, 3, 'Y changes retain cached X metrics');
	});

	it('exposes controls at factory time, applies pre-mount settings, and stops redrawing after destroy', async () => {
		const options = Object.freeze({ labelRotation: 15, maxLabelLength: 4, ellipsis: 'end' });
		const plugin = barChartPlugin(options);
		const controls = plugin._controls;
		const methods = ['setHoverMode', 'setShowValues', 'setDistribution', 'setGroupWidth', 'setBarDistribution', 'setBarWidth', 'setLabelRotation', 'setLabelTruncation', 'setMinLabelSpacing', 'getLabelMetrics'];
		assert.deepEqual(Object.keys(controls).sort(), methods.slice().sort());
		for (const method of methods)
			assert.equal(typeof controls[method], 'function');
		assert.equal(typeof plugin.opts, 'function');
		assert.equal(typeof plugin.hooks, 'object');
		assert.deepEqual(plugin._controls.getLabelMetrics(), { label: '', width: 0 });
		plugin._controls.setLabelRotation(-45);
		plugin._controls.setLabelTruncation(5, 'middle');
		const { u } = mount([['abcdefghij', 'xy'], [1, 2]], {}, {}, plugin);
		await Promise.resolve();
		assert.equal(u.axes[0]._rotate, -45);
		assert.deepEqual(u.axes[0]._values, ['ab…ij', 'xy']);
		assertMetrics(u, plugin);
		const redraw = u.redraw;
		let redraws = 0;
		u.redraw = (...args) => { redraws++; return redraw(...args); };
		plugin._controls.setLabelRotation(45);
		await Promise.resolve();
		assert.ok(redraws > 0);
		assert.equal(u.axes[0]._rotate, 45);
		destroy(u);
		const before = redraws;
		plugin._controls.setLabelRotation(0);
		plugin._controls.setLabelTruncation(null);
		await Promise.resolve();
		assert.equal(plugin._controls, controls, 'the controls object survives init and destroy');
		assert.deepEqual(controls.getLabelMetrics(), { label: '', width: 0 });
		assert.equal(redraws, before, 'controls must not redraw a destroyed chart');
		assert.deepEqual(options, { labelRotation: 15, maxLabelLength: 4, ellipsis: 'end' }, 'factory and methods leave caller options unchanged');
	});

	it('truncates at either end or middle, handles maxLength 1, and skips repeated settings without changing data', async () => {
		const data = [['abcdefghij', 'xy'], [1, 2]];
		const original = structuredClone(data);
		const { u, plugin } = mount(data);
		await Promise.resolve();
		const redraw = u.redraw;
		let redraws = 0;
		u.redraw = (...args) => { redraws++; return redraw(...args); };
		plugin._controls.setLabelRotation(0);
		plugin._controls.setLabelTruncation(null);
		plugin._controls.setLabelTruncation(undefined);
		await Promise.resolve();
		assert.equal(redraws, 0, 'unchanged normalized settings need no redraw');
		for (const [limit, ellipsis, expected] of [
			[5, 'end', ['abcd…', 'xy']],
			[5, 'middle', ['ab…ij', 'xy']],
			[1, 'middle', ['…', '…']],
			[undefined, undefined, data[0]],
		]) {
			const before = redraws;
			plugin._controls.setLabelTruncation(limit, ellipsis);
			await Promise.resolve();
			assert.equal(redraws, before + 1);
			assert.deepEqual(u.axes[0]._values, expected);
			assert.deepEqual(fullLabels(u), data[0]);
			assertMetrics(u, plugin);
			const after = redraws;
			plugin._controls.setLabelTruncation(limit, ellipsis);
			await Promise.resolve();
			assert.equal(redraws, after);
		}
		assert.equal(u.data, data);
		assert.deepEqual(data, original);
	});

for (const options of [{}, { labelRotation: 45 }, { orientation: 'horizontal' }]) {
	it(`requests layout for changed truncation settings and reuses unchanged widths: ${JSON.stringify(options)}`, async () => {
		const { u, plugin, measurements } = mount([['Alpha', 'Beta'], [1, 2]], options);
		await Promise.resolve();
		const axis = u.axes[0];
		const widths = axis._valueWidths;
		const before = measurements.length;
		assert.ok(widths.length > 0);
		const redraw = u.redraw;
		const requests = [];
		u.redraw = (...args) => { requests.push(args); return redraw(...args); };

		for (const [maxLength, position, expected] of [
			[100, 'end', 1],
			[100, 'end', 1],
			[100, 'middle', 2],
			[100, undefined, 2],
			[null, undefined, 3],
			[undefined, undefined, 3],
			[null, 'end', 4],
		]) {
			plugin._controls.setLabelTruncation(maxLength, position);
			await Promise.resolve();
			assert.deepEqual(requests, Array.from({ length: expected }, () => [false, true]));
			assert.deepEqual(axis._values, ['Alpha', 'Beta']);
			assert.equal(axis._valueWidths, widths, 'unchanged output retains the measured widths');
			assert.equal(measurements.length, before, 'layout does not measure unchanged output again');
			assertMetrics(u, plugin);
		}
	});
}

it('rejects invalid method inputs without changing the current settings or redrawing', async () => {
		const { u, plugin } = mount([['Alphabet', 'Beta'], [1, 2]], { labelRotation: 15, maxLabelLength: 4 });
		await Promise.resolve();
		let redraws = 0;
		u.redraw = () => { redraws++; };
		for (const degrees of [NaN, Infinity, -Infinity, -91, 91, '45', null])
			assert.throws(() => plugin._controls.setLabelRotation(degrees));
		for (const limit of [0, -1, 1.5, NaN, Infinity, '4'])
			assert.throws(() => plugin._controls.setLabelTruncation(limit));
		assert.throws(() => plugin._controls.setLabelTruncation(4, 'start'));
		await Promise.resolve();
		assert.equal(redraws, 0, 'invalid method input must not redraw');
		assert.equal(u.axes[0]._rotate, 15);
		assert.deepEqual(u.axes[0]._values, ['Alp…', 'Beta']);
	});

	it('keeps chart instances, plugin methods, and measurement caches independent', async () => {
		const a = mount([['Shared label', 'A'], [1, 2]]);
		const b = mount([['Shared label', 'B'], [3, 4]], {}, { axes: [{ font: '20px serif' }, {}] });
		assert.notEqual(a.plugin, b.plugin);
		assert.notEqual(a.plugin._controls, b.plugin._controls);
		assert.notEqual(a.plugin._controls.setLabelRotation, b.plugin._controls.setLabelRotation);
		assert.notEqual(a.plugin._controls.setLabelTruncation, b.plugin._controls.setLabelTruncation);
		assert.notEqual(a.plugin._controls.getLabelMetrics, b.plugin._controls.getLabelMetrics);
		await Promise.resolve();
		assertMetrics(a.u, a.plugin);
		assertMetrics(b.u, b.plugin);
		assert.notEqual(a.plugin._controls.getLabelMetrics().width, b.plugin._controls.getLabelMetrics().width);
		const before = b.measurements.length;
		const metrics = { ...b.plugin._controls.getLabelMetrics() };
		a.plugin._controls.setLabelTruncation(4);
		a.plugin._controls.setLabelRotation(90);
		a.u.setData([['Changed', 'Labels', 'Here'], [1, 2, 3]]);
		await Promise.resolve();
		b.u.redraw(false, true);
		await Promise.resolve();
		assert.deepEqual(b.u.axes[0]._values, ['Shared label', 'B']);
		assert.equal(b.u.axes[0]._rotate, 0);
		assert.deepEqual(b.plugin._controls.getLabelMetrics(), metrics);
		assert.equal(b.measurements.length, before);
		destroy(a.u);
		b.plugin._controls.setLabelRotation(-90);
		b.plugin._controls.setLabelTruncation(6, 'middle');
		await Promise.resolve();
		assert.equal(b.u.axes[0]._rotate, -90);
		assert.deepEqual(b.u.axes[0]._values, ['Sha…el', 'B']);
		assertMetrics(b.u, b.plugin);
	});

	it('attributes shared-context measurements to each plot after resize and DPR changes', async () => {
		const labels = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
		// Use a shared test font so a context cached by an unrelated canvas mock cannot hide measurements.
		const axes = [{ font: '12px bar-measure-test' }, { font: '12px bar-measure-test' }];
		const a = mount([labels, [1, 2, 3, 4, 5, 6]], { minLabelSpacing: 100 }, { axes, width: 400 });
		const b = mount([labels, [1, 2, 3, 4, 5, 6]], { orientation: 'horizontal', minLabelSpacing: 100 }, { axes, height: 400 });
		await Promise.resolve();
		const context = a.measurements.find(({ text }) => text === 'Alpha').ctx;
		assert.equal(b.measurements.find(({ text }) => text === 'Alpha').ctx, context);

		for (const ratio of [1, 2, 1]) {
			for (const [active, other] of [[a, b], [b, a]]) {
				const before = active.measurements.length;
				const otherBefore = other.measurements.length;
				const previous = active.u.axes.map(axis => new Set(active.u.pxRatio === ratio ? axis._values : []));
				active.u.setSize({ width: 1000, height: 1000 });
				active.u.setPxRatio(ratio);
				await Promise.resolve();
				const recent = active.measurements.slice(before).map(({ text }) => text);
				for (const [idx, axis] of active.u.axes.entries()) {
					const expected = [...new Set(axis._values)].filter(text => text != null && !previous[idx].has(text));
					assert.deepEqual(recent.filter(text => labels.includes(text) === (idx === 0)), expected);
				}
				assert.equal(other.measurements.length, otherBefore, 'the inactive plot receives no measurements');
				assertMetrics(active.u, active.plugin);
			}
		}
	});

	it('reads numeric maximum-line widths for selected unrotated category metrics', async () => {
		const { u, plugin, measurements } = mount([['tiny', 'longer\nshort', null, ''], [1, 2, 3, 4]]);
		await Promise.resolve();
		const axis = u.axes[0];
		assert.deepEqual(axis._values, ['tiny', 'longer\nshort', '', '']);
		assert.deepEqual(axis._valueWidths, [width(u, 'tiny'), width(u, 'longer'), 0, 0]);
				assert.ok(axis._valueWidths.every(value => typeof value === 'number'));
		assertMetrics(u, plugin);
		const before = measurements.length;
		for (let i = 0; i < 3; i++)
			assert.deepEqual(plugin._controls.getLabelMetrics(), { label: 'longer\nshort', width: width(u, 'longer') });
		assert.equal(measurements.length, before, 'metrics readout never measures text');
	});

	it('handles empty and single-category datasets through ordinary setData', async () => {
		const { u, plugin } = mount([[], []]);
		await Promise.resolve();
		assertCategories(u, []);
		assert.deepEqual(plugin._controls.getLabelMetrics(), { label: '', width: 0 });
		for (const data of [[['Only category'], [5]], [[], []], [['Replacement'], [-3]]]) {
			u.setData(data);
			await Promise.resolve();
			assertCategories(u, data[0]);
			assertMetrics(u, plugin);
			assert.deepEqual(fullLabels(u), data[0]);
			if (data[0].length === 1) {
				const [[x, , w]] = rects(u, 1);
				assert.ok(w > 0 && x >= u.bbox.left && x + w <= u.bbox.left + u.bbox.width);
			}
		}
	});

	function assertHorizontalLayout(u, inset = 8) {
		assertCategories(u, u.axes[0]._values, true);
		assert.equal(u.scales.y.ori, 0);
		assert.equal(u.axes[1].side, 2);
		for (const [i, axis] of u.axes.slice(0, 2).entries()) {
			assert.equal(axis._rotate, 0);
			const extent = i === 0 ? Math.max(0, ...axis._values.map(label => width(u, label))) : axis.font[1] / u.pxRatio;
			assert.equal(axis._size, Math.ceil(extent + (axis.ticks.show ? axis.ticks.size : 0) + axis.gap));
		}
		assert.ok(Object.values(u.bbox).every(Number.isFinite));
		assert.ok(u.bbox.width > 0 && u.bbox.height > 0);
		assert.ok(u._padding.every(pad => pad >= inset));
		const axis = u.axes[1];
		for (const [i, label] of axis._values.entries()) {
			const center = u.valToPos(axis._splits[i], 'y', true) / u.pxRatio;
			const half = width(u, label, 1) / 2;
			assert.ok(center - half >= inset - 1 / u.pxRatio);
			assert.ok(center + half <= u.width - inset + 1 / u.pxRatio);
		}
	}

	function assertHorizontalRects(u, seriesIdx = 1) {
		const bars = rects(u, seriesIdx);
		assert.equal(bars.length, u.data[0].length);
		const zero = u.valToPos(0, 'y', true);
		for (const [i, [x, y, w, h]] of bars.entries()) {
			assert.ok([x, y, w, h].every(Number.isFinite));
			assert.ok(w > 0 && h > 0);
			assert.ok(x >= u.bbox.left - 1 && x + w <= u.bbox.left + u.bbox.width + 1);
			assert.ok(y >= u.bbox.top - 1 && y + h <= u.bbox.top + u.bbox.height + 1);

			assert.ok(Math.abs(y + h / 2 - u.valToPos(i, 'x', true)) <= 1);
			const value = u.data[seriesIdx][i];
			const endpoint = u.valToPos(value, 'y', true);
			assert.ok(Math.abs((value > 0 ? x : x + w) - zero) <= 1, `bar ${i} starts at zero`);
			assert.ok(Math.abs((value > 0 ? x + w : x) - endpoint) <= 1, `bar ${i} ends at its value`);
			if (i > 0) assert.ok(y > bars[i - 1][1], 'categories run top-down');
		}
	}

	it('validates orientation and rejects horizontal rotation before and after mounting', async () => {
		for (const orientation of ['diagonal', '', null, 0, true])
			assert.throws(() => barChartPlugin({ orientation }));
		for (const labelRotation of [-90, -1, 1, 45, 90])
			assert.throws(() => barChartPlugin({ orientation: 'horizontal', labelRotation }), RangeError);
		const plugin = barChartPlugin({ orientation: 'horizontal' });
		assert.throws(() => plugin._controls.setLabelRotation(15), RangeError);
		plugin._controls.setLabelRotation(0);
		const { u } = mount([['Alpha', 'Beta'], [1, 2]], {}, {}, plugin);
		await Promise.resolve();
		let redraws = 0;
		u.redraw = () => { redraws++; };
		for (const degrees of [-45, 45])
			assert.throws(() => plugin._controls.setLabelRotation(degrees), RangeError);
		plugin._controls.setLabelRotation(0);
		await Promise.resolve();
		assert.equal(redraws, 0);
		assertHorizontalLayout(u);
		assertMetrics(u, plugin);
		const vertical = mount([['A', 'B'], [1, 2]], { orientation: 'vertical' }).u;
		await Promise.resolve();
		assertCategories(vertical, ['A', 'B']);
		assertLayout(vertical);
	});

	it('draws horizontal bars from zero for mixed, positive, and negative values while preserving numeric formatting and range', async () => {
		const labels = ['First', 'Second', 'Third'];
		const values = (u, splits) => splits.map(value => `${value.toFixed(1)} units`);
		const range = () => [-10, 10];
		const { u } = mount([labels, [-6, 3, 8]], { orientation: 'horizontal' }, {
			axes: [{ font: '16px serif' }, { font: '14px monospace', values }],
			scales: { y: { range } },
		});
		await Promise.resolve();
		for (const ys of [[-6, 3, 8], [2, 4, 8], [-8, -4, -2]]) {
			u.setData([labels, ys]);
			await Promise.resolve();
			assertCategories(u, labels, true);
			assertHorizontalLayout(u);
			assertHorizontalRects(u);
			assert.equal(u.axes[0].font[0], '16px serif');
			assert.equal(u.axes[1].font[0], '14px monospace');
			assert.equal(u.axes[1].values, values);
			assert.deepEqual(u.axes[1]._values, values(u, u.axes[1]._splits));
			assert.deepEqual([u.scales.y.min, u.scales.y.max], [-10, 10]);
		}
		for (const range of [[-5, 15], [0, null], () => [-7, 21], { min: { soft: -20, pad: .2 }, max: { hard: 50 } }]) {
			const opts = { axes: [{}, {}], series: [{}, {}], scales: { y: { range } } };
			const expected = typeof range === 'function' ? range : structuredClone(range);
			const configured = barChartPlugin({ orientation: 'horizontal' }).opts({ data: [labels, [1, 2, 3]] }, opts) ?? opts;
			assert.deepEqual(configured.scales.y.range, expected);
		}
	});

	it('reserves horizontal category width after the early numeric tick selection', async () => {
		const { u, plugin } = mount([['A', 'B', 'C'], [20, 40, 80]], { orientation: 'horizontal', inset: 12 }, {
			axes: [{ font: '14px serif', gap: 7, ticks: { show: false, size: 11 } }, { space: 70, gap: 9, ticks: { size: 13 } }],
			scales: { y: { range: [0, 100] } },
		});
		await Promise.resolve();
		assertHorizontalLayout(u, 12);
		const before = { width: u.bbox.width, height: u.bbox.height, size: u.axes[0]._size, splits: u.axes[1]._splits.slice() };
		const data = [['A much longer category label that needs more room', 'B', 'C'], [20, 40, 80]];
		u.setData(data);
		await Promise.resolve();
		assert.equal(u.data, data);
		assertCategories(u, data[0], true);
		assertMetrics(u, plugin);
		assertHorizontalLayout(u, 12);
		assertHorizontalRects(u);
		assert.ok(u.bbox.width < before.width);
		assert.equal(u.bbox.height, before.height);
		assert.equal(before.width - u.bbox.width, u.axes[0]._size - before.size);
		assert.deepEqual(u.axes[1]._splits, before.splits, 'horizontal selection uses provisional category width, not measured width');
		u.axes[0].ticks.show = true;
		u.axes[1].ticks.show = false;
		u.redraw(false, true);
		await Promise.resolve();
		assertHorizontalLayout(u, 12);
	});

	function mountHorizontalRange(data, chartOptions) {
		const selections = [];
		const plugin = barChartPlugin({ orientation: 'horizontal' });
		return {
			...mount(data, {}, chartOptions, {
				...plugin,
				opts(u, opts) {
					plugin.opts(u, opts);
					const space = opts.axes[1].space;
					opts.axes[1].space = (u, axisIdx, min, max, dim) => {
						selections.push({ axisIdx, min, max, dim, space, width: u.bbox.width / u.pxRatio, padding: u._padding.slice() });
						return space;
					};
				},
			}),
			selections,
		};
	}

	function assertHorizontalRange(u, selections, space = 100) {
		const axis = u.axes[1];
		const scale = u.scales.y;
		const dim = u.width - 50 - 16;
		assert.equal(scale.axis, 1);
		assert.equal(scale._tickFit, true, 'horizontal numeric scale uses tick-aware ranging');
		assert.deepEqual(scale._raw, [20, 80]);
		assert.deepEqual(selections, [{ axisIdx: 1, min: 20, max: 80, dim, space, width: dim, padding: [8, 8, 8, 8] }],
			'one early range selection uses provisional vertical axis width and baseline padding');
		const expected = rangeY(20, 80, dim, { min: { soft: 0 }, max: { soft: 0 } }, axis.ramp, axis.exact, space);
		assert.ok(expected && expected.count > 1);
		assert.deepEqual(scale._grid, expected);
		assert.deepEqual([scale.min, scale.max], [expected.min, expected.max]);
		assert.deepEqual(axis._splits, Array.from({ length: expected.count + 1 }, (_, i) => expected.min + i * expected.incr));
		assert.deepEqual(axis._found, [expected.incr, dim / expected.count], 'tick spacing uses the provisional plot width');
		assert.equal(u.bbox.width / u.pxRatio, u.width - u.axes[0]._size - u._padding[1] - u._padding[3]);
		assertHorizontalLayout(u);
		return { dim, range: { ...scale._grid }, splits: axis._splits.slice() };
	}

	for (const pxRatio of [1, 2]) {
		for (const space of [100, 70]) {
			it(`ranges horizontal ticks before category auto-sizing, independently of height (DPR ${pxRatio}, space ${space})`, async () => {
				const labels = ['A', 'B', 'C'];
				const ys = [20, 40, 80];
				const { u, selections } = mountHorizontalRange([labels, ys], {
					width: 900, pxRatio,
					axes: [{ font: '14px serif' }, space === 100 ? {} : { space }],
				});
				await Promise.resolve();
				const before = assertHorizontalRange(u, selections, space);
				const beforeHeight = u.bbox.height;
				selections.length = 0;
				u.setData([['A'.repeat(51), 'B', 'C'], ys]);
				await Promise.resolve();
				const wider = assertHorizontalRange(u, selections, space);
				assert.deepEqual(wider, before, 'category measurement does not repeat the horizontal tick selection');
				assert.equal(u.bbox.height, beforeHeight);
				assert.equal(u.axes[0]._size, 50 * 7 + 7 + u.axes[0].ticks.size + u.axes[0].gap, 'selected categories still reserve their measured width');

				for (const height of [300, 600]) {
					selections.length = 0;
					u.setSize({ width: 900, height });
					await Promise.resolve();
					assert.deepEqual(assertHorizontalRange(u, selections, space), wider, 'height-only resize retains width, range, and ticks');
					assert.notEqual(u.bbox.height, beforeHeight);
				}

				selections.length = 0;
				u.setData([labels, ys]);
				await Promise.resolve();
				assert.deepEqual(assertHorizontalRange(u, selections, space), before, 'short labels restore the original selection');
				const counts = [];
				for (const width of [480, 700, 900]) {
					selections.length = 0;
					u.setSize({ width, height: 600 });
					await Promise.resolve();
					const current = assertHorizontalRange(u, selections, space);
					counts.push(current.range.count);
					if (width === 700 && space === 70)
						assert.notDeepEqual(current.range, rangeY(20, 80, current.dim, { min: { soft: 0 }, max: { soft: 0 } }, u.axes[1].ramp, u.axes[1].exact, 100),
							'explicit space overrides the plugin default without disabling tick-aware ranging');
				}
				assert.ok(new Set(counts).size > 1, 'numeric tick count responds to CSS chart width');
			});
		}

		it(`applies horizontal numeric formatter overflow without range feedback across redraws (DPR ${pxRatio})`, async () => {
			let suffix = '';
			const formatted = [];
			const values = (u, splits) => {
				formatted.push(u.scales.y._grid);
				return splits.map(value => `${value}${suffix}`);
			};
			const { u, selections } = mountHorizontalRange([['A', 'B', 'C'], [20, 40, 80]], {
				width: 900, pxRatio,
				axes: [{ font: '14px serif' }, { font: '14px serif', values }],
			});
			await Promise.resolve();
			const baseline = assertHorizontalRange(u, selections);
			const sizes = u.axes.map(axis => axis._size);
			const padding = u._padding.slice();
			const plotWidth = u.bbox.width;
			for (const next of [' units'.repeat(10), '']) {
				suffix = next;
				let previous;
				for (let pass = 0; pass < 3; pass++) {
					selections.length = formatted.length = 0;
					u.redraw(false, true);
					await Promise.resolve();
					assert.deepEqual(assertHorizontalRange(u, selections), baseline, 'formatter width does not change the selected range or ticks');
					assert.equal(formatted.length, 1, 'one numeric formatting pass per layout');
					assert.equal(formatted[0], u.scales.y._grid, 'formatting does not replace the range');
					assert.deepEqual(u.axes[1]._values, baseline.splits.map(value => `${value}${suffix}`));
					assert.deepEqual(u.axes.map(axis => axis._size), sizes);
					if (suffix) {
						assert.ok(u._padding[1] > padding[1] && u._padding[3] > padding[3]);
						assert.ok(u.bbox.width < plotWidth);
					}
					else {
						assert.deepEqual(u._padding, padding);
						assert.equal(u.bbox.width, plotWidth);
					}
					assertHorizontalLayout(u);
					const current = { padding: u._padding.slice(), bbox: { ...u.bbox } };
					if (previous)
						assert.deepEqual(current, previous, 'unchanged redraw does not accumulate overflow padding');
					previous = current;
				}
			}
		});
	}

	it('keeps horizontal truncation and metrics category-oriented and reuses offscreen contexts through resize and DPR changes', async () => {
		const data = [['abcdefghij', 'klmnopqrst'], [-3, 7]];
		const original = structuredClone(data);
		const values = (u, splits) => splits.map(value => `Numeric value ${value}`);
		const { u, plugin, measurements } = mount(data, { orientation: 'horizontal' }, {
			axes: [{ font: '14px serif' }, { font: '14px serif', values }],
		});
		await Promise.resolve();
		const shared = measurements.find(({ text }) => text === data[0][0]).ctx;
		assert.ok(measurements.some(({ text, ctx }) => text.startsWith('Numeric value ') && ctx === shared));
		for (const [limit, position, expected] of [
			[5, 'end', ['abcd…', 'klmn…']],
			[5, 'middle', ['ab…ij', 'kl…st']],
			[1, 'middle', ['…', '…']],
			[null, 'end', data[0]],
		]) {
			plugin._controls.setLabelTruncation(limit, position);
			await Promise.resolve();
			assertCategories(u, expected, true);
			assertMetrics(u, plugin);
			assertHorizontalLayout(u);
			assertHorizontalRects(u);
			assert.deepEqual(u.axes[1]._values, values(u, u.axes[1]._splits));
		}
		assert.equal(u.data, data);
		assert.deepEqual(data, original);
		plugin._controls.setLabelTruncation(5, 'middle');
		const replacement = [['uvwxyzabcd', 1234567890], [-2, 5]];
		u.setData(replacement);
		await Promise.resolve();
		const expected = ['uv…cd', '12…90'];
		assertCategories(u, expected, true);
		assertMetrics(u, plugin);
		const before = measurements.filter(({ text }) => expected.includes(text)).length;
		for (const ratio of [1, 2, 1]) {
			u.setPxRatio(ratio);
			await Promise.resolve();
			for (const size of [{ width: 480, height: 300 }, { width: 900, height: 500 }]) {
				u.setSize(size);
				await Promise.resolve();
				assertCategories(u, expected, true);
				assertMetrics(u, plugin);
				assertHorizontalLayout(u);
				assertHorizontalRects(u);
			}
		}
		assert.equal(measurements.filter(({ text }) => expected.includes(text)).length, before + expected.length * 2, 'only DPR changes invalidate category measurements');
		const cached = measurements.length;
		u.redraw(false, true);
		await Promise.resolve();
		assert.equal(measurements.length, cached, 'unchanged redraw reuses measurements');
		assert.equal(new Set(measurements.map(({ ctx }) => ctx)).size, 2, 'one context per DPR-scaled font, reused on returning to DPR 1');
		assert.ok(measurements.every(({ ctx }) => ctx !== u.ctx));
		assert.ok(measurements.filter(({ font }) => font === '14px serif').every(({ ctx }) => ctx === shared));
		for (const ctx of new Set(measurements.map(({ ctx }) => ctx))) {
			const canvas = ctx.canvas;
			assert.deepEqual([canvas.width, canvas.height], [1, 1]);
			assert.equal(ctx.log.filter(entry => entry[0] === 'font').length, 1);
			assert.ok(ctx.log.every(entry => entry[0] !== 'save' && entry[0] !== 'restore'));
		}
		assert.equal(u.data, replacement);
		assert.deepEqual(replacement, [['uvwxyzabcd', 1234567890], [-2, 5]]);
	});

	it('keeps rotated labels within chart edges across resize and DPR changes', async () => {
		const labels = ['A long first category', 'Middle', 'A long final category'];
		const data = [labels, [1, 2, 3]];
		const original = structuredClone(data);
		const { u, plugin, measurements } = mount(data, { inset: 12 }, { axes: [{ font: '12px bar-measure-test' }, {}] });
		await Promise.resolve();
		for (const ratio of [1, 2]) {
			u.setPxRatio(ratio);
			await Promise.resolve();
			for (const size of [{ width: 480, height: 400 }, { width: 900, height: 500 }]) {
				u.setSize(size);
				await Promise.resolve();
				for (const rotation of [-90, -45, 0, 45, 90]) {
					plugin._controls.setLabelRotation(rotation);
					await Promise.resolve();
					assert.equal(u.axes[0]._rotate, rotation);
					assertCategories(u, labels);
					assertLayout(u, 12);
					assertMetrics(u, plugin);
				}
			}
		}
		assert.equal(u.data, data);
		assert.deepEqual(data, original, 'rotation and layout methods do not alter data');
		const xMeasurements = measurements.filter(({ text }) => labels.includes(text));
		assert.equal(xMeasurements.length, labels.length * 2, 'resize and rotation reuse measurements; DPR invalidates them');
		assert.ok(xMeasurements.some(({ font }) => font === u.axes[0].font[0]));
	});
});
