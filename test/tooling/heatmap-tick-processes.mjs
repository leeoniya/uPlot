import assert from 'node:assert/strict';
import { it } from 'node:test';
import { compareProcesses, snapshotProcesses } from '../../scripts/bench-heatmap-tick-processes.mjs';

const row = (pid, type, cpuSeconds, pssMB, privateMB, rssMB) => ({pid, type, startTime: String(pid), cpuSeconds, pssMB, privateMB, rssMB});
const snapshot = (...processes) => ({memoryComplete: true, processes});
const client = processInfo => ({async send(method) {
	assert.equal(method, 'SystemInfo.getProcessInfo');
	return {processInfo};
}});

it('takes one CDP census and one tree sample; includes /proc-only descendants without inventing CPU', async () => {
	const info = [{id: 2, type: 'renderer', cpuTime: 0}, {id: 1, type: 'browser', cpuTime: 1}];
	let requests = 0, reads = 0;
	const sample = await snapshotProcesses({send(method) { requests++; return client(info).send(method); }}, {
		platform: 'linux', readMemory(pid, {processTypes}) {
			reads++;
			assert.equal(pid, 1);
			assert.deepEqual([...processTypes], [[2, 'renderer'], [1, 'browser']]);
			return {complete: true, issues: [], processes: [
				row(1, 'browser', null, 10, 8, 12), row(2, 'renderer', null, 8, 6, 10),
				{...row(3, 'zygote', null, 5, 3, 7), startTime: '18446744073709551615'},
			]};
		},
	});
	assert.equal(requests, 1);
	assert.equal(reads, 1);
	assert.equal(sample.rootPid, 1);
	assert.equal(sample.memoryComplete, true);
	assert.ok(sample.finishedAtMs >= sample.startedAtMs);
	assert.deepEqual(JSON.parse(JSON.stringify(sample)), sample);
	assert.deepEqual(sample.processes, [
		{...row(1, 'browser', 1, 10, 8, 12), source: 'cdp'},
		{...row(2, 'renderer', 0, 8, 6, 10), source: 'cdp'},
		{...row(3, 'zygote', null, 5, 3, 7), source: 'proc', startTime: '18446744073709551615'},
	]);
});

it('subtracts CPU seconds by identity, sums milliseconds by type, and never sums RSS', () => {
	const a = snapshot(row(3, 'GPU', 1, 8, 4, 12), row(2, 'renderer', 8, 4, 0, 8), row(1, 'renderer', 2, 4, 0, 8));
	const b = snapshot(row(1, 'renderer', 2.125, 7, 3, 11), row(3, 'GPU', 1, 6, 2, 10), row(2, 'renderer', 8.25, 4, 0, 8));
	const change = compareProcesses(a, b);
	assert.deepEqual(change.processes[0], {pid: 1, type: 'renderer', startTime: '1', status: 'matched', cpuMs: 125,
		pssMB: 7, pssDeltaMB: 3, privateMB: 3, privateDeltaMB: 3, rssMB: 11, rssDeltaMB: 3});
	assert.deepEqual(change.byType.renderer, {cpuMs: 375, knownCpuMs: 375, unknownCpuProcesses: 0,
		pssMB: 11, pssDeltaMB: 3, privateMB: 3, privateDeltaMB: 3});
	assert.equal(change.byType.GPU.cpuMs, 0);
	assert.equal(change.byType.GPU.pssDeltaMB, -2);
	assert.deepEqual(change.total, {cpuMs: 375, knownCpuMs: 375, unknownCpuProcesses: 0,
		pssMB: 17, pssDeltaMB: 1, privateMB: 5, privateDeltaMB: 1});
});

