import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import uPlot from '../../src/uPlot.js';
import { heatmapPlugin } from '../../demos/lib/heatmapPlugin.js';
import { applyHeatmapFrame } from '../helpers/heatmap-frames.mjs';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';

const axis = bins => ({start: 0, step: 1, bins, align: 1});
const frame = (x, y, xs, ys, counts) => ({grid: {x, y}, data: [null, [xs, ys, counts]]});
const exactRange = (u, min, max) => [min, max];
const clear = [0, 0, 0, 0], low = [0, 0, 255, 255], high = [255, 0, 0, 128];

async function mount(t, initial, options = {}, chart = {}, transfers) {
	installRasterCanvas(t, transfers);
	const hovered = [];
	const plugin = heatmapPlugin({colors: ['blue', 'rgba(255,0,0,0.5)'], colorDomain: [1, 9],
		onHover: (u, idx) => hovered.push(idx), ...options});
	const u = new uPlot({mode: 2, width: 2, height: 2, pxRatio: 1, padding: [0, 0, 0, 0],
		axes: [{show: false}, {show: false}], series: [{}, {}], legend: {show: false},
		scales: {x: {time: false, range: exactRange}, y: {range: exactRange}}, plugins: [plugin], ...chart,
	}, null, document.body);
	t.after(() => u.destroy());
	applyHeatmapFrame(u, plugin, initial);
	await Promise.resolve();

	function pixel(x, y) {
		return Array.from(u.ctx.getImageData(x, y, 1, 1).data);
	}

	// A point in the displayed canvas pixel, not the nearest source anchor.
	function hover(x, y, expected, dx = .5, dy = .5) {
		const canvas = u.ctx.canvas;
		u.setCursor({left: (x + dx) * u.width / canvas.width - parseFloat(u.over.style.left),
			top: (y + dy) * u.height / canvas.height - parseFloat(u.over.style.top)});
		assert.equal(u.cursor.idxs[1], expected, `selected source at pixel (${x}, ${y})`);
		assert.equal(hovered.at(-1), expected, `onHover at pixel (${x}, ${y})`);
	}

	return {u, plugin, pixel, hover, hovered};
}

function collidingFrame() {
	// The three largest counts share a palette entry; only their raw values order them.
	return frame(axis(4), axis(4), [0, 0, 0, 1, 1, 2, 3], [0, 1, 3, 0, 1, 0, 1],
		new Float64Array([7.25, 7.5, 1, 7.375, 1, 2, 1]));
}

it('preserves source winners when X, Y, or both axes collapse on resize', async t => {
	const f = collidingFrame();
	const {u, pixel, hover} = await mount(t, f);
	const _ = null;
	// Top-to-bottom destination rows; entries are indices into the original sparse columns.
	const full = [[2, _, _, _], [_, _, _, _], [1, 4, _, 6], [0, 3, 5, _]];
	for (const rows of [
		[[2, _], [1, 5]],
		[[2, _, _, _], [1, 3, 5, 6]],
		[[2, _], [_, _], [1, 6], [3, 5]],
		full,
		full.flatMap(row => Array(3).fill(row.flatMap(idx => [idx, idx]))), // Stretch 2× horizontally and 3× vertically.
		[[2, _, _], [1, 4, 6], [1, 3, 6]], // X centers map to 0, 1, 1, 2; Y bin 1 still overlaps the bottom two rows.
		[[2, _], [1, 5]],
	]) {
		u.setSize({width: rows[0].length, height: rows.length});
		await Promise.resolve();
		for (const [y, row] of rows.entries()) {
			for (const [x, idx] of row.entries()) {
				assert.deepEqual(pixel(x, y), idx == null ? clear : f.data[1][2][idx] >= 5 ? high : low,
					`paint at (${x}, ${y}) on ${u.width}×${u.height}`);
				hover(x, y, idx);
			}
		}
	}
});

