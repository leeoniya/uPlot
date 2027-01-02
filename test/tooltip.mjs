import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { plotCss } from '../scripts/test-css.mjs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';
import { createDemo } from '../demos/legend-tooltip.js';

const data = [[0, 1, 2], [10, 20, 30], [40, 50, 60]];
const commit = () => Promise.resolve();
const rows = table => [...table.querySelectorAll('tbody tr')];
const cells = table => rows(table).map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent));
const labels = table => rows(table).map(row => row.querySelector('.u-label').textContent);
const headers = table => [...table.querySelectorAll('thead th')].map(cell => cell.textContent);
const tooltip = u => u.root.querySelector('.u-tooltip');
const stats = u => u.root.querySelector('.u-legend');
const scalar = (u, value, si, idx) => idx == null ? `sum:${u.data[si]?.reduce((a, b) => a + b, 0)}` : `v:${value}`;
const values = (u, si, idx) => idx == null ? { Sum: u.data?.[si]?.reduce((a, b) => a + b, 0) } : { Value: u.data?.[si]?.[idx], Double: 2 * u.data?.[si]?.[idx] };

// Happy DOM has no layout or ResizeObserver delivery. Supply only the geometry
// the implementation is allowed to read: the overlay, viewport, and RO entry.
describe('tooltip', () => {
	let plots, observers, restore, bodyChildren, frames;
	let viewport;

	function replace(object, key, descriptor) {
		const previous = Object.getOwnPropertyDescriptor(object, key);
		Object.defineProperty(object, key, { configurable: true, ...descriptor });
		restore.push(() => previous ? Object.defineProperty(object, key, previous) : delete object[key]);
	}

	beforeEach(() => {
		plots = [];
		observers = [];
		restore = [];
		frames = [];
		bodyChildren = new Set(document.body.children);
		viewport = { width: 500, height: 400 };
		replace(document.documentElement, 'clientWidth', { get: () => viewport.width });
		replace(document.documentElement, 'clientHeight', { get: () => viewport.height });
		replace(globalThis, 'requestAnimationFrame', { value: callback => { frames.push(callback); return frames.length; } });
		replace(globalThis, 'cancelAnimationFrame', { value: () => assert.fail('tooltip must not cancel animation frames') });
		replace(globalThis, 'ResizeObserver', { value: class {
			constructor(callback) { this.callback = callback; this.targets = []; this.disconnected = false; observers.push(this); }
			observe(target, options) { this.targets.push([target, options]); }
			disconnect() { assert.equal(this.disconnected, false, 'tooltip observer disconnects only once'); this.disconnected = true; }
			deliver(width, height) { this.callback([{ target: this.targets[0][0], borderBoxSize: [{ inlineSize: width, blockSize: height }] }]); }
		} });
	});

	afterEach(async () => {
		await commit();
		try {
			for (const u of plots)
				u.destroy();
			assert.ok(observers.every(observer => observer.disconnected), 'all tooltip observers disconnect');
			assert.equal(frames.length, 0, 'tooltip updates never request animation frames');
		}
		finally {
			for (const undo of restore.reverse())
				undo();
			for (const child of [...document.body.children]) {
				if (!bodyChildren.has(child))
					child.remove();
			}
		}
	});

	async function plot(options = {}, source = data) {
		const rect = { left: 20, top: 30, width: 400, height: 300 };
		const u = new uPlot({
			width: 400, height: 300, pxRatio: 1, padding: [0, 0, 0, 0], axes: [],
			series: [{ label: 'Time' }, ...['Alpha', 'Beta'].map(label => ({ label, stroke: 'red', points: { show: false }, value: scalar }))],
			scales: { x: { time: false, range: [0, 2] }, y: { range: [0, 100] } },
			...options,
			tooltip: {
				show: true, ...options.tooltip,
				mount(self, node) {
					const geometryRead = () => assert.fail('tooltip geometry must come from ResizeObserver');
					for (const key of ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight'])
						replace(node, key, { get: geometryRead });
					for (const key of ['getBoundingClientRect', 'getClientRects'])
						replace(node, key, { value: geometryRead });
					options.tooltip?.mount?.(self, node);
				},
			},
		}, source.map(column => Array.isArray(column) ? column.slice() : column), (self, init) => {
			plots.push(self);
			self.ctx.measureText = text => ({ width: String(text).length * 8 });
			if (self.over)
				self.over.getBoundingClientRect = () => ({ ...rect });
			document.body.appendChild(self.root);
			init();
		});
		await commit();
		return { u, rect };
	}

	function multiSeries(format = values) {
		return [{ label: 'Time' }, ...['Alpha', 'Beta'].map(label => ({ label, stroke: 'red', points: { show: false }, values: format }))];
	}

	function hover(u, idx = 1, si = 1) {
		u.setCursor({ left: u.valToPos(idx, 'x'), top: u.valToPos(data[si][idx], 'y') });
	}

	it('measures the selected stats table before layout and mounts the tooltip after drawing', async () => {
		const events = [];
		const { u } = await plot({
			width: 0, height: 0,
			series: multiSeries((self, si) => {
				events.push(`stats:${si}`);
				return { Last: self.data[si].at(-1) };
			}),
			legend: {
				side: 1, asTable: true, useValues: true,
				filter: (self, si) => self.legend.values[si].Last > 0,
				sort: (self, a, b) => self.legend.values[b].Last - self.legend.values[a].Last,
				limit: () => [0, 1],
				mount(self, el) {
					events.push('mount');
					assert.equal(self.status, 0);
					assert.equal(self.bbox.width, 0);
					assert.equal(el.parentNode, self.root);
					assert.deepEqual(labels(el), ['Beta']);
					assert.deepEqual(cells(el), [['60']]);
					assert.equal(tooltip(self), null);
					self.setSize({ width: 380, height: 240 });
				},
			},
			tooltip: { useValues: false, mount: () => events.push('tooltip') },
			hooks: {
				setSize: [self => events.push(`size:${self.width}`)],
				draw: [self => events.push(`draw:${self.status}`)],
				ready: [self => events.push(`ready:${self.status}`)],
			},
		});
		assert.deepEqual(events, ['stats:1', 'stats:2', 'mount', 'size:380', 'draw:0', 'tooltip', 'ready:1']);
		hover(u);
		assert.equal(u.tooltip.idx, 1);
		assert.deepEqual(cells(stats(u)), [['60']]);
	});

	it('updates stats while waiting for a size and mounts the tooltip after drawing', async () => {
		const events = [];
		const { u } = await plot({
			width: 0, height: 0,
			legend: {
				useValues: false,
				mount: () => events.push('legend'),
			},
			tooltip: { mount: () => events.push('tooltip') },
			hooks: { draw: [() => events.push('draw')], ready: [() => events.push('ready')] },
		});
		u.setData([data[0], [5, 10, 15], data[2]]);
		await commit();
		assert.deepEqual(events, ['legend']);
		assert.deepEqual(cells(stats(u)), [['sum:30'], ['sum:150']]);
		assert.equal(tooltip(u), null);
		u.setData(data);
		await commit();
		assert.deepEqual(cells(stats(u)), [['sum:60'], ['sum:150']]);
		assert.deepEqual(events, ['legend']);
		u.setSize({ width: 400, height: 300 });
		await commit();
		assert.deepEqual(events, ['legend', 'draw', 'tooltip', 'ready']);
	});

	for (const transpose of [false, true]) {
		it(`allows interaction inside a locked tooltip and unlocks only on a plot click, transpose=${transpose}`, async () => {
			const style = document.createElement('style');
			style.textContent = plotCss;
			document.head.appendChild(style);
			try {
				const { u } = await plot({
					cursor: {lock: true},
					tooltip: {asTable: true, transpose},
					scales: {x: {time: true, range: [0, 2]}, y: {range: [0, 100]}},
					hooks: {setCursor: [self => {
						assert.equal(self.root.classList.contains('u-locked'), self.cursor._lock);
					}]},
				});
				const table = tooltip(u);
				assert.equal(table.classList.contains('u-transpose'), transpose);
				const mouse = (target, type, clientX = 220, clientY = 180) => target.dispatchEvent(new MouseEvent(type, {
					bubbles: type != 'mouseleave', button: 0, clientX, clientY, movementX: 1,
				}));
				const click = target => {
					mouse(target, 'mousedown');
					mouse(target, 'mouseup');
					mouse(target, 'click');
				};
				assert.equal(u.root.classList.contains('u-locked'), false);
				assert.equal(getComputedStyle(table).pointerEvents, 'none');
				mouse(u.over, 'mousemove');
				click(u.over);
				assert.equal(u.cursor._lock, true);
				assert.equal(u.root.classList.contains('u-locked'), true);
				assert.equal(getComputedStyle(table).pointerEvents, 'auto');
				assert.equal(getComputedStyle(table).userSelect, 'text');
				const tooltipLabels = table.querySelectorAll('tbody th');
				assert.ok(tooltipLabels.length > 0);
				for (const label of tooltipLabels)
					assert.notEqual(getComputedStyle(label).cursor, 'pointer');
				const legendLabels = stats(u).querySelectorAll('tbody th');
				assert.ok(legendLabels.length > 0);
				for (const label of legendLabels)
					assert.equal(getComputedStyle(label).cursor, 'pointer');
				const position = [u.cursor.left, u.cursor.top, u.cursor.idx];
				const transform = table.style.transform;
				const contents = table.textContent;
				for (const target of [table, ...table.querySelectorAll('thead th, tbody th, td, .u-marker')]) {
					click(target);
					// A text-selection drag can end outside the tooltip.
					mouse(target, 'mousedown');
					mouse(document, 'mousemove', 250, 200);
					mouse(document, 'mouseup', 250, 200);
					assert.equal(u.cursor._lock, true);
				}
				const button = document.createElement('button');
				let clicks = 0;
				button.addEventListener('click', () => clicks++);
				table.querySelector('td').appendChild(button);
				click(button);
				assert.equal(clicks, 1);
				button.remove();
				mouse(u.over, 'mousemove', 250, 200);
				mouse(u.over, 'mouseleave');
				await commit();
				assert.equal(u.cursor._lock, true);
				assert.deepEqual([u.cursor.left, u.cursor.top, u.cursor.idx], position);
				assert.equal(table.style.transform, transform);
				assert.equal(table.textContent, contents);
				assert.equal(table.style.display, '');
				assert.equal(u.select.width, 0);
				assert.equal(u.select.height, 0);
				click(u.over);
				assert.equal(u.cursor._lock, false);
				assert.equal(u.root.classList.contains('u-locked'), false);
				assert.equal(getComputedStyle(table).pointerEvents, 'none');
				assert.notEqual(getComputedStyle(table).userSelect, 'text');
				mouse(u.over, 'mousemove', 250, 200);
				assert.notDeepEqual([u.cursor.left, u.cursor.top], position.slice(0, 2));
			}
			finally {
				style.remove();
			}
		});
	}

	it('uses system colors with a subtle tooltip border and shadow', () => {
		// Happy DOM drops system colors, so inspect the declarations rather than computed styles.
		const rule = plotCss.match(/\.u-tooltip\s*\{([^}]+)\}/)[1];
		assert.match(rule, /background:\s*Canvas\s*;/);
		assert.match(rule, /color:\s*CanvasText\s*;/);
		assert.match(rule, /border:\s*1px solid color-mix\(in srgb, currentColor 20%, transparent\)\s*;/);
		assert.match(rule, /box-shadow:\s*0 2px 8px #0003\s*;/);
	});

	for (const asTable of [true, false]) {
		for (const multi of [false, true]) {
			it(`styles tooltips without legend or side classes, asTable=${asTable}, multi=${multi}`, async () => {
				const style = document.createElement('style');
				style.textContent = plotCss;
				document.head.appendChild(style);
				try {
					const { u } = await plot({
						legend: {asTable: true, side: 3},
						tooltip: {asTable},
						...(multi && {series: multiSeries()}),
					});
					const table = tooltip(u);
					const expectedClass = asTable ? 'u-detail u-tooltip u-table' : 'u-detail u-tooltip u-inline u-live';
					assert.equal(table.className, expectedClass);
					assert.equal(table.classList.contains('u-table'), asTable);
					assert.equal(table.classList.contains('u-inline'), !asTable);
					assert.equal(stats(u).className, 'u-detail u-legend u-lft u-table');
					assert.equal(getComputedStyle(table).fontSize, '12px');
					assert.equal(getComputedStyle(table).position, 'fixed');
					assert.equal(getComputedStyle(table).pointerEvents, 'none');
					for (const cell of table.querySelectorAll('th, td'))
						assert.equal(getComputedStyle(cell).padding, cell.closest('thead') ? '0px 4px 2px' : '0px 4px');
					for (const label of table.querySelectorAll('tbody th')) {
						assert.equal(getComputedStyle(label).fontWeight, '600');
						assert.equal(getComputedStyle(label).textAlign, asTable ? 'left' : 'center');
					}
					for (const cell of table.querySelectorAll('.u-value, thead th'))
						assert.equal(getComputedStyle(cell).textAlign, asTable ? 'right' : 'center');
					for (const cell of table.querySelectorAll('.u-value'))
						assert.notEqual(getComputedStyle(cell).fontVariantNumeric, 'tabular-nums');
					assert.equal(getComputedStyle(table.querySelector('.u-marker')).verticalAlign, 'middle');
					u.setLegend({idx: 1});
					u.setSeries(2, {show: false});
					await commit();
					assert.equal(table.className, expectedClass);
					assert.equal(Number(getComputedStyle(table.querySelector('.u-off td')).opacity), 0.3);
				}
				finally {
					style.remove();
				}
			});
		}
	}

	it('defaults nullish layout to a table for scalar tooltips but not scalar legends', async () => {
		for (const asTable of [null, undefined]) {
			const { u } = await plot({
				series: multiSeries().map(s => ({...s, value: scalar})),
				legend: {asTable, useValues: false},
				tooltip: {asTable, useValues: false},
			});
			u.setLegend({idx: 1});
			assert.equal(stats(u).classList.contains('u-inline'), true);
			assert.equal(tooltip(u).classList.contains('u-table'), true);
			assert.deepEqual(cells(stats(u)), [['sum:60'], ['sum:150']]);
			assert.deepEqual(cells(tooltip(u)), [['v:1'], ['v:20'], ['v:50']]);
		}
	});

	it('keeps transpose options independent and ignores them in inline mode', async () => {
		for (const [asTable, legend, live] of [
			[true, {}, {}],
			[true, {}, {transpose: true}],
			[true, {transpose: true}, {}],
			[true, {transpose: true}, {transpose: true}],
			[false, {transpose: true}, {transpose: true}],
		]) {
			const { u } = await plot({series: multiSeries(), legend: {asTable, useValues: true, ...legend}, tooltip: {asTable, ...live}});
			const a = stats(u), b = tooltip(u);
			assert.equal(u.legend.transpose, legend.transpose ?? false);
			assert.equal(u.tooltip.transpose, live.transpose ?? false);
			assert.equal(u.legend.live, false);
			for (const [table, transpose, tracks] of [[a, u.legend.transpose, 2], [b, u.tooltip.transpose, 3]]) {
				assert.equal(table.classList.contains('u-transpose'), asTable && transpose);
				assert.equal(table.classList.contains('u-time'), false);
				assert.equal(table.style.gridTemplateRows, asTable && transpose ? `repeat(${tracks}, auto)` : '');
			}
			u.setLegend({idx: 1});
			assert.deepEqual(headers(a), ['', 'Sum']);
			assert.deepEqual(headers(b), ['', 'Value', 'Double']);
			assert.deepEqual(cells(a), [['60'], ['150']]);
			assert.deepEqual(cells(b), [['20', '40'], ['50', '100']]);
		}
	});

	it('configures nested subgrids and a spanning scalar time header for transposed live tables', async () => {
		const style = document.createElement('style');
		style.textContent = plotCss;
		document.head.appendChild(style);
		try {
			for (const showTooltip of [false, true]) {
				const { u } = await plot({
					scales: {x: {time: true, range: [0, 2]}, y: {range: [0, 100]}},
					legend: {asTable: true, transpose: true},
					tooltip: {show: showTooltip, transpose: true},
				});
				hover(u);
				const table = showTooltip ? tooltip(u) : stats(u);
				const head = table.querySelector('thead'), body = table.querySelector('tbody');
				assert.equal(table.classList.contains('u-transpose'), true);
				assert.equal(table.classList.contains('u-time'), true);
				assert.equal(table.style.gridTemplateRows, 'repeat(3, auto)');
				assert.equal(getComputedStyle(table).display, 'grid');
				assert.equal(getComputedStyle(table).gridAutoFlow, 'column');
				assert.equal(head.querySelectorAll('th').length, 1);
				assert.equal(head.querySelector('th').colSpan, 2);
				assert.deepEqual(headers(table), [(showTooltip ? u.tooltip : u.legend).values[0]._]);
				assert.deepEqual(labels(table), ['Alpha', 'Beta']);
				assert.deepEqual(cells(table), [['v:20'], ['v:50']]);
				for (const node of table.querySelectorAll('thead, tbody, tr')) {
					assert.equal(getComputedStyle(node).display, 'grid');
					assert.equal(getComputedStyle(node).gridTemplateRows, 'subgrid');
					assert.equal(getComputedStyle(node).gridAutoFlow, 'column');
				}
				assert.equal(getComputedStyle(head).gridRow, '1');
				assert.equal(getComputedStyle(body).gridRow, '2 / -1');
				assert.equal(getComputedStyle(head).gridColumn, '1');
				assert.equal(getComputedStyle(body).gridColumn, '1');
				assert.equal(getComputedStyle(head.querySelector('tr')).gridAutoColumns, 'auto');
				for (const row of rows(table)) {
					assert.equal(row.matches('tr.u-series'), true);
					assert.equal(getComputedStyle(row).gridRow, '1 / -1');
					assert.equal(getComputedStyle(row).gridAutoColumns, 'max-content');
					assert.equal(row.querySelector('td').colSpan, 1);
				}
				if (showTooltip) {
					assert.equal(stats(u).classList.contains('u-time'), false);
					assert.equal(stats(u).style.gridTemplateRows, 'repeat(1, auto)');
					assert.equal(stats(u).querySelector('thead'), null);
				}
			}
		}
		finally {
			style.remove();
		}
	});

	it('retains transposed series rows and cells through sorting and filtering', async () => {
		const { u } = await plot({
			series: multiSeries(), legend: {asTable: true},
			tooltip: {
				transpose: true,
				sort: (self, a, b) => self.tooltip.idx == 2 ? b - a : a - b,
				filter: (self, si) => self.tooltip.idx !== 0 || si == 2,
			},
		});
		u.setLegend({idx: 1});
		const table = tooltip(u), head = table.querySelector('thead'), body = table.querySelector('tbody');
		const [alpha, beta] = rows(table);
		const betaCells = [...beta.children];

		u.setLegend({idx: 2});
		assert.equal(rows(table)[0], beta);
		assert.equal(rows(table)[1], alpha);
		assert.deepEqual(labels(table), ['Beta', 'Alpha']);
		assert.deepEqual(cells(table), [['60', '120'], ['30', '60']]);

		u.setLegend({idx: 0});
		assert.equal(rows(table).length, 1);
		assert.equal(rows(table)[0], beta);
		assert.equal(alpha.isConnected, false);
		assert.deepEqual(cells(table), [['40', '80']]);
		assert.equal(table.style.gridTemplateRows, 'repeat(3, auto)');

		u.setLegend({idx: 1});
		assert.deepEqual(labels(table), ['Alpha', 'Beta']);
		assert.deepEqual(cells(table), [['20', '40'], ['50', '100']]);
		assert.equal(rows(table)[1], beta);
		for (let i = 0; i < betaCells.length; i++)
			assert.equal(beta.children[i], betaCells[i]);
		assert.equal(tooltip(u), table);
		assert.equal(table.querySelector('thead'), head);
		assert.equal(table.querySelector('tbody'), body);
		assert.equal(table.classList.contains('u-transpose'), true);
		assert.equal(table.style.gridTemplateRows, 'repeat(3, auto)');
		assert.deepEqual(labels(stats(u)), ['Alpha', 'Beta']);
		assert.deepEqual(cells(stats(u)), [[], []]);
	});

	for (const showTooltip of [false, true]) {
		for (const asTable of [false, true]) {
			for (const time of [false, true]) {
				it(`spans only table time values, tooltip=${showTooltip}, asTable=${asTable}, time=${time}`, async () => {
					const { u } = await plot({
						scales: { x: { time, range: [0, 2] }, y: { range: [0, 100] } },
						legend: { asTable },
						tooltip: { show: showTooltip, asTable },
					});
					const table = showTooltip ? tooltip(u) : stats(u);
					const spanTime = time && asTable;
					const timeHeader = showTooltip && spanTime;
					const row = table.querySelector('tr');
					const value = row.querySelector(timeHeader ? 'th' : 'td');
					assert.equal(table.querySelector('thead') != null, timeHeader);
					assert.equal(row.parentNode.tagName, timeHeader ? 'THEAD' : 'TBODY');
					assert.equal(rows(table).length, timeHeader ? 2 : 3);
					assert.equal(row.children.length, spanTime ? 1 : 2);
					assert.equal(row.querySelector('th') == null, spanTime && !timeHeader);
					assert.equal(value.classList.contains('u-value'), !timeHeader);
					assert.equal(value.colSpan, spanTime ? 2 : 1);
					if (!spanTime)
						assert.equal(row.querySelector('.u-label').textContent, 'Time');
					for (const idx of [1, 2, null]) {
						u.setLegend({ idx });
						assert.equal(table.querySelector('tr') === row, true);
						assert.equal(value.textContent, (showTooltip ? u.tooltip : u.legend).values[0]._);
					}
					for (const row of rows(table).slice(timeHeader ? 0 : 1)) {
						assert.equal(row.children.length, 2);
						assert.equal(row.querySelector('td').colSpan, 1);
					}
				});
			}
		}
	}

	it('updates a dedicated time header without applying tabular numbers', async () => {
		const style = document.createElement('style');
		style.textContent = plotCss;
		document.head.appendChild(style);
		try {
			const { u } = await plot({
				scales: {x: {time: true, range: [0, 2]}, y: {range: [0, 100]}},
			});
			const table = tooltip(u);
			const header = table.querySelector('thead > tr > th');
			assert.equal(header.colSpan, 2);
			assert.equal(header.className, '');
			assert.notEqual(getComputedStyle(header).fontVariantNumeric, 'tabular-nums');
			assert.notEqual(getComputedStyle(table.querySelector('tbody .u-value')).fontVariantNumeric, 'tabular-nums');
			assert.deepEqual(labels(table), ['Alpha', 'Beta']);
			const text = header.firstChild;
			for (const idx of [1, 2, null]) {
				u.setLegend({idx});
				assert.equal(table.querySelector('thead > tr > th'), header);
				assert.equal(header.firstChild, text);
				assert.equal(header.textContent, u.tooltip.values[0]._);
			}
		}
		finally {
			style.remove();
		}
	});

	it('replaces the time header with column headers when switching to values and back', async () => {
		const { u } = await plot({
			scales: {x: {time: true, range: [0, 2]}, y: {range: [0, 100]}},
			series: [{}, {label: 'Alpha', stroke: 'red', value: scalar}, {label: 'Beta', stroke: 'blue', values}],
		});
		const table = tooltip(u);
		assert.equal(table.querySelector('thead th').colSpan, 2);
		u.batch(() => {
			u.delSeries(1);
			u.setData([data[0], data[2]], false);
		});
		await commit();
		u.setLegend({idx: 1});
		assert.equal(tooltip(u), table);
		assert.deepEqual(headers(table), ['', 'Value', 'Double']);
		assert.deepEqual(labels(table), ['Beta']);
		assert.equal(table.querySelectorAll('thead').length, 1);
		u.batch(() => {
			u.addSeries({label: 'Alpha', stroke: 'red', value: scalar}, 1);
			u.setData(data, false);
		});
		await commit();
		u.setLegend({idx: 2});
		assert.equal(tooltip(u), table);
		assert.deepEqual(headers(table), [u.tooltip.values[0]._]);
		assert.equal(table.querySelector('thead th').colSpan, 2);
		assert.equal(table.querySelectorAll('thead').length, 1);
		assert.deepEqual(labels(table), ['Alpha', 'Beta']);
	});

	for (const alpha of [0.25, 1]) {
		for (const multi of [false, true]) {
			it(`updates legend and tooltip focus classes without row opacity, alpha=${alpha}, multi=${multi}`, async () => {
				const { u } = await plot({
					focus: { alpha },
					cursor: { focus: { prox: Infinity } },
					...(multi && { series: multiSeries() }),
					tooltip: { filter: () => true },
				});
				const tables = [stats(u), tooltip(u)];
				assert.equal(stats(u).className, 'u-detail u-legend u-btm u-inline');
				assert.deepEqual(cells(stats(u)), [[], []]);
				const original = tables.map(rows);
				function assertFocus(si) {
					assert.equal(u.focus.idx, si);
					for (const [i, table] of tables.entries()) {
						const current = rows(table);
						assert.equal(current.length, original[i].length);
						current.forEach((row, index) => {
							assert.equal(row === original[i][index], true);
							const coreIndex = u.series.findIndex(s => s.label == row.querySelector('.u-label').textContent);
							assert.ok(coreIndex >= 0);
							assert.equal(row.classList.contains('u-focus'), coreIndex > 0 && coreIndex == si);
							assert.equal(row.classList.contains('u-off'), !u.series[coreIndex].show);
							assert.equal(row.style.opacity, '');
						});
					}
					const opacity = [1, 2].map(i => si == null || i == si ? 1 : alpha);
					assert.deepEqual(u.series.slice(1).map(s => s.alpha), opacity);
					assert.deepEqual([...u.over.querySelectorAll('.u-cursor-pt')].map(point => Number(point.style.opacity || 1)), opacity);
				}
				u.setLegend({ idx: 1 });
				assertFocus(null);
				for (const si of [1, 2, null]) {
					u.setSeries(si, { focus: true });
					// The custom tooltip filter defers selection and rendering to the commit.
					await commit();
					assertFocus(si);
				}
				for (const si of [1, 2, null]) {
					if (si == null)
						u.setCursor({ left: -10, top: -10 });
					else
						hover(u, 1, si);
					assertFocus(si);
				}
				u.setLegend({ idx: 1 });
				u.setSeries(2, { focus: true, show: false });
				await commit();
				assertFocus(2);
				for (const table of tables)
					assert.equal(table.querySelectorAll('tr.u-focus.u-off').length, 1);
				u.setSeries(null, { focus: true });
				await commit();
				assertFocus(null);
			});
		}
	}

	it('runs the public tooltip demo with zoom-dependent stats and legend toggles', async () => {
		const host = document.createElement('div');
		replace(host, 'clientWidth', {get: () => 400});
		document.body.appendChild(host);
		const u = createDemo(host);
		plots.push(u);
		await commit();
		assert.deepEqual(headers(stats(u)), ['', 'Min', 'Max', 'Last']);
				const last = u.data.slice(1).map(column => column.at(-1).toFixed(2));
				assert.deepEqual(cells(stats(u)).map(row => row[2]), last);
		assert.deepEqual(headers(tooltip(u)), []);
		assert.deepEqual(labels(tooltip(u)), ['Sample', 'North', 'South', 'West']);
		const before = cells(stats(u));
		u.setCursor({left: u.valToPos(30, 'x'), top: 100});
		assert.deepEqual(cells(tooltip(u)), [['30'], ...u.data.slice(1).map(column => [column[30].toFixed(2)])]);
		assert.deepEqual(cells(stats(u)), before);
		u.setScale('x', {min: 20, max: 40});
		await commit();
		assert.notDeepEqual(cells(stats(u)), before);
		assert.deepEqual(cells(stats(u)).map(row => row[2]), last, 'Last uses the full series, not the zoomed range');
		stats(u).querySelector('tbody th').dispatchEvent(new MouseEvent('click', {bubbles: true, button: 0}));
		await commit();
		assert.equal(u.series[1].show, false);
		assert.equal(u.tooltip.order.includes(1), false);
		assert.equal(rows(stats(u)).length, 3);
	});

	it('runs the inline demo with labels-only toggles, hover focus, and scalar tooltip values', async () => {
		const host = document.createElement('div');
		replace(host, 'clientWidth', {get: () => 400});
		document.body.appendChild(host);
		const u = createDemo(host, {stats: false, time: true});
		plots.push(u);
		await commit();
		const legend = stats(u);
		assert.equal(legend.classList.contains('u-inline'), true);
		assert.equal(legend.classList.contains('u-table'), false);
		assert.equal(legend.classList.contains('u-live'), false);
		assert.deepEqual(labels(legend), ['North', 'South', 'West']);
		assert.equal(legend.querySelectorAll('.u-value').length, 0);
		assert.equal(legend.querySelectorAll('.u-marker').length, 3);
		assert.equal(u.scales.x.time, true);
		assert.equal(u.data[0][1] - u.data[0][0], 60);
		u.setCursor({left: u.valToPos(u.data[0][30], 'x'), top: 100});
		const timeHeader = tooltip(u).querySelector('thead > tr > th');
		assert.equal(timeHeader.colSpan, 2);
		assert.equal(timeHeader.classList.contains('u-value'), false);
		const timestamp = u.series[0].value(u, u.data[0][30], 0, 30);
		assert.equal(timeHeader.textContent, timestamp);
		assert.deepEqual(cells(tooltip(u)), u.data.slice(1).map(column => [column[30].toFixed(2)]));

		const label = legend.querySelector('tbody th');
		label.dispatchEvent(new MouseEvent('mouseenter'));
		await commit();
		assert.ok(rows(legend).every(row => row.style.opacity == ''));
		assert.deepEqual(rows(legend).map(row => row.classList.contains('u-focus')), [true, false, false]);
		assert.deepEqual(rows(tooltip(u)).map(row => row.classList.contains('u-focus')), [true, false, false]);
		legend.dispatchEvent(new MouseEvent('mouseleave'));
		await commit();
		for (const table of [legend, tooltip(u)])
			assert.ok(rows(table).every(row => !row.classList.contains('u-focus') && row.style.opacity == ''));

		for (const show of [false, true]) {
			label.dispatchEvent(new MouseEvent('click', {bubbles: true, button: 0}));
			await commit();
			assert.equal(u.series[1].show, show);
			assert.equal(u.tooltip.order.includes(1), show);
			assert.deepEqual(labels(legend), ['North', 'South', 'West']);
			assert.equal(legend.querySelectorAll('.u-value').length, 0);
		}
	});

	for (const legendUseValues of [undefined, null, false, true]) {
		for (const tooltipUseValues of [undefined, null, false, true]) {
			it(`selects independent formatter sources: legend=${legendUseValues}, tooltip=${tooltipUseValues}`, async () => {
				const { u } = await plot({
					series: multiSeries().map(s => ({...s, value: scalar})),
					legend: {live: true, asTable: true, ...(legendUseValues === undefined ? {} : {useValues: legendUseValues})},
					tooltip: {asTable: true, ...(tooltipUseValues === undefined ? {} : {useValues: tooltipUseValues})},
				});
				const expectedStats = legendUseValues == null ? [[], []] : legendUseValues ? [['60'], ['150']] : [['sum:60'], ['sum:150']];
				assert.equal(u.legend.live, false);
				assert.deepEqual(headers(stats(u)), legendUseValues ? ['', 'Sum'] : []);
				assert.deepEqual(cells(stats(u)), expectedStats);
				u.setLegend({idx: 1});
				const multi = tooltipUseValues ?? true;
				assert.deepEqual(headers(tooltip(u)), multi ? ['', 'Value', 'Double'] : []);
				assert.deepEqual(labels(tooltip(u)), multi ? ['Alpha', 'Beta'] : ['Time', 'Alpha', 'Beta']);
				assert.deepEqual(cells(tooltip(u)), multi ? [['20', '40'], ['50', '100']] : [['v:1'], ['v:20'], ['v:50']]);
				assert.deepEqual(cells(stats(u)), expectedStats);
				assert.equal(u.legend.idx, null);
				assert.deepEqual(u.legend.idxs, [null, null, null]);
				if (legendUseValues == null)
					assert.deepEqual(u.legend.values, [null, null, null]);
			});
		}
	}

	for (const live of [false, true]) {
		for (const useValues of [undefined, null, false, true]) {
			it(`selects the standalone legend formatter: live=${live}, useValues=${useValues}`, async () => {
				const formats = [];
				const labelsOnly = !live && useValues == null;
				const { u } = await plot({
					series: multiSeries((self, si, idx) => {
						formats.push(['values', si, idx]);
						return values(self, si, idx);
					}).map(s => ({...s, value(self, value, si, idx) {
						formats.push(['value', si, idx]);
						return scalar(self, value, si, idx);
					}})),
					legend: {live, ...(useValues === undefined ? {} : {useValues})},
					tooltip: {show: false},
				});
				u.setLegend({idx: 1});
				assert.equal(stats(u).classList.contains('u-inline'), labelsOnly || useValues === false);
				assert.deepEqual(headers(stats(u)), labelsOnly || useValues === false ? [] : live ? ['', 'Value', 'Double'] : ['', 'Sum']);
				assert.deepEqual(cells(stats(u)), labelsOnly ? [[], []] : useValues === false
					? live ? [['v:1'], ['v:20'], ['v:50']] : [['sum:60'], ['sum:150']]
					: live ? [['20', '40'], ['50', '100']] : [['60'], ['150']]);
				if (labelsOnly) {
					assert.deepEqual(formats, [], 'initialization and setLegend do not call either formatter');
					u.setData(data, false);
					u.setSeries(1, {show: false});
					await commit();
					u.setLegend({idxs: [0, 1, 2]});
					assert.deepEqual(formats, [], 'data and series updates do not call either formatter');
					assert.deepEqual(cells(stats(u)), [[], []]);
					assert.equal(stats(u).classList.contains('u-live'), false);
					assert.equal(u.legend.idx, null);
					assert.deepEqual(u.legend.idxs, [null, null, null]);
					assert.deepEqual(u.legend.values, [null, null, null]);
				}
				else
					assert.ok(formats.some(([kind]) => kind == (useValues === false ? 'value' : 'values')));
			});
		}
	}

	it('uses default scalar formatters without calling unused values callbacks', async () => {
		const { u } = await plot({
			series: multiSeries(() => assert.fail('unselected values callback')),
			legend: {useValues: false},
			tooltip: {useValues: false},
		});
		u.setLegend({idx: 1});
		assert.deepEqual(headers(tooltip(u)), []);
		assert.deepEqual(cells(tooltip(u)), [['1'], ['20'], ['50']]);
		assert.deepEqual(cells(stats(u)), [['--'], ['--']]);
	});

	it('retains explicit sources after replacing the first Y series', async () => {
		const { u } = await plot({
			series: multiSeries(),
			legend: {useValues: true},
			tooltip: {useValues: false},
		});
		u.batch(() => {
			u.delSeries(1);
			u.addSeries({label: 'Replacement', stroke: 'red', value: scalar, values}, 1);
			u.setData(data, false);
		});
		await commit();
		u.setLegend({idx: 1});
		assert.deepEqual(headers(stats(u)), ['', 'Sum']);
		assert.deepEqual(cells(stats(u)), [['60'], ['150']]);
		assert.deepEqual(headers(tooltip(u)), []);
		assert.deepEqual(labels(tooltip(u)), ['Time', 'Replacement', 'Beta']);
		assert.deepEqual(cells(tooltip(u)), [['1'], ['v:20'], ['50']]);
	});

	it('routes overlapping hits to the first tooltip and reuses a single floating box', async () => {
		const mounts = [], calls = [];
		const mount = (self, table) => mounts.push(table);
		const { u } = await plot({
			mode: 2,
			tooltips: [{show: true, transpose: true, mount, series: (u, si) => si === 1}, {show: true, gap: 5, mount}],
			series: [{}, {
				label: 'Events',
				dataIdx: u => u.cursor.top < 100 ? 0 : null,
				values(u, si, idx) { calls.push(si); return {Event: idx, Trace: 'abc'}; },
			}, {
				label: 'Cells', dataIdx: () => 1,
				values(u, si, idx) { calls.push(si); return {Count: idx + 10}; },
			}],
		}, [null, [[0], [10]], [[0, 1], [20, 30]]]);
		const [events, heatmap] = mounts, box = events.parentNode;
		assert.equal(box, heatmap.parentNode);
		assert.equal(box.parentNode, u.over);
		assert.equal(box.style.display, 'none');
		assert.equal(observers.length, 1);
		assert.deepEqual(observers[0].targets, [[box, {box: 'border-box'}]]);
		assert.equal(u.tooltip, u.tooltips[0]);
		assert.deepEqual(headers(events), ['', 'Event', 'Trace']);
		assert.deepEqual(headers(heatmap), ['', 'Count']);
		assert.equal(events.classList.contains('u-transpose'), true);
		assert.deepEqual(calls, [1, 2], 'only probe each schema before the first hit');
		calls.length = 0;

		const move = top => u.setCursor({left: 100, top});
		move(120);
		const cell = rows(heatmap)[0];
		assert.equal(box.style.transform, 'translate(125px, 155px)');
		assert.deepEqual([box, events, heatmap].map(el => el.style.display), ['', 'none', '']);
		assert.deepEqual(cells(heatmap), [['11']]);
		move(60);

		assert.equal(u.tooltips[1].idxs, u.cursor.idxs);
		assert.deepEqual(u.cursor.idxs, [null, 0, 1]);
		assert.deepEqual([events, heatmap].map(el => el.style.display), ['', 'none']);
		assert.equal(box.style.transform, 'translate(132px, 102px)');
		assert.deepEqual(cells(events), [['0', 'abc']]);
		move(70);
		assert.deepEqual(calls, [2, 1], 'no inactive or same-hit formatting');
		u.setSeries(1, {show: false});
		await commit();
		assert.equal(heatmap.style.display, '', 'hidden series do not claim hits');
		assert.equal(rows(heatmap)[0], cell);
		u.setSeries(1, {show: true});
		await commit();
		assert.equal(events.style.display, '');
		move(120);
		assert.equal(heatmap.style.display, '');
		assert.equal(rows(heatmap)[0], cell);
		assert.equal(mounts.length, 2);
		calls.length = 0;
		u.setCursor({left: -10, top: -10});
		assert.equal(box.style.display, 'none');
		assert.deepEqual(calls, []);
	});

	it('restricts live formatting, selection and hover points to the assigned series, not stats', async () => {
		const formats = [], filters = [], seen = [], remaining = [];
		const series = [{}, ...[1, 2, 3, 4, 5].map(i => ({
			label: 'Y' + i,
			value(u, value, si) { formats.push(si); return value; },
		}))];
		const { u } = await plot({
			series,
			tooltips: [{
				show: true,
				series: (u, si) => si === 1 || si === 4,
				filter(u, si) { filters.push(si); return true; },
				sort: (u, a, b) => b - a,
				limit: () => [0, 1],
			}, {show: false, series: () => assert.fail('disabled tooltip')}, {
				show: true,
				series(u, si) { remaining.push(si); return si >= 4; },
			}],
		}, [...data, data[1], data[2], data[1]]);
		const tables = [...u.over.querySelectorAll('.u-tooltip')];
		u.hooks.setLegend = [() => seen.push(tables.findIndex(table => table.style.display != 'none'))];
		const pts = [...u.over.querySelectorAll('.u-cursor-pt')];
		const visible = () => pts.map(pt => !pt.classList.contains('u-excl'));
		assert.equal(tables.length, 2);
		assert.equal(u.legend.live, false);
		assert.deepEqual(u.legend.order, [1, 2, 3, 4, 5]);
		u.setLegend({idxs: [1, 1, 1, 1, 1, null]});
		assert.deepEqual(formats, [1, 4]);
		assert.deepEqual(filters, [1, 4]);
		assert.deepEqual(u.tooltip.order, [4]);
		assert.equal(u.tooltip.count, 2);
		assert.deepEqual(visible(), [false, false, false, true, false]);
		u.setLegend({idxs: [0, null, 0, 0, null, 0]});
		assert.deepEqual(formats, [1, 4, 5]);
		assert.deepEqual(u.tooltips[2].order, [5]);
		assert.deepEqual(visible(), [false, false, false, false, true]);
		u.setLegend({idxs: [1, null, 1, 1, null, null]});
		assert.deepEqual(seen, [0, 1, -1], 'X and unassigned series cannot claim a tooltip');
		assert.deepEqual(remaining, [2, 3, 5], 'only unclaimed series reach the next predicate');
		assert.deepEqual(formats, [1, 4, 5]);
		assert.deepEqual(filters, [1, 4], 'the other tooltip and a miss skip the first filter');
		u.setLegend({idx: 2});
		assert.deepEqual(filters, [1, 4, 1, 4]);
		assert.deepEqual(u.tooltip.order, [4]);
		assert.deepEqual(visible(), [false, false, false, true, false]);
	});

	it('reruns an empty filter on Y-only moves after switching tooltips', async () => {
		const { u } = await plot({
			series: [{}, {dataIdx: u => u.cursor.top < 100 ? 1 : null}, {}],
			tooltips: [
				{show: true, series: (u, si) => si === 1},
				{show: true, filter: u => u.cursor.top >= 150},
			],
		});
		const move = top => u.setCursor({left: 200, top});
		move(60);
		assert.deepEqual(u.tooltips[0].order, [1]);
		move(120);
		assert.deepEqual(u.tooltips[1].order, []);
		move(180);
		assert.deepEqual(u.tooltips[1].order, [2]);
	});

	it('rebuilds group membership and formatter schemas after insertion and deletion', async () => {
		const checks = [];
		const { u } = await plot({
			tooltips: [{show: true, series(u, si) {
				checks.push(u.series[si].label);
				return u.series[si].values != null;
			}}, {show: true}],
			series: [{}, {label: 'Line', value: scalar}, {label: 'Event', values}],
		});
		const [events, lines] = u.over.querySelectorAll('.u-tooltip');
		hover(u);
		u.setSeries(1, {show: false});
		u.setData(data);
		await commit();
		u.setSeries(1, {show: true});
		await commit();
		u.setLegend({idx: 1});
		assert.deepEqual(checks.splice(0), ['Line', 'Event']);
		assert.deepEqual(cells(events), [['50', '100']]);
		u.batch(() => {
			u.delSeries(2);
			u.addSeries({label: 'New', values: (u, si, idx) => ({ID: idx})}, 1);
			u.setData([data[0], data[2], data[1]], false);
		});
		u.setLegend({idxs: [1, null, 1]});
		assert.deepEqual(checks.splice(0), ['New', 'Line']);
		assert.deepEqual(labels(lines).slice(1), ['Line']);
		assert.deepEqual(cells(lines).slice(1), [['v:20']]);
		u.setLegend({idx: 2});
		assert.deepEqual(headers(events), ['', 'ID']);
		assert.deepEqual(labels(events), ['New']);
		assert.deepEqual(cells(events), [['2']]);
		assert.deepEqual(u.tooltip.order, [1]);
		u.batch(() => {
			u.delSeries(1);
			u.setData(data.slice(0, 2), false);
		});
		assert.deepEqual(checks, ['Line']);
		assert.deepEqual(u.tooltip.order, []);
		assert.equal(u.tooltip.count, 0);
		assert.deepEqual(u.tooltip.range, [0, 0]);
		u.setLegend({idx: 0});
		assert.equal(lines.style.display, '');
		assert.deepEqual(u.tooltips[1].order, [1]);
	});

	it('drops stale values when an insertion moves a series out of a single tooltip', async () => {
		const { u } = await plot({tooltip: {series: (u, si) => si === 1}});
		u.setLegend({idx: 1});
		assert.deepEqual(u.tooltip.order, [1]);
		assert.equal(u.tooltip.values[1]._, 'v:20');
		u.batch(() => {
			u.addSeries({label: 'New', value: scalar}, 1);
			u.setData([data[0], data[2], data[1], data[2]], false);
		});
		hover(u);
		assert.equal(tooltip(u).style.display, '');
		assert.equal(u.tooltip.values[1]._, 'v:50');
		assert.equal(u.tooltip.values[2], null);
		u.setLegend({idxs: [1, null, 1, 1]});
		assert.equal(tooltip(u).style.display, 'none');
	});

	it('keeps the regular legend live when the tooltip array disables all entries', async () => {
		const { u } = await plot({tooltips: [{show: false}, {show: false}]});
		hover(u);
		assert.equal(u.legend.live, true);
		assert.equal(u.legend.idx, 1);
		assert.equal(tooltip(u), null);
		assert.equal(observers.length, 0);
	});

	it('makes tooltip the live selection owner and targets it with setLegend', async () => {
		const selected = [];
		let topOnly = true;
		const { u } = await plot({
			legend: { live: true, useValues: false, filter: (self, si) => self.legend.values[si]._ != null },
			tooltip: {
				filter: (self, si) => { assert.equal(self.tooltip.idxs, self.cursor.idxs); return self.series[si].show; },
				sort: (self, a, b) => topOnly ? self.data[b][self.tooltip.idx] - self.data[a][self.tooltip.idx] : a - b,
				limit: (self, order) => { selected.push(order.slice()); return [0, topOnly ? 1 : order.length]; },
			},
		});
		assert.equal(u.tooltips.length, 1);
		assert.equal(u.tooltip, u.tooltips[0]);
		assert.equal(u.tooltip.show, true);
		assert.equal(u.tooltip.gap, 12);
		assert.equal(u.tooltip.asTable, true);
		assert.equal(u.legend.live, false);
		assert.notEqual(u.legend.values, u.tooltip.values);
		assert.notEqual(u.legend.idxs, u.tooltip.idxs);
		const statsBefore = cells(stats(u));
		const snapshots = [];
		u.hooks.setLegend = [self => snapshots.push([self.tooltip.idx, cells(tooltip(self))])];
		u.setLegend({ idx: 1 });
		assert.deepEqual(u.tooltip.idxs, [1, 1, 1]);
		assert.deepEqual(u.tooltip.order, [2]);
		assert.equal(u.tooltip.count, 2);
		assert.deepEqual(u.tooltip.range, [0, 1]);
		assert.deepEqual(selected.at(-1), [2, 1]);
		assert.deepEqual(labels(tooltip(u)), ['Time', 'Beta']);
		assert.deepEqual(cells(tooltip(u)).slice(1), [['v:50']]);
		assert.deepEqual(snapshots.at(-1), [1, cells(tooltip(u))]);
		assert.equal(u.legend.idx, null);
		assert.deepEqual(u.legend.idxs, [null, null, null]);
		assert.deepEqual(u.legend.order, [1, 2]);
		assert.deepEqual(cells(stats(u)), statsBefore);
		topOnly = false;
		u.setLegend({ idx: 2 });
		assert.deepEqual(u.tooltip.order, [1, 2]);
		assert.deepEqual(u.tooltip.range, [0, 2]);
	});

	it('filters the tooltip by focus.idx as Y-only motion changes and clears focus', async () => {
		let focus;
		const { u } = await plot({
			cursor: { focus: { prox: 10 } },
			tooltip: {
				series(self) {
					focus ??= self.focus;
					return true;
				},
				filter: (u, si) => si == u.focus.idx,
			},
		});
		assert.equal(focus, u.focus, 'focus is available during initial tooltip assignment');
		assert.equal(focus.idx, null);
		assert.deepEqual(focus.dists, [Infinity, Infinity, Infinity]);
		const left = u.valToPos(1, 'x');
		for (const [y, si] of [[20, 1], [50, 2], [35, null], [20, 1]]) {
			u.setCursor({ left, top: u.valToPos(y, 'y') });
			assert.equal(u.cursor.idx, 1);
			assert.equal(focus.idx, si);
			assert.deepEqual(u.tooltip.order, si == null ? [] : [si]);
			assert.equal(tooltip(u).style.display, si == null ? 'none' : '');
		}
	});

	it('uses only tooltip selection for hover points, including Y-only movement', async () => {
		const { u } = await plot({
			cursor: { focus: { prox: Infinity } },
			legend: { filter: (self, si) => si == 2 },
			tooltip: {
				filter: (self, si) => self.series[si].show,
				sort: (self, a, b) => self.focus.dists[a] - self.focus.dists[b],
				limit: () => [0, 1],
			},
		});
		const pts = [...u.over.querySelectorAll('.u-cursor-pt')];
		assert.equal(pts.length, 2);
		for (const [y, selected] of [[20, 1], [50, 2], [20, 1]]) {
			u.setCursor({left: u.valToPos(1, 'x'), top: u.valToPos(y, 'y')});
			assert.deepEqual(u.tooltip.order, [selected]);
			assert.deepEqual(u.legend.order, [2]);
			assert.deepEqual(pts.map(pt => pt.classList.contains('u-excl')), [selected != 1, selected != 2]);
		}
	});

	for (const show of [false, true]) {
		it(`selects stats independently after refresh and on explicit pagination with tooltip.show=${show}`, async () => {
			let formats = 0, selections = 0, offset = 0, byName = false;
			const source = [...data, [40, 50, 60]];
			const { u } = await plot({
				series: [{}, ...['Alpha', 'Beta', 'Gamma'].map(label => ({label, stroke: 'red', points: {show: false},
					values(self, si, idx) {
						if (idx != null)
							return {Value: self.data?.[si]?.[idx]};
						formats++;
						return {Sum: self.data[si].reduce((a, b) => a + b, 0)};
					},
				}))],
				legend: {
					live: false, useValues: true,
					filter(self, si) {
						selections++;
						assert.ok(self.legend.values.slice(1).every(value => value?.Sum != null), 'all stats precede selection');
						return self.series[si].show && self.legend.values[si].Sum >= 70;
					},
					sort: (self, a, b) => byName ? self.series[b].label.localeCompare(self.series[a].label) :
						self.legend.values[b].Sum - self.legend.values[a].Sum,
					limit: () => [offset, offset + 1],
				},
				tooltip: {show, filter: (self, si) => si == 1},
			}, source);
			assert.deepEqual(u.legend.order, [2], 'equal stats retain series order');
			assert.equal(u.legend.count, 2);
			assert.deepEqual(u.legend.range, [0, 1]);
			assert.deepEqual(labels(stats(u)), ['Beta']);
			u.setCursor({left: 200, top: 100});
			const selected = selections, formatted = formats;
			u.setCursor({left: 210, top: 130});
			await commit();
			assert.equal(selections, selected, 'cursor does not rerun stats selection');
			assert.equal(formats, formatted, 'cursor does not recalculate stats');
			const points = [...u.over.querySelectorAll('.u-cursor-pt')];
			assert.deepEqual(points.map(pt => pt.classList.contains('u-excl')), show ? [false, true, true] : [false, false, false]);

			offset = 1;
			u.setLegend({});
			assert.equal(formats, formatted, 'pagination uses cached stats');
			assert.deepEqual(u.legend.order, [3]);
			assert.deepEqual(u.legend.range, [1, 2]);
			assert.deepEqual(labels(stats(u)), ['Gamma']);
			byName = true;
			offset = 0;
			u.setLegend({});
			assert.deepEqual(u.legend.order, [3], 'sorting by name is independent of cursor values');
			u.setSeries(3, {show: false});
			await commit();
			assert.deepEqual(u.legend.order, [2]);
			assert.equal(u.legend.count, 1);
			byName = false;
			u.setData([data[0], [100, 100, 100], [1, 2, 3], source[3]], false);
			await commit();
			assert.deepEqual(u.legend.order, [1], 'data refresh precedes stats sorting');
			const beforeScale = selections;
			u.setScale('x', {min: 0, max: 1});
			await commit();
			assert.ok(selections > beforeScale);
		});
	}

	it('limits a 1000-series stats legend without limiting hover points', async () => {
		const count = 1000;
		const { u } = await plot({
			legend: {live: false, useValues: false, sort: (self, a, b) => b - a, limit: () => [0, 10]},
			tooltip: {show: false},
			cursor: {points: {show: false}},
			series: [{}, ...Array.from({length: count}, (_, i) => ({label: `Series ${i}`, stroke: 'red', points: {show: false}, value: () => i}))],
		}, [data[0], ...Array.from({length: count}, () => [1, 2, 3])]);
		assert.equal(u.legend.count, count);
		assert.deepEqual(u.legend.range, [0, 10]);
		assert.deepEqual(u.legend.order, Array.from({length: 10}, (_, i) => count - i));
		assert.equal(rows(stats(u)).length, 10);
	});

	it('mounts two independent instances of the table renderer once, with independent markers', async () => {
		const mounts = { stats: [], live: [] };
		const markerCalls = [];
		const { u } = await plot({
			series: multiSeries(),
			legend: { asTable: true, useValues: true, markers: { show: false }, mount: (self, table) => mounts.stats.push([self, table]) },
			tooltip: {
				show: true, gap: 5, asTable: true,
				markers: { show: true, width: 3, dash: 'solid', stroke: 'blue', fill: (self, si) => { markerCalls.push([self, si]); return 'orange'; } },
				mount(self, table) {
					assert.equal(table.parentNode, self.over);
					assert.equal(table.className, 'u-detail u-tooltip u-table');
					assert.deepEqual(headers(table), ['', 'Value', 'Double']);
					mounts.live.push([self, table]);
				},
			},
		});
		const a = stats(u), b = tooltip(u);
		assert.notEqual(a, b);
		assert.equal(a.tagName, 'TABLE');
		assert.equal(b.tagName, 'TABLE');
		assert.ok(a.querySelector('tbody') && b.querySelector('tbody'));
		assert.equal(a.querySelectorAll('.u-marker').length, 0);
		assert.equal(b.querySelectorAll('.u-marker').length, 2);
		assert.equal(b.classList.contains('u-inline'), false);
				assert.equal(b.classList.contains('u-table'), true);
		assert.deepEqual(headers(a), ['', 'Sum']);
		for (const marker of b.querySelectorAll('.u-marker')) {
			assert.equal(marker.style.borderWidth, '3px');
			assert.equal(marker.style.borderColor, 'blue');
			assert.equal(marker.style.background, 'orange');
		}
		u.setLegend({ idx: 1 });
		u.setLegend({ idx: 2 });
		u.setSeries(2, { show: false });
		await commit();
		assert.equal(stats(u), a);
		assert.equal(tooltip(u), b);
		assert.deepEqual(mounts, { stats: [[u, a]], live: [[u, b]] });
		assert.deepEqual(markerCalls, [[u, 1], [u, 2]]);
	});

	for (const transpose of [false, true]) {
		it(`keeps series-oriented rows, clones labels, and binds only legend events, transpose=${transpose}`, async () => {
			const label = document.createElement('span');
			label.appendChild(document.createElement('b')).textContent = 'Alpha';
			const listeners = [], bindings = [];
			const add = HTMLElement.prototype.addEventListener;
			replace(HTMLElement.prototype, 'addEventListener', { value: function(type, listener, options) {
				listeners.push([this, type]);
				return add.call(this, type, listener, options);
			} });
			const { u } = await plot({
				series: [{}, { label, stroke: 'red', values }],
				legend: {asTable: true, transpose},
				tooltip: {transpose},
				cursor: { focus: { prox: 10 }, bind: Object.fromEntries(['click', 'mouseenter', 'mouseleave'].map(type => [type, (self, target, handler) => {
					bindings.push([target, type]);
					return handler;
				}])) },
			}, data.slice(0, 2));
			const a = stats(u), b = tooltip(u);
			for (const table of [a, b]) {
				assert.equal(table.classList.contains('u-transpose'), transpose);
				assert.equal(rows(table).length, 1);
				assert.equal(rows(table)[0].matches('tbody > tr.u-series'), true);
				assert.equal(rows(table)[0].querySelectorAll('th > .u-marker').length, 1);
			}
			assert.deepEqual([...rows(a)[0].children].map(cell => cell.tagName), ['TH']);
			assert.deepEqual([...rows(b)[0].children].map(cell => cell.tagName), ['TH', 'TD', 'TD']);
			const original = a.querySelector('tbody th > .u-label').firstChild;
			const clone = b.querySelector('tbody th > .u-label').firstChild;
			assert.equal(original === label, true);
			assert.equal(clone === label, false);
			assert.equal(clone.firstChild === label.firstChild, false);
			assert.equal(clone.outerHTML, label.outerHTML);
			assert.ok(bindings.some(([target]) => a.contains(target)));
			assert.ok(listeners.some(([target]) => a.contains(target)));
			assert.equal(bindings.filter(([target]) => b.contains(target)).length, 0);
			assert.equal(listeners.filter(([target]) => b.contains(target)).length, 0);
			b.querySelector('tbody th').dispatchEvent(new MouseEvent('click', { bubbles: true }));
			b.querySelector('tbody th').dispatchEvent(new MouseEvent('mouseenter'));
			assert.equal(u.series[1].show, true);
			assert.equal(u.focus.idx, null);
			label.firstChild.textContent = 'edited';
			u.setLegend({ idx: 1 });
			assert.equal(clone.textContent, 'Alpha');
			assert.equal(original.textContent, 'edited');
			a.querySelector('tbody th').dispatchEvent(new MouseEvent('mouseenter'));
			assert.equal(u.focus.idx, 1);
			a.querySelector('tbody th').dispatchEvent(new MouseEvent('click', { bubbles: true }));
			assert.equal(u.series[1].show, false);
		});
	}

	it('formats scalar stats with null arguments on initialization and both setData reset modes', async () => {
		const calls = [];
		const { u } = await plot({ legend: {useValues: false}, series: [{}, ...['Alpha', 'Beta'].map(label => ({ label, stroke: 'red', value(self, value, si, idx) {
			calls.push([si, value, idx]);
			return scalar(self, value, si, idx);
		} }))] });
		assert.deepEqual(cells(stats(u)), [['sum:60'], ['sum:150']]);
		assert.ok(calls.some(call => call[0] == 1 && call[1] === null && call[2] === null));
		hover(u);
		for (const reset of [true, false]) {
			calls.length = 0;
			const next = reset ? [[0, 1, 2], [1, 2, 3], [4, 5, 6]] : [[0, 1, 2], [7, 8, 9], [10, 11, 12]];
			const before = cells(stats(u));
			u.setData(next, reset);
			assert.deepEqual(cells(stats(u)), before, 'stats update at commit, not in setData');
			await commit();
			assert.deepEqual(calls.filter(call => call[2] === null), [[1, null, null], [2, null, null]]);
			assert.deepEqual(cells(stats(u)), next.slice(1).map(column => [`sum:${column.reduce((a, b) => a + b, 0)}`]));
			assert.deepEqual(cells(tooltip(u)).slice(1), next.slice(1).map(column => [`v:${column[1]}`]));
		}
	});

	it('refreshes stats for explicit setSeries, but not cursor-driven focus', async () => {
		const calls = [];
		const { u } = await plot({
			cursor: { focus: { prox: 1 } },
			legend: {useValues: true},
			series: multiSeries((self, si, idx) => { calls.push([si, idx]); return values(self, si, idx); }),
		});
		hover(u);
		await commit();
		calls.length = 0;
		hover(u, 1, 2);
		assert.equal(u.focus.idx, 2);
		await commit();
		assert.equal(calls.filter(([, idx]) => idx === null).length, 0);
		for (const options of [{ focus: true }, { show: false }]) {
			calls.length = 0;
			u.setSeries(1, options);
			assert.equal(calls.filter(([, idx]) => idx === null).length, 0);
			await commit();
			assert.deepEqual(calls.filter(([, idx]) => idx === null), [[1, null], [2, null]]);
		}
		assert.equal(rows(stats(u))[0].classList.contains('u-off'), true);
		assert.equal(rows(tooltip(u))[0].classList.contains('u-off'), true);
	});

	it('refreshes stats from committed scale bounds, not pending setScale bounds', async () => {
		const calls = [];
		const { u } = await plot({ legend: {useValues: true}, series: multiSeries((self, si, idx) => {
			if (idx === null) {
				calls.push([si, self.scales.x.min, self.scales.x.max]);
				return { Range: `${self.scales.x.min}:${self.scales.x.max}` };
			}
			return { Value: self.data?.[si]?.[idx] };
		}) });
		hover(u);
		calls.length = 0;
		u.setScale('x', { min: 0.5, max: 1.5 });
		assert.equal(calls.length, 0);
		assert.deepEqual(cells(stats(u)), [['0:2'], ['0:2']]);
		await commit();
		assert.deepEqual(calls, [[1, 0.5, 1.5], [2, 0.5, 1.5]]);
		assert.deepEqual(cells(stats(u)), [['0.5:1.5'], ['0.5:1.5']]);
	});

	it('refreshes stats and reconciles both tables by series identity after add/delete', async () => {
		const { u } = await plot({ legend: {useValues: true}, series: multiSeries() });
		u.setLegend({ idx: 1 });
		const a = rows(stats(u)), b = rows(tooltip(u));
		u.addSeries({ label: 'Gamma', stroke: 'blue', values: (self, si, idx) => idx == null ? { Sum: 99 } : { Value: 33, Double: 66 } });
		u.setData([...data, [33, 33, 33]], false);
		await commit();
		assert.deepEqual(u.legend.order, [1, 2, 3]);
		assert.deepEqual(u.legend.idxs, [null, null, null, null]);
		assert.deepEqual(cells(stats(u)), [['60'], ['150'], ['99']]);
		assert.equal(rows(stats(u))[0] === a[0], true);
		assert.equal(rows(tooltip(u))[1] === b[1], true);
		u.delSeries(1);
		u.setData([data[0], data[2], [33, 33, 33]], false);
		await commit();
		assert.deepEqual(u.legend.order, [1, 2]);
		assert.deepEqual(u.tooltip.order, [1, 2]);
		assert.deepEqual(labels(stats(u)), ['Beta', 'Gamma']);
		assert.deepEqual(labels(tooltip(u)), ['Beta', 'Gamma']);
		assert.equal(rows(stats(u))[0] === a[1], true);
		assert.equal(rows(tooltip(u))[0] === b[1], true);
		assert.equal(a[0].isConnected, false);
		assert.equal(b[0].isConnected, false);
	});

	it('keeps stats and live values independent when formatters return immutable records', async () => {
		const { u } = await plot({
			legend: {useValues: true},
			series: multiSeries((self, si, idx) => Object.freeze(values(self, si, idx))),
		});
		u.setLegend({ idx: 1 });
		assert.deepEqual(headers(stats(u)), ['', 'Sum']);
		assert.deepEqual(headers(tooltip(u)), ['', 'Value', 'Double']);
		assert.deepEqual(cells(tooltip(u)), [['20', '40'], ['50', '100']]);
		u.setSeries(2, { show: false });
		await commit();
		assert.deepEqual(u.tooltip.values.slice(1), [{ Value: 20, Double: 40 }, { Value: 50, Double: 100 }]);
		assert.deepEqual(cells(stats(u)), [['60'], ['150']]);
		u.setLegend({ idx: 2 });
		assert.deepEqual(cells(tooltip(u)), [['30', '60'], ['60', '120']]);
		assert.deepEqual(u.legend.values.slice(1), [{ Sum: 60 }, { Sum: 150 }]);
	});

	it('changes independent stats and live column schemas without remounting either table', async () => {
		let extended = false;
		const mounts = [];
		const { u } = await plot({
			series: multiSeries((self, si, idx) => idx == null ? (extended ? { Min: si, Max: si + 10 } : { Sum: si }) : { Value: si + idx }),
			legend: { useValues: true, mount: (self, table) => mounts.push(table) },
			tooltip: { mount: (self, table) => mounts.push(table) },
		});
		const a = stats(u), b = tooltip(u);
		u.setLegend({ idx: 1 });
		extended = true;
		u.setData(data, false);
		await commit();
		assert.deepEqual(headers(a), ['', 'Min', 'Max']);
		assert.deepEqual(cells(a), [['1', '11'], ['2', '12']]);
		assert.deepEqual(headers(b), ['', 'Value']);
		const format = (self, si, idx) => idx == null ? { Total: 9 } : { Reading: 8, Unit: 'ms' };
		u.addSeries({ label: 'New first', stroke: 'blue', values: format }, 1);
		u.setData([data[0], [8, 8, 8], data[1], data[2]], false);
		await commit();
		u.setLegend({ idx: 1 });
		assert.deepEqual(headers(a), ['', 'Total']);
		assert.deepEqual(headers(b), ['', 'Reading', 'Unit']);
		assert.deepEqual(cells(b)[0], ['8', 'ms']);
		u.delSeries(1);
		u.setData(data, false);
		await commit();
		u.setLegend({ idx: 2 });
		assert.deepEqual(headers(a), ['', 'Min', 'Max']);
		assert.deepEqual(headers(b), ['', 'Value']);
		assert.deepEqual(cells(b), [['3'], ['4']]);
		assert.equal(stats(u), a);
		assert.equal(tooltip(u), b);
		assert.deepEqual(mounts, [a, b]);
	});

	it('uses mode 2 per-series indices even when cursor.idx is undefined or null', async () => {
		const { u } = await plot({
			mode: 2,
			legend: {useValues: true},
			cursor: { dataIdx: (self, si) => si == 1 ? 0 : 2 },
			series: multiSeries((self, si, idx) => idx == null ? { Sum: si * 100 } : { Value: self.data?.[si]?.[1]?.[idx] }),
		}, [null, [[0, 1, 2], [10, 20, 30]], [[0, 0.5, 2], [40, 50, 60]]]);
		u.setCursor({ left: 100, top: 100 });
		assert.equal(u.cursor.idx == null, true);
		assert.deepEqual(u.tooltip.idxs.slice(1), [0, 2]);
		assert.deepEqual(cells(tooltip(u)), [['10'], ['60']]);
		assert.equal(tooltip(u).style.display, '');
		u.setLegend({ idxs: [null, 2, 0] });
		assert.equal(u.cursor.idx, null);
		assert.equal(u.tooltip.idx, null);
		assert.deepEqual(cells(tooltip(u)), [['30'], ['40']]);
		assert.equal(tooltip(u).style.display, '');
		assert.deepEqual(cells(stats(u)), [['100'], ['200']]);
		u.setLegend({ idxs: [null, null, null] });
		assert.equal(tooltip(u).style.display, 'none');
	});

	it('passes the raw mode 2 Y scalar and hit index to the live formatter', async () => {
		const calls = [];
		let hit = 0;
		const { u } = await plot({
			mode: 2,
			cursor: { dataIdx: () => hit },
			series: [{}, { stroke: 'red', value(self, value, si, idx) {
				calls.push([value, idx]);
				return idx == null ? 'miss' : String(value);
			} }],
		}, [null, [[10, 20, 30], [0, null, 7]]]);
		for (const [idx, value, text] of [[0, 0, '0'], [1, null, 'null'], [2, 7, '7'], [null, null, 'miss']]) {
			hit = idx;
			u.setCursor({ left: 100, top: 100 });
			assert.deepEqual(calls.at(-1), [value, idx]);
			assert.deepEqual(cells(tooltip(u)), [[text]]);
			assert.equal(tooltip(u).style.display, idx == null ? 'none' : '');
		}
	});

	it('preserves scalar live null, false, zero, and empty-string formatting semantics', async () => {
		let result = 0;
		const calls = [];
		const { u } = await plot({ series: [{}, { label: 'Alpha', stroke: 'red', value(self, value, si, idx) {
			calls.push([value, idx]);
			return idx == null ? null : result;
		} }] }, data.slice(0, 2));
		assert.deepEqual(cells(stats(u)), [[]]);
		for (const [value, text] of [[0, '0'], [false, ''], ['', ''], [null, '--'], [undefined, '--']]) {
			result = value;
			u.setLegend({ idx: 1 });
			assert.deepEqual(cells(tooltip(u)).slice(1), [[text]]);
			assert.deepEqual(calls.at(-1), [20, 1]);
		}
		u.setLegend({ idx: null });
		assert.deepEqual(calls.at(-1), [null, null]);
		assert.equal(u.tooltip.values[1]._, '--');
		assert.deepEqual(u.legend.values, [null, null]);
	});

	it('calls multi-value formatters with null indices and distinguishes null records from null cells', async () => {
		let result;
		const calls = [];
		const { u } = await plot({ series: multiSeries((self, si, idx) => {
			calls.push([si, idx]);
			return result === undefined ? { A: 0, B: '', C: false, D: null } : result;
		}) });
		u.setLegend({ idx: 1 });
		assert.deepEqual(cells(tooltip(u)), [['0', '', '', ''], ['0', '', '', '']]);
		result = null;
		u.setLegend({ idx: null });
		assert.deepEqual(calls.slice(-2), [[1, null], [2, null]]);
		assert.deepEqual(cells(tooltip(u)), [['--', '--', '--', '--'], ['--', '--', '--', '--']]);
		result = { A: 'outside', B: 0 };
		u.setLegend({ idx: null });
		assert.deepEqual(cells(tooltip(u)), [['outside', '0', '', ''], ['outside', '0', '', '']]);
		assert.equal(tooltip(u).style.display, 'none');
	});

	for (const [name, options] of [['no .u-over', { dom: { over: false } }], ['cursor.show=false', { cursor: { show: false } }]]) {
		it(`disables tooltip with ${name} without forcing stats mode`, async () => {
			let mounts = 0;
			const { u } = await plot({ ...options, tooltip: { mount: () => mounts++ } });
			assert.equal(u.tooltip.show, false);
			assert.equal(u.legend.live, true);
			assert.equal(tooltip(u), null);
			assert.equal(mounts, 0);
			assert.equal(observers.length, 0);
			u.setLegend({ idx: 2 });
			assert.equal(u.legend.idx, 2);
			assert.deepEqual(u.legend.idxs, [2, 2, 2]);
			assert.deepEqual(cells(stats(u)).slice(1), [['v:30'], ['v:60']]);
			assert.deepEqual(u.tooltip.order, []);
		});
	}

	it('commits batched data, scale, and series changes and keeps setLegend on the live owner', async () => {
		const calls = [];
		const { u } = await plot({ legend: {useValues: true}, series: multiSeries((self, si, idx) => {
			if (idx === null) calls.push(si);
			return values(self, si, idx);
		}) });
		hover(u);
		calls.length = 0;
		const seen = [];
		u.hooks.setLegend = [self => seen.push([self.tooltip.idx, self.legend.idx, cells(tooltip(self))])];
		u.batch(() => {
			u.setData([[0, 1, 2], [1, 2, 3], [4, 5, 6]], false);
			u.setScale('x', { min: 0.5, max: 1.5 });
			u.setSeries(2, { show: false });
		});
		assert.deepEqual(calls, [1, 2]);
		assert.deepEqual(cells(stats(u)), [['6'], ['15']]);
		assert.deepEqual(cells(tooltip(u)), [['2', '4'], ['5', '10']]);
		assert.equal(rows(tooltip(u))[1].classList.contains('u-off'), true);
		u.batch(() => u.setLegend({ idx: 2 }));
		assert.deepEqual(seen.at(-1), [2, null, [['3', '6'], ['6', '12']]]);
		assert.deepEqual(cells(stats(u)), [['6'], ['15']]);
		await commit();
		assert.deepEqual(calls, [1, 2], 'no redundant stats pass after the batch');
	});

	it('positions once per move before hooks and sync, and synchronously for standalone setLegend', async () => {
		const cursor = { sync: { key: 'tooltip-position', scales: ['x', 'y'] } };
		const { u } = await plot({ legend: { show: false }, cursor });
		const { u: peer } = await plot({ legend: { show: false }, cursor });
		const node = tooltip(u);
		const events = [];
		let reads = 0;
		replace(document.documentElement, 'clientWidth', { get() { reads++; return viewport.width; } });
		u.hooks.setLegend = [() => events.push(['legend', node.style.display, node.style.transform])];
		peer.hooks.setCursor = [() => {
			const { left, top } = peer.cursor;
			assert.equal(tooltip(peer).style.transform, `translate(${20 + left + peer.tooltip.gap}px, ${30 + top + peer.tooltip.gap}px)`);
			events.push(['peer', node.style.transform]);
		}];
		u.hooks.setCursor = [() => events.push(['cursor', node.style.transform])];
		for (const [left, top, changed] of [[40, 50, true], [200, 150, true], [201, 152, false]]) {
			reads = events.length = 0;
			u.setCursor({ left, top }, true, true);
			const transform = `translate(${20 + left + u.tooltip.gap}px, ${30 + top + u.tooltip.gap}px)`;
			assert.deepEqual(events, [...(changed ? [['legend', '', transform]] : []), ['peer', transform], ['cursor', transform]]);
			assert.ok(reads <= 2, 'at most one placement per chart');
		}
		events.length = 0;
		u.batch(() => {
			u.setLegend({ idx: null });
			assert.equal(node.style.display, 'none');
			u.setLegend({ idx: 1 });
			assert.equal(node.style.display, '');
		});
		assert.deepEqual(events.map(([event, display]) => [event, display]), [['legend', 'none'], ['legend', '']]);
	});

	it('honors rect invalidations from a standalone batch', async () => {
		const { u, rect } = await plot({ legend: { show: false }, tooltip: { gap: 5 } });
		const node = tooltip(u);
		u.setCursor({ left: 40, top: 50 });
		assert.equal(node.style.transform, 'translate(65px, 85px)');
		u.batch(() => {
			rect.left += 10;
			rect.top += 10;
			u.syncRect(true);
		});
		assert.equal(node.style.transform, 'translate(75px, 95px)');
	});

	it('uses independent tooltip sizes and cursor state for two charts', async () => {
		const { u: a } = await plot({ tooltip: { gap: 5 } });
		const { u: b } = await plot({ tooltip: { gap: 5 } });
		const nodeA = tooltip(a), nodeB = tooltip(b);
		assert.equal(observers.length, 2);
		assert.deepEqual(observers.map(observer => observer.targets), [
			[[nodeA, { box: 'border-box' }]],
			[[nodeB, { box: 'border-box' }]],
		]);
		observers[0].deliver(101, 81);
		observers[1].deliver(50, 40);

		a.setCursor({ left: 375, top: 285 });
		assert.equal(nodeA.style.display, '');
		assert.equal(nodeB.style.display, 'none');
		b.setCursor({ left: 380, top: 240 });
		assert.equal(nodeA.style.transform, 'translate(289px, 229px)');
		assert.equal(nodeB.style.transform, 'translate(405px, 275px)');
		observers[0].deliver(100, 80);
		assert.equal(nodeA.style.transform, 'translate(400px, 320px)');
		assert.equal(nodeB.style.transform, 'translate(405px, 275px)');
		a.setCursor({ left: -10, top: -10 });
		assert.equal(nodeA.style.display, 'none');
		assert.equal(nodeB.style.display, '');
	});

	it('positions all four flip combinations at exact 5px-fit thresholds and returns to default', async () => {
		const { u } = await plot({ tooltip: { gap: 5 } });
		const node = tooltip(u);
		assert.equal(observers.length, 1);
		assert.deepEqual(observers[0].targets, [[node, { box: 'border-box' }]]);
		observers[0].deliver(100, 80);
		for (const [left, top, transform] of [
			[40, 50, 'translate(65px, 85px)'],
			[400, 50, 'translate(315px, 85px)'],
			[40, 300, 'translate(65px, 245px)'],
			[400, 300, 'translate(315px, 245px)'],
			[40, 50, 'translate(65px, 85px)'],
			// Viewport coordinates (395, 315) fit exactly with one 5px gap.
			[375, 285, 'translate(400px, 320px)'],
			[376, 285, 'translate(291px, 320px)'],
			[376, 286, 'translate(291px, 231px)'],
			[375, 286, 'translate(400px, 231px)'],
			[374, 284, 'translate(399px, 319px)'],
			[375, 285, 'translate(400px, 320px)'],
		]) {
			u.setCursor({ left, top });
			assert.equal(node.style.display, '');
			assert.equal(node.style.transform, transform);
		}
	});

	it('repositions on size growth and shrink with a stationary cursor and retains size across hidden zero reports', async () => {
		const { u } = await plot({ tooltip: { gap: 5 } });
		const node = tooltip(u), observer = observers[0];
		u.setCursor({ left: 375, top: 285 });
		for (const [width, height, transform] of [
			[100, 80, 'translate(400px, 320px)'],
			[101, 80, 'translate(289px, 320px)'],
			[101, 81, 'translate(289px, 229px)'],
			[100, 81, 'translate(400px, 229px)'],
			[100, 80, 'translate(400px, 320px)'],
			[101, 81, 'translate(289px, 229px)'],
		]) {
			observer.deliver(width, height);
			assert.equal(node.style.transform, transform);
		}
		for (const [width, height] of [[0, 0], [0, 80], [100, 0]]) {
			u.setCursor({ left: -10, top: -10 });
			assert.equal(node.style.display, 'none');
			observer.deliver(width, height);
			assert.equal(node.style.display, 'none');
			u.setCursor({ left: 375, top: 285 });
			assert.equal(node.style.display, '');
			assert.equal(node.style.transform, 'translate(289px, 229px)');
		}
		observer.deliver(100, 80);
		assert.equal(node.style.transform, 'translate(400px, 320px)');
	});

	it('measures only charts with an active tooltip on scroll and resize', async t => {
		const { u: idle, rect } = await plot();
		const { u: active } = await plot({ tooltips: [{ show: true, series: (u, si) => si === 1 }, { show: true }] });
		const idleReads = t.mock.method(idle.over, 'getBoundingClientRect').mock;
		const activeReads = t.mock.method(active.over, 'getBoundingClientRect').mock;
		const move = { left: 100, top: 100 };
		idle.setCursor(move);
		idle.setLegend({ idxs: [1, null, null] }); // An X index alone is not a hit.
		active.setCursor(move);
		active.setLegend({ idxs: [1, null, 1] });
		idleReads.resetCalls();
		activeReads.resetCalls();

		rect.left = 50;
		idle.over.dispatchEvent(new Event('scroll'));
		window.dispatchEvent(new Event('resize'));
		assert.equal(idleReads.callCount(), 0);
		assert.equal(activeReads.callCount(), 2);
		assert.equal(idle.rect.left, 50);
		assert.equal(idleReads.callCount(), 1, 'the next rect access uses the new position');

		active.setCursor({ left: -10, top: -10 });
		active.setLegend({ idx: 1 }); // A programmatic selection has no anchor with a hidden cursor.
		rect.left = 70;
		window.dispatchEvent(new Event('scroll'));
		observers[0].deliver(100, 80); // A pending size report must not force an idle read.
		assert.equal(idleReads.callCount(), 1);
		assert.equal(activeReads.callCount(), 2);
		idle.setCursor(move);
		assert.equal(idleReads.callCount(), 2);
		assert.equal(tooltip(idle).style.transform, 'translate(182px, 142px)');
	});

	it('repositions on captured scroll and resize with refreshed overlay geometry and viewport', async () => {
		const { u, rect } = await plot();
		const node = tooltip(u);
		observers[0].deliver(100, 80);
		u.setCursor({ left: 100, top: 100 });
		assert.equal(node.style.transform, 'translate(132px, 142px)');
		rect.left = 300;
		rect.top = 200;
		// Non-bubbling descendant scroll still reaches the window capture listener.
		u.over.dispatchEvent(new Event('scroll'));
		assert.equal(node.style.display, '');
		assert.equal(node.style.transform, 'translate(288px, 312px)');
		viewport.width = 800;
		viewport.height = 350;
		window.dispatchEvent(new Event('resize'));
		assert.equal(node.style.transform, 'translate(412px, 208px)');
		rect.left = -101;
		window.dispatchEvent(new Event('scroll'));
		assert.equal(node.style.display, 'none');
		rect.left = 20;
		rect.top = 30;
		viewport.height = 400;
		window.dispatchEvent(new Event('resize'));
		assert.equal(node.style.display, '');
		assert.equal(node.style.transform, 'translate(132px, 142px)');
	});

	it('hides for empty selection, absent indices, out-of-plot or out-of-viewport anchors, and recovers', async t => {
		let include = true;
		const { u, rect } = await plot({ tooltip: { filter: () => include } });
		const node = tooltip(u);
		u.setCursor({ left: 100, top: 100 });
		assert.equal(node.style.display, '');

		let reads = 0;
		replace(document.documentElement, 'clientWidth', { get() { reads++; return viewport.width; } });
		replace(document.documentElement, 'clientHeight', { get() { reads++; return viewport.height; } });
		include = false;
		u.setLegend({ idx: 1 });
		assert.equal(node.style.display, 'none');
		const bounds = t.mock.method(u.over, 'getBoundingClientRect').mock;
		window.dispatchEvent(new Event('resize'));
		assert.equal(bounds.callCount(), 0, 'a hit with no selected rows needs no overlay position');
		include = true;
		u.setLegend({ idx: null });
		assert.equal(node.style.display, 'none');
		assert.equal(reads, 0, 'empty selections need no viewport reads');
		u.setLegend({ idx: 1 });
		assert.equal(node.style.display, '');
		assert.equal(reads, 2, 'visible placement reads both viewport dimensions');

		reads = 0;
		for (const [left, top] of [[-1, 100], [401, 100], [100, -1], [100, 301]]) {
			u.setCursor({ left, top });
			assert.equal(node.style.display, 'none');
		}
		assert.equal(reads, 0, 'off-plot anchors need no viewport reads');
		u.setCursor({ left: 100, top: 100 });
		for (const [left, top] of [[-101, 0], [401, 0], [0, -101], [0, 301]]) {
			rect.left = left;
			rect.top = top;
			u.syncRect();
			assert.equal(node.style.display, 'none');
		}
		rect.left = 20;
		rect.top = 30;
		u.syncRect();
		assert.equal(node.style.display, '');
	});

	it('shares window listeners and removes the observer and externally mounted tooltip on destroy', async t => {
		const added = t.mock.method(window, 'addEventListener').mock;
		const host = document.createElement('div');
		document.body.appendChild(host);
		const { u } = await plot({ tooltip: { mount: (self, node) => host.appendChild(node) } });
		const node = host.querySelector('.u-tooltip');
		assert.ok(!added.calls.some(({ arguments: [type] }) => type == 'scroll' || type == 'resize'));
		u.setCursor({ left: 100, top: 100 });
		const transform = node.style.transform;
		u.destroy();
		plots.splice(plots.indexOf(u), 1);
		assert.equal(node.isConnected, false);
		assert.equal(host.children.length, 0);
		assert.equal(observers[0].disconnected, true);

		u.syncRect = () => assert.fail('destroyed tooltip must not refresh rect');
		window.dispatchEvent(new Event('scroll'));
		window.dispatchEvent(new Event('resize'));
		observers[0].deliver(999, 999);
		assert.equal(node.style.transform, transform);
	});
});
