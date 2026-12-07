import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import '../../scripts/instrument.mjs';
import {createDemo} from '../../demos/heatmap-cells.js';
import {installRasterCanvas} from '../helpers/heatmap-raster-canvas.mjs';
import {createDemoRoot} from '../helpers/heatmap-demo.mjs';
import {cellsFrame} from '../helpers/heatmap-frames.mjs';

function frame(count) {
	return cellsFrame([[60000], [1], [2], [count]]);
}

function mount(t, sources, height) {
	installRasterCanvas(t);
	const root = createDemoRoot({width: 180, height, colorCount: 11});
	let demo;
	function destroy() {
		demo?.destroy();
		demo = null;
	}
	t.after(() => {
		try { destroy(); }
		finally { root.remove(); }
	});
	demo = createDemo(root, sources);
	const select = root.querySelector('#dataset');
	async function choose(id) {
		assert.equal(select.disabled, false);
		select.value = id;
		assert.equal(select.value, id, `missing dataset option: ${id}`);
		assert.equal(select.selectedOptions[0].disabled, false);
		select.dispatchEvent(new Event('change'));
		await nextTurn();
	}
	return {root, demo, select, status: root.querySelector('#status'), destroy, choose};
}

// Ignore abort deliberately: the transport can finish after the user has moved on.
function delayedSource(requests) {
	return signal => {
		const {promise, resolve, reject} = Promise.withResolvers();
		requests.push({signal, resolve, reject});
		return promise;
	};
}

function assertCount(demo, count) {
	const counts = demo.plot.data[1][2];
	assert.equal(counts.length, 1);
	assert.equal(counts[0], count);
}

