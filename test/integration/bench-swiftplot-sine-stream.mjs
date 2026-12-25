import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'node:test';
import {runInNewContext} from 'node:vm';
import {withSeededRandom} from '../../scripts/withSeededRandom.mjs';

// Capture the first four frames at the chart API boundary, without loading either vendor.
async function frames(path, vendor) {
	const html = readFileSync(new URL(path, import.meta.url), 'utf8');
	const code = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), m => m[1]).join('\n')
		.replace(/^\s*import \{[^}]+\} from '[^']+';/m, '');
	const result = [];
	let next;
	await withSeededRandom(() => {
		runInNewContext(code, {...vendor(result), Math, Date: {now: () => 1700000000123},
			document: {body: {}, getElementById: () => ({})}, requestAnimationFrame: fn => { next = fn; }});
		for (let i = 0; i < 3 && result.length < 4; i++) next();
	});
	assert.equal(result.length, 4);
	return result;
}

it('streams the same timestamps and six rolling series as the uPlot sine demo', async () => {
	const expected = await frames('../../demos/sine-stream.html', result => {
		const capture = data => result.push(Array.from(data, (col, i) => Array.from(col, v => i === 0 ? v * 1000 : v)));
		return {uPlot: class {
			constructor(options, data) { capture(data); }
			setData(data) { capture(data); }
		}};
	});
	const actual = await frames('../../bench/SwiftPlot-sine-stream.html', result => {
		let previousX;
		const capture = ({marks}) => {
			assert.equal(marks.length, 12);
			const x = marks[0].x, cols = [Array.from(x)];
			assert.notEqual(x, previousX, 'SwiftPlot detects changed columns by identity');
			previousX = x;
			for (let i = 0; i < marks.length; i += 2) {
				const fill = marks[i], stroke = marks[i + 1];
				assert.equal(fill.type, 'area');
				assert.equal(stroke.type, 'line');
				assert.equal(stroke.join, undefined);
				assert.equal(fill.x, x);
				assert.equal(stroke.x, x);
				assert.equal(fill.y, stroke.y);
				cols.push(Array.from(stroke.y));
			}
			result.push(cols);
		};
		return {area: o => ({...o, type: 'area'}), line: o => ({...o, type: 'line'}),
			time: o => ({...o, type: 'time'}), legend() {}, hover: o => o, plot(host, options) {
				assert.equal(result.length, 0, 'update the existing plot');
				assert.deepEqual([options.width, options.height], [1920, 600]);
				assert.deepEqual(options.x, {type: 'time', label: '', utc: false});
				assert.deepEqual(structuredClone(options.y), {label: '', domain: [-6, 6]});
				capture(options);
				const {snap} = options.use[1], {x} = options.marks[0];
				const second = x[1];
				x[1] = x[0] + 1000;
				assert.equal(snap(x[0] + 900), x[1], 'snap to the nearest timestamp even with uneven spacing');
				x[1] = second;
				return {update(frame) {
					assert.equal(frame.x, undefined);
					assert.equal(frame.y, undefined);
					capture(frame);
				}};
			}};
	});
	assert.deepEqual(actual, expected);
});
