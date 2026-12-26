import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const html = readFileSync(new URL('../demos/axis-label-rotation-line.html', import.meta.url), 'utf8');
const script = html.match(/<script type="module">\s*import uPlot from '\.\.\/src\/uPlot\.js';([^]*?)<\/script>/)[1];
const mount = new Function('uPlot', 'document', 'ResizeObserver', script + '\nreturn u;');

describe('line chart label rotation demo', () => {
	let root, u, width, resize;
	const el = id => root.querySelector('#' + id);

	beforeEach(async () => {
		root = document.createElement('div');
		root.innerHTML = html.match(/<main>[^]*?<\/main>/)[0];
		document.body.appendChild(root);
		width = 1200;
		Object.defineProperty(el('plot'), 'clientWidth', {get: () => width});
		u = mount(uPlot, root, class {
			constructor(callback) { this.callback = callback; }
			observe(target) {
				assert.equal(target, el('plot'));
				resize = this.callback;
			}
		});
		await Promise.resolve();
	});

	afterEach(() => {
		u.destroy();
		root.remove();
	});

	async function input(id, value) {
		const control = el(id);
		control[typeof value === 'boolean' ? 'checked' : 'value'] = value;
		control.dispatchEvent(new Event('input', {bubbles: true}));
		await Promise.resolve();
	}

	it('uses the Y axis width before adding left padding and moves overflow to the right at −45°', async () => {
		const [x, y] = u.axes;
		const [, right, , left] = u._padding;
		const margin = left + y._size;
		assert.equal(x._rotate, 45);
		assert.ok(left > right);
		await input('units', true);
		assert.ok(y._values.every(label => label.endsWith(' meters')));
		assert.ok(u._padding[3] < left);
		assert.equal(u._padding[3] + y._size, margin);
		assert.equal(el('margin').textContent, `Left margin: ${margin}px`);

		await input('rotation', -45);
		assert.equal(x._rotate, -45);
		assert.equal(el('angle').value, '-45°');
		assert.equal(u._padding[3], 12);
		assert.ok(u._padding[1] > right);
		assert.equal(el('right').textContent, `Right padding: ${u._padding[1]}px`);
	});

	it('remeasures labels for each format and both ellipsis positions', async () => {
		const x = u.axes[0];
		const fullHeight = x._size;
		assert.equal(x._values[0], '0 km — Cedar Creek Trailhead');
		await input('format', 'landmark');
		assert.equal(x._values[0], 'Cedar Creek Trailhead');
		assert.ok(x._size < fullHeight);
		await input('max-length', 10);
		assert.equal(x._values[0], 'Cedar Cre…');
		assert.ok(x._values.every(label => label.length <= 10));
		await input('middle-ellipsis', true);
		assert.equal(x._values[0], 'Cedar…head');
		await input('max-length', 1);
		assert.ok(x._values.every(label => label === '…'));
		await input('max-length', 0);
		assert.equal(el('max-length-value').value, 'Off');
		assert.equal(x._values.at(-1), 'North Fork Visitor Center');
		await input('format', 'distance');
		assert.deepEqual(x._values, Array.from({length: 13}, (_, i) => `${i * 2} km`));
	});

	it('keeps both trail endpoints when the plot shrinks or the labels become horizontal', async () => {
		const x = u.axes[0];
		const labels = x._values.slice();
		const height = x._size;
		width = 375;
		resize();
		await Promise.resolve();
		assert.equal(u.width, 480);
		assert.ok(x._values.length < labels.length);
		assert.equal(x._values[0], labels[0]);
		assert.equal(x._values.at(-1), labels.at(-1));
		await input('rotation', 0);
		assert.ok(x._size < height);
		assert.equal(x._values[0], labels[0]);
		assert.equal(x._values.at(-1), labels.at(-1));
	});
});