describe('heatmap cells dataset loading', () => {
	it('starts with synthetic data and fetches only the selected fixture, including on a return visit', {timeout: 15000}, async t => {
		const requests = [];
		t.mock.method(globalThis, 'fetch', (url, {signal} = {}) => {
			const {promise, resolve} = Promise.withResolvers();
			requests.push({url, signal, respond: count => resolve({ok: true, json: async () => [frame(count)]})});
			return promise;
		});
		// Exercise the real default loaders, but paint the large startup frame in a small viewport.
		const {select, demo, choose} = mount(t, undefined, 200);
		await nextTurn();
		assert.equal(select.value, 'synthetic');
		assert.deepEqual(requests, []);
		assert.ok(demo.plot.data[1][2].length > 0);

		async function request(id, file = id) {
			await choose(id);
			assert.equal(requests.length, 1, `selecting ${id} should start exactly one fetch`);
			const req = requests.pop();
			assert.equal(req.url, `./data/heatmap-${file}.json`);
			assert.ok(req.signal instanceof AbortSignal);
			assert.equal(req.signal.aborted, false);
			return req;
		}
		const first = await request('classic');
		first.respond(1);
		await nextTurn();
		assertCount(demo, 1);

		const slow = await request('snapshot1');
		const xy = await request('xyDense', 'xy-dense');
		assert.equal(slow.signal.aborted, true);
		xy.respond(2);
		await nextTurn();
		slow.respond(3);
		await nextTurn();
		assertCount(demo, 2);

		const second = await request('classic');
		second.respond(4);
		await nextTurn();
		assertCount(demo, 4);
		assert.deepEqual(requests, []);
	});

	it('binds five-round controls only to the ready dataset and cancels them on replacement or destroy', async t => {
		const requests = [], load = delayedSource(requests);
		const {root, demo, choose, destroy} = mount(t, {synthetic: load, classic: load});
		const height = root.querySelector('#height'), height5 = root.querySelector('#height-5');
		const data = root.querySelector('#set-data'), data5 = root.querySelector('#set-data-5');
		t.mock.timers.enable({apis: ['setInterval']});
		assert.ok(data5.disabled && height5.disabled);
		requests[0].resolve(frame(1));
		await nextTurn();
		assert.equal(data5.disabled, false);
		assert.equal(height5.disabled, false);

		height5.click();
		t.mock.timers.tick(300);
		assert.equal(demo.plot.height, 570);
		assert.equal(root.querySelector('#height-value').textContent, '570px');
		await choose('classic');
		assert.ok(data5.disabled && height5.disabled);
		t.mock.timers.tick(300);
		requests[1].resolve(frame(2));
		await nextTurn();
		t.mock.timers.tick(1500);
		assert.equal(height.valueAsNumber, 570);
		assert.equal(demo.plot.height, 570);

		const clicks = t.mock.method(data, 'click');
		let previous = demo.plot.data;
		data5.click();
		for (let i = 1; i <= 5; i++) {
			t.mock.timers.tick(300);
			assert.equal(clicks.mock.callCount(), i);
			const fresh = demo.plot.data;
			assert.notEqual(fresh, previous);
			assert.notEqual(fresh[1], previous[1]);
			previous[1].forEach((column, j) => assert.equal(fresh[1][j], column));
			previous = fresh;
		}
		data5.click();
		destroy();
		t.mock.timers.tick(1500);
		assert.equal(clicks.mock.callCount(), 5);
		assert.ok(data5.disabled && height5.disabled);
	});

	it('aborts superseded loads and ignores stale success and failure after the latest selection renders', async t => {
		const requests = [], load = delayedSource(requests);
		const {demo, choose, status, select} = mount(t, {synthetic: () => frame(1), classic: load, snapshot1: load});
		await choose('classic');
		await choose('snapshot1');
		await choose('classic'); // Same id as the first pending request, but a different selection.
		assert.equal(requests.length, 3);
		const [first, middle, latest] = requests;
		for (const {signal} of requests) assert.ok(signal instanceof AbortSignal);
		assert.deepEqual(requests.map(r => r.signal.aborted), [true, true, false]);

		latest.resolve(frame(3));
		await nextTurn();
		assertCount(demo, 3);
		const summary = status.textContent;
		first.resolve(frame(2));
		await nextTurn();
		assertCount(demo, 3);
		assert.equal(status.textContent, summary);
		middle.reject(new Error('superseded load failed'));
		await nextTurn();
		assert.equal(status.textContent, summary);
		assertCount(demo, 3);
		assert.equal(select.value, 'classic');
	});

	for (const outcome of ['resolve', 'reject']) {
		it(`ignores a late ${outcome === 'resolve' ? 'frame' : 'error'} after destroy`, async t => {
			const requests = [];
			const {root, choose, status, select, destroy} = mount(t, {synthetic: () => frame(1), classic: delayedSource(requests)});
			await choose('classic');
			const [pending] = requests;
			assert.equal(pending.signal.aborted, false);
			destroy();
			assert.equal(pending.signal.aborted, true);
			const message = status.textContent;
			if (outcome === 'resolve') pending.resolve(frame(2));
			else pending.reject(new Error('load failed after destroy'));
			await nextTurn();
			assert.equal(root.querySelector('#plot canvas'), null);
			assert.equal(status.textContent, message);
			assert.equal(select.disabled, true);
		});
	}

	it('reports a current load failure and can load the failed dataset on a later selection', async t => {
		const requests = [];
		const {demo, choose, status} = mount(t, {synthetic: () => frame(1), classic: delayedSource(requests)});
		await choose('classic');
		requests[0].reject(new Error('fixture unavailable'));
		await nextTurn();
		assert.match(status.textContent, /fixture unavailable/);

		await choose('synthetic');
		assertCount(demo, 1);
		assert.doesNotMatch(status.textContent, /fixture unavailable/);
		await choose('classic');
		assert.equal(requests.length, 2);
		requests[1].resolve(frame(4));
		await nextTurn();
		assertCount(demo, 4);
		assert.doesNotMatch(status.textContent, /fixture unavailable/);
	});
});
