// npm run build && npm run test:perf [-- --bundle path/to/uPlot.iife.min.js]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { killBenchmarkBrowser } from './bench-browser-process.mjs';
import { cachedChromeBinary, chromeBinary } from './chrome-headless-shell.mjs';
import { CDP, stopTrace } from './profile-manual.mjs';
import { cases, measure } from './test-v8-allocations-browser.mjs';

const {values} = parseArgs({options: {bundle: {type: 'string'}, help: {type: 'boolean', short: 'h'}}});
if (values.help) {
	console.log(`Usage: npm run test:perf [-- --bundle FILE]
Test the minified IIFE in dist/ or a specified local bundle. Run npm run build after editing src/.
Uses CHROME_BIN or the benchmark cache. On a cache miss, downloads Chrome Headless Shell on Linux x64.
Checks median JS heap growth under normal tiering and with --max-opt=2. Does not test elapsed time.`);
	process.exit(0);
}
const bundle = readFileSync(values.bundle ?? new URL('../dist/uPlot.iife.min.js', import.meta.url), 'utf8');

// A positive heap delta can still hide a GC. Only count samples with no collector in the marked JS interval.
function summarize(rows, events) {
	const marks = new Map(), collections = [];
	for (const event of events) {
		if (event.cat == 'blink.user_timing') marks.set(event.name, event);
		if (event.name == 'MinorGC' || event.name == 'MajorGC') collections.push(event);
	}
	return cases.map(([op, type], index) => {
		const name = op + '/' + type;
		if (rows[index].error) {
			console.error(name + ': ' + rows[index].error);
			return null;
		}
		const clean = rows[index].filter((bytes, i) => {
			const id = name + ':' + i;
			const start = marks.get(id + ':start'), end = marks.get(id + ':end');
			if (!start || !end || end.ts < start.ts || start.pid != end.pid || start.tid != end.tid)
				throw Error('Missing or invalid Chrome trace markers for ' + id);
			const onThread = e => e.pid == start.pid && e.tid == start.tid;
			if (!collections.some(e => onThread(e) && e.ts < start.ts)) throw Error('Missing Chrome GC events');
			return Number.isFinite(bytes) && bytes > 0 && !collections.some(e =>
				onThread(e) && e.ts < end.ts && e.ts + (e.dur ?? 1) > start.ts);
		}).sort((a, b) => a - b);
		if (clean.length < 4) {
			console.error(`${name}: too few GC-free heap samples (${rows[index]})`);
			return null;
		}
		const mid = Math.floor(clean.length / 2);
		return (clean[mid] + clean[clean.length - 1 - mid]) / 2;
	});
}

async function run(binary, maglev) {
	const profile = mkdtempSync(join(tmpdir(), 'uplot-allocations-'));
	const controller = new AbortController();
	const {signal} = controller;
	const interrupt = () => controller.abort(Error('Allocation test interrupted'));
	process.once('SIGINT', interrupt);
	process.once('SIGTERM', interrupt);
	let browser, closed, page, log = '';
	const timer = setTimeout(() => controller.abort(Error('Chrome allocation test exceeded 30 seconds')), 30000);
	try {
		browser = spawn(binary, ['--no-first-run', '--disable-background-networking', '--enable-precise-memory-info',
			'--js-flags=--expose-gc --allow-natives-syntax' + (maglev ? ' --max-opt=2' : ''), '--user-data-dir=' + profile,
			'--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', 'about:blank'], {stdio: ['ignore', 'pipe', 'pipe']});
		closed = new Promise(resolve => browser.once('close', resolve));
		for (const stream of [browser.stdout, browser.stderr]) stream.on('data', chunk => {
			log = (log + chunk).slice(-4000);
			if (/unrecognized flag|unknown flag/i.test(log)) controller.abort(Error(log));
		});
		browser.once('error', error => controller.abort(error));
		browser.once('exit', code => controller.abort(Error(`Chrome exited with code ${code}.\n${log}`)));
		signal.addEventListener('abort', () => page?.fail(signal.reason));
		const file = join(profile, 'DevToolsActivePort');
		let port;
		while (!port) {
			await delay(20, undefined, {signal});
			if (existsSync(file)) port = readFileSync(file, 'utf8').split('\n')[0];
		}
		const response = await fetch(`http://127.0.0.1:${port}/json/list`, {signal});
		if (!response.ok) throw Error(`Chrome target discovery: HTTP ${response.status}`);
		const target = (await response.json()).find(t => t.type == 'page');
		if (!target) throw Error('No Chrome page target');
		const socket = new WebSocket(target.webSocketDebuggerUrl);
		page = new CDP(socket);
		await once(socket, 'open', {signal});
		const {product, jsVersion} = await page.send('Browser.getVersion');
		console.log(`${product}, V8 ${jsVersion}: ${maglev ? 'Maglev cap' : 'normal tiers'}`);
		await page.send('Tracing.start', {transferMode: 'ReturnAsStream', traceConfig: {includedCategories: ['blink.user_timing', 'v8']}});
		const rows = [];
		for (const [op, type, n] of cases) {
			const args = JSON.stringify([op, type, n]);
			const expression = `(() => {${bundle}\nreturn (${measure})(uPlot, ...${args});})()\n//# sourceURL=${op}/${type}.js`;
			const {result, exceptionDetails} = await page.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
			rows.push(exceptionDetails ? {error: exceptionDetails.exception?.description ?? exceptionDetails.text} : result.value);
		}
		const trace = join(profile, 'gc.json');
		const handle = await open(trace, 'w');
		try {
			if ((await stopTrace(page, handle)).dataLoss) throw Error('Chrome lost trace events');
		}
		finally { await handle.close(); }
		return summarize(rows, JSON.parse(readFileSync(trace, 'utf8')).traceEvents);
	}
	catch (error) { throw signal.reason ?? error; }
	finally {
		clearTimeout(timer);
		process.removeListener('SIGINT', interrupt);
		process.removeListener('SIGTERM', interrupt);
		page?.close();
		try {
			if (browser?.pid) killBenchmarkBrowser(browser);
			await closed;
		}
		finally { rmSync(profile, {recursive: true, force: true, maxRetries: 3}); }
	}
}

console.log(values.bundle ?? 'dist/uPlot.iife.min.js (run npm run build after source changes)');
const binary = await cachedChromeBinary() ?? await chromeBinary();
const normal = await run(binary, false);
const capped = await run(binary, true);
console.log('Median JS heap growth in bytes per operation (measured / budget)');
console.table(cases.map(([op, type, n, budget, cap = budget], i) => {
	const pass = normal[i] != null && normal[i] <= budget && capped[i] != null && capped[i] <= cap;
	if (!pass) process.exitCode = 1;
	return {operation: op, column: type, n, normal: `${normal[i] ?? 'error'} / ${budget}`,
		maglev: `${capped[i] ?? 'error'} / ${cap}`, result: pass ? 'PASS' : 'FAIL'};
}));
