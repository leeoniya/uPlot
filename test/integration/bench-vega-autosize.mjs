import {it} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {loadBenchDemoSources} from '../../scripts/bench-demo-sources.mjs';
import {cachedChromeBinary} from '../../scripts/chrome-headless-shell.mjs';

async function exercise() {
	const single = await import('/bench/vega.mjs'), dashboard = await import('/bench/dashboard/vega.mjs');
	const {smallLifecycleData} = await import('/bench/lifecycle-data.mjs');
	const {dashboardData} = await import('/bench/dashboard/common.mjs');
	const packed = await (await fetch('/bench/data.json')).json();
	const [smallTile] = dashboardData(2);
	// The dashboard fixture normally has two-digit tick labels at both sizes.
	// Give this test a wider initial label so stale fitted bounds are observable.
	smallTile.ys[0][0] = 100_000;
	const reports = [];
	for (const [adapter, small, full, scales] of [
		[single, smallLifecycleData(packed), packed, ['x', 'percent', 'tcp']],
		[dashboard, smallTile, dashboardData()[0], ['x', 'y']],
	]) {
		const host = () => document.body.appendChild(document.createElement('div'));
		const retained = await adapter.makeChart(adapter.prepData(small), host());
		const input = adapter.prepData(full);
		const fresh = await adapter.makeChart(input, host());
		const snapshot = view => {
			const canvas = view.container().querySelector('canvas');
			return {rows: view.data('table').length, size: [canvas.width, canvas.height],
				ranges: scales.map(name => view.scale(name).range()), domains: scales.map(name => view.scale(name).domain().map(Number))};
		};
		try {
			if (retained.scale('x').range()[1] === fresh.scale('x').range()[1])
				throw new Error('Expected different fitted plot widths before replacement.');
			await adapter.updateChart(retained, input);
			if (adapter === dashboard) dashboard.validateChart(retained, input, {rows: 300});
			reports.push([snapshot(retained), snapshot(fresh)]);
			if (adapter === single) {
				for (const view of [retained, fresh]) await single.resizeChart(view, {width: 1200, height: 400});
				reports.push([snapshot(retained), snapshot(fresh)]);
			}
		}
		finally { adapter.destroyChart(fresh); adapter.destroyChart(retained); }
	}
	return reports;
}

it('vega: data replacement refits native scales without changing the canvas size', {skip: process.env.BENCH_LIFECYCLE_FRAMEWORKS !== '1'}, async () => {
	const root = new URL('../../', import.meta.url);
	const {files, dependencies: [vendor]} = loadBenchDemoSources(root, 'vega', {dashboard: true});
	files.set(vendor.route, readFileSync(new URL('.cache/benchmarks/' + vendor.cacheName, root)));
	files.set('/bench/data.json', readFileSync(new URL('bench/data.json', root)));
	files.set('/', `<!doctype html><script src="${vendor.route}"></script><pre id="result"></pre><script type="module" src="/test.mjs"></script>`);
	files.set('/test.mjs', `const result = document.querySelector('#result'); try { result.textContent = JSON.stringify(await (${exercise})()); } catch (e) { result.textContent = e.stack; }`);
	const server = createServer((req, res) => {
		if (!files.has(req.url)) return res.writeHead(404).end();
		res.setHeader('Content-Type', req.url === '/' ? 'text/html' : req.url.endsWith('.json') ? 'application/json' : 'text/javascript');
		res.end(files.get(req.url));
	});
	const binary = await cachedChromeBinary();
	assert.ok(binary, 'Cache Chrome or set CHROME_BIN before running the Vega test.');
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	try {
		const {stdout} = await promisify(execFile)(binary, ['--headless', '--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1',
			'--dump-dom', '--virtual-time-budget=20000', `http://127.0.0.1:${server.address().port}/`], {timeout: 30000});
		const result = /<pre id="result">([^<]*)<\/pre>/.exec(stdout)?.[1];
		assert.ok(result?.startsWith('['), result || 'Vega test page did not finish');
		const reports = JSON.parse(result);
		assert.deepEqual(reports.map(([view]) => [view.rows, ...view.size]), [[55550, 1920, 600], [55550, 1200, 400], [300, 480, 216]]);
		for (const [updated, direct] of reports) assert.deepEqual(updated, direct);
	}
	finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
