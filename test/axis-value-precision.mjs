import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../scripts/instrument.mjs';
import uPlot from '../src/uPlot.js';
import { numAxisVals } from '../src/opts.js';

const labels = (splits, incr) => numAxisVals(null, splits, 0, 50, incr);
const localized = (values, dec) => {
	const fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
	return values.map(value => fmt.format(value));
};

describe('public decimal precision helper', () => {
	it('returns zero for empty, filtered, or integer-only splits', () => {
		assert.equal(uPlot.numDec([]), 0);
		assert.equal(uPlot.numDec([null, undefined]), 0);
		assert.equal(uPlot.numDec([null, -0, 1, 1000]), 0);
	});

	it('uses the highest precision across the splits', () => {
		assert.equal(uPlot.numDec([0, .25, .5]), 2);
		assert.equal(uPlot.numDec([0, .00025, .0005]), 5);
		assert.equal(uPlot.numDec([-.5, .5]), 1);
		assert.equal(uPlot.numDec([2.25, 3.25]), 2);
		assert.equal(uPlot.numDec([1, 1.125, 2]), 3);
		assert.equal(uPlot.numDec([null, undefined, -.025, .5]), 3);
	});

	it('ignores arithmetic residue without hiding a real fractional part', () => {
		for (const [v, dec] of [
			[.29, 2], [1.005, 3], [.1 + .2, 1], [.3 - .2, 1], [1 + Number.EPSILON, 0],
			[300000000000000.1, 1], [1e-24, 24], [2.5e-32, 33],
		]) {
			assert.equal(uPlot.numDec([v]), dec, String(v));
			assert.equal(uPlot.numDec([-v]), dec, String(-v));
		}
		assert.deepEqual(labels([0, .3 - .2, .2, .1 + .2], .1), ['0.0', '0.1', '0.2', '0.3']);
		assert.equal(uPlot.numDec([1e-12, .1 + .2]), 12);
		assert.equal(uPlot.numDec([.1 + .2, 1e-12]), 12);
		assert.equal(uPlot.numDec([110000000000000, 110000000000000.1]), 1);
	});

	it('preserves significant digits beyond the exact power-of-ten range', () => {
		const values = [1e-33, 2.1237166338267002e-20];
		assert.equal(uPlot.numDec(values), 36);
		assert.equal(uPlot.numDec(values.reverse()), 36);
	});

	it('keeps neighboring visible ticks distinct even across filtered splits', () => {
		for (const [a, b] of [[1, 1 + Number.EPSILON], [.3, .1 + .2], [-.3, -(.1 + .2)]]) {
			for (const values of [[a, null, b], [b, null, a]]) {
				const dec = uPlot.numDec(values);
				assert.notEqual(a.toFixed(dec), b.toFixed(dec));
				const formatted = labels(values, .1);
				assert.notEqual(formatted[0], formatted[2]);
			}
		}
	});

	it('provides one precision for uniformly padded labels', () => {
		const splits = [0, .125, .25, .375];
		const dec = uPlot.numDec(splits);
		assert.equal(dec, 3);
		assert.deepEqual(splits.map(v => uPlot.fmtNum(v, dec)), ['0.000', '0.125', '0.250', '0.375']);
	});

	it('handles scientific notation without formatter precision limits', () => {
		for (const [value, dec] of [[2.5e-24, 25], [1e-32, 32], [1e-200, 200], [Number.MIN_VALUE, 324], [1e21, 0]]) {
			assert.equal(uPlot.numDec([-value, 0, value]), dec);
		}
	});

	it('matches numeric axes when visible precision exceeds 100 places', () => {
		const splits = [0, Number.MIN_VALUE, 1e-101];
		const dec = uPlot.numDec(splits);
		assert.deepEqual(splits.map(v => uPlot.fmtNum(v, dec)), ['0e+0', '5e-324', '1e-101']);
	});

	it('does not mutate splits or require a chart instance', () => {
		const splits = Object.freeze([null, -0, .25, .5]);
		assert.equal(uPlot.numDec(splits), 2);
		assert.deepEqual(splits, [null, -0, .25, .5]);
	});

	it('supports a custom axis formatter as the increment changes', async () => {
		const u = new uPlot({
			width: 500, height: 400, padding: [0, 0, 0, 0],
			legend: {show: false}, cursor: {show: false},
			scales: {x: {time: false}, y: {range: [2, 3]}},
			axes: [{show: false}, {
				incrs: [.25], space: 30,
				filter: (u, splits) => splits.map(v => v == 2.5 ? null : v),
				values: (u, splits) => {
					const dec = uPlot.numDec(splits);
					return splits.map(v => v == null ? '' : `${uPlot.fmtNum(v, dec)} ms`);
				},
			}],
			series: [{}, {}],
		}, [[0, 1], [2, 3]], document.body);
		try {
			await Promise.resolve();
			assert.deepEqual(u.axes[1]._values, ['2.00 ms', '2.25 ms', '', '2.75 ms', '3.00 ms']);
			u.axes[1].incrs = () => [.5];
			u.redraw(false, true);
			await Promise.resolve();
			assert.deepEqual(u.axes[1]._values, ['2 ms', '', '3 ms']);
		}
		finally { u.destroy(); }
	});
});

