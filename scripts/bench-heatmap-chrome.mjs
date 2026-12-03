// node scripts/bench-heatmap-chrome.mjs [baseline] [working] [--quick] [--timeout-ms 240000]
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { killBenchmarkBrowser } from './bench-browser-process.mjs';

import { cachedChromeBinary, chromeBinary } from './chrome-headless-shell.mjs';
import { CDP } from './profile-manual.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
	'timeout-ms': { type: 'string', default: '240000' }, quick: {type: 'boolean', default: false},
} });
const timeout = Number(values['timeout-ms']);
if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647)
	throw new Error('--timeout-ms must be a positive 32-bit integer');
const names = [...new Set(positionals.length ? positionals : ['baseline', 'working'])];
if (!names.every(n => ['baseline', 'working'].includes(n))) throw Error('Available renderers: baseline, working');
const baselineRef = 'b708302d';

const root = fileURLToPath(new URL('../', import.meta.url));
const assets = new Map([
	['/', '<!doctype html><meta charset="utf-8"><body></body>'],
]);
if (names.includes('baseline')) for (const module of ['heatmapPlugin', 'heatmapFrame', 'heatmapColorLut'])
	assets.set(`/pinned/${module}.js`, execFileSync('git', ['--no-pager', 'show', `${baselineRef}:demos/lib/${module}.js`], {cwd: root}));
for (const path of ['scripts/bench-heatmap-loops.mjs', 'scripts/bench-heatmap-frames.mjs',
	...['heatmapPlugin', 'heatmapPaint', 'heatmapCellsData', 'heatmapFrameAdapters', 'heatmapBuckets', 'heatmapFrame', 'heatmapGrid', 'heatmapColorLut'].map(name => `demos/lib/${name}.js`)])
	assets.set('/' + path, readFileSync(join(root, path)));

async function pageEndpoint(profile, signal) {
	const file = join(profile, 'DevToolsActivePort');
	for (;;) {
		signal.throwIfAborted();
		const port = existsSync(file) && readFileSync(file, 'utf8').split('\n')[0];
		if (port) {
			const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal });
			if (!response.ok) throw new Error(`Chrome target discovery: HTTP ${response.status}`);
			const page = (await response.json()).find(target => target.type === 'page');
			if (page) return page.webSocketDebuggerUrl;
		}
		await delay(50, undefined, { signal });
	}
}

const server = createServer((req, res) => {
	if (/^\/src\/(?:[\w-]+\/)*[\w-]+\.js$/.test(req.url) && !assets.has(req.url) && existsSync(join(root, req.url)))
			assets.set(req.url, readFileSync(join(root, req.url)));
		if (req.method !== 'GET' || !assets.has(req.url)) return res.writeHead(404).end();
	res.writeHead(200, { 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript' }).end(assets.get(req.url));
});
const controller = new AbortController();
const interrupt = () => controller.abort(new Error('Benchmark interrupted'));
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
let profile, browser, closed, client;
const disconnect = () => client?.fail(controller.signal.reason);
controller.signal.addEventListener('abort', disconnect);
let timer;
try {
	const { signal } = controller;
	const binary = await cachedChromeBinary({ signal }) ?? await chromeBinary({ signal });
	timer = setTimeout(() => controller.abort(new Error(`Benchmark exceeded ${timeout} ms`)), timeout);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening', { signal });
	const url = `http://127.0.0.1:${server.address().port}/`;
	profile = mkdtempSync(join(tmpdir(), 'uplot-heatmap-'));
	browser = spawn(binary, ['--headless', '--disable-background-networking', '--no-first-run', '--js-flags=--detailed-line-info',
		'--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
		{ stdio: ['ignore', 'ignore', 'inherit'] });
	closed = new Promise(resolve => browser.once('close', resolve));
	browser.once('error', error => controller.abort(error));
	browser.once('exit', (code, sig) => controller.abort(new Error(`Chrome exited (${code ?? sig})`)));

	const startup = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
	const socket = new WebSocket(await pageEndpoint(profile, startup));
	client = new CDP(socket, timeout);
	await once(socket, 'open', { signal: startup });
	const chromeVersion = await client.send('Browser.getVersion');
	await client.send('Page.enable');
	await Promise.all([client.wait('Page.loadEventFired'), client.send('Page.navigate', { url })]);
	async function evaluate(expression) {
		const { result, exceptionDetails } = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
		return result.value;
	}
	await evaluate(`import('/scripts/bench-heatmap-loops.mjs').then(async ({setup}) => {
		const baseline = ${names.includes('baseline') ? "(await import('/pinned/heatmapPlugin.js')).heatmapPlugin" : 'null'};
		globalThis.heatmapBench = await setup(${JSON.stringify(names)}, baseline, ${values.quick});
	})`);
	const report = await evaluate('heatmapBench.measure()');
	const output = join(root, '.cache/heatmap-loops');
	mkdirSync(output, { recursive: true });
	const run = mkdtempSync(join(output, new Date().toISOString().replaceAll(':', '-') + '-'));
	writeFileSync(join(run, 'report.json'), JSON.stringify({ chromeVersion, baselineRef, names, report }, null, 2) + '\n');
	console.log('Run:', run, '\nFixture:', report.fixture);
	console.table(report.summary);

	if (!values.quick) await client.send('Profiler.enable');
	for (const name of values.quick ? [] : names) {
		await client.send('Profiler.start');
		await evaluate(`void heatmapBench.profile(${JSON.stringify(name)})`);
		const { profile } = await client.send('Profiler.stop');
		writeFileSync(join(run, `${name}.cpuprofile`), JSON.stringify(profile));
	}
}
catch (error) {
	throw controller.signal.reason ?? error;
}
finally {
	clearTimeout(timer);
	controller.signal.removeEventListener('abort', disconnect);
	client?.close();
	server.close();
	server.closeAllConnections();
	try {
		if (browser?.pid) killBenchmarkBrowser(browser);
		await closed;
	}
	finally {
		if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
		process.removeListener('SIGINT', interrupt);
		process.removeListener('SIGTERM', interrupt);
	}
}
