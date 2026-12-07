import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {rasterOptions} from '../../scripts/bench-heatmap-raster-options.mjs';
import {measureTick} from '../../scripts/bench-heatmap-tick.mjs';

const script = fileURLToPath(new URL('../../scripts/bench-heatmap-raster.mjs', import.meta.url));
const rejectsArgs = (args, error) => assert.throws(() => rasterOptions(args), error);

it('exits the benchmark CLI on invalid options before looking for a browser', () => {
	const {status, stderr} = spawnSync(process.execPath, [script, '--workload', 'slider', '--arms', 'path'],
		{encoding: 'utf8', env: {...process.env, CHROME_BIN: script + '/no-chrome'}});
	assert.equal(status, 1, stderr);
	assert.match(stderr, /Select distinct available arms: uplot, swiftplot/);
});

it('rejects obsolete or duplicate arms before starting Chrome', () => {
	for (const arms of ['path', 'raster', 'uplot,path', 'swiftplot,raster', 'uplot,uplot', 'baseline'])
		rejectsArgs(['--workload', 'slider', '--arms', arms], /Select distinct available arms: uplot, swiftplot/);
});

it('reserves arm selection for ticks and frozen baselines for sweeps', () => {
	rejectsArgs(['--workload', 'width', '--arms', 'uplot'], /--trace and --arms require/);
	rejectsArgs(['--workload', 'setData', '--baseline', 'painter.js'], /no frozen baseline/);
});

it('rejects invalid round counts and burst requests for sweep workloads before starting Chrome', () => {
	for (const [kind, count] of [['slider', '3'], ['setData', '0'], ['width', '5']]) {
		rejectsArgs(['--workload', kind, '--rounds', count], /--rounds 1 or 5 requires/);
	}
});

it('samples five timer updates without forcing GC between them or treating the launcher as an update', async () => {
	let round = 0, heapReads = 0, counterReads = 0, drained = false, endMarked = false;
	const keys = [], gcAtRound = [];
	const updates = Array.from({length: 5}, (_, i) => ({submitMs: i + 1, inputToFirstRafMs: 7, inputToLastRafMs: 32,
		inputAt: 300 * (i + 1), endAt: 300 * (i + 1) + 32}));
	const result = await measureTick({kind: 'setData', arm: 'uplot', rounds: 5,
		browser: {send: async () => ({processInfo: [{id: 100, type: 'renderer', cpuTime: 1}]})},
		page: {send: async (method, args) => {
			if (method === 'Input.dispatchKeyEvent') keys.push(args);
			else if (method === 'Runtime.getHeapUsage') return {usedSize: ++heapReads * 2**20};
			else if (method === 'Performance.getMetrics') return {metrics: [{name: 'ScriptDuration', value: ++counterReads / 8}]};
			else assert.equal(method, 'Performance.enable');
		}},
		liveHeap: async () => { gcAtRound.push(round); return {usedSize: 2**20}; },
		delay: async ms => { assert.equal(ms, 250); assert.equal(round, 5); drained = true; },
		ev: async expression => {
			if (expression.startsWith('bench.waitForTickRound(')) {
				assert.equal(expression, `bench.waitForTickRound(${++round})`);
				return updates[round - 1].endAt;
			}
			if (expression === 'performance.now()') return round === 2 ? updates[2].inputAt + 1 : updates[round - 1].endAt + 1;
			if (expression === 'bench.finishTick()') return {updates, inputAt: 0};
			if (expression.includes('heatmap:tick:end')) { assert.ok(drained); endMarked = true; }
			else if (expression === 'bench.readTickEventTiming()') return {duration: 16};
			else if (expression === "bench.verifyTick('uplot')") assert.ok(endMarked);
			else assert.equal(expression, 'bench.armTick()');
		},
	});
	assert.deepEqual(keys.map(k => [k.type, k.key]), [['keyDown', 'Enter'], ['keyUp', 'Enter']]);
	assert.deepEqual(gcAtRound, [0, 5]);
	assert.deepEqual(result.roundHeap.map(s => s.beforeNextInput), [true, false, true, true, true]);
	assert.equal(result.metrics.meanRoundSubmitMs, 3);
	assert.equal(result.metrics.maxRoundSubmitMs, 5);
	assert.equal(result.metrics.launchToLastEndMs, 1532);
	assert.equal(result.metrics.launcherKeyEventMs, 16);
	assert.equal(result.metrics.scriptMs, 125);
	assert.equal(result.metrics.heapDeltaMiB, 5);
	assert.equal(result.metrics.postGcHeapDeltaMiB, 0);
});
