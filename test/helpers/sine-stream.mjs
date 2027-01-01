import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {Window} from 'happy-dom';
import {withSeededRandom} from '../../scripts/withSeededRandom.mjs';

class Clock extends Date {
	static now() { return 1700000000123; }
}

export function streamDemo(file, document) {
	const html = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
	const scripts = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
	const code = Array.from(html.matchAll(scripts), m => m[1]).join('\n')
		.replace(/^\s*import \{[^}]+\} from '[^']+';/m, '');
	document.body.innerHTML = html.split('<body>')[1].split('</body>')[0].replace(scripts, '');
	const allocate = document.getElementById('allocate');
	const reuse = document.getElementById('reuse');
	let next;
	return {
		code,
		context: {document, Math, Date: Clock, requestAnimationFrame(callback) {
			assert.equal(next, undefined, 'only one stream frame can be pending');
			next = callback;
		}},
		assertIdle() {
			assert.equal(next, undefined, 'no stream on page load');
			assert.equal(allocate.disabled, false);
			assert.equal(reuse.disabled, false);
		},
		advance(mutable) {
			(mutable ? reuse : allocate).click();
			assert.equal(allocate.disabled, !mutable);
			assert.equal(reuse.disabled, mutable);
			const callback = next;
			next = undefined;
			callback();
			assert.equal(typeof next, 'function', 'the stream continues without another click');
		},
	};
}

// Capture the initial data, consecutive frames in both modes, and a switch back.
export async function frames(file, vendor, mutableFirst = false) {
	const window = new Window();
	const result = [];
	try {
		const demo = streamDemo(file, window.document);
		await withSeededRandom(() => {
			let mutable = false;
			const api = vendor(columns => result.push(structuredClone(columns)), () => mutable);
			runInNewContext(demo.code, {...demo.context, ...api});
			demo.assertIdle();
			assert.equal(result.length, 1, 'draw only the initial data');
			for (const mode of [mutableFirst, mutableFirst, !mutableFirst, !mutableFirst, mutableFirst]) {
				mutable = mode;
				const before = result.length;
				demo.advance(mode);
				assert.equal(result.length, before + 1, 'one update per animation frame');
			}
		});
		return result;
	}
	finally {
		await window.close();
	}
}

export function reference() {
	return frames('demos/sine-stream.html', capture => ({uPlot: class {
		constructor(options, data) {
			assert.deepEqual([...options.scales.y.range], [-6, 6]);
			assert.deepEqual(structuredClone(options.axes), [{space: 300}]);
			this.setData(data);
		}
		setData([xs, ...ys]) { capture([xs.map(t => t * 1000), ...ys]); }
	}}));
}