describe('numeric axis label filtering', () => {
	const identity = { distr: 100, fwd: v => v, bwd: v => v };
	const all = ['0', '25', '50', '75', '100'];
	for (const [name, scale, axis, expected] of [
		['linear scale', {}, {}, all],
		['custom scale', identity, {}, all],
		['custom scale with a filter', identity, { filter: (u, splits) => splits.map(v => v == 50 ? null : v) }, ['0', '25', '', '75', '100']],
	]) {
		it(`shows the expected labels for a ${name}`, async () => {
			const u = new uPlot({
				width: 400, height: 200, padding: [0, 0, 0, 0],
				scales: { x: { time: false }, y: { ...scale, range: [0, 100] } },
				axes: [{ show: false }, { space: 30, incrs: [25], ...axis }],
				series: [{}, {}],
			}, [[0, 1], [0, 100]], document.body);
			try {
				await Promise.resolve();
				assert.deepEqual(u.axes[1]._values, expected);
			}
			finally { u.destroy(); }
		});
	}
});

describe('numeric axis label precision', () => {
	for (const [incr, values, dec] of [
		[.25, [2, 2.25, 2.5, 2.75, 3], 2],
		[.00025, [0, .00025, .0005, .00075, .001], 5],
		[2.5, [0, 2.5, 5], 1],
		[1, [1000, 1001, 1002], 0],
		[1e-12, [-1e-12, 0, 1e-12, 2e-12], 12],
	]) {
		it(`uses consistent decimal places for increment ${incr}`, () => {
			assert.equal(uPlot.numDec(values), dec);
			const actual = labels(values, incr);
			assert.deepEqual(actual, localized(values, dec));
			assert.equal(new Set(actual).size, values.length);
		});
	}

	it('preserves filtered labels and normalizes negative zero', () => {
		assert.deepEqual(labels([null, -0, undefined, .25], .25), ['', ...localized([0], 2), '', ...localized([.25], 2)]);
		assert.deepEqual(labels([], .25), []);
	});

	it('uses only visible split precision, not increment precision', () => {
		assert.deepEqual(labels([0, null, 1], .00025), localized([0], 0).concat('', localized([1], 0)));
		assert.deepEqual(labels([0, .125, .25, .375], 1), localized([0, .125, .25, .375], 3));
	});

	it('preserves fractional endpoints and custom splits finer than their increment', () => {
		assert.deepEqual(labels([-.5, .5], 1), localized([-.5, .5], 1));
		assert.deepEqual(labels([2.25, 3.25], 1), localized([2.25, 3.25], 2));
		assert.deepEqual(labels([1, 1.125, 2], 1), localized([1, 1.125, 2], 3));
		assert.deepEqual(labels([.003, .006, .009], .003), localized([.003, .006, .009], 3));
	});

	it('formats tiny increments through 100 fraction digits', () => {
		for (const [incr, dec] of [[1e-20, 20], [1e-21, 21], [2.5e-24, 25], [1e-32, 32], [1e-100, 100]]) {
			const values = [-incr, 0, incr, incr * 2];
			const actual = labels(values, incr);
			assert.deepEqual(actual, localized(values, dec));
			assert.equal(new Set(actual).size, values.length);
		}
	});

	it('matches English decimal formatting without binary toFixed residue', () => {
		const values = [-1.1, 0, 1e-21, 1.1, 1000];
		const actual = labels(values, 1e-21);
		assert.deepEqual(actual, localized(values, 21));
		assert.notEqual(actual[3], values[3].toFixed(21));
	});

	it('preserves filtered labels and negative zero above 20 fraction digits', () => {
		assert.deepEqual(labels([null, -0, undefined, 1e-100], 1e-100), ['', ...localized([0], 100), '', ...localized([1e-100], 100)]);
	});

	it('uses scientific notation rather than zeros beyond 100 fraction digits', () => {
		for (const incr of [1e-101, 1e-200, Number.MIN_VALUE]) {
			const values = [0, incr, incr * 2];
			assert.deepEqual(labels(values, incr), values.map(value => value.toExponential()));
		}
	});

	it('keeps public and legend formatting at up to three English fraction digits', () => {
		const fmt = new Intl.NumberFormat('en-US');
		assert.equal(uPlot.fmtNum(.00025), fmt.format(.00025));
		assert.equal(uPlot.fmtNum(2.5), fmt.format(2.5));
	});

	it('updates default labels when the selected increment changes', async () => {
		const u = new uPlot({
			width: 500, height: 400, padding: [0, 0, 0, 0],
			legend: { show: false }, cursor: { show: false },
			scales: { x: { time: false }, y: { range: [2, 3] } },
			axes: [{ show: false }, { incrs: [.25], space: 30 }],
			series: [{}, {}],
		}, [[0, 1], [2, 3]], document.body);
		try {
			await Promise.resolve();
			assert.deepEqual(u.axes[1]._values, localized([2, 2.25, 2.5, 2.75, 3], 2));
			u.axes[1].incrs = () => [.5];
			u.redraw(false, true);
			await Promise.resolve();
			assert.deepEqual(u.axes[1]._values, localized([2, 2.5, 3], 1));
		}
		finally { u.destroy(); }
	});

	for (const exact of [true, false]) {
		it(`preserves fractional edge labels for one tick-aware interval (exact ${exact})`, async () => {
			const u = new uPlot({
				width: 500, height: 20, padding: [0, 0, 0, 0],
				legend: { show: false }, cursor: { show: false },
				scales: { x: { time: false }, y: { axis: 1 } },
				axes: [{ show: false }, { exact }], series: [{}, {}],
			}, [[0, 1], [-.2, .2]], document.body);
			try {
				await Promise.resolve();
				assert.equal(u.axes[1]._found[0], .4);
				assert.deepEqual(u.axes[1]._splits, [-.2, .2]);
				assert.deepEqual(u.axes[1]._values, localized([-.2, .2], 1));

				// Fractional endpoints still need a decimal place when the increment is an integer.
				u.setData([[0, 1], [-.2, .3]]);
				await Promise.resolve();
				assert.equal(u.axes[1]._found[0], 1);
				assert.deepEqual(u.axes[1]._splits, [-.5, .5]);
				assert.deepEqual(u.axes[1]._values, localized([-.5, .5], 1));
			}
			finally { u.destroy(); }
		});

		it(`formats tiny tick-aware ranges without duplicate labels (exact ${exact})`, async () => {
			const u = new uPlot({
				width: 500, height: 400, padding: [0, 0, 0, 0],
				legend: { show: false }, cursor: { show: false },
				scales: { x: { time: false }, y: { axis: 1 } },
				axes: [{ show: false }, { exact }], series: [{}, {}],
			}, [[0, 1], [.00013, .00087]], document.body);
			try {
				await Promise.resolve();
				const axis = u.axes[1];
				assert.equal(new Set(axis._values).size, axis._splits.length);
				assert.deepEqual(axis._values, localized(axis._splits, 4));
				let calls = 0;
				axis.values = (self, splits, idx, space, incr) => {
					calls++;
					assert.equal(incr, axis._found[0]);
					return splits.map(value => `custom:${value}`);
				};
				u.redraw(false, true);
				await Promise.resolve();
				assert.equal(calls, 1);
				assert.deepEqual(axis._values, axis._splits.map(value => `custom:${value}`));
			}
			finally { u.destroy(); }
		});
	}
});
