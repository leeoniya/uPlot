import assert from 'node:assert/strict';
import {it} from 'node:test';
import {frames, reference} from '../helpers/sine-stream.mjs';

it('matches the uPlot sine stream with independent columns and reused buffers', async () => {
	const expected = await reference();
	const actual = await frames('bench/SwiftPlot-sine-stream.html', (save, isMutable) => {
		let previous, snapshot;
		const capture = ({marks}) => {
			assert.equal(marks.length, 12);
			const x = marks[0].x, cols = [x];
			for (let i = 0; i < marks.length; i += 2) {
				const fill = marks[i], stroke = marks[i + 1];
				assert.equal(fill.type, 'area');
				assert.equal(stroke.type, 'line');
				assert.equal(stroke.join, undefined);
				assert.equal(fill.x, x);
				assert.equal(stroke.x, x);
				assert.equal(fill.y, stroke.y);
				cols.push(stroke.y);
			}
			cols.forEach((col, i) => {
				const prev = previous?.[i];
				assert.notEqual(col, prev, 'SwiftPlot detects changed columns by identity');
				if (Array.isArray(prev))
					assert.deepEqual(Array.from(prev), snapshot[i], 'the previous array stays unchanged');
				if (isMutable()) {
					assert.ok(ArrayBuffer.isView(col));
					if (ArrayBuffer.isView(prev)) assert.equal(col.buffer, prev.buffer);
				}
				else assert.ok(Array.isArray(col));
			});
			previous = cols;
			snapshot = cols.map(col => Array.from(col));
			save(snapshot);
		};
		return {area: o => ({...o, type: 'area'}), line: o => ({...o, type: 'line'}),
			time: o => ({...o, type: 'time'}), legend() {}, hover: o => o, plot(host, options) {
				assert.equal(previous, undefined, 'update the existing plot');
				assert.deepEqual([options.width, options.height], [1920, 600]);
				assert.deepEqual(options.x, {type: 'time', label: '', utc: false, unit: 'hour', every: 12});
				assert.deepEqual(structuredClone(options.y), {label: '', domain: [-6, 6]});
				const {snap} = options.use[1], {x} = options.marks[0];
				const second = x[1];
				x[1] = x[0] + 1000;
				assert.equal(snap(x[0] + 900), x[1], 'snap to the nearest timestamp even with uneven spacing');
				x[1] = second;
				capture(options);
				return {update(frame) {
					assert.equal(frame.x, undefined);
					assert.equal(frame.y, undefined);
					assert.equal(snap(Infinity), frame.marks[0].x.at(-1), 'snap follows the current window');
					capture(frame);
				}};
			}};
	}, true);
	assert.deepEqual(actual, expected);
});
