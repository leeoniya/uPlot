import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { logApproxLut, prepareHeatmapColorScale } from '../../demos/lib/heatmapColorLut.js';

describe('approximate log color LUT', () => {
	// Representative positive counts from Caddy rates, classic rows, and numeric XY cells.
	for (const [min, max] of [[1 / 285, 406 / 285], [.5, 812.9], [1, 81319]]) {
		it(`bounds error by one color over [${min}, ${max}] for 11–32 colors`, () => {
			const ratio = max / min;
			for (let colors = 11; colors <= 32; colors++) {
				const table = logApproxLut(colors, min, max);
				assert.ok(table);
				const { intervals, directory, blocks, lookup } = table;
				assert.ok(directory instanceof Uint8Array && blocks instanceof Uint8Array);
				assert.equal(directory.length, Math.ceil((intervals + 1) / 64));
				assert.ok(blocks.length <= (2 * colors - 1) * 64);
				assert.equal(lookup(0), 0);
				assert.equal(lookup(min), 0);
				assert.equal(lookup(max), colors - 1);
				assert.equal(lookup(max * 2), colors - 1);
				const logRange = Math.log(ratio);
				const step = logRange / (colors - 1);
				const gap = Math.exp(step / 2) * Math.expm1(step) / (ratio - 1);
				assert.ok(intervals * gap >= 4 - 1e-12, 'four subdivisions of a sufficient grid');
				// Match setup rounding when a transition lies exactly on an integer grid point.
				const positions = Array.from({ length: colors - 1 }, (_, i) => Math.expm1(step * (i + .5)) / Math.expm1(logRange));
				const transitions = positions.map(t => Math.ceil(t * intervals));
				const at = i => blocks[(directory[i >>> 6] << 6) | (i & 63)];
				for (let i = 0; i < blocks.length; i++) {
					assert.ok(blocks[i] < colors);
					if (i % 64) assert.ok(blocks[i] >= blocks[i - 1]);
				}
				// Every directory entry must cover the expected range of colors.
				for (let b = 0, color = 0; b < directory.length; b++) {
					const start = b * 64;
					while (start >= transitions[color]) color++;
					assert.equal(at(start), color);
					while (start + 63 >= transitions[color]) color++;
					assert.equal(at(start + 63), color);
				}
				const check = count => {
					const exact = Math.round(Math.log(count / min) / logRange * (colors - 1));
					const error = lookup(count) - exact;
					if (!(Math.abs(error) <= 1)) assert.fail(`${colors} colors, count ${count}: error ${error}`);
				};
				transitions.forEach((edge, i) => {
					assert.equal(at(edge - 1), i);
					assert.equal(at(edge), i + 1);
					if (i) assert.ok(edge > transitions[i - 1]);
					const threshold = min * Math.exp(step * (i + .5));
					for (const delta of [-1e-12, 0, 1e-12]) check(threshold * (1 + delta));
					const countAt = j => min + (max - min) * j / intervals;
					assert.equal(lookup(countAt(edge - 1e-6)), i);
					check(countAt(edge));
					assert.equal(lookup(countAt(edge + 1e-6)), i + 1);
				});
				for (let i = 1; i < 257; i++) {
					check(min + (max - min) * i / 257);
					check(min * Math.exp(logRange * i / 257));
				}
			}
		});
	}

	it('matches the measured log error and compressed size on sampled generated counts', () => {
		// Seed 1, xGapProbability .02: all four mismatches had count 158/285.
		// scripts/bench-heatmap-log-blocks.mjs checks the full count distribution.
		const min = 1 / 285, max = 392 / 285;
		const table = logApproxLut(24, min, max);
		assert.equal(table.intervals, 8464);
		assert.equal(table.directory.byteLength + table.blocks.byteLength, 2053);
		for (const [source, error] of [[1, 0], [157, 0], [158, -1], [159, 0], [392, 0]]) {
			const count = source / 285;
			const exact = Math.round(Math.log(count / min) / Math.log(max / min) * 23);
			assert.equal(table.lookup(count) - exact, error, `count ${source}/285`);
		}
	});

	it('returns null for constant domains', () => {
		for (const count of [0, 3])
			assert.equal(logApproxLut(24, count, count), null);
	});

	it('does no nonlinear math or typed-array allocation during lookup', () => {
		const table = logApproxLut(24, 1, 392);
		const counts = [1, 2, 3, 50, 120, 392];
		const expected = counts.map(table.lookup);
		const names = ['log', 'log1p', 'exp', 'expm1', 'sqrt', 'cbrt', 'pow'];
		const originals = names.map(name => Math[name]);
		const Uint8 = globalThis.Uint8Array;
		try {
			for (const name of names) Math[name] = () => assert.fail(`lookup called Math.${name}`);
			globalThis.Uint8Array = function() { assert.fail('lookup allocated a typed array'); };
			counts.forEach((count, i) => assert.equal(table.lookup(count), expected[i]));
		}
		finally {
			names.forEach((name, i) => { Math[name] = originals[i]; });
			globalThis.Uint8Array = Uint8;
		}
	});
});