it('separates reused PIDs, arrivals, and departures; endpoint footprint still includes churn', () => {
	const a = snapshot(row(1, 'browser', 3, 8, 4, 12), row(2, 'renderer', 1, 10, 8, 12), row(3, 'utility', 1, 6, 2, 10));
	const b = snapshot(row(4, 'GPU', 40, 5, 3, 7), {...row(2, 'renderer', 10, 4, 2, 6), startTime: '99'}, row(1, 'browser', 3.5, 8, 4, 12));
	const change = compareProcesses(a, b);
	assert.deepEqual(change.processes.map(p => [p.pid, p.status, p.cpuMs]), [
		[1, 'matched', 500], [2, 'disappeared', null], [2, 'appeared', null],
		[3, 'disappeared', null], [4, 'appeared', null],
	]);
	assert.equal(change.processes[1].pssMB, null);
	assert.equal(change.processes[2].pssDeltaMB, null);
	assert.equal(change.byType.utility.pssMB, 0);
	assert.equal(change.byType.GPU.pssDeltaMB, 5);
	assert.equal(change.byType.renderer.pssDeltaMB, -6);
	assert.equal(change.byType.renderer.knownCpuMs, null);
	assert.equal(change.total.pssDeltaMB, -7);
	assert.equal(change.total.cpuMs, null);
	assert.equal(change.total.knownCpuMs, 500);
	assert.equal(change.total.unknownCpuProcesses, 4);
});

it('keeps CDP-only rows and reports incomplete memory separately from missing or reset CPU', async () => {
	const info = [{id: 1, type: 'browser', cpuTime: 9}, {id: 2, type: 'renderer', cpuTime: 4}, {id: 3, type: 'GPU'}];
	const a = await snapshotProcesses(client(info), {platform: 'linux', readMemory: () => ({complete: true, issues: [],
		processes: [row(1, 'browser', null, 6, 2, 10), row(3, 'GPU', null, 5, 3, 7)]})});
	assert.equal(a.memoryComplete, false);
	assert.deepEqual(a.issues, [{pid: 2, stage: 'memory', code: 'CDP_PID_NOT_IN_TREE'}]);
	assert.equal(a.processes[1].pssMB, null);
	assert.equal(a.processes[1].cpuSeconds, 4);
	assert.equal(a.processes[2].cpuSeconds, null);
	const b = snapshot(row(1, 'browser', 2, 7, 3, 11), row(2, 'renderer', 4, 4, 2, 6), row(3, 'GPU', 1, 5, 3, 7));
	const change = compareProcesses(a, b);
	assert.equal(change.byType.browser.cpuMs, null, 'decreasing cumulative counter');
	assert.equal(change.byType.GPU.cpuMs, null, 'missing initial counter');
	assert.equal(change.processes[0].cpuIssue, 'counter-decreased');
	assert.equal(change.processes[2].cpuIssue, 'counter-unavailable');
	assert.equal(change.processes[0].pssDeltaMB, 1, 'valid individual reading');
	assert.equal(change.processes[1].status, 'pid-type-match');
	assert.equal(change.total.pssMB, 16);
	assert.equal(change.total.pssDeltaMB, null, 'incomplete baseline');
	assert.equal(change.total.cpuMs, null);
	assert.equal(change.total.knownCpuMs, 0, 'a measured zero, not an unavailable counter');
});

it('retains CPU without /proc and flags weaker identity; a type change is not a match', async () => {
	const sample = (type, cpuTime) => snapshotProcesses(client([{id: 1, type: 'browser', cpuTime}, {id: 2, type, cpuTime}]),
		{platform: 'darwin', readMemory: () => assert.fail('must not read /proc')});
	const a = await sample('renderer', 1), b = await sample('GPU', 1.125);
	assert.equal(b.issues[0].code, 'NOT_LINUX');
	const change = compareProcesses(a, b);
	assert.deepEqual(change.processes.map(p => p.status), ['pid-type-match', 'disappeared', 'appeared']);
	assert.equal(change.byType.browser.cpuMs, 125);
	assert.equal(change.total.pssMB, null);
	assert.equal(change.total.privateDeltaMB, null);
	assert.deepEqual(JSON.parse(JSON.stringify(change)), change);
});
