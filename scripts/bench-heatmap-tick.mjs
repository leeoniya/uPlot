import {setTimeout as sleep} from 'node:timers/promises';
import {snapshotProcesses, compareProcesses} from './bench-heatmap-tick-processes.mjs';
import {startTickTrace, stopTickTrace, cancelTickTrace} from './bench-heatmap-tick-trace.mjs';

const mib = bytes => bytes == null ? null : bytes / 2**20;
const pageCounters = async page => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

// One control activation per fresh process. Never force a collection between rounds.
export async function measureTick({page, browser, ev, liveHeap, arm, kind, rounds = 1, tracePath, signal, delay = sleep}) {
	if (!['slider', 'setData'].includes(kind) || ![1, 5].includes(rounds)) throw Error(`Unknown tick workload: ${kind}/${rounds}`);
	const burst = rounds === 5, button = burst || kind === 'setData';
	const key = button ? 'Enter' : 'ArrowRight';
	const keyParams = {key, code: key, windowsVirtualKeyCode: button ? 13 : 39};
	await page.send('Performance.enable', {timeDomain: 'timeTicks'});
	const heapBefore = await liveHeap();
	await ev('bench.armTick()');
	if (tracePath) await startTickTrace(browser);
	try {
		const before = await snapshotProcesses(browser), countersBefore = await pageCounters(page);
		const down = button ? {type: 'keyDown', text: '\r'} : {type: 'rawKeyDown'};
		await page.send('Input.dispatchKeyEvent', {...keyParams, ...down});
		await page.send('Input.dispatchKeyEvent', {...keyParams, type: 'keyUp'});
		const roundHeap = [];
		if (burst) {
			for (let round = 1; round <= rounds; round++) {
				const settledAt = await ev(`bench.waitForTickRound(${round})`);
				const usage = await page.send('Runtime.getHeapUsage');
				// Both timestamps use the page's clock. A slow host can miss the gap; never attribute that reading to a round.
				roundHeap.push({round, settledAt, usage, readBy: await ev('performance.now()')});
			}
		}
		const tick = await ev('bench.finishTick()');
		if (burst) roundHeap.forEach((sample, i) => { sample.beforeNextInput = i + 1 === rounds || sample.readBy < tick.updates[i + 1].inputAt; });
		await delay(250, undefined, {signal});
		await ev("void performance.mark('heatmap:tick:end')");
		const countersAfter = await pageCounters(page), after = await snapshotProcesses(browser);
		const heapAfter = await page.send('Runtime.getHeapUsage');
		const trace = tracePath ? await stopTickTrace(browser, tracePath, kind, rounds) : null;
		const event = await ev('bench.readTickEventTiming()');
		const heapIdle = await liveHeap(), idle = await snapshotProcesses(browser);
		const evidence = await ev(`bench.verifyTick('${arm}')`);
		const processes = compareProcesses(before, after);
		const durationMs = name => countersAfter[name] >= countersBefore[name] ? 1000 * (countersAfter[name] - countersBefore[name]) : null;
		const cpu = role => Object.entries(processes.byType).find(([key]) => key.toLowerCase() === role)?.[1].cpuMs ?? null;
		const meanRound = key => tick.updates.reduce((sum, update) => sum + update[key], 0) / rounds;
		const latency = burst ? {
			meanRoundSubmitMs: meanRound('submitMs'), maxRoundSubmitMs: Math.max(...tick.updates.map(u => u.submitMs)),
			meanRoundFirstRafMs: meanRound('inputToFirstRafMs'), meanRoundThirdRafMs: meanRound('inputToLastRafMs'),
			launchToLastEndMs: tick.updates.at(-1).endAt - tick.inputAt, launcherKeyEventMs: event?.duration ?? null,
			heapDeltaMiB: mib(heapAfter.usedSize - heapBefore.usedSize), postGcHeapDeltaMiB: mib(heapIdle.usedSize - heapBefore.usedSize),
		} : {submitMs: tick.submitMs, firstRafMs: tick.inputToFirstRafMs, thirdRafMs: tick.inputToLastRafMs, keyEventMs: event?.duration ?? null};
		const metrics = {...latency, taskMs: durationMs('TaskDuration'), scriptMs: durationMs('ScriptDuration'),
			styleMs: durationMs('RecalcStyleDuration'), layoutMs: durationMs('LayoutDuration'),
			browserCpuMs: cpu('browser'), rendererCpuMs: cpu('renderer'), gpuCpuMs: cpu('gpu'), knownCpuMs: processes.total.knownCpuMs,
			treePssMB: processes.total.pssMB, treePssDeltaMB: processes.total.pssDeltaMB, privateDeltaMB: processes.total.privateDeltaMB,
			idleTreePssMB: idle.memoryComplete ? idle.processes.reduce((sum, p) => sum + p.pssMB, 0) : null,
			heapMiB: mib(heapIdle.usedSize), backingMiB: mib(heapIdle.backingStorageSize)};
		return {tick, event, ...(burst && {roundHeap}), countersBefore, countersAfter, before, after, idle, processes, heapBefore, heapAfter, heapIdle, metrics, trace, evidence};
	}
	finally { if (tracePath) await cancelTickTrace(browser); }
}
