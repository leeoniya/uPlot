import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { plotCss } from '../scripts/test-css.mjs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const data = [[0, 1, 2], [10, 20, 30], [40, 50, 60], [70, 80, 90]];
const labels = ['Time', 'Alpha', 'Beta', 'Gamma'];
const frame = async () => { await Promise.resolve(); await new Promise(requestAnimationFrame); };
const rows = legend => [...legend.querySelectorAll('tbody tr')];
const rowLabels = legend => rows(legend).map(row => row.querySelector('.u-label').textContent);
const cells = row => [...row.querySelectorAll('td')].map(cell => cell.textContent);
const legendNode = u => u.root.querySelector('.u-legend');
const sideClasses = ['u-top', 'u-rgt', 'u-btm', 'u-lft'];

function assertPosition(u, legend, side) {
	assert.equal(u.root.hasAttribute('data-legend-side'), false);
	assert.deepEqual(sideClasses.filter(name => u.root.classList.contains(name)), []);
	if (legend != null) {
		assert.equal(legend.tagName, 'TABLE');
		assert.equal(legend.hasAttribute('data-legend-side'), false);
		assert.deepEqual(sideClasses.filter(name => legend.classList.contains(name)), [sideClasses[side ?? 2]]);
	}
}

const mouse = (target, type) => target.dispatchEvent(new MouseEvent(type, {
	bubbles: type == 'click', cancelable: true, button: 0,
}));

function trackOverlayRect(u, shifted) {
	const before = new DOMRect(101, 203, 400, 240);
	const after = new DOMRect(141, 233, 400, 240);
	let reads = 0;
	// Model a layout change from rendered DOM; do not infer geometry from HappyDOM.
	u.over.getBoundingClientRect = () => {
		reads++;
		return shifted() ? after : before;
	};
	return { before, after, get reads() { return reads; } };
}

function assertMouseRect(u, rects) {
	const expected = rects.after;
	for (const [i, clientX] of [300, 301, 302].entries()) {
		// No mouseenter or explicit syncRect: mousemove must use the render's invalidation.
		u.over.dispatchEvent(new MouseEvent('mousemove', {
			bubbles: true, cancelable: true, clientX, clientY: 320,
		}));
		assert.deepEqual([u.cursor.left, u.cursor.top], [clientX - expected.left, 320 - expected.top]);
		assert.equal(rects.reads, i == 0 ? 2 : 3, 'a synchronous value render invalidates the next event, while unchanged values reuse the rectangle');
	}
	assert.equal(u.rect === expected, true);
	assert.equal(rects.reads, 3);
}