it('leaves a blank column between subpixel X centers when the gap is suppressed', async t => {
	let gap = 1/32;
	const f = frame(axis(8), axis(1), [1, 3, 4], [0, 0, 0], [1, 7.25, 7.5]);
	const {u, pixel, hover} = await mount(t, f, {cellGap: () => gap}, {width: 5, height: 4});
	// Bins 1 and 3 reach into column 1 from opposite sides. After insets they cover 15/64 + 7/64.
	assert.deepEqual(pixel(1, 1), [255, 0, 0, 44]); // 128 × 22/64, colored by bin 3.
	hover(1, 1, 1);

	gap = 1; // Too large for a 5/8-pixel bin: the effective gap is zero.
	u.redraw();
	await Promise.resolve();
	// Centers are 15/16, 35/16, 45/16. Bin 4 beats bin 3 on raw count despite their identical color.
	for (let y = 0; y < 4; y++) {
		for (const [x, color, idx] of [[0, low, 0], [1, clear, null], [2, high, 2]]) {
			assert.deepEqual(pixel(x, y), color, `paint at (${x}, ${y})`);
			hover(x, y, idx);
		}
	}
});

it('clips subpixel X centers without collapsing one-pixel or wider bins at zoom edges', async t => {
	const x = {start: 1, align: 1, bins: 4, factor: 2};
	const f = frame(x, axis(2), [1, 2, 4, 8], [1, 0, 1, 0], [9, 1, 1, 9]);
	const {u, pixel, hover} = await mount(t, f, {}, {width: 2, height: 2, pxRatio: 2});
	u.setScale('x', {min: 1.75, max: 9.75});
	await Promise.resolve();
	// Across four device pixels the edges are -3/8, 1/8, 9/8, 25/8, 57/8.
	// Top: the half-pixel bin still touches column 0 with its center outside; the two-pixel bin overlaps columns 1–3.
	// Bottom: the one-pixel bin straddles 0 and 1; the four-pixel bin retains its clipped sliver in 3.
	for (const [y, row] of [[0, [0, 2, 2, 2]], [2, [1, 1, null, 3]]]) {
		for (const [x, idx] of row.entries()) {
			assert.deepEqual(pixel(x, y), idx == null ? clear : idx === 0 || idx === 3 ? high : low, `paint at (${x}, ${y})`);
			hover(x, y, idx);
		}
	}
});

it('reports a repainted winner on the next cursor update and clears hidden or empty hits', async t => {
	const f = collidingFrame();
	const {u, plugin, pixel, hover, hovered} = await mount(t, f);
	hover(0, 1, 1);
	u.setSeries(1, {show: false});
	await Promise.resolve();
	assert.deepEqual(pixel(0, 1), clear);
	hover(1, 1, null);
	assert.equal(u.series[1].dataIdx(u, 1), null);
	assert.equal(u.series[1].points.bbox(u, 1).width, 0);
	u.setSeries(1, {show: true});
	await Promise.resolve();
	hover(0, 1, 1);

	const beforePaint = hovered.length;
	f.data[1][2].set([1, 2, 1, 3]);
	u.redraw();
	await Promise.resolve();
	assert.deepEqual(pixel(0, 1), low);
	assert.equal(hovered.length, beforePaint, 'a paint-only redraw does not call onHover');
	assert.equal(u.cursor.idxs[1], 1, 'redraw leaves the native cursor selection alone');
	hover(0, 1, 3, .25);
	assert.deepEqual(plugin.cellAt(hovered.at(-1)), {x0: 1, x1: 2, y0: 0, y1: 1, count: 3});

	f.data[1][2][1] = 3;
	applyHeatmapFrame(u, plugin, f);
	await Promise.resolve();
	hover(0, 1, 1); // Equal maxima keep the first source, not the previous winner.
	assert.deepEqual(plugin.cellAt(1), {x0: 0, x1: 1, y0: 1, y1: 2, count: 3});

	applyHeatmapFrame(u, plugin, frame(axis(4), axis(4), [], [], []));
	await Promise.resolve();
	hover(1, 1, null);
	assert.equal(u.series[1].dataIdx(u, 1), null);
	assert.equal(u.series[1].points.bbox(u, 1).width, 0);
	assert.equal(plugin.cellAt(null), null);
	for (const x of [0, 1]) for (const y of [0, 1]) {
		assert.deepEqual(pixel(x, y), clear);
		hover(x, y, null);
	}

	const next = frame(axis(2), axis(2), [1], [1], [9]);
	applyHeatmapFrame(u, plugin, next);
	await Promise.resolve();
	assert.equal(u.data[1], next.data[1]);
	assert.deepEqual(pixel(1, 0), high);
	hover(1, 0, 0);
	assert.deepEqual(plugin.cellAt(0), {x0: 1, x1: 2, y0: 1, y1: 2, count: 9});
});

