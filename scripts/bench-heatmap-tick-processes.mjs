import { readProcessMemory } from './bench-process-memory.mjs';

const sharedSafe = ['pssMB', 'privateMB'];
const perPid = [...sharedSafe, 'rssMB'];
const available = n => Number.isFinite(n) && n >= 0;
const delta = (a, b) => available(a) && available(b) ? b - a : null;

// Use the browser-target CDP connection for an existing local Chrome in the same PID namespace.
// One process list and, on Linux, one bun run bench tree-memory sample. No launch, GC, poll or retry.
// The two sources are not atomic: CDP has no start times to guard against reuse before /proc discovery.
export async function snapshotProcesses(browser, {platform = process.platform, readMemory = readProcessMemory} = {}) {
	const startedAtMs = performance.now();
	const {processInfo} = await browser.send('SystemInfo.getProcessInfo');
	if (!processInfo.length) throw new Error('CDP returned an empty Chrome process list');
	const byPid = new Map(), processTypes = new Map();
	let rootPid = null;
	for (const {id: pid, type, cpuTime} of processInfo) {
		if (!Number.isSafeInteger(pid) || pid <= 0 || !type || byPid.has(pid))
			throw new Error(`Invalid or duplicate CDP process: ${pid} (${type})`);
		if (type.toLowerCase() === 'browser') rootPid = pid;
		processTypes.set(pid, type);
		byPid.set(pid, {pid, type, source: 'cdp', startTime: null, cpuSeconds: available(cpuTime) ? cpuTime : null,
			pssMB: null, privateMB: null, rssMB: null});
	}

	let memoryComplete = false;
	const issues = [];
	if (platform !== 'linux' || rootPid === null)
		issues.push({stage: 'memory', code: platform !== 'linux' ? 'NOT_LINUX' : 'NO_BROWSER_PID'});
	else {
		const memory = await readMemory(rootPid, {processTypes});
		issues.push(...memory.issues);
		const seen = new Set();
		for (const p of memory.processes) {
			seen.add(p.pid);
			const row = byPid.get(p.pid) ?? {pid: p.pid, type: p.type ?? 'unknown', source: 'proc', cpuSeconds: null};
			// The helper clears the role if identity changed during the read. Do not attach a CDP counter to it.
			if (p.type === null) row.cpuSeconds = null;
			row.startTime = p.type === null ? null : p.startTime;
			for (const key of perPid) row[key] = p[key];
			byPid.set(p.pid, row);
		}
		for (const pid of processTypes.keys()) {
			if (!seen.has(pid)) issues.push({pid, stage: 'memory', code: 'CDP_PID_NOT_IN_TREE'});
		}
		memoryComplete = memory.complete && issues.length === 0;
	}
	return {rootPid, startedAtMs, finishedAtMs: performance.now(), memoryComplete, issues,
		processes: [...byPid.values()].sort((a, b) => a.pid - b.pid)};
}

// Decimal MB, as in bench-process-memory. The unsuffixed reading is the after footprint.
// PSS apportions shared pages; private and PSS are alternative views, not additive components.
// RSS includes every shared mapping at full size, so it is intentionally never aggregated.
function footprint(before, after, keys) {
	const result = {};
	for (const key of keys) {
		result[key] = after?.[key] ?? null;
		result[key.replace('MB', 'DeltaMB')] = delta(before?.[key], after?.[key]);
	}
	return result;
}

function processDelta(a, b) {
	const p = b ?? a;
	const status = !a ? 'appeared' : !b ? 'disappeared' : a.startTime != null && b.startTime != null ? 'matched' : 'pid-type-match';
	const seconds = delta(a?.cpuSeconds, b?.cpuSeconds);
	const cpuMs = seconds !== null && seconds >= 0 ? seconds * 1000 : null;
	const row = {pid: p.pid, type: p.type, startTime: p.startTime, status, cpuMs, ...footprint(a, b, perPid)};
	if (a && b && cpuMs === null) row.cpuIssue = seconds === null ? 'counter-unavailable' : 'counter-decreased';
	return row;
}

function summarize(pairs, beforeComplete, afterComplete) {
	let knownCpuMs = 0, unknownCpuProcesses = 0;
	const start = {pssMB: 0, privateMB: 0}, end = {...start};
	for (const {a, b, row} of pairs) {
		if (row.cpuMs === null) unknownCpuProcesses++;
		else knownCpuMs += row.cpuMs;
		for (const key of sharedSafe) {
			// An absent member contributes zero at that boundary, not zero interval CPU.
			if (beforeComplete && a) start[key] += a[key];
			if (afterComplete && b) end[key] += b[key];
		}
	}
	return {cpuMs: unknownCpuProcesses ? null : knownCpuMs, knownCpuMs: unknownCpuProcesses === pairs.length ? null : knownCpuMs,
		unknownCpuProcesses, ...footprint(beforeComplete ? start : null, afterComplete ? end : null, sharedSafe)};
}

// Compare two boundary snapshots from the same browser. CPU is process time (all threads), not
// elapsed interaction latency, GPU execution time, or exclusively work caused by the tick. The window
// includes background work and sampling overhead. Summaries cover observed processes only. An
// appearance/disappearance is a change in the observed roster, not proof of process birth/death.
// Processes living entirely between reads are invisible. Outside Linux, the roster is CDP-only.
// PID+type matching without two Linux start times is best effort; a decreasing counter is unknown.
// A footprint delta is a net change, not peak memory, bytes allocated by the tick, or device memory.
// For layout/style/script/task durations and JS heap change, sample Performance.getMetrics on the
// page session separately. Those durations overlap and must not be added to process CPU.
export function compareProcesses(before, after) {
	const first = new Map(before.processes.map(p => [p.pid, p]));
	const last = new Map(after.processes.map(p => [p.pid, p]));
	const pairs = [], groups = new Map();
	function add(a, b) {
		const row = processDelta(a, b), pair = {a, b, row};
		pairs.push(pair);
		if (!groups.has(row.type)) groups.set(row.type, []);
		groups.get(row.type).push(pair);
	}
	for (const pid of [...new Set([...first.keys(), ...last.keys()])].sort((a, b) => a - b)) {
		const a = first.get(pid), b = last.get(pid);
		if (a && b && (a.type !== b.type || (a.startTime != null && b.startTime != null && a.startTime !== b.startTime))) {
			add(a, null);
			add(null, b);
		}
		else add(a, b);
	}
	// As in bun run bench, do not present a partial memory sample as a complete footprint.
	// Valid individual PID readings remain available even if discovery or another PID read failed.
	const summary = rows => summarize(rows, before.memoryComplete, after.memoryComplete);
	return {processes: pairs.map(p => p.row), byType: Object.fromEntries([...groups].map(([type, rows]) => [type, summary(rows)])),
		total: summary(pairs)};
}
