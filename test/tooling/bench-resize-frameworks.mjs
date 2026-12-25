import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as recharts from '../../bench/recharts.mjs';
import * as muicharts from '../../bench/muicharts.mjs';
import * as nivo from '../../bench/nivo.mjs';
import * as nivoCanvas from '../../bench/nivo-canvas.mjs';
import * as financialcharts from '../../bench/financialcharts.mjs';
import * as visx from '../../bench/visx.mjs';
import * as victory from '../../bench/victory.mjs';
import * as victoryCanvas from '../../bench/victory-canvas.mjs';
import * as bokeh from '../../bench/bokeh.mjs';
import * as bokehCanvas from '../../bench/bokeh-canvas.mjs';
import * as g2 from '../../bench/g2.mjs';
import * as g2Webgl from '../../bench/g2-webgl.mjs';

const dimensions = {width: 1200, height: 400};
const data = Object.freeze([
	Object.freeze({time: 1000, cpu: 20, ram: 30, tcp: 100}),
	Object.freeze({time: 2000, cpu: 60, ram: 40, tcp: 200}),
]);
const deferred = () => {
	let resolve, reject;
	const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
	return {promise, resolve, reject};
};
async function pending(promise, wait) {
	let done = false;
	promise.then(() => { done = true; });
	for (let i = 0; i < 5; i++) await Promise.resolve();
	assert.equal(done, false);
	assert.equal(wait.textContent, 'waiting');
}

// A small synchronous reconciler exercises the real adapter and lifecycle code
// without downloading React or launching a browser. Records survive only when
// the component type, key, and position stay the same, as in React reconciliation.
function reactFixture() {
	const records = new Map(), observers = new Set();
	const paths = Array.from({length: 3}, () => ({d: '', getAttribute() { return this.d; }}));
	let tree, active, dirty = false, deferGeometry = false;
	let roots = 0, renders = 0, unmounts = 0, mounts = 0;
	const element = {style: {}, querySelectorAll: () => paths, remove() {}};
	const host = {style: {width: '1920px', height: '600px'}, ownerDocument: {createElement: () => element}, append() {}};
	function reconcile(vnode, location = 'root') {
		if (!vnode || typeof vnode !== 'object') return;
		const {type, props} = vnode;
		let record = records.get(location);
		if (!record || record.type !== type || record.key !== props.key) {
			record = {type, key: props.key, native: {}};
			records.set(location, record); mounts++;
		}
		record.props = props;
		if (typeof type === 'function') {
			if (type.prototype.render) {
				record.component ??= new type();
				record.component.props = props;
				reconcile(record.component.render(), location + '/child');
			}
			else {
				active = record;
				reconcile(type(props), location + '/child');
			}
			return;
		}
		if (type === 'ChartCanvas') {
			record.native.props = props;
			record.native.state = {plotData: props.data, chartConfigs: [{}, {}]};
			record.native.getCanvasContexts ??= () => ({axes: {}});
			props.ref(record.native);
		}
		[props.children].flat(Infinity).forEach((child, i) => {
			const key = child?.props?.key;
			reconcile(child, location + '/' + (key == null ? i : `key:${key}`));
		});
	}
	function geometry() {
		const surface = [...records.values()].find(r => r.type === 'LineChart' || r.type === 'svg' || r.type === 'ChartCanvas');
		paths.forEach((path, i) => { path.d = `M0,${i}L${surface.props.width},${surface.props.height - i}`; });
		for (const callback of observers) callback();
	}
	globalThis.benchmarkReact = {
		Component: class {}, Fragment: 'Fragment',
		createElement(type, props, ...children) { return {type, props: {...props, children: children.length === 1 ? children[0] : children}}; },
		cloneElement({type, props}, overrides) { return {type, props: {...props, ...overrides}}; },
		useState(initial) {
			const record = active;
			if (!('state' in record)) record.state = initial;
			return [record.state, next => { record.state = next; dirty = true; }];
		},
	};
	globalThis.benchmarkReactDOM = {flushSync(fn) {
		fn();
		if (dirty) { dirty = false; reconcile(tree); if (!deferGeometry) geometry(); }
	}};
	globalThis.benchmarkReactDOMClient = {createRoot() {
		roots++;
		return {render(next) { renders++; tree = next; dirty = true; }, unmount() { unmounts++; }};
	}};
	globalThis.MutationObserver = class {
		constructor(callback) { this.callback = callback; }
		observe() { observers.add(this.callback); }
		disconnect() { observers.delete(this.callback); }
	};
	function scale({domain = [0, 1], range = [0, 1]} = {}) {
		const fn = value => range[0] + (Number(value) - domain[0]) / (domain[1] - domain[0]) * (range[1] - range[0]);
		fn.domain = value => { domain = value; return fn; };
		fn.ticks = () => domain;
		return fn;
	}
	const components = names => Object.fromEntries(names.split(' ').map(name => [name, name]));
	globalThis.benchmarkRecharts = components('LineChart CartesianGrid XAxis YAxis Legend Tooltip Line');
	globalThis.benchmarkMuiCharts = components('LineChart');
	globalThis.benchmarkNivo = {Line: 'LineChart', LineCanvas: 'LineChart'};
	globalThis.benchmarkFinancialCharts = components('ChartCanvas Chart XAxis YAxis LineSeries');
	globalThis.benchmarkD3Scale = {scaleTime: scale, scaleLinear: () => ({domain: () => [0, 1]})};
	globalThis.benchmarkVisxScale = {scaleTime: scale, scaleLinear: scale};
	globalThis.benchmarkVisxShape = components('LinePath');
	globalThis.benchmarkVisxAxis = components('AxisBottom AxisLeft AxisRight');
	globalThis.benchmarkVisxGrid = components('GridRows');
	globalThis.benchmarkVictory = {
		...components('VictoryAxis VictoryLine VictoryLegend CanvasGroup'),
		Wrapper: {getDomain: () => [0, 1]},
	};
	return {
		host, element, records, paths, observers,
		defer() { deferGeometry = true; },
		commitGeometry: geometry,
		props(type) { return [...records.values()].filter(r => r.type === type).map(r => r.props); },
		counts: () => ({roots, renders, unmounts, mounts}),
	};
}