it('keeps cell gaps transparent on both axes and recolors the current frame', async t => {
	let palette = ['blue', 'rgba(255,0,0,0.5)'];
	const f = frame(axis(2), axis(2), [0, 0, 1], [0, 1, 1], [1, 9, 1]);
	const {u, pixel, hover} = await mount(t, f, {cellGap: 2, colors: () => palette}, {width: 120, height: 120});
	assert.deepEqual(pixel(58, 30), high);
	assert.deepEqual(pixel(61, 30), low);
	assert.deepEqual(pixel(30, 58), high);
	assert.deepEqual(pixel(30, 61), low);
	for (const seam of [59, 60]) {
		assert.deepEqual(pixel(seam, 30), clear, 'vertical gap');
		assert.deepEqual(pixel(30, seam), clear, 'horizontal gap');
	}
	// Gaps are paint-only: each side still selects its own source cell.
	hover(59, 30, 1);
	assert.deepEqual(u.series[1].points.bbox(u, 1), {left: 1, top: 1, width: 58, height: 58});
	hover(60, 30, 2);
	hover(30, 60, 0);
	palette = ['#00ff00', '#0000ff'];
	u.redraw();
	await Promise.resolve();
	assert.deepEqual(pixel(30, 30), low);
	hover(30, 30, 1);
	assert.deepEqual(pixel(30, 90), [0, 255, 0, 255]);
	assert.deepEqual(pixel(90, 90), clear);
	hover(90, 90, null);
});

it('shows fractional CSS gaps on both axes without changing interior colors', async t => {
	let gap = 0;
	const f = frame(axis(2), axis(2), [0, 0, 1], [0, 1, 1], [1, 9, 1]);
	const {u, pixel, hover} = await mount(t, f, {cellGap: () => gap}, {width: 120, height: 120});
	for (const dpr of [1, 1.25, 2]) {
		u.setPxRatio(dpr);
		const mid = 60 * dpr;
		for (gap of [.25, .5, .75, 1, 0]) {
			u.redraw();
			await Promise.resolve();
			const side = 1 - gap * dpr / 2;
			const alpha = (a, fraction) => new Uint8ClampedArray([a * fraction])[0];
			assert.equal(pixel(mid - 1, 10)[3], alpha(128, side), `vertical gap ${gap} at DPR ${dpr}`);
			assert.equal(pixel(10, mid)[3], alpha(255, side), 'horizontal gap');
			assert.equal(pixel(mid - 1, mid - 1)[3], alpha(128, side * side), 'gutter intersection');
			assert.deepEqual(pixel(10, 10), high);
			hover(mid - 1, 10, 1);
		}
	}

	// A seam at 60.5 splits one pixel between two cells. Only occupied cells contribute opacity.
	u.setPxRatio(1);
	u.setSize({width: 121, height: 120});
	gap = .5;
	u.redraw();
	await Promise.resolve();
	assert.deepEqual(pixel(60, 10), [255, 0, 0, 64], 'two quarter-pixel fills, colored by the peak');
	hover(60, 10, 1);
	assert.deepEqual(pixel(60, 90), [0, 0, 255, 64], 'one quarter-pixel fill next to a missing cell');
	assert.deepEqual(pixel(61, 90), clear);
});

