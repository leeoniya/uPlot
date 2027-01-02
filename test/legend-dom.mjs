import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import { createLegend } from '../src/legend-dom.js';
import { createLegendTemplate } from '../src/legend-dom-template.js';
import { createKeyedList } from '../src/keyed-list.js';

function assertNodes(actual, expected) {
	assert.equal(actual.length, expected.length);
	expected.forEach((node, i) => assert.equal(actual[i] === node, true, `node ${i} retains identity`));
}

const cells = row => [...row.querySelectorAll('td')].map(cell => cell.textContent);
const mouse = (target, type) => {
	const event = new MouseEvent(type, { bubbles: type == 'click' });
	target.dispatchEvent(event);
	return event;
};

// Exercise the adapter directly: no chart, scheduler, or canvas is needed.
describe('DOM legend renderer', () => {
	let fixtures;
	beforeEach(() => { fixtures = []; });
	afterEach(() => {
		for (const f of fixtures) {
			f.renderer.destroy();
			f.parent.remove();
		}
	});

	function fixture({ order = [1, 2, 3, 4], multi = false, live = true, mode = 1, columns = { Value: null }, markersShow = true } = {}) {
		const parent = document.createElement('div');
		document.body.appendChild(parent);
		const labels = ['Time', 'Alpha', 'Beta', 'Gamma', 'Delta'];
		const reads = [];
		const series = labels.map((name, i) => ({
			name, show: true, width: 1,
			get label() { reads.push(name); return labels[i]; },
		}));
		const self = { series, focus: { idx: null } };
		const markers = [];
		const bindings = [];
		const events = [];
		const mounts = [];
		const legend = {
			live, order,
			markers: {
				show: markersShow,
				...Object.fromEntries(['width', 'dash', 'stroke', 'fill'].map(kind => [kind, (chart, index) => {
					assert.equal(chart, self);
					markers.push([kind, index]);
					return kind == 'width' ? index : kind == 'dash' ? 'solid' : ['black', 'red', 'green', 'blue', 'purple'][index];
				}])),
			},
			mount(chart, node) {
				assert.equal(chart, self);
				assert.equal(node.parentNode === parent, true);
				mounts.push(node);
			},
		};
		const opts = {
			series, legend, columns, multi, mode, cursorFocus: true,
			bind: Object.fromEntries(['click', 'mouseenter', 'mouseleave'].map(type => [type, (chart, target, handle, onlyTarget) => {
				assert.equal(chart, self);
				bindings.push({ type, target, onlyTarget });
				return handle;
			}])),
			emit(type, s, event) { events.push([type, s, series.indexOf(s), event]); },
		};
		const renderer = createLegend(self, parent, opts);
		const rows = () => [...parent.querySelectorAll('tbody tr')];
		const data = () => series.map((s, index) => ({ Value: `${s.name}:${index}` }));
		const f = { parent, self, series, labels, reads, markers, bindings, events, mounts, legend, opts, renderer, rows, data };
		fixtures.push(f);
		return f;
	}

	function assertMarkers(f, indices) {
		assert.deepEqual(f.markers, indices.flatMap(index => ['width', 'dash', 'stroke', 'fill'].map(kind => [kind, index])));
	}

	it('prepends X to reordered Y rows and uses core indices for values, focus, bindings, and markers', () => {
		const f = fixture({ order: Object.freeze([4, 2, 3, 1]) });
		const original = [...f.series];
		Object.freeze(f.series);
		const current = f.data();
		f.self.focus.idx = 2;
		f.renderer.render(current);
		const order = [0, 4, 2, 3, 1];
		const rows = f.rows();
		const roots = new Map(order.map((index, i) => [original[index], rows[i]]));
		assert.deepEqual(rows.map(cells), order.map(index => [current[index].Value]));
		assert.deepEqual(f.reads, order.map(index => original[index].name));
		assertMarkers(f, order.filter(index => index > 0));
		for (const index of order) {
			const row = roots.get(original[index]);
			assert.equal(row.style.opacity, '');
			assert.equal(row.classList.contains('u-focus'), index == 2);
			const header = row.firstChild;
			assert.deepEqual(f.bindings.filter(binding => binding.target === header).map(binding => [binding.type, binding.onlyTarget]),
				index == 0 ? [] : [['click', false], ['mouseenter', false]]);
			const click = mouse(header, 'click');
			const focus = mouse(header, 'mouseenter');
			if (index > 0) {
				assert.deepEqual(f.events.slice(-2), [['click', original[index], index, click], ['focus', original[index], index, focus]]);
				assert.equal(row.querySelector('.u-marker').style.borderWidth, `${index}px`);
			}
		}
		assert.equal(f.events.length, 8);
		f.legend.order = [4, 3, 2, 1];
		f.self.focus.idx = 4;
		f.renderer.render(current.map((_, i) => ({ Value: `next:${i}` })));
		const next = [0, 4, 3, 2, 1];
		assertNodes(f.rows(), next.map(index => roots.get(original[index])));
		assert.deepEqual(f.rows().map(cells), next.map(index => [`next:${index}`]));
		assert.ok(f.rows().every(row => row.style.opacity == ''));
		assert.deepEqual(f.rows().map(row => row.classList.contains('u-focus')), [false, true, false, false, false]);
		assertNodes(f.series, original);
		assert.equal(f.bindings.length, 9);
		assert.equal(f.mounts.length, 1);
		assertMarkers(f, [4, 2, 3, 1]);
		assert.equal(f.reads.length, 5);
	});

	it('prepares metadata only for selected rows and reuses it when they return', () => {
		const f = fixture();
		const data = f.data();
		f.self.focus.idx = 2;
		const render = order => {
			f.legend.order = order;
			f.renderer.render(data);
			const indices = [0, ...order];
			assert.deepEqual(f.rows().map(cells), indices.map(index => [data[index].Value]));
			assert.deepEqual(f.rows().map(row => row.classList.contains('u-focus')), indices.map(index => index == 2));
		};
		render([3, 4]);
		const [time, gamma, delta] = f.rows();
		assert.deepEqual(f.reads, ['Time', 'Gamma', 'Delta']);
		assertMarkers(f, [3, 4]);
		render([4]);
		assertNodes(f.rows(), [time, delta]);
		assert.equal(gamma.parentNode, null);
		render([1]);
		render([2]);
		render([]);
		assertNodes(f.rows(), [time]);
		render([3, 4]);
		const returned = f.rows().slice(1);
		assert.equal(returned[0] === gamma, false);
		assert.equal(returned[1] === delta, false);
		assert.deepEqual(returned.map(row => row.querySelector('.u-label').textContent), ['Gamma', 'Delta']);
		assert.deepEqual(returned.map(row => row.querySelector('.u-marker').style.background), ['blue', 'purple']);
		assert.deepEqual(f.reads, ['Time', 'Gamma', 'Delta', 'Alpha', 'Beta']);
		assertMarkers(f, [3, 4, 1, 2]);
		assert.equal(f.mounts.length, 1);
	});

	it('preserves an HTMLElement label and its external state on row remount, but replaces row bindings', () => {
		const f = fixture({ order: [2] });
		const label = document.createElement('span');
		const input = document.createElement('input');
		const text = document.createElement('span');
		label.append(input, text);
		f.labels[2] = label;
		f.series[2].class = 'region';
		let clicks = 0;
		input.addEventListener('click', () => clicks++);
		f.renderer.render(f.data());
		const oldRow = f.rows()[1];
		input.value = 'edited';
		input.setSelectionRange(1, 4);
		f.legend.order = [];
		f.renderer.render(f.data());
		assert.equal(label.isConnected, false);
		assert.equal(label.parentNode, null, 'cached label must not retain discarded row DOM');
		assert.equal(oldRow.querySelector('.u-label').childNodes.length, 0);
		assert.equal(oldRow.parentNode, null);
		mouse(oldRow.firstChild, 'click');
		mouse(oldRow.firstChild, 'mouseenter');
		assert.equal(f.events.length, 0);
		text.textContent = 'edited while absent';
		f.legend.order = [2];
		f.series[2].show = false;
		f.self.focus.idx = 1;
		f.renderer.render(f.data());
		const row = f.rows()[1];
		assert.equal(row === oldRow, false);
		assert.equal(row.querySelector('.u-label').firstChild === label, true);
		assert.equal(label.firstChild === input, true);
		assert.equal(input.value, 'edited');
		assert.deepEqual([input.selectionStart, input.selectionEnd], [1, 4]);
		assert.equal(text.textContent, 'edited while absent');
		assert.equal(row.className, 'u-series region u-off');
		assert.equal(row.style.opacity, '');
		assert.equal(row.classList.contains('u-focus'), false);
		assert.deepEqual(cells(row), ['Beta:2']);
		const click = mouse(input, 'click');
		assert.equal(clicks, 1);
		assert.deepEqual(f.events, [['click', f.series[2], 2, click]]);
		assert.equal(f.bindings.length, 5);
		assert.deepEqual(f.reads, ['Time', 'Beta']);
		assertMarkers(f, [2]);
	});

	it('leaves a supplied label in its new parent when the row is removed', () => {
		const f = fixture({ order: [2] });
		const label = f.labels[2] = document.createElement('span');
		f.renderer.render(f.data());
		f.parent.appendChild(label);
		f.legend.order = [];
		f.renderer.render(f.data());
		assert.equal(label.parentNode, f.parent);
	});

	it('keeps the text node of an initially blank cell until its row is replaced', () => {
		const f = fixture({ order: [1] });
		const data = f.data();
		data[1].Value = '';
		f.renderer.render(data);
		const cell = f.rows()[1].querySelector('td');
		const text = cell.firstChild;
		assert.equal(text.nodeType, Node.TEXT_NODE);
		assert.equal(text.data, '');

		text.data = 'plugin';
		f.renderer.render(data);
		assert.equal(text.data, 'plugin', 'unchanged formatted values skip the DOM write');
		for (const value of ['first', '', 'next']) {
			data[1].Value = value;
			f.renderer.render(data);
			assert.equal(cell.firstChild, text);
			assert.equal(cell.textContent, value);
		}

		f.legend.order = [];
		f.renderer.render(data);
		f.legend.order = [1];
		data[1].Value = 'remounted';
		f.renderer.render(data);
		assert.equal(f.rows()[1].querySelector('td').textContent, 'remounted');
		assert.equal(text.data, 'next');
	});

	it('keeps the row keyed by series when its core index changes and reuses its metadata on remount', () => {
		const f = fixture({ multi: true, order: [2] });
		const beta = f.series[2];
		f.self.focus.idx = 2;
		f.renderer.render(f.data());
		const original = f.rows()[0];
		f.series.splice(1, 1);
		f.legend.order = [1];
		f.self.focus.idx = 1;
		f.renderer.render(f.data());
		assertNodes(f.rows(), [original]);
		assert.deepEqual(cells(original), ['Beta:1']);
		assert.equal(original.style.opacity, '');
		assert.equal(original.classList.contains('u-focus'), true);
		const click = mouse(original.firstChild, 'click');
		assert.deepEqual(f.events, [['click', beta, 1, click]]);
		f.series.splice(1, 1);
		f.legend.order = [];
		f.self.focus.idx = null;
		f.renderer.render(f.data());
		assert.equal(f.rows().length, 0);
		f.series.push(beta);
		f.legend.order = [3];
		f.self.focus.idx = 1;
		f.renderer.render(f.data());
		assert.equal(f.rows()[0] === original, false);
		assert.deepEqual(cells(f.rows()[0]), ['Beta:3']);
		assert.equal(f.rows()[0].style.opacity, '');
		assert.equal(f.rows()[0].classList.contains('u-focus'), false);
		assert.equal(f.rows()[0].querySelector('.u-marker').style.borderWidth, '2px');
		assert.deepEqual(f.reads, ['Beta']);
		assertMarkers(f, [2]);
	});

	for (const config of [
		{ name: 'nonlive zero-column', live: false, columns: {}, expected: [4, 3, 2, 1], keys: [] },
		{ name: 'nonlive scalar stats', live: false, columns: { Value: null }, expected: [4, 3, 2, 1], keys: ['Value'] },
		{ name: 'nonlive multi stats', live: false, multi: true, columns: { Value: null }, expected: [4, 3, 2, 1], keys: ['Value'] },
		{ name: 'multi zero-column', multi: true, columns: {}, expected: [4, 3, 2, 1], keys: [] },
		{ name: 'multi two-column', multi: true, columns: { Value: null, Double: null }, expected: [4, 3, 2, 1], keys: ['Value', 'Double'] },
		{ name: 'mode 2', mode: 2, columns: { Value: null }, expected: [4, 3, 2, 1], keys: ['Value'] },
		{ name: 'live zero-column', columns: {}, expected: [0, 4, 3, 2, 1], keys: [] },
	]) {
		it(`keeps ${config.name} structure in the template while the adapter selects eligible rows`, () => {
			const f = fixture({ ...config, order: [4, 3, 2, 1] });
			const data = f.series.map((_, index) => ({ Double: `d:${2 * index}`, Value: `v:${index}` }));
			f.renderer.render(data);
			const table = f.parent.firstChild;
			assert.equal(table.className, config.multi ? 'u-detail u-legend u-btm u-table' :
				'u-detail u-legend u-btm u-inline' + (config.live === false && config.keys.length == 0 ? '' : ' u-live'));
			assert.equal(table.querySelectorAll('thead').length, config.multi ? 1 : 0);
			if (config.multi)
				assert.deepEqual([...table.querySelectorAll('thead th')].map(cell => cell.textContent), ['', ...config.keys]);
			assert.deepEqual(f.rows().map(row => row.querySelector('.u-label').textContent), config.expected.map(index => f.labels[index]));
			assert.deepEqual(f.rows().map(cells), config.expected.map(index => config.keys.map(key => data[index][key])));
			assert.ok(f.rows().every(row => row.children.length == config.keys.length + 1));
			assertMarkers(f, [4, 3, 2, 1]);
		});
	}

	for (const show of [false, true]) {
		it(`snapshots column names before lazy template creation with markers.show=${show}`, () => {
			const columns = { Value: null, Double: null };
			const f = fixture({ multi: true, columns, markersShow: show, order: [2] });
			assert.equal(f.parent.childNodes.length, 0);
			assert.deepEqual([f.reads.length, f.markers.length, f.bindings.length, f.mounts.length], [0, 0, 0, 0]);
			delete columns.Value;
			delete columns.Double;
			columns.Late = null;
			const data = f.series.map((_, i) => ({ Value: `v:${i}`, Double: `d:${2 * i}`, Late: 'not a column' }));
			for (const index of [2, 3, 2]) {
				f.legend.order = [index];
				f.renderer.render(data);
				assert.deepEqual([...f.parent.querySelectorAll('thead th')].map(cell => cell.textContent), ['', 'Value', 'Double']);
				assert.deepEqual(cells(f.rows()[0]), [`v:${index}`, `d:${2 * index}`]);
				assert.equal(f.rows()[0].querySelectorAll('.u-marker').length, Number(show));
				if (!show)
					assert.equal(f.rows()[0].querySelector('.u-label').style.color, index == 2 ? 'green' : 'blue');
			}
			assert.deepEqual(f.reads, ['Beta', 'Gamma']);
			if (show)
				assertMarkers(f, [2, 3]);
			else
				assert.deepEqual(f.markers, [['stroke', 2], ['stroke', 3]]);
			assert.equal(f.mounts.length, 1);
		});
	}

	it('marks only the focused Y series, including hidden rows, and never the X row', () => {
		const f = fixture();
		f.series[2].show = false;
		for (const focusIdx of [null, 2, 1, 0, f.series.length, null]) {
			f.self.focus.idx = focusIdx;
			f.renderer.render(f.data());
			f.rows().forEach((row, index) => {
				assert.equal(row.classList.contains('u-focus'), index > 0 && index === focusIdx);
				assert.equal(row.classList.contains('u-off'), index == 2);
				assert.equal(row.style.opacity, '');
			});
		}
	});

	it('does no template work when destroyed before its first render', () => {
		const f = fixture();
		f.renderer.destroy();
		assert.equal(f.parent.childNodes.length, 0);
		assert.deepEqual([f.reads.length, f.markers.length, f.bindings.length, f.mounts.length], [0, 0, 0, 0]);
	});

	it('replaces mutually exclusive layout classes when automatic mode changes with columns', () => {
		const f = fixture({ multi: true });
		const template = createLegendTemplate(f.self, f.opts, ['Value'], true);
		try {
			for (const multi of [true, false, true, false]) {
				template.setColumns(multi ? ['Value'] : ['_'], multi);
				template.update([]);
				assert.equal(template.node.className, 'u-detail u-legend u-btm ' + (multi ? 'u-table' : 'u-inline u-live'));
				assert.equal(template.node.classList.contains('u-table'), multi);
				assert.equal(template.node.classList.contains('u-inline'), !multi);
			}
		}
		finally {
			template.destroy();
		}
	});

	it('renders core indices through a series-keyed list with explicit columns and marker mode', () => {
		const f = fixture({ multi: true, columns: { Ignored: null } });
		const template = createLegendTemplate(f.self, f.opts, ['Second', 'First'], true);
		const list = createKeyedList(template.body, index => f.series[index], template.createRow);
		try {
			const order = [3, 1];
			f.self.focus.idx = 1;
			template.update(f.series.map((_, i) => ({ First: `first:${i}`, Second: `second:${i}` })));
			list.update(order);
			const roots = [...template.body.children];
			const head = template.node.firstChild;
			assert.deepEqual([...head.querySelectorAll('th')].map(cell => cell.textContent), ['', 'Second', 'First']);
			assert.deepEqual(roots.map(cells), [['second:3', 'first:3'], ['second:1', 'first:1']]);
			assert.deepEqual(roots.map(row => row.style.opacity), ['', '']);
			assert.deepEqual(roots.map(row => row.classList.contains('u-focus')), [false, true]);
			assert.ok(roots.every(row => row.querySelector('.u-marker') != null));
			f.self.focus.idx = 3;
			list.update(order.toReversed());
			assertNodes(template.body.children, roots.toReversed());
			assert.deepEqual(roots.map(row => row.classList.contains('u-focus')), [true, false]);
			assert.equal(template.node.firstChild === head, true);
			assertMarkers(f, [3, 1]);
			assert.deepEqual(f.reads, ['Gamma', 'Alpha']);
			assert.equal(f.mounts.length, 0);
			list.destroy();
			assert.equal(template.body.children.length, 0);
			assert.equal(template.node.firstChild === head, true);
		}
		finally {
			list.destroy();
			template.destroy();
		}
	});
});