const palette = n => Array.from({ length: n }, (_, i) => `hsl(${i} 80% 50%)`);
const modes = ['linear', 'sqrt', 'cbrt', 'log'];

describe('prepared heatmap color scale', () => {
	it('uses a solid first color for single colors and constant domains, including empty data', () => {
		for (const scale of modes) {
			for (const [colors, min, max] of [[['red'], 1, 10], [['red', 'blue'], 0, 0], [palette(24), 3, 3]]) {
				const { lookup, stops } = prepareHeatmapColorScale(colors, scale, min, max);
				assert.deepEqual(stops, [[0, colors[0]], [1, colors[0]]]);
				assert.deepEqual([min, max, 12].map(lookup), [0, 0, 0]);
			}
		}
	});

	it('inverts each transform for the legend and clamps both ends of the lookup', () => {
		const colors = ['#abc', 'var(--mid)', 'steelblue'];
		for (const [scale, mid] of [['linear', .5], ['sqrt', .25], ['cbrt', .125], ['log', 1 / 11]]) {
			const { lookup, stops } = prepareHeatmapColorScale(colors, scale, 1, 100);
			assert.deepEqual(stops.map(s => s[1]), colors);
			assert.equal(stops[0][0], 0);
			assert.equal(stops[2][0], 1);
			assert.ok(Math.abs(stops[1][0] - mid) < 1e-15);
			assert.deepEqual([.5, 1, 1 + mid * 99, 100, 101].map(lookup), [0, 0, 1, 2, 2]);
		}
	});

	it('switches exactly at every odd-square and odd-cube boundary', () => {
		for (let n = 2; n <= 32; n++) {
			for (const [scale, power] of [['sqrt', 2], ['cbrt', 3]]) {
				const min = 1, max = min + (2 * (n - 1)) ** power;
				const { lookup } = prepareHeatmapColorScale(palette(n), scale, min, max);
				for (let i = 1; i < n; i++) {
					const edge = min + (2 * i - 1) ** power;
					assert.equal(lookup(edge - .25), i - 1);
					assert.equal(lookup(edge), i);
				}
			}
		}
	});

	it('builds only the requested root table and reuses it across domains and palettes', () => {
		const colors = palette(9);
		for (const scale of ['sqrt', 'cbrt']) prepareHeatmapColorScale(palette(8), scale, 0, 1);
		const Uint8 = globalThis.Uint8Array;
		let allocations = 0;
		try {
			globalThis.Uint8Array = class extends Uint8 { constructor(...args) { super(...args); allocations++; } };
			prepareHeatmapColorScale(colors, 'linear', 0, 1);
			prepareHeatmapColorScale(colors, 'log', 1, 2);
			assert.equal(allocations, 0);
			const sqrt = prepareHeatmapColorScale(colors, 'sqrt', 0, 1);
			assert.equal(allocations, 1);
			prepareHeatmapColorScale(colors, 'cbrt', 0, 1);
			assert.ok(allocations > 1);
			const built = allocations;
			for (const scale of ['sqrt', 'cbrt']) {
				const { lookup } = prepareHeatmapColorScale(colors.slice().reverse(), scale, 1, 5);
				assert.equal(lookup(2), scale == 'sqrt' ? 4 : 5);
			}
			assert.equal(sqrt.lookup(.25), 4);
			assert.equal(allocations, built);
		}
		finally { globalThis.Uint8Array = Uint8; }
	});

	it('uses approximate log where supported and direct log outside the LUT limits', () => {
		const approx = logApproxLut(24, 1, 392);
		const { lookup } = prepareHeatmapColorScale(palette(24), 'log', 1, 392);
		// The first true log transition is slightly before its LUT grid point.
		const edge = 392 ** (.5 / 23) + 1e-10;
		assert.equal(lookup(edge), approx.lookup(edge));
		assert.equal(lookup(edge), 0);

		// A domain spanning Caddy-sized rates and numeric XY counts exceeds the grid budget at 24 colors.
		for (const [n, min, max] of [[9, .5, 100], [65, 1, 100], [24, 1 / 285, 81319]]) {
			assert.equal(logApproxLut(n, min, max), null);
			const { lookup, stops } = prepareHeatmapColorScale(palette(n), 'log', min, max);
			for (let i = 0; i < n; i++) {
				assert.equal(lookup(min * (max / min) ** (i / (n - 1))), i);
				assert.equal(lookup(min + (max - min) * stops[i][0]), i);
			}
		}
	});

	it('maps root colors for palettes larger than the root tables', () => {
		const colors = palette(65);
		for (const [scale, count] of [['sqrt', 3], ['cbrt', 2]]) {
			const { lookup } = prepareHeatmapColorScale(colors, scale, 1, 9);
			assert.equal(lookup(count), 32);
			assert.equal(lookup(9), 64);
		}
	});
});