it('keeps both insets on a subpixel corner after a zoom past clipped bins', async t => {
	const grid = axis(100), bins = [3, 62, 75];
	const {u, pixel, hover} = await mount(t, frame(grid, grid, bins, bins, [9, 1, 9]),
		{cellGap: .25}, {width: 160, height: 160});
	const min = 63 - 1/16;
	for (const key of ['x', 'y']) u.setScale(key, {min, max: min + 16});
	await Promise.resolve();
	// Bin 62 has 0.625 px on each axis before the two 0.125 px insets.
	assert.deepEqual(pixel(0, 159), [0, 0, 255, Math.round(255 * .375 ** 2)]);
	hover(0, 159, 1);
});

it('uploads compact bands once and clears reused strips on repaint and resize', async t => {
	const x = axis(40), y = axis(24);
	const full = frame(x, y, [3, 36], [4, 19], [1, 9]);
	const removed = frame(x, y, [36], [19], [9]);
	const large = {width: 560, height: 288}, small = {width: 400, height: 264};
	const transfers = {uploads: [], blits: []};
	const {u, plugin, pixel, hover} = await mount(t, full, {cellGap: .5}, large, transfers);

	function check(hasPatch) {
		const uploads = transfers.uploads.splice(0), blits = transfers.blits.splice(0);
		assert.equal(uploads.length, 1, 'one putImageData per draw');
		const [{canvas: surface, width, height}] = uploads;
		// Integer-sized cells need at most two fractional edge texels and one interior per axis.
		assert.ok(width > 0 && width <= 3 * x.bins, `dirty upload width: ${width}`);
		assert.ok(height > 0 && height <= 3 * y.bins, `dirty upload height: ${height}`);
		const plot = u.ctx.canvas, bridge = blits.find(b => b.source === surface)?.canvas;
		assert.ok(bridge && bridge !== plot && bridge !== surface, 'uploaded texels go to an intermediate canvas');
		const first = blits.filter(b => b.source === surface && b.canvas === bridge).length;
		const second = blits.filter(b => b.source === bridge && b.canvas === plot).length;
		assert.ok(first > 1 && second > 1 && first * second > 128, 'both axes use strip blits');

		const cw = u.width / x.bins, ch = u.height / y.bins;
		function sample(col, row, dx, dy, color, idx) {
			const px = col * cw + dx, py = (y.bins - 1 - row) * ch + dy;
			assert.deepEqual(pixel(px, py), color, `paint at (${px}, ${py}) on ${u.width}×${u.height}`);
			hover(px, py, idx);
		}
		sample(3, 4, 2, 2, hasPatch ? low : clear, hasPatch ? 0 : null);
		sample(36, 19, 2, 2, high, hasPatch ? 1 : 0);
		// A quarter-pixel inset on both edges leaves 3/4 × 3/4 of the corner painted.
		sample(36, 19, 0, 0, [255, 0, 0, 72], hasPatch ? 1 : 0);
		return bridge;
	}

	const bridge = check(true);
	applyHeatmapFrame(u, plugin, removed);
	await Promise.resolve();
	assert.equal(check(false), bridge, 'same-size frame reuses the intermediate canvas');
	for (const size of [small, large]) {
		u.setSize(size);
		await Promise.resolve();
		check(false);
	}
	applyHeatmapFrame(u, plugin, full);
	await Promise.resolve();
	check(true);
	u.redraw();
	await Promise.resolve();
	check(true);
});

