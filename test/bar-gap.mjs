import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import uPlot from './helpers/with-path-cache.mjs';

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, `${message}: ${actual} != ${expected}`);
const data = [[0, 1, 2], [4, 6, 8]];

function checkGap(u, {ori, dir, align, pxRatio, explicit, factor, gap, width}) {
	const bounds = [];
	const positions = data[0].map(v => v + (explicit ? 0.2 : 0));
	u.series[1].width = width;
	const build = uPlot.paths.bars({
		align, size: [factor, Infinity], gap,
		disp: explicit ? {
			x0: {unit: 1, values: () => positions},
			size: {kind: 1, unit: 2, values: () => factor / 5},
		} : undefined,
		each: (u, si, di, ...box) => bounds.push([di, box]),
	});
	build(u, 1, 0, data[0].length - 1);
	assert.equal(bounds.length, 3);
	const [leading, trailing] = typeof gap == 'number' ? [0, gap] : gap;
	const slot = Math.abs(u.valToPos(1, 'x', true) - u.valToPos(0, 'x', true));
	const nominalWidth = slot * factor;
	const totalGap = (leading + trailing) * pxRatio;
	const inset = slot - nominalWidth + totalGap >= 1;
	const outerWidth = inset ? nominalWidth - totalGap : slot + width * pxRatio;
	const direction = dir * (ori == 0 ? 1 : -1);
	const centerShift = inset ? (leading - trailing) * pxRatio / 2 : 0;
	for (const [di, box] of bounds) {
		const center = u.valToPos(positions[di], 'x', true) + align * direction * (nominalWidth / 2 + centerShift);
		const context = `disp ${explicit}, factor ${factor}, gap ${JSON.stringify(gap)}, stroke ${width}, index ${di}`;
		close(box[ori + 2], outerWidth, `outer width (${context})`);
		close(box[ori] + box[ori + 2] / 2, center, `center (${context})`);
	}
}

describe('bar width limits and stroke suppression', () => {
	const short = new Proxy([.01], {
		get(tuple, key) {
			assert.ok(key !== '1' && key !== '2', 'width limit outside the tuple');
			return tuple[key];
		},
	});

	// 20px slots, anchored at x = 20. Expected bounds include any surviving stroke.
	for (const [name, size, gap, width, expectedStroke, left, outer, stroke = 'blue'] of [
		['default size spans 60% of the slot', undefined, 0, 0, 0, 20, 12],
		['minimum defaults to one pixel without reading past the tuple', short, 0, 0, 0, 20, 1],
		['post-gap width suppresses the stroke', [.8], 13, 4, 0, 20, 3],
		['thin bars retain their fill when the stroke has no color', [.8], 13, 4, 0, 20, 3, null],
		['maximum includes the stroke and keeps the leading inset', [.8, 10], [1, 2], 2, 2, 21, 10],
		['maximum suppresses a half-width stroke', [.8, 6], 0, 3, 0, 20, 6],
		['minimum includes the stroke', [.45, Infinity, 10], 0, 2, 2, 20, 10],
		['minimum does not restore a suppressed stroke', [.15, Infinity, 10], 0, 2, 0, 20, 10],
		['maximum alone opens a one-pixel gap', [1, 19], 0, 2, 2, 20, 19],
		['a fractional maximum also includes the stroke', [1, 19.5], 0, 2, 2, 20, 19.5],
		['touching borders share the stroke', [1], 0, 2, 2, 19, 22],
		['subpixel gap retains the shared stroke', [1], [.25, .25], 2, 2, 19, 22],
		['oversized width still stops at the slot', [1.5], 0, 0, 0, 20, 20],
	]) {
		it(name, async () => {
			const u = new uPlot({
				width: 200, height: 200, pxRatio: 1, padding: [0, 0, 0, 0],
				axes: [{show: false}, {show: false}], dom: {uplot: false},
				scales: {x: {time: false, range: [0, 10]}, y: {range: [0, 10]}},
				series: [{}, {paths: () => null, width, pxAlign: 0, fill: 'red', stroke, points: {show: false}}],
			}, data, document.body);
			try {
				await Promise.resolve();
				for (const disp of [undefined, {
					x0: {unit: 1, values: () => data[0]},
					size: {kind: 1, unit: 2, values: () => (size?.[0] ?? .6) / 10},
				}]) {
					const bounds = [];
					const build = uPlot.paths.bars({align: 1, size, gap, disp,
						each: (u, si, di, x, y, w) => bounds.push([x, w]),
					});
					const paths = build(u, 1, 1, 1);
					assert.equal(paths.stroke, expectedStroke ? paths.fill : null);
					if (!expectedStroke)
						assert.equal(paths._fill, width ? stroke ?? 'red' : 'red');
					const [[op, [x, , w]]] = paths.fill.log;
					assert.equal(op, 'rect');
					close(x, left + expectedStroke / 2, 'path left');
					close(w, outer - expectedStroke, 'path width');
					assert.deepEqual(bounds, [[left, outer]]);
				}
			}
			finally { u.destroy(); }
		});
	}
});