// HappyDOM does not lay out CSS grids or wrap text. These tests check DOM structure,
// configured styles, and chart-computed sizes, not physical legend placement or bounds.
describe('legend layout and side', () => {
	let plots;
	let hosts;

	beforeEach(() => {
		plots = new Set();
		hosts = [];
	});

	afterEach(() => {
		for (const u of plots)
			u.destroy();
		for (const host of hosts)
			host.remove();
	});

	async function plot({ legend = {}, multi = false, mode = 1, title, dom, hooks = {} } = {}) {
		const formats = [];
		const valueAt = (self, si, idx) => idx == null ? null :
			(mode == 1 ? self.data?.[si]?.[idx] : self.data?.[si]?.[1]?.[idx]);
		const u = new uPlot({
			width: 400, height: 240, pxRatio: 1, mode, title, dom,
			padding: [0, 0, 0, 0],
			axes: [{ show: false }, { show: false }],
			scales: { x: { time: false, range: [0, 2] }, y: { range: [0, 100] } },
			cursor: { focus: { prox: 1 } },
			focus: { alpha: 0.25 },
			legend,
			series: labels.map((label, si) => ({
				label,
				...(si > 0 && { stroke: ['red', 'green', 'blue'][si - 1], points: { show: false } }),
				value(self, value, index, idx) {
					formats.push(['value', index, idx]);
					const scalar = legend.live === false && idx == null ?
						self.data[index].reduce((sum, value) => sum + value, 0) :
						mode == 1 ? value : valueAt(self, index, idx);
					return scalar == null ? '--' : `${index == 0 ? 'x' : 'v'}=${scalar}`;
				},
				...(multi && si > 0 && {
					values(self, index, idx) {
						formats.push(['values', index, idx]);
						const value = legend.live === false && idx == null ?
							self.data[index].reduce((sum, value) => sum + value, 0) : valueAt(self, index, idx);
						return {
							Value: value == null ? '--' : `v=${value}`,
							Double: value == null ? '--' : `d=${2 * value}`,
						};
					},
				}),
			})),
			hooks: { setLegend: [], setSeries: [], setSize: [], ...hooks },
		}, mode == 1 ? data.map(values => values.slice()) :
			[null, ...data.slice(1).map(values => [data[0].slice(), values.slice()])], (self, init) => {
			plots.add(self);
			self.ctx.measureText = text => ({ width: String(text).length * 8 });
			document.body.appendChild(self.root);
			init();
		});
		await frame();
		formats.length = 0;
		return { u, formats };
	}

	it('declares a fixed grid on every root and assigns canvases to the plot area without changing inline styles', () => {
		const style = document.createElement('style');
		style.textContent = plotCss;
		document.head.appendChild(style);
		try {
			const root = document.createElement('div');
			root.className = 'uplot';
			root.innerHTML = '<div class="u-title"></div><div class="u-wrap"><canvas></canvas></div><canvas></canvas>';
			document.body.appendChild(root);
			hosts.push(root);
			const computed = getComputedStyle(root);
			assert.equal(computed.display, 'grid');
			assert.equal(computed.gridTemplateColumns, 'max-content auto max-content');
			assert.equal(computed.gridTemplateAreas.replace(/\s+/g, ' '), '"tit tit tit" ". top ." "lft plot rgt" ". btm ."');
			for (const [i, area] of ['top', 'rgt', 'btm', 'lft'].entries()) {
				const legend = document.createElement('table');
				legend.className = `u-detail u-legend ${sideClasses[i]} u-inline u-live`;
				legend.innerHTML = '<tbody><tr><th><span class="u-label">Label</span></th><td class="u-value">1</td></tr></tbody>';
				root.appendChild(legend);
				assert.equal(getComputedStyle(legend).gridArea, area);
				assert.equal(getComputedStyle(legend).display, 'block');
				for (const child of legend.querySelectorAll('*'))
					assert.equal(getComputedStyle(child).display, 'inline-block');
				assert.equal(getComputedStyle(legend.querySelector('tr')).marginRight, '8px');
			}
			assert.equal(getComputedStyle(root.querySelector('.u-title')).gridArea, 'tit');
			assert.equal(getComputedStyle(root.querySelector('.u-wrap')).gridArea, 'plot');
			assert.equal(getComputedStyle(root.querySelector(':scope > canvas')).gridArea, 'plot');
			assert.equal(getComputedStyle(root.querySelector('.u-wrap > canvas')).gridArea, 'plot');
			const checkSelectors = rules => {
				for (const rule of rules) {
					assert.equal(rule.selectorText?.includes('data-legend-side') ?? false, false);
					if (rule.cssRules)
						checkSelectors(rule.cssRules);
				}
			};
			checkSelectors(style.sheet.cssRules);
			for (const element of [root, ...root.querySelectorAll('*')])
				assert.equal(element.style.cssText, '');
		}
		finally {
			style.remove();
		}
	});

	it('aligns table labels left and values and column headers right without changing inline legends', async () => {
		const style = document.createElement('style');
		style.textContent = plotCss;
		document.head.appendChild(style);
		try {
			for (const multi of [false, true]) {
				for (const asTable of [true, false]) {
					const { u } = await plot({ multi, legend: { asTable } });
					const legend = legendNode(u);
					assert.equal(getComputedStyle(legend).fontSize, '12px');
					assert.equal(getComputedStyle(legend).borderSpacing, '0');
					for (const label of legend.querySelectorAll('tbody th')) {
						assert.equal(getComputedStyle(label).fontWeight, '600');
						assert.equal(getComputedStyle(label).textAlign, asTable ? 'left' : 'center');
					}
					for (const value of legend.querySelectorAll('.u-value, thead th'))
						assert.equal(getComputedStyle(value).textAlign, asTable ? 'right' : 'center');
					for (const cell of legend.querySelectorAll('th, td')) {
						assert.equal(getComputedStyle(cell).padding, '0px 4px');
						assert.notEqual(getComputedStyle(cell).fontVariantNumeric, 'tabular-nums');
					}
				}
			}
		}
		finally {
			style.remove();
		}
	});

	for (const multi of [false, true]) {
		for (const asTable of [undefined, null, false, true]) {
			it(`uses asTable=${asTable} with ${multi ? 'multi-value' : 'scalar'} formatting`, async () => {
				const { u, formats } = await plot({ multi, legend: asTable === undefined ? {} : { asTable } });
				const legend = legendNode(u);
				const inline = !(asTable ?? multi);
				assert.equal(u.legend.asTable, asTable ?? null);
				assert.equal(u.legend.side, 2);
				assert.equal(legend.classList.contains('u-inline'), inline);
				assert.equal(legend.classList.contains('u-table'), !inline);
				assert.equal(legend.className, 'u-detail u-legend u-btm ' + (inline ? 'u-inline u-live' : 'u-table'));
				assert.equal(legend.querySelectorAll('thead').length, multi ? 1 : 0);
				assert.deepEqual([...legend.querySelectorAll('thead th')].map(cell => cell.textContent),
					multi ? ['', 'Value', 'Double'] : []);
				assert.deepEqual(rowLabels(legend), multi ? labels.slice(1) : labels);
				assertPosition(u, legend, 2);

				const snapshots = [];
				u.hooks.setLegend.push(self => snapshots.push({
					idx: self.legend.idx,
					idxs: self.legend.idxs.slice(),
					values: self.legend.values.map(value => value == null ? value : { ...value }),
					order: self.legend.order.slice(),
				}));
				u.setLegend({ idx: 1 });
				const expected = multi ? [
					{ Value: 'v=20', Double: 'd=40' },
					{ Value: 'v=50', Double: 'd=100' },
					{ Value: 'v=80', Double: 'd=160' },
				] : [{ _: 'x=1' }, { _: 'v=20' }, { _: 'v=50' }, { _: 'v=80' }];
				assert.equal(snapshots.length, 1, 'setLegend hooks run synchronously');
				assert.equal(snapshots[0].idx, 1);
				assert.deepEqual(snapshots[0].idxs, [1, 1, 1, 1]);
				assert.deepEqual(snapshots[0].order, [1, 2, 3]);
				assert.deepEqual(snapshots[0].values.slice(multi ? 1 : 0), expected);
				assert.deepEqual(u.legend.values.slice(multi ? 1 : 0), expected);
				assert.deepEqual(formats, (multi ? [1, 2, 3] : [0, 1, 2, 3])
					.map(si => [multi ? 'values' : 'value', si, 1]));
				await frame();
				assert.deepEqual(rows(legend).map(cells), expected.map(value => Object.values(value)));

				u.setLegend({ idx: null });
				await frame();
				assert.deepEqual(rows(legend).map(cells), expected.map(() => multi ? ['--', '--'] : ['--']));

				const initialClass = legend.className;
				u.legend.asTable = inline;
				u.setLegend({ idx: 0 });
				await frame();
				assert.equal(legendNode(u) === legend, true);
				assert.equal(legend.className, initialClass, 'layout is fixed at initialization');
				assert.deepEqual(cells(rows(legend)[0]), multi ? ['v=10', 'd=20'] : ['x=0']);
			});
		}
	}

	it('infers the formatter and layout again when the first Y series changes', async () => {
		const { u } = await plot({ multi: true, legend: { useValues: null, asTable: null } });
		const legend = legendNode(u);
		const check = multi => {
			u.setLegend({ idx: 1 });
			assert.equal(u.legend.useValues, null);
			assert.equal(u.legend.asTable, null);
			assert.equal(legend.classList.contains('u-table'), multi);
			assert.deepEqual(cells(rows(legend).at(-1)), multi ? ['v=80', 'd=160'] : ['v=80']);
		};
		check(true);
		u.batch(() => {
			u.addSeries({ label: 'Scalar', stroke: 'orange' }, 1);
			u.setData([data[0], [1, 2, 3], ...data.slice(1)], false);
		});
		check(false);
		u.batch(() => {
			u.delSeries(1);
			u.setData(data, false);
		});
		check(true);
	});

	it('keeps labels-only selection and toggles through series additions and removals', async () => {
		for (const mode of [1, 2]) {
			const { u, formats } = await plot({ mode, multi: true, legend: {
				live: false,
				filter: (u, si) => u.series[si].label != 'Beta',
				sort: (u, a, b) => b - a,
			} });
			const legend = legendNode(u);
			const originalRows = rows(legend);
			const originalData = u.data.slice();
			assert.deepEqual(rowLabels(legend), ['Gamma', 'Alpha']);
			assert.equal(legend.classList.contains('u-inline'), true);
			assert.equal(legend.classList.contains('u-live'), false);
			u.addSeries({ label: 'Delta', stroke: 'orange',
				value: () => assert.fail('labels-only legends do not call value'),
				values: () => assert.fail('labels-only legends do not call values'),
			}, 1);
			const added = mode == 1 ? [7, 8, 9] : [data[0].slice(), [7, 8, 9]];
			u.setData([originalData[0], added, ...originalData.slice(1)], false);
			u.setScale('x', { min: 0, max: 1 });
			await frame();
			assert.deepEqual(rowLabels(legend), ['Gamma', 'Alpha', 'Delta']);
			assert.equal(rows(legend)[0], originalRows[0]);
			assert.equal(rows(legend)[1], originalRows[1]);
			mouse(rows(legend)[0].querySelector('th'), 'click');
			await frame();
			assert.equal(u.series[4].show, false);
			assert.ok(rows(legend)[0].classList.contains('u-off'));
			u.delSeries(1);
			u.setData(originalData, false);
			await frame();
			assert.deepEqual(rows(legend), originalRows);
			u.legend.filter = u.legend.sort = null;
			u.setLegend({ idx: 1 });
			assert.deepEqual(rowLabels(legend), labels.slice(1));
			assert.equal(legend.querySelector('.u-value, thead'), null);
			assert.deepEqual(u.legend.values, [null, null, null, null]);
			assert.deepEqual(u.legend.idxs, [null, null, null, null]);
			assert.equal(u.legend.idx, null);
			assert.deepEqual(formats, []);
		}
	});

	for (const multi of [false, true]) {
		it(`omits X in mode 2 with an explicit ${multi ? 'inline multi-value' : 'scalar table'} legend`, async () => {
			const { u } = await plot({ mode: 2, multi, legend: { asTable: !multi } });
			assert.equal(legendNode(u).classList.contains('u-inline'), multi);
			assert.equal(legendNode(u).classList.contains('u-table'), !multi);
			u.setLegend({ idxs: [null, 2, 0, 1] });
			await frame();
			assert.deepEqual(rowLabels(legendNode(u)), labels.slice(1));
			assert.deepEqual(rows(legendNode(u)).map(cells), multi ?
				[['v=30', 'd=60'], ['v=40', 'd=80'], ['v=80', 'd=160']] :
				[['v=30'], ['v=40'], ['v=80']]);
			assert.deepEqual(u.legend.order, [1, 2, 3]);
		});

		it(`renders null-index stats in a nonlive table with ${multi ? 'multi-value' : 'scalar'} formatters`, async () => {
			const { u, formats } = await plot({ multi, legend: { asTable: true, live: false, useValues: multi } });
			const legend = legendNode(u);
			assert.equal(legend.classList.contains('u-inline'), false);
			assert.equal(legend.classList.contains('u-table'), true);
			assert.deepEqual(rowLabels(legend), labels.slice(1));
			assert.deepEqual([...legend.querySelectorAll('thead th')].map(cell => cell.textContent),
				multi ? ['', 'Value', 'Double'] : []);
			const expected = multi ? [['v=60', 'd=120'], ['v=150', 'd=300'], ['v=240', 'd=480']] :
				[['v=60'], ['v=150'], ['v=240']];
			assert.deepEqual(rows(legend).map(cells), expected);
			assert.equal(u.legend.idx, null);
			assert.deepEqual(u.legend.idxs, [null, null, null, null]);
			u.setLegend({ idx: 1 });
			u.setSeries(2, { show: false });
			await frame();
			assert.deepEqual(rows(legend).map(cells), expected);
			assert.ok(rows(legend)[1].classList.contains('u-off'));
			assert.deepEqual(formats, [1, 2, 3].map(si => [multi ? 'values' : 'value', si, null]));
			assert.equal(u.legend.idx, null);
			assert.deepEqual(u.legend.idxs, [null, null, null, null]);
		});
	}

	for (const multi of [false, true]) {
		it(`preserves core indices, hooks, and interactions in a selected ${multi ? 'inline multi-value' : 'scalar table'} legend`, async () => {
			let end = 1;
			const { u } = await plot({ multi, legend: {
				asTable: !multi, side: 3,
				filter: (self, si) => si != 2,
				sort: (self, a, b) => b - a,
				limit: () => [0, end],
			} });
			const original = u.series.slice();
			const hooks = [];
			u.hooks.setLegend.push(self => hooks.push({
				order: self.legend.order.slice(), count: self.legend.count,
				range: self.legend.range.slice(), idxs: self.legend.idxs.slice(),
			}));
			u.setLegend({ idxs: [2, 0, 1, 2] });
			assert.deepEqual(hooks, [{ order: [3], count: 2, range: [0, 1], idxs: [2, 0, 1, 2] }]);
			assert.deepEqual(u.legend.values.slice(1), multi ? [
				{ Value: 'v=10', Double: 'd=20' }, { Value: 'v=50', Double: 'd=100' }, { Value: 'v=90', Double: 'd=180' },
			] : [{ _: 'v=10' }, { _: 'v=50' }, { _: 'v=90' }]);
			await frame();
			const legend = legendNode(u);
			assert.deepEqual(rowLabels(legend), multi ? ['Gamma'] : ['Time', 'Gamma']);
			const gamma = rows(legend).at(-1);
			assert.deepEqual(cells(gamma), multi ? ['v=90', 'd=180'] : ['v=90']);

			end = 2;
			u.legend.sort = (self, a, b) => a - b;
			u.setLegend({});
			assert.deepEqual(u.legend.order, [1, 3]);
			await frame();
			assert.deepEqual(rowLabels(legend), multi ? ['Alpha', 'Gamma'] : ['Time', 'Alpha', 'Gamma']);
			assert.equal(rows(legend).at(-1) === gamma, true, 'reordering preserves the series row');
			original.forEach((series, si) => assert.equal(u.series[si] === series, true));

			const events = [];
			u.hooks.setSeries.push((self, si, opts) => events.push([si, { ...opts }]));
			mouse(gamma.querySelector('th'), 'mouseenter');

			assert.deepEqual(events.at(-1), [3, { focus: true }]);
			await frame();
			assert.ok(rows(legend).every(row => row.style.opacity == ''));
			assert.deepEqual(rows(legend).map(row => row.classList.contains('u-focus')), multi ? [false, true] : [false, false, true]);
			mouse(gamma.querySelector('th'), 'click');
			assert.equal(u.series[3].show, false);
			assert.deepEqual(events.at(-1), [3, { show: false }]);
			await frame();
			assert.ok(gamma.classList.contains('u-off'));
		});
	}

	for (const side of [0, 1, 2, 3, undefined]) {
		const name = side === undefined ? 'default bottom' : `side ${side}`;

		for (const change of ['membership', 'formatted text']) {
			it(`lazily invalidates the overlay rectangle after ${name} legend ${change} renders`, async () => {
				const { u } = await plot({ legend: { asTable: true, ...(side !== undefined && { side }) } });
				u.setLegend({ idx: 0 });
				await frame();
				const legend = legendNode(u);
				const text = 'A longer formatted value: 30';
				const shifted = () => change == 'membership' ? rows(legend).length == 3 : cells(rows(legend)[1])[0].startsWith('A longer formatted value:');
				const rects = trackOverlayRect(u, shifted);
				u.syncRect();
				assert.equal(u.rect === rects.before, true, 'prime the old rectangle before the legend changes');
				assert.equal(rects.reads, 1);

				// Every side can shift the plot in the fixed grid; only the position class is init-only.
				u.legend.side = ((side ?? 2) + 1) % 4;
				if (change == 'membership')
					u.legend.filter = (self, si) => si != 3;
				else
					u.series[1].value = (self, value) => `A longer formatted value: ${value}`;
				u.setLegend({ idx: change == 'membership' ? 0 : 2 });
				assert.equal(shifted(), true, 'setLegend renders the changed DOM synchronously');
				assert.equal(rects.reads, 1, 'setLegend must not measure the overlay');
				if (change == 'membership')
					assert.deepEqual(rowLabels(legend), ['Time', 'Alpha', 'Beta']);
				else
					assert.equal(cells(rows(legend)[1])[0], text);
				assert.equal(rects.reads, 1, 'legend rendering must invalidate lazily without a geometry read');
				assertPosition(u, legend, side);
				assertMouseRect(u, rects);
			});
		}
	}

	for (const side of [0, 1, 2, 3, undefined]) {
		it(`lazily invalidates a rectangle cached before the initial ${side === undefined ? 'default bottom' : `side ${side}`} legend mount`, async () => {
			let rects;
			let mounts = 0;
			const { u } = await plot({
				legend: {
					asTable: true, ...(side !== undefined && { side }),
					mount() {
						mounts++;
						assert.equal(rects.reads, 1, 'initial mount must not eagerly measure the overlay');
					},
				},
				hooks: {
					init: [self => {
						assert.equal(legendNode(self), null, 'init precedes the first legend render');
						rects = trackOverlayRect(self, () => legendNode(self) != null);
						assert.equal(self.rect === rects.before, true);
						assert.equal(rects.reads, 1);
					}],
					ready: [self => {
						assert.deepEqual(rowLabels(legendNode(self)), labels, 'ready observes the mounted legend');
						assert.equal(rects.reads, 1, 'mount leaves the next geometry read deferred');
					}],
				},
			});
			assert.equal(mounts, 1);
			assert.deepEqual(rowLabels(legendNode(u)), labels);
			assert.equal(rects.reads, 1, 'the completed initial render must leave measurement deferred');
			assertMouseRect(u, rects);
		});
	}

	for (const side of [undefined, 0, 1, 2, 3]) {
		for (const [title, asTable] of [[undefined, true], ['Legend layout', true], [undefined, false], ['Legend layout', false]]) {
			it(`sets ${asTable ? 'table' : 'inline'} side ${side ?? 'default bottom'} ${title ? 'with' : 'without'} a title and keeps configured wrap sizes on resize`, async () => {
				const { u } = await plot({ title, legend: { asTable, ...(side !== undefined && { side }) } });
				const wrap = u.root.querySelector('.u-wrap');
				const legend = legendNode(u);
				const canvas = wrap.querySelector('canvas');
				const initialClass = legend.className;
				assertPosition(u, legend, side);
				assert.equal(u.legend.side, side ?? 2);
				assert.equal(legend.classList.contains('u-inline'), !asTable);
				assert.equal(legend.classList.contains('u-table'), asTable);
				assert.equal(wrap.parentElement === u.root, true);
				assert.equal(legend.parentElement === u.root, true);
				assert.equal(u.root.querySelectorAll('.u-title').length, title ? 1 : 0);
				if (title) {
					assert.equal(u.root.querySelector('.u-title').textContent, title);
					assert.equal(u.root.querySelector('.u-title').parentElement === u.root, true);
				}
				assert.deepEqual([...u.root.children],
					title ? [u.root.querySelector('.u-title'), wrap, legend] : [wrap, legend]);

				const assertSize = (width, height) => {
					assert.deepEqual([u.width, u.height], [width, height]);
					assert.deepEqual([wrap.style.width, wrap.style.height], [`${width}px`, `${height}px`]);
					assert.deepEqual([canvas.width, canvas.height], [width, height]);
					assert.deepEqual({ ...u.bbox }, { left: 0, top: 0, width, height });
				};
				assertSize(400, 240);
				const sizes = [];
				u.hooks.setSize.push(self => sizes.push([self.width, self.height]));
				for (const [width, height] of [[620, 360], [180, 120]]) {
					u.setSize({ width, height });
					await frame();
					assertSize(width, height);
					assert.deepEqual(sizes.at(-1), [width, height]);
					assert.equal(legendNode(u) === legend, true);
					assertPosition(u, legend, side);
					assert.equal(legend.className, initialClass);
				}

				// Side is an initialization option, not a mutable layout directive.
				u.legend.side = ((side ?? 2) + 1) % 4;
				u.setLegend({ idx: 2 });
				u.setSize({ width: 420, height: 260 });
				await frame();
				assertSize(420, 260);
				assert.equal(legendNode(u) === legend, true);
				assertPosition(u, legend, side);
				assert.equal(legend.className, initialClass, 'side is fixed at initialization');
				assert.deepEqual(rows(legend).map(cells), [['x=2'], ['v=30'], ['v=60'], ['v=90']]);
			});
		}

		it(`updates and destroys a custom-mounted legend on side ${side}`, async () => {
			const host = document.createElement('div');
			const unrelated = document.createElement('span');
			host.appendChild(unrelated);
			document.body.appendChild(host);
			hosts.push(host);
			const mounts = [];
			const { u } = await plot({ title: 'Custom mount', hooks: { ready: [self => {
				assert.equal(legendNode(self), null);
				self.legend.side = ((side ?? 2) + 1) % 4;
			}] }, legend: {
				asTable: true, ...(side !== undefined && { side }),
				mount(self, node) {
					assertPosition(self, node, side);
					assert.equal(node.classList.contains('u-inline'), false);
					assert.equal(node.classList.contains('u-table'), true);
					assert.equal(node.parentElement === self.root, true);
					assert.deepEqual(rowLabels(node), labels);
					mounts.push(node);
					host.appendChild(node);
				},
			} });
			assert.equal(mounts.length, 1);
			const legend = mounts[0];
			const initialClass = legend.className;
			assertPosition(u, legend, side);
			assert.equal(legendNode(u), null);
			assert.equal(legend.parentElement === host, true);
			u.setLegend({ idx: 2 });
			u.setSize({ width: 500, height: 280 });
			await frame();
			assert.deepEqual(rows(legend).map(cells), [['x=2'], ['v=30'], ['v=60'], ['v=90']]);
			assert.equal(u.root.querySelector('.u-wrap').style.width, '500px');
			assertPosition(u, legend, side);
			assert.equal(legend.className, initialClass);
			assert.equal(mounts.length, 1);
			const header = rows(legend)[1].querySelector('th');
			u.setLegend({ idx: 0 });
			u.destroy();
			plots.delete(u);
			await frame();
			assert.equal(legend.isConnected, false);
			assert.equal(legend.parentNode, null);
			assert.equal(host.childNodes.length, 1);
			assert.equal(host.firstChild === unrelated, true);
			let events = 0;
			u.hooks.setSeries.push(() => events++);
			mouse(header, 'click');
			mouse(header, 'mouseenter');
			assert.equal(events, 0, 'destroy removes relocated legend listeners');
			assert.equal(mounts.length, 1, 'pending renders must not remount after destroy');
		});

		for (const [headless, title] of [[false, undefined], [false, 'No legend'], [true, undefined]]) {
			it(`does not set side ${side ?? 'default bottom'} on a ${headless ? 'headless chart' : 'hidden legend'} ${title ? 'with' : 'without'} a title`, async () => {
				let mounts = 0;
				const { u } = await plot({
					title, dom: headless ? { uplot: false } : undefined,
					legend: { asTable: true, ...(side !== undefined && { side }), show: headless, mount: () => mounts++ },
				});
				assert.equal(u.legend.show, false);
				assert.equal(u.root instanceof HTMLCanvasElement, headless);
				const canvas = headless ? u.root : u.root.querySelector('canvas');
				assertPosition(u, null, side);
				assert.equal(legendNode(u), null);
				if (!headless && !title) {
					assert.equal(u.root.classList.contains('u-wrap'), true);
					assert.equal(u.root.querySelector('.u-wrap'), null);
					assert.equal(canvas.parentElement === u.root, true);
				}
				u.legend.side = ((side ?? 2) + 1) % 4;
				u.setLegend({ idx: 1 });
				u.setSize({ width: 450, height: 250 });
				await frame();
				assertPosition(u, null, side);
				assert.equal(legendNode(u), null);
				assert.equal(mounts, 0);
				assert.deepEqual([canvas.width, canvas.height], [450, 250]);
				if (!headless && !title) {
					assert.equal(canvas.parentElement === u.root, true);
					assert.deepEqual([u.root.style.width, u.root.style.height], ['450px', '250px']);
				}
			});
		}
	}
});
