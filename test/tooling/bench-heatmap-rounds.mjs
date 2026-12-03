import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {measureTick} from '../../scripts/bench-heatmap-tick.mjs';

it('rejects invalid round counts and burst requests for sweep workloads before starting Chrome', () => {
	const script = fileURLToPath(new URL('../../scripts/bench-heatmap-raster.mjs', import.meta.url));
	for (const [kind, count] of [['slider', '3'], ['setData', '0'], ['width', '5']]) {
		const {status, stderr} = spawnSync(process.execPath, [script, '--workload', kind, '--rounds', count], {encoding: 'utf8'});
		assert.equal(status, 1);
		assert.match(stderr, /--rounds 1 or 5 requires/);
	}
});

it('samples five timer updates without forcing GC between them or treating the launcher as an update', async () => {
	let round = 0, heapReads = 0, counterReads = 0, endMarked = false;
	const keys = [], gcAtRound = [];
	const updates = Array.from({length: 5}, (_, i) => ({submitMs: i + 1, inputToFirstRafMs: 7, inputToLastRafMs: 32,
		inputAt: 300 * (i + 1), endAt: 300 * (i + 1) + 32}));
	const result = await measureTick({kind: 'setData', arm: 'path', rounds: 5,
		browser: {send: async () => ({processInfo: [{id: 100, type: 'renderer', cpuTime: 1}]})},
		page: {send: async (method, args) => {
			if (method === 'Input.dispatchKeyEvent') keys.push(args);
			else if (method === 'Runtime.getHeapUsage') return {usedSize: ++heapReads * 2**20};
			else if (method === 'Performance.getMetrics') return {metrics: [{name: 'ScriptDuration', value: ++counterReads / 8}]};
			else assert.equal(method, 'Performance.enable');
		}},
		liveHeap: async () => { gcAtRound.push(round); return {usedSize: 2**20}; },
		ev: async expression => {
			if (expression.startsWith('bench.waitForTickRound(')) {
				assert.equal(expression, `bench.waitForTickRound(${++round})`);
				return updates[round - 1].endAt;
			}
			if (expression === 'performance.now()') return round === 2 ? updates[2].inputAt + 1 : updates[round - 1].endAt + 1;
			if (expression === 'bench.finishTick()') return {updates, inputAt: 0};
			if (expression.includes('heatmap:tick:end')) endMarked = true;
			else if (expression === 'bench.readTickEventTiming()') return {duration: 16};
			else if (expression === "bench.verifyTick('path')") assert.ok(endMarked);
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