it('reprojects full-domain spacing on zoom and refreshes it after same-array data changes', async t => {
	const widths = [];
	const paths = uPlot.paths.bars({size: [1], each: (u, si, di, left, top, width) => { widths[si] = width; }});
	const bars = () => ({paths, width: 0, fill: 'red', points: {show: false}});
	const columns = [[0, 1, 4, 8], [2, undefined, 3, 4], [2, null, 3, 4]];
	const u = new uPlot({
		width: 400, height: 200, pxRatio: 1, padding: [0, 0, 0, 0],
		axes: [{show: false}, {show: false}], dom: {uplot: false},
		scales: {x: {time: false, range: [0, 10]}, y: {range: [0, 5]}},
		series: [{}, bars(), bars()],
	}, columns, document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	assert.deepEqual(widths.slice(1), [160, 40]);
	u.setRange('x', 4, 9);
	await Promise.resolve();
	assert.deepEqual(widths.slice(1), [320, 80]);
	columns[0][1] = 2;
	columns[1][1] = 1;
	u.setData(columns, false);
	u.redraw();
	await Promise.resolve();
	assert.deepEqual(widths.slice(1), [160, 160]);
});

it('reports overlapping outside edges for coincident borders at fractional DPR', async t => {
	const boxes = [];
	const paths = uPlot.paths.bars({size: [1], each: (u, si, di, ...box) => boxes.push(box)});
	const u = new uPlot({
		width: 200, height: 200, pxRatio: 1.5, padding: [0, 0, 0, 0],
		axes: [{show: false}, {show: false}], dom: {uplot: false},
		scales: {x: {time: false, range: [-1, 4]}, y: {range: [0, 10]}},
		series: [{}, {paths, width: 1, stroke: 'blue', fill: 'red', points: {show: false}}],
	}, data, document.body);
	t.after(() => u.destroy());
	await Promise.resolve();
	const [, a, b] = u.series[1]._paths.stroke.log.find(([op]) => op == 'rect');
	close(a[0] + a[2], b[0], 'adjacent path edges coincide');
	const overlap = boxes[0][0] + boxes[0][2] - boxes[1][0];
	close(overlap, 1.5, 'bounds overlap by the canvas stroke width, not the rounded layout inset');
	for (const [i, rect] of [a, b].entries())
		assert.deepEqual(boxes[i], [rect[0] - .75, rect[1] - .75, rect[2] + 1.5, rect[3] + 1.5]);
});

describe('leading and trailing bar gaps', () => {
	for (const ori of [0, 1]) {
		for (const dir of [-1, 1]) {
			for (const align of [-1, 0, 1]) {
				for (const pxRatio of [1, 1.5, 2]) {
					it(`insets the requested edges (orientation ${ori}, direction ${dir}, alignment ${align}, DPR ${pxRatio})`, async () => {
						// Only bar options vary within this cell; keep its DOM and fixed scales.
						const u = new uPlot({
							width: 400, height: 240, pxRatio, padding: [0, 0, 0, 0],
							axes: [], dom: {uplot: false},
							scales: {
								x: {time: false, ori, dir, range: [-1, 4]},
								y: {ori: 1 - ori, range: [0, 10]},
							},
							series: [{}, {paths: () => null, pxAlign: 0, fill: 'red', stroke: 'blue', points: {show: false}}],
						}, data, document.body);
						try {
							await Promise.resolve();
							for (const explicit of align == 1 ? [false, true] : [false]) {
								for (const factor of [0.6, 1]) {
									for (const gap of [0, 0.25, 3, 16, [0, 0], [0, 3], [3, 0], [1.5, 1.5], [2, 6], [6, 2], [0.125, 0.125]]) {
										for (const width of [0, 1, 2])
											checkGap(u, {ori, dir, align, pxRatio, explicit, factor, gap, width});
									}
								}
							}
						}
						finally { u.destroy(); }
					});
				}
			}
		}
	}
});