const globals = ['benchmarkReact', 'benchmarkReactDOM', 'benchmarkReactDOMClient', 'MutationObserver',
	'benchmarkRecharts', 'benchmarkMuiCharts', 'benchmarkNivo', 'benchmarkFinancialCharts', 'benchmarkD3Scale',
	'benchmarkVisxScale', 'benchmarkVisxShape', 'benchmarkVisxAxis', 'benchmarkVisxGrid', 'benchmarkVictory', 'devicePixelRatio', 'G2'];

describe('retained framework resize hooks', () => {
	let saved;
	beforeEach(() => {
		saved = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, 'devicePixelRatio', {configurable: true, writable: true, value: 2});
	});
	afterEach(() => globals.forEach((key, i) => {
		if (saved[i]) Object.defineProperty(globalThis, key, saved[i]);
		else delete globalThis[key];
	}));

	for (const [id, adapter] of Object.entries({recharts, muicharts, financialcharts, visx})) {
		for (const factory of ['makeChart', 'makeLifecycleChart']) {
			it(`${id}/${factory}: retains root, boundary, components, data and keys while changing dimensions`, async () => {
				const fixture = reactFixture(), wait = {textContent: ''};
				const lifecycle = factory === 'makeLifecycleChart';
				const interior = [{...data[0], time: 1250}, {...data[1], time: 1750}];
				const chart = await adapter[factory](lifecycle ? interior : data, fixture.host, wait);
				const root = chart.root, instance = chart.instance, counts = fixture.counts();
				const records = [...fixture.records.values()];
				if (lifecycle) {
					const initialSeries = instance?.props.seriesName;
					await adapter.updateChart(chart, data, fixture.host, wait);
					if (id === 'financialcharts') assert.notEqual(instance.props.seriesName, initialSeries);
				}
				const seriesName = instance?.props.seriesName;
				const oldPaths = fixture.paths.map(p => p.d);
				globalThis.devicePixelRatio = 3; // Resizing must preserve ChartCanvas's original ratio.
				fixture.host.style.width = '1200px'; fixture.host.style.height = '400px';
				wait.textContent = 'waiting';
				assert.equal(await adapter.resizeChart(chart, dimensions, fixture.host, wait), undefined);
				assert.equal(wait.textContent, 'Done!');
				assert.equal(chart.root, root); assert.equal(chart.instance, instance);
				assert.deepEqual(fixture.counts(), counts);
				[...fixture.records.values()].forEach((record, i) => assert.equal(record, records[i]));
				assert.deepEqual(fixture.element.style, {width: '1200px', height: '400px', font: '12px Arial, sans-serif'});
				assert.notDeepEqual(fixture.paths.map(p => p.d), oldPaths);
				if (id === 'visx') {
					assert.equal(fixture.props('svg')[0].width, 1200);
					assert.equal(fixture.props('svg')[0].height, 400);
					assert.equal(fixture.props('text')[0].x, 600);
					assert.equal(fixture.props('GridRows')[0].width, 1040);
					assert.equal(fixture.props('AxisBottom')[0].top, 300);
					assert.equal(fixture.props('AxisRight')[0].left, 1040);
					fixture.props('LinePath').forEach(props => {
						assert.equal(props.data, data);
						assert.equal(props.x(data[1]), 1040);
					});
					assert.equal(fixture.props('LinePath')[2].y(data[0]), 300);
				}
				else {
					const props = fixture.props(id === 'financialcharts' ? 'ChartCanvas' : 'LineChart')[0];
					assert.equal(props.width, 1200);
					assert.equal(props.height, id === 'financialcharts' ? 350 : 360);
					assert.equal(props.data ?? props.dataset, data);
					if (id === 'financialcharts') {
						assert.equal(props.ratio, 2);
						assert.equal(props.seriesName, seriesName);
						assert.equal(props.xExtents, undefined);
						assert.equal(props.maintainPointsPerPixelOnResize, false);
					}
				}
				// A data update after resize must not restore the initial dimensions.
				await adapter.updateChart(chart, data, fixture.host, wait);
				assert.equal(fixture.props(id === 'visx' ? 'svg' : id === 'financialcharts' ? 'ChartCanvas' : 'LineChart')[0].width, 1200);
				await adapter.resizeChart(chart, dimensions, fixture.host, wait);
				adapter.destroyChart(chart);
				await assert.rejects(adapter.resizeChart(chart, dimensions), /not live/);
			});
		}
	}

	const victoryData = ['cpu', 'ram', 'tcp'].map(key => data.map(row => ({x: new Date(row.time), y: row[key]})));
	for (const [id, adapter] of Object.entries({victory, victoryCanvas})) {
		it(`${id}: discovers time and separate unit domains from the live lines on each render`, async () => {
			const fixture = reactFixture(), calls = [];
			const {VictoryAxis, Wrapper} = globalThis.benchmarkVictory;
			if (adapter === victoryCanvas) fixture.element.querySelectorAll = () => Array(3).fill(fixture.props('svg')[0]);
			Wrapper.getDomain = ({children}, axis) => {
				const inputs = children.map(({type, props}) => {
					assert.equal(type, 'VictoryLine');
					assert.equal(props.sortKey, null);
					assert.equal(props.domain, undefined);
					return props.data;
				});
				calls.push([axis, inputs]);
				const values = inputs.flatMap(points => points.map(p => p[axis]));
				const min = Math.min(...values), max = Math.max(...values);
				if (axis === 'x') return [new Date(min - 1), new Date(max + 1)];
				return min === max ? [min - 0.01, max + 0.01] : [min, max];
			};
			function check(input, percent, mb) {
				assert.deepEqual(calls.splice(0), [['x', input], ['y', input.slice(0, 2)], ['y', input.slice(2)]]);
				const axes = fixture.props(VictoryAxis), lines = fixture.props('VictoryLine');
				assert.deepEqual(axes.map(a => a.domain.y), [percent, percent, mb]);
				assert.deepEqual(axes[0].domain.x, [new Date(+input[0][0].x - 1), new Date(+input[0].at(-1).x + 1)]);
				for (const axis of axes) {
					assert.equal(axis.domain.x, axes[0].domain.x);
					assert.equal(axis.tickCount, undefined);
					assert.equal(axis.tickValues, undefined);
					assert.equal(axis.padding, undefined);
				}
				assert.equal(lines.length, 3);
				lines.forEach((line, i) => {
					assert.equal(line.data, input[i]);
					assert.equal(line.domain, axes[i].domain);
					assert.equal(line.groupComponent.type, adapter === victoryCanvas ? 'CanvasGroup' : 'g');
				});
			}
			const chart = await adapter.makeChart(victoryData, fixture.host);
			try {
				check(victoryData, [20, 60], [100, 200]);
				const times = [500, 1000, 5000], flat = [-26.01, -25.99];
				let next;
				for (const [cpu, percent] of [[[-4, 7, -2], [-9, 7]], [[-4, -7, -5], [-9, -3]]]) {
					next = [cpu, [-9, -3, -6], [-26, -26, -26]].map(ys => ys.map((y, i) => ({x: new Date(times[i]), y})));
					await adapter.updateChart(chart, next);
					check(next, percent, flat);
				}
				await adapter.resizeChart(chart, dimensions);
				check(next, [-9, -3], flat);
			}
			finally { adapter.destroyChart(chart); }
		});
	}

	for (const [id, adapter] of Object.entries({nivo, nivoCanvas})) {
		it(`${id}: leaves sub-minute time precision and tick selection to Nivo`, async () => {
			const fixture = reactFixture();
			fixture.element.querySelector = () => fixture.paths[0];
			const input = victoryData.map((points, i) => ({id: i, data: points}));
			const chart = await adapter.makeChart(input, fixture.host);
			try {
				const [props] = fixture.props('LineChart');
				assert.deepEqual(props.xScale, {type: 'time', format: 'native'});
				assert.equal(props.axisBottom.tickValues, undefined);
				assert.deepEqual(props.data[0].data.map(p => +p.x), [1000, 2000]);
			}
			finally { adapter.destroyChart(chart); }
		});
	}
	for (const [id, adapter, input, selector] of [
		['recharts', recharts, data, '.recharts-line-curve'], ['muicharts', muicharts, data, '.benchmark-line'],
		['visx', visx, data, '.benchmark-line'], ['victory', victory, victoryData, 'g.benchmark-line path'],
	]) {
		it(`${id}: snapshots only the series lines and waits for their resized geometry`, async () => {
			const fixture = reactFixture(), wait = {textContent: 'waiting'};
			const chart = await adapter.makeChart(input, fixture.host);
			const queries = [];
			fixture.element.querySelectorAll = s => { queries.push(s); return fixture.paths; };
			fixture.defer();
			const resize = adapter.resizeChart(chart, dimensions, fixture.host, wait);
			await pending(resize, wait);
			assert.equal(fixture.observers.size, 1);
			assert.deepEqual(queries, [selector, selector], 'pre-commit snapshot and post-commit check');
			// A partial vendor commit still leaves one stale series.
			fixture.paths[0].d = 'M0,0L1200,400';
			for (const callback of fixture.observers) callback();
			await pending(resize, wait);
			fixture.commitGeometry();
			await resize;
			assert.equal(wait.textContent, 'Done!');
			assert.equal(fixture.observers.size, 0);
			queries.length = 0;
			await adapter.resizeChart(chart, dimensions, fixture.host);
			assert.deepEqual(queries, [selector], 'same-size resize checks readiness without a snapshot');
			adapter.destroyChart(chart);
		});
	}

	it('React: non-geometry readiness and empty row inputs do not snapshot SVG paths', async () => {
		for (const [adapter, input] of [
			[nivo, victoryData.map((points, i) => ({id: i, data: points}))], [financialcharts, data], [victoryCanvas, victoryData],
			[recharts, []], [muicharts, []], [financialcharts, []], [visx, []], [victory, []], [victoryCanvas, []],
		]) {
			const fixture = reactFixture(), wait = {textContent: 'waiting'};
			fixture.element.querySelector = () => fixture.paths[0]; // Nivo checks for presence, not changed geometry.
			fixture.element.querySelectorAll = selector => {
				assert.equal(adapter, victoryCanvas, 'no geometry query expected');
				assert.equal(selector, 'foreignObject canvas');
				return Array(3).fill(fixture.props('svg')[0]);
			};
			const chart = await adapter.makeChart(input, fixture.host);
			await adapter.resizeChart(chart, dimensions, fixture.host, wait);
			assert.equal(wait.textContent, 'Done!');
			if (adapter === financialcharts && !input.length) {
				assert.equal(chart.instance.props.xExtents, undefined);
				assert.equal(chart.instance.props.xAccessor(undefined), undefined);
				for (const panel of fixture.props('Chart')) assert.deepEqual(panel.yExtentsCalculator(), [0, 1]);
			}
			adapter.destroyChart(chart);
		}
	});

	it('React: rejects an uncommitted dimension update even when complete paths exist', async () => {
		const fixture = reactFixture(), wait = {textContent: 'waiting'};
		const chart = await visx.makeLifecycleChart(data, fixture.host);
		const flushSync = chart.flushSync;
		chart.flushSync = () => {};
		await assert.rejects(visx.resizeChart(chart, dimensions, fixture.host, wait), /did not commit resized dimensions/);
		assert.equal(wait.textContent, 'waiting');
		chart.flushSync = flushSync;
		visx.destroyChart(chart);
	});

	it('React: propagates boundary failures during resize and does not report completion', async () => {
		const fixture = reactFixture(), wait = {textContent: 'waiting'};
		const chart = await visx.makeLifecycleChart(data, fixture.host);
		fixture.defer();
		const resize = visx.resizeChart(chart, dimensions, fixture.host, wait);
		const boundary = [...fixture.records.values()].find(record => record.component).component;
		boundary.componentDidCatch(new Error('vendor resize failed'));
		await assert.rejects(resize, /vendor resize failed/);
		assert.equal(wait.textContent, 'waiting');
		assert.equal(fixture.observers.size, 0);
		visx.destroyChart(chart);
	});

	for (const [id, adapter] of Object.entries({bokeh, 'bokeh-canvas': bokehCanvas})) {
		it(`${id}: sets dimensions on the retained model and waits for the stable ready chain and layout`, async () => {
			const first = deferred(), second = deferred(), source = {data}, renderers = [{data_source: source}];
			let bounds = {width: 1920, height: 600};
			const view = {ready: Promise.resolve(), is_destroyed: false, el: {getBoundingClientRect: () => bounds}};
			const model = view.model = {width: 1920, height: 600, renderers, setv(size) {
				Object.assign(this, size); view.ready = first.promise;
			}};
			const wait = {textContent: 'waiting'};
			const resize = adapter.resizeChart(view, dimensions, {}, wait);
			assert.equal(model.width, 1200); assert.equal(model.height, 400);
			await pending(resize, wait);
			view.ready = second.promise; first.resolve();
			await pending(resize, wait);
			bounds = dimensions; second.resolve();
			assert.equal(await resize, undefined);
			assert.equal(wait.textContent, 'Done!');
			assert.equal(view.model, model); assert.equal(view.model.renderers, renderers);
			assert.equal(renderers[0].data_source, source); assert.equal(source.data, data);
			bounds = {width: 1920, height: 600}; wait.textContent = 'waiting';
			await assert.rejects(adapter.resizeChart(view, dimensions, {}, wait), /did not commit resized dimensions/);
			assert.equal(wait.textContent, 'waiting');
			model.setv = () => { view.ready = Promise.reject(new Error('Bokeh layout failed')); };
			await assert.rejects(adapter.resizeChart(view, dimensions, {}, wait), /Bokeh layout failed/);
			assert.equal(wait.textContent, 'waiting');
			view.is_destroyed = true;
			await assert.rejects(adapter.resizeChart(view, dimensions), /not live/);
		});
	}

	for (const [id, adapter] of Object.entries({g2, 'g2-webgl': g2Webgl})) {
		it(`${id}: awaits native changeSize without replacing options, data, renderer or chart`, async () => {
			const ready = deferred(), options = {data}, renderer = {}, calls = [];
			const chart = {options, renderer, changeSize(width, height) {
				calls.push([width, height]); return ready.promise;
			}};
			const wait = {textContent: 'waiting'};
			const resize = adapter.resizeChart(chart, dimensions, {}, wait);
			assert.deepEqual(calls, [[1200, 400]]);
			await pending(resize, wait);
			ready.resolve(); assert.equal(await resize, undefined);
			assert.equal(wait.textContent, 'Done!');
			assert.equal(chart.options, options); assert.equal(options.data, data); assert.equal(chart.renderer, renderer);
			chart.changeSize = async () => { throw new Error('native resize failed'); };
			wait.textContent = 'waiting';
			await assert.rejects(adapter.resizeChart(chart, dimensions, {}, wait), /native resize failed/);
			assert.equal(wait.textContent, 'waiting');
		});
	}

	it('G2: constructs a fixed-size chart with autoFit disabled', async () => {
		let initial;
		globalThis.G2 = {Chart: class {
			constructor(options) { initial = options; }
			options(options) { this.spec = options; }
			async render() {}
		}};
		const host = {}, chart = await g2.makeChart(data, host);
		assert.deepEqual(initial, {container: host, width: 1920, height: 600, autoFit: false});
		assert.equal(chart.spec.data, data);
	});
});