it('matches occupied pixel area across fractional plot edges and two-axis resizes', async t => {
	const cols = 17, rows = 9, xs = [], ys = [];
	for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
		if ((x + y) % 4) { xs.push(x); ys.push(y); }
	}
	const f = frame(axis(cols), axis(rows), xs, ys, xs.map(() => 1));
	const {u} = await mount(t, f, {cellGap: .25}, {pxRatio: 1.25, padding: [2, 3, 4, 5]});
	for (const [width, height] of [[183, 129], [159, 177]]) {
		u.setSize({width, height});
		await Promise.resolve();
		const {canvas} = u.ctx, w = canvas.width, h = canvas.height;
		const gx = .125 * w / width, gy = .125 * h / height;
		const area = new Float64Array(w * h);
		for (let i = 0; i < xs.length; i++) {
			const l = u.valToPos(xs[i], 'x', true) + gx, r = u.valToPos(xs[i] + 1, 'x', true) - gx;
			const t = u.valToPos(ys[i] + 1, 'y', true) + gy, b = u.valToPos(ys[i], 'y', true) - gy;
			for (let y = Math.floor(t); y < b; y++) for (let x = Math.floor(l); x < r; x++)
				area[y * w + x] += (Math.min(x + 1, r) - Math.max(x, l)) * (Math.min(y + 1, b) - Math.max(y, t));
		}
		const {data} = u.ctx.getImageData(0, 0, w, h);
		for (let i = 0; i < area.length; i++)
			assert.ok(Math.abs(data[i * 4 + 3] - area[i] * 255) <= .501, `alpha at (${i % w}, ${Math.floor(i / w)})`);
	}
});

it('expands the zero marker without changing its source interval or painting the spacers', async t => {
	const y = {start: -2, bins: 3, align: 1, factor: 2, nearZero: [-1, 1], zeroBucket: [-.02, .02]};
	const f = frame(axis(1), y, [0, 0, 0], [-2, -.02, 1], [1, 9, 1]);
	const {u, plugin, pixel, hover} = await mount(t, f, {zeroHeight: 6}, {width: 10, height: 40});
	for (const [py, idx, color] of [[3, 2, low], [16, null, clear], [17, 1, high], [22, 1, high], [23, null, clear], [36, 0, low]]) {
		assert.deepEqual(pixel(5, py), color);
		hover(5, py, idx);
	}
	hover(5, 20, 1);
	assert.deepEqual(plugin.cellAt(1), {x0: 0, x1: 1, y0: -.02, y1: .02, count: 9});
	u.setSeries(1, {show: false});
	await Promise.resolve();
	assert.deepEqual(pixel(5, 20), clear);
	hover(5, 20, null);
	u.setSeries(1, {show: true});
	await Promise.resolve();
	assert.deepEqual(pixel(5, 20), high);
	hover(5, 20, 1);
});

it('clips zoomed nonuniform rows at fractional DPR without shifting painted or hovered cells', async t => {
	const y = {start: 1, bins: 3, align: 1, factor: 2}; // Source edges: 1, 2, 4, 8.
	const f = frame(axis(4), y, [0, 0, 1, 2, 3], [1, 4, 2, 4, 2], [1, 9, 1, 9, 9]);
	const {u, plugin, pixel, hover} = await mount(t, f, {}, {width: 43, height: 33, pxRatio: 1.25, padding: [3, 4, 5, 6]});
	u.setScale('x', {min: .5, max: 2.5});
	u.setScale('y', {min: 1.5, max: 5.5});
	await Promise.resolve();
	for (const [vx, vy, idx, color] of [[.7, 1.75, 0, low], [.7, 2.25, null, clear], [.7, 4.3, 1, high],
		[1.5, 3.8, 2, low], [2.3, 4.8, 3, high]]) {
		const px = Math.floor(u.valToPos(vx, 'x', true)), py = Math.floor(u.valToPos(vy, 'y', true));
		assert.deepEqual(pixel(px, py), color, `paint at data (${vx}, ${vy})`);
		hover(px, py, idx);
	}
	assert.deepEqual(plugin.cellAt(3), {x0: 2, x1: 3, y0: 4, y1: 8, count: 9}, 'clipping does not truncate source bounds');
	const {left, top, width, height} = u.bbox;
	const edgeY = Math.floor(u.valToPos(1.75, 'y', true));
	// The rounded canvas is 54×41, so neither CSS-to-canvas ratio is exactly 1.25.
	// Probe just inside a miss on each seam; using nominal DPR selects its neighbor.
	const seamX = Math.round(u.valToPos(1, 'x', true)), seamY = Math.round(u.valToPos(2, 'y', true));
	hover(seamX, edgeY, null, .01);
	hover(Math.ceil(left) + 1, seamY - 1, null, .5, .99);
	assert.deepEqual(pixel(Math.ceil(left), edgeY), low);
	assert.ok(pixel(Math.floor(left), edgeY)[3] < 255, 'the half-pixel plot edge clips an otherwise opaque cell');
	const lastX = Math.ceil(left + width) - 1, middleY = Math.floor(u.valToPos(3, 'y', true));
	assert.deepEqual(pixel(lastX, middleY), clear, 'a fully clipped high-count cell cannot win the border pixel');
	hover(lastX, middleY, null);
	for (const [px, py] of [[Math.floor(left) - 1, Math.ceil(top) + 2], [Math.ceil(left + width), Math.ceil(top) + 2],
		[Math.ceil(left) + 2, Math.floor(top) - 1], [Math.ceil(left) + 2, Math.ceil(top + height)]]) {
		assert.deepEqual(pixel(px, py), clear, 'nothing paints into the plot padding');
		hover(px, py, null);
	}
});

