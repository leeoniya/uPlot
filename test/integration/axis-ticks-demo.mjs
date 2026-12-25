import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import '../../scripts/instrument.mjs';
import { createDemo } from '../../demos/axis-ticks.js';
import { rangeYCount } from '../../src/rangeY.js';

const html = await readFile(new URL('../../demos/axis-ticks.html', import.meta.url), 'utf8');

describe('Y-axis tick comparison demo', () => {
	let root, demo;
	const input = id => root.querySelector(`#${id}`);
	const preset = name => [...root.querySelectorAll('#presets button')].find(b => b.textContent == name);
	const ticks = u => u.axes[1]._splits;

	function change(id, value) {
		input(id).value = value;
		input(id).dispatchEvent(new Event('input'));
	}

	beforeEach(async () => {
		root = document.createElement('div');
		root.innerHTML = html.match(/<main\b[^]*?<\/main>/)[0];
		document.body.appendChild(root);
		demo = createDemo(root);
		await Promise.resolve();
	});

	afterEach(() => {
		demo.destroy();
		root.remove();
	});

	it('compares ordinary ticks with the four gallery configurations on the same samples', () => {
		const [ordinary, auto, exact, padded, paddedExact] = demo.plots;
		assert.equal(root.querySelectorAll('#charts article').length, 5);
		assert.ok(demo.plots.every(u => u.data === ordinary.data));
		assert.equal(ordinary.data[1].length, 17);
		assert.equal(ordinary.scales.y.axis, undefined);
		assert.deepEqual([ordinary.scales.y.min, ordinary.scales.y.max], [100.9, 102.1]);
		assert.deepEqual(demo.plots.slice(1).map(u => u.scales.y.axis), [1, 1, 1, 1]);
		assert.deepEqual([auto, exact, padded, paddedExact].map(ticks), [
			[101, 101.5, 102], [101, 101.5, 102], [100.5, 101.5, 102.5], [100, 102, 104],
		]);
		assert.deepEqual([...root.querySelectorAll('footer strong')].map(el => el.textContent),
			['83.3% used', '100% used', '100% used', '50% used', '25% used']);
	});

	// Move the same 10.16-unit span across zero. At 95px the mixed-sign grid
	// cannot skip alternate ticks because that would remove zero.
	for (const [lo, hi, exact, at95, at96 = at95] of [
		[79.95, 90.11, [60, 80, 100], [75, 85, 95]],
		[-.05, 10.11, [-20, 0, 20], [-10, 0, 10, 20], [-5, 0, 5, 10, 15]],
		[.05, 10.21, [0, 10, 20], [0, 5, 10, 15]],
	]) {
		it(`keeps the expected ticks for ${lo} … ${hi} across 95–96px with 0% and 0.5% padding`, async () => {
			change('min', lo);
			change('max', hi);
			for (const height of [95, 96, 95]) {
				change('height', height);
				await Promise.resolve();
				const auto = height == 95 ? at95 : at96;
				assert.deepEqual(demo.plots.slice(1).map(ticks), [auto, exact, auto, exact], `${height}px`);
			}
		});
	}

	it('sets the inner plot height and keeps exact axes aligned across resizes', async () => {
		const data = demo.plots[0].data;
		for (const h of [30, 75, 96, 157, 158, 160, 600]) {
			change('height', h);
			await Promise.resolve();
			assert.equal(input('height-value').value, `${h} px`);
			for (const u of demo.plots) {
				assert.equal(u.bbox.height / u.pxRatio, h);
				assert.equal(u.data, data);
				if (u.axes[1].exact)
					assert.equal(ticks(u).length, rangeYCount(h) + 1);
			}
		}
		input('heights').querySelector('[value="160"]').click();
		preset('48 … 52').click();
		await Promise.resolve();
		assert.equal(input('height').valueAsNumber, 160);
		assert.deepEqual(ticks(demo.plots[1]), [48, 49, 50, 51, 52]);
	});

	it('applies every preset to all five plots without changing the height', async () => {
		const buttons = root.querySelectorAll('#presets button');
		assert.equal(new Set([...buttons].map(b => b.textContent)).size, 97);
		for (const button of buttons) {
			button.click();
			await Promise.resolve();
			const [lo, hi] = button.textContent.split(' … ').map(Number);
			assert.equal(input('min').valueAsNumber, lo);
			assert.equal(input('max').valueAsNumber, hi);
			assert.equal(button.getAttribute('aria-pressed'), 'true');
			for (const u of demo.plots) {
				assert.equal(u.bbox.height / u.pxRatio, 75);
				assert.equal(Math.min(...u.data[1]), lo);
				assert.equal(Math.max(...u.data[1]), hi);
				if (u.scales.y.axis === 1) {
					assert.equal(ticks(u)[0], u.scales.y.min);
					assert.equal(ticks(u).at(-1), u.scales.y.max);
					if (u.scales.y.min <= 0 && u.scales.y.max >= 0)
						assert.ok(ticks(u).includes(0), `missing zero for ${button.textContent}`);
				}
			}
		}
		preset('12 … 88').click();
		await Promise.resolve();
		assert.deepEqual(ticks(demo.plots[0]), [50]);
		assert.equal(root.querySelector('footer b').textContent, '1 tick');
	});

	it('keeps the last valid data until both custom extrema are valid', async () => {
		const data = demo.plots[0].data;
		change('min', '');
		assert.equal(input('error').hidden, false);
		change('min', 110);
		await Promise.resolve();
		assert.ok(demo.plots.every(u => u.data === data));
		change('min', -1.75);
		change('max', 3.625);
		await Promise.resolve();
		assert.equal(input('error').hidden, true);
		assert.equal(root.querySelector('#presets [aria-pressed="true"]'), null);
		for (const u of demo.plots)
			assert.deepEqual([u.series[1].min, u.series[1].max], [-1.75, 3.625]);
	});
});
