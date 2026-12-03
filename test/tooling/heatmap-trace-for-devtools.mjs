import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';

const script = fileURLToPath(new URL('../../scripts/heatmap-trace-for-devtools.mjs', import.meta.url));
function capture(t, {ambiguous, mismatch} = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'heatmap-view-'));
	t.after(() => rmSync(dir, {recursive: true, force: true}));
	const mark = (name, ts) => ({name: 'heatmap:tick:' + name, cat: 'blink.user_timing', pid: 100, tid: 1, ts});
	const paint = (frame, pid = 100) => ({name: 'PrePaint', pid, tid: 1, ts: 1500, args: {data: {frame, isMainFrame: true, isOutermostMainFrame: true}}});
	const traceEvents = [{name: 'TracingStartedInBrowser', args: {}}, mark('input', 1000), paint('page'), paint('other-renderer', 101), mark('end', 2000)];
	if (ambiguous) traceEvents.push(paint('other-page'));
	const bytes = gzipSync(JSON.stringify({traceEvents, metadata: {id: JSON.rawJSON('18446744073709551614')}}));
	const report = {url: 'http://localhost/demos/heatmap-cells.html', kind: 'slider', trace: {compressedBytes: bytes.length,
		window: {pid: 100, tid: 1, startUs: mismatch ? 999 : 1000, endUs: 2000}}};
	const input = join(dir, 'sample.trace.json.gz'), output = join(dir, 'sample.devtools.json');
	writeFileSync(input, bytes);
	writeFileSync(join(dir, 'sample.json'), JSON.stringify(report));
	return {run: () => spawnSync(process.execPath, [script, input], {encoding: 'utf8'}), traceEvents, bytes, input, output, report};
}

it('adds only the observed frame to a new viewer copy, preserving large trace IDs', t => {
	const {run, traceEvents, bytes, input, output, report} = capture(t), {status, stderr} = run();
	assert.equal(status, 0, stderr);
	const text = readFileSync(output, 'utf8');
	assert.match(text, /"id":18446744073709551614\b/);
	traceEvents[0].args.data = {frames: [{frame: 'page', processId: 100, url: report.url, name: '', isOutermostMainFrame: true, isInPrimaryMainFrame: true}]};
	assert.deepEqual(JSON.parse(text).traceEvents, traceEvents);
	assert.deepEqual(readFileSync(input), bytes);
	assert.match(run().stderr, /EEXIST/);
});

for (const [opts, expected] of [[{ambiguous: true}, /2 outermost frame IDs/], [{mismatch: true}, /does not match the recording/]]) {
	it(`refuses to infer a frame: ${expected.source}`, t => {
		const {run, output} = capture(t, opts), {status, stderr} = run();
		assert.notEqual(status, 0);
		assert.match(stderr, expected);
		assert.equal(existsSync(output), false);
	});
}
