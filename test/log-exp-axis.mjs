import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';

const minSpace = 48;

function plot(log, range, height, axis) {
	return new uPlot({
		width: 400, height, pxRatio: 1, padding: [0, 0, 0, 0],
		legend: { show: false }, cursor: { show: false },
		scales: { x: { time: false }, y: { distr: 3, log, range } },
		axes: [{ show: false }, { size: 60, space: minSpace, ...axis }],
		series: [{}, {}],
	}, [[0, 1], range], document.body);
}

function checkTicks(u, step, exponents) {
	const { _found: [incr, space], _splits, _values } = u.axes[1];
	assert.equal(incr, step);
	assert.ok(space >= minSpace, `selected spacing ${space} < ${minSpace}`);
	assert.equal(_splits.length, exponents.length);
	assert.equal(_values.length, _splits.length);
	for (const [i, exp] of exponents.entries()) {
		const value = u.scales.y.log ** exp;
		assert.ok(Math.abs(_splits[i] / value - 1) < 1e-12, `split ${i}: expected ${value}, got ${_splits[i]}`);
		assert.ok(_values[i] != null && _values[i] !== '', `missing label for ${value}`);
		if (i > 0) {
			const gap = Math.abs(u.valToPos(_splits[i], 'y') - u.valToPos(_splits[i - 1], 'y'));
			assert.ok(Math.abs(gap - space) < 1e-8, `expected ${space}px between ticks, got ${gap}px`);
		}
	}
}

describe('axis.logExp', () => {
	it('uses only powers of two for log2 exponent steps on resize and zoom', async () => {
		const u = plot(2, [1 / 16, 16], 144, { logExp: true });
		try {
			await Promise.resolve();
			checkTicks(u, 4, [-4, 0, 4]);

			u.setSize({ width: 400, height: 864 });
			await Promise.resolve();
			checkTicks(u, .5, Array.from({ length: 17 }, (_, i) => -4 + i / 2));

			for (const divisor of [4, 8]) {
				u.setScale('y', { min: 1, max: 2 ** (16 / divisor) });
				await Promise.resolve();
				checkTicks(u, 1 / divisor, Array.from({ length: 17 }, (_, i) => i / divisor));
			}
		}
		finally { u.destroy(); }
	});

	it('uses halves, fifths and tenths on log10 and keeps ticks anchored to 1 after zoom', async () => {
		const u = plot(10, [1, 10], 200, { logExp: true });
		try {
			await Promise.resolve();
			checkTicks(u, .5, [0, .5, 1]);

			u.setScale('y', { min: 1.1, max: 6 });
			await Promise.resolve();
			checkTicks(u, .2, [.2, .4, .6]);

			u.setScale('y', { min: 1, max: 10 ** .4 });
			await Promise.resolve();
			checkTicks(u, .1, [0, .1, .2, .3, .4]);

			u.setScale('y', { min: 1, max: 10 ** .1 });
			await Promise.resolve();
			checkTicks(u, .05, [0, .05, .1]);
		}
		finally { u.destroy(); }
	});

	it('selects a new increment when the data span stays constant but the exponent span changes', async t => {
		const u = plot(2, [1, 4], 192, { logExp: true });
		t.after(() => u.destroy());
		await Promise.resolve();
		checkTicks(u, .5, [0, .5, 1, 1.5, 2]);
		u.batch(() => u.setRange('y', 3, 6));
		checkTicks(u, .25, [1.75, 2, 2.25, 2.5]);
	});

	it('includes decimal grid endpoints despite rounding in the source bounds', async () => {
		const range = [10 ** 9.3 * (1 + 2 * Number.EPSILON), 10 ** 9.7 * (1 - 2 * Number.EPSILON)];
		const u = plot(10, range, 210, { logExp: true });
		try {
			await Promise.resolve();
			checkTicks(u, .1, [9.3, 9.4, 9.5, 9.6, 9.7]);
			assert.deepEqual([u.axes[1]._splits[0], u.axes[1]._splits.at(-1)], range);
		}
		finally { u.destroy(); }
	});

	it('omits ticks when distinct bounds round to the same exponent', async () => {
		const range = [2 ** 52, 2 ** 52 + 1];
		const u = plot(2, range, 400, { logExp: true });
		try {
			await Promise.resolve();
			assert.deepEqual([u.scales.y.min, u.scales.y.max], range);
			assert.deepEqual(u.axes[1]._found, [0, 0]);
			assert.deepEqual(u.axes[1]._splits, []);
		}
		finally { u.destroy(); }
	});

	it('emits distinct data values when multiple exponents round to the same subnormal', async () => {
		const range = [Number.MIN_VALUE, 2 * Number.MIN_VALUE];
		const u = plot(2, range, 400, { logExp: true });
		try {
			await Promise.resolve();
			assert.deepEqual(u.axes[1]._splits, range);
		}
		finally { u.destroy(); }
	});

	it('uses custom exponent increments and passes original units to the formatter', async () => {
		let formatted;
		const u = plot(2, [1, 8], 180, {
			logExp: true,
			incrs: (u, idx, min, max) => {
				assert.deepEqual([idx, min, max], [1, 1, 8]);
				return [.75, 1.5];
			},
			values: (self, splits, idx, space, incr) => {
				formatted = { splits, idx, space, incr };
				return splits.map(v => `v=${v}`);
			},
		});
		try {
			await Promise.resolve();
			checkTicks(u, 1.5, [0, 1.5, 3]);
			assert.deepEqual(formatted, { splits: u.axes[1]._splits, idx: 1, space: u.axes[1]._found[1], incr: 1.5 });
			assert.deepEqual(u.axes[1]._values, u.axes[1]._splits.map(v => `v=${v}`));
		}
		finally { u.destroy(); }
	});

	for (const axis of [{}, { logExp: false }]) {
		it(`keeps legacy log10 splits and filtering when logExp is ${axis.logExp ?? 'omitted'}`, async () => {
			const u = plot(10, [1, 10], 200, axis);
			try {
				await Promise.resolve();
				const { _splits, _values } = u.axes[1];
				assert.deepEqual(_splits, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
				assert.deepEqual(_values.filter(Boolean), ['1', '2', '5', '10']);
			}
			finally { u.destroy(); }
		});
	}
});