it('paints and hits clipped geometric bins across rounded seams on wide and tall plots', async t => {
	const x = {start: 1, align: 1, bins: 21, factor: 1.13}, y = {...x, bins: 17, factor: 1.18};
	const xs = [], ys = [], counts = [], ids = [];
	for (let col = 0; col < x.bins; col++) {
		for (let row = 0; row < y.bins; row++) {
			if ((3 * col + 5 * row) % 13 === 0) continue;
			ids[col * y.bins + row] = counts.length;
			xs.push(x.factor ** col);
			ys.push(y.factor ** row);
			counts.push((col + row) % 2 ? 9 : 1);
		}
	}
	const wide = {width: 231, height: 125}, tall = {width: 137, height: 225};
	const transfers = {uploads: [], blits: []};
	const {u, hover} = await mount(t, frame(x, y, xs, ys, counts), {}, {...wide, padding: [5, 11, 7, 9]}, transfers);
	u.setScale('x', {min: x.factor ** 2.3, max: x.factor ** (x.bins - 3.4)});
	u.setScale('y', {min: y.factor ** 1.7, max: y.factor ** (y.bins - 3.6)});
	for (const size of [wide, tall]) {
		transfers.blits.length = 0;
		u.setSize(size);
		await Promise.resolve();
		const {left, top, width, height} = u.bbox;
		const bridge = transfers.blits[0].canvas;
		assert.notEqual(bridge, u.ctx.canvas);
		assert.equal(bridge.width >= width, size === tall, 'the tall plot expands X first');
		assert.equal(bridge.height >= height, size === wide, 'the wide plot expands Y first');
		// Each full bin spans more than one pixel. Its rounded edges assign each pixel
		// to the source interval containing the pixel center, independent of any blits.
		const binsAt = (key, factor, offset, length) => Array.from({length}, (_, i) =>
			Math.floor(Math.log(u.posToVal(offset + i + .5, key, true)) / Math.log(factor)));
		const cols = binsAt('x', x.factor, left, width), rows = binsAt('y', y.factor, top, height);
		const rgba = u.ctx.getImageData(left, top, width, height).data, expected = new Uint8ClampedArray(width * 4);
		for (let py = 0; py < height; py++) {
			for (let px = 0; px < width; px++) {
				const id = ids[cols[px] * y.bins + rows[py]] ?? null;
				expected.set(id == null ? clear : counts[id] === 1 ? low : high, px * 4);
				// Cross every X seam on sample rows and every Y seam on sample columns.
				if ((py % 23 === 0 && cols[px] !== cols[px - 1]) || (px % 31 === 0 && rows[py] !== rows[py - 1]))
					hover(left + px, top + py, id);
			}
			assert.deepEqual(rgba.subarray(py * expected.length, (py + 1) * expected.length), expected,
				`painted row ${py} on ${width}×${height} plot`);
		}
	}
});
