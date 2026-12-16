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
		const self = { series };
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
		f.renderer.render(current, f.series[2]);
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
		f.renderer.render(current.map((_, i) => ({ Value: `next:${i}` })), f.series[4]);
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
		const render = order => {
			f.legend.order = order;
			f.renderer.render(data, f.series[2]);
			const indices = [0, ...order];
			assert.deepEqual(f.rows().map(cells), indices.map(index => [data[index].Value]));
			assert.deepEqual(f.rows().map(row => row.classList.contains('u-focus')), indices.map(index => index == 2));
		};
		render([3, 4]);
		const [time, gamma, delta] = f.rows();
		assert.deepEqual(f.reads, ['Time', 'Gamma', 'Delta']);
		assertMarkers(f, [3, 4]);
		f.labels[3] = 'Replacement';
		f.legend.markers.fill = () => { assert.fail('cached rows must not refresh marker metadata'); };
		render([4]);
		assertNodes(f.rows(), [time, delta]);
		assert.equal(gamma.parentNode, null);
		// Newly selected rows capture current callbacks; cached rows keep their first styles.
		f.legend.markers.fill = (chart, index) => {
			assert.equal(chart, f.self);
			f.markers.push(['fill', index]);
			return 'orange';
		};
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
		let clicks = 0;
		input.addEventListener('click', () => clicks++);
		f.renderer.render(f.data(), null);
		const oldRow = f.rows()[1];
		input.value = 'edited';
		input.setSelectionRange(1, 4);
		f.labels[2] = 'ignored replacement';
		f.legend.order = [];
		f.renderer.render(f.data(), null);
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
		f.series[2].class = 'changed';
		f.renderer.render(f.data(), f.series[1]);
		const row = f.rows()[1];
		assert.equal(row === oldRow, false);
		assert.equal(row.querySelector('.u-label').firstChild === label, true);
		assert.equal(label.firstChild === input, true);
		assert.equal(input.value, 'edited');
		assert.deepEqual([input.selectionStart, input.selectionEnd], [1, 4]);
		assert.equal(text.textContent, 'edited while absent');
		assert.equal(row.className, 'u-series changed u-off');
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

	it('keeps the row keyed by series when its core index changes and reuses its metadata on remount', () => {
		const f = fixture({ multi: true, order: [2] });
		const beta = f.series[2];
		f.renderer.render(f.data(), beta);
		const original = f.rows()[0];
		f.series.splice(1, 1);
		f.legend.order = [1];
		f.renderer.render(f.data(), beta);
		assertNodes(f.rows(), [original]);
		assert.deepEqual(cells(original), ['Beta:1']);
		assert.equal(original.style.opacity, '');
		assert.equal(original.classList.contains('u-focus'), true);
		const click = mouse(original.firstChild, 'click');
		assert.deepEqual(f.events, [['click', beta, 1, click]]);
		f.series.splice(1, 1);
		f.legend.order = [];
		f.renderer.render(f.data(), null);
		assert.equal(f.rows().length, 0);
		f.series.push(beta);
		f.legend.order = [3];
		f.renderer.render(f.data(), f.series[1]);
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
		{ name: 'nonlive scalar stats', live: false, columns: { Own: null }, expected: [4, 3, 2, 1], keys: ['Own'] },
		{ name: 'nonlive multi stats', live: false, multi: true, columns: { Own: null }, expected: [4, 3, 2, 1], keys: ['Own'] },
		{ name: 'multi zero-column', multi: true, columns: {}, expected: [4, 3, 2, 1], keys: [] },
		{ name: 'multi inherited keys', multi: true, columns: Object.assign(Object.create({ Inherited: null }), { Own: null }), expected: [4, 3, 2, 1], keys: ['Own', 'Inherited'] },
		{ name: 'mode 2', mode: 2, columns: { Own: null }, expected: [4, 3, 2, 1], keys: ['Own'] },
		{ name: 'live zero-column', columns: {}, expected: [0, 4, 3, 2, 1], keys: [] },
	]) {
		it(`keeps ${config.name} structure in the template while the adapter selects eligible rows`, () => {
			const f = fixture({ ...config, order: [4, 3, 2, 1] });
			const data = f.series.map((_, index) => Object.assign(Object.create({ Inherited: `inherited:${index}` }), { Own: `own:${index}` }));
			f.renderer.render(data, null);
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
		it(`snapshots marker show=${show} and enumerable columns before lazy template creation`, () => {
			const inherited = { Inherited: null };
			const columns = Object.assign(Object.create(inherited), { Own: null });
			const f = fixture({ multi: true, columns, markersShow: show, order: [2] });
			assert.equal(f.parent.childNodes.length, 0);
			assert.deepEqual([f.reads.length, f.markers.length, f.bindings.length, f.mounts.length], [0, 0, 0, 0]);
			f.legend.markers.show = !show;
			delete columns.Own;
			delete inherited.Inherited;
			columns.Late = null;
			const data = f.series.map((_, i) => ({ Own: `own:${i}`, Inherited: `inherited:${i}`, Late: 'not a column' }));
			for (const index of [2, 3, 2]) {
				f.legend.order = [index];
				f.renderer.render(data, null);
				assert.deepEqual([...f.parent.querySelectorAll('thead th')].map(cell => cell.textContent), ['', 'Own', 'Inherited']);
				assert.deepEqual(cells(f.rows()[0]), [`own:${index}`, `inherited:${index}`]);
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
		for (const focused of [null, f.series[2], f.series[1], f.series[0], { ...f.series[1] }, null]) {
			f.renderer.render(f.data(), focused);
			f.rows().forEach((row, index) => {
				assert.equal(row.classList.contains('u-focus'), index > 0 && f.series[index] === focused);
				assert.equal(row.classList.contains('u-off'), index == 2);
				assert.equal(row.style.opacity, '');
			});
		}
	});

	it('does no template work when destroyed before its first render', () => {
		const f = fixture();
		f.renderer.destroy();
		const lateColumns = new Proxy({}, { ownKeys: () => assert.fail('read columns after destroy') });
		f.renderer.setColumns(lateColumns, true);
		f.renderer.render(f.data(), null);
		assert.equal(f.parent.childNodes.length, 0);
		assert.deepEqual([f.reads.length, f.markers.length, f.bindings.length, f.mounts.length], [0, 0, 0, 0]);
	});

	it('replaces mutually exclusive layout classes when automatic mode changes with columns', () => {
		const f = fixture({ multi: true });
		const template = createLegendTemplate(f.self, f.opts, ['Value'], true);
		try {
			for (const multi of [true, false, true, false]) {
				template.setColumns(multi ? ['Value'] : ['_'], multi);
				template.update([], null);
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
		const f = fixture({ multi: true, columns: { Ignored: null }, markersShow: false });
		const template = createLegendTemplate(f.self, f.opts, ['Second', 'First'], true);
		const list = createKeyedList(template.body, index => f.series[index], template.createRow);
		try {
			const order = [3, 1];
			template.update(f.series.map((_, i) => ({ First: `first:${i}`, Second: `second:${i}` })), f.series[1]);
			list.update(order);
			const roots = [...template.body.children];
			const head = template.node.firstChild;
			assert.deepEqual([...head.querySelectorAll('th')].map(cell => cell.textContent), ['', 'Second', 'First']);
			assert.deepEqual(roots.map(cells), [['second:3', 'first:3'], ['second:1', 'first:1']]);
			assert.deepEqual(roots.map(row => row.style.opacity), ['', '']);
			assert.deepEqual(roots.map(row => row.classList.contains('u-focus')), [false, true]);
			assert.ok(roots.every(row => row.querySelector('.u-marker') != null));
			list.update(order.toReversed());
			assertNodes(template.body.children, roots.toReversed());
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
