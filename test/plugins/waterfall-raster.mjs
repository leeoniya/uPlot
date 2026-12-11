import { it } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/instrument.mjs';
import imagePlugin from '../../demos/waterfall/image-plugin.js';
import { installRasterCanvas } from '../helpers/heatmap-raster-canvas.mjs';

// Each bin has distinct RGB bytes. Alternate omitted alpha and explicit partial alpha.
const palette = Array.from({length: 64}, (_, i) => {
	const rgb = [i + 1, 150 - i, 191 + i];
	return i % 2 ? [...rgb, 93] : rgb;
});

const frame = (width, height, matrix) => [[0, width], [0, height], matrix];

function raster(t, width, height, config = {}, getFirstColumn) {
	const transfers = {uploads: [], blits: []};
	installRasterCanvas(t, transfers);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	const series = {image: true, show: true, colormap: palette, cmin: 0, cmax: palette.length, ...config};
	const u = {
		ctx, bbox: {left: 0, top: 0, width, height}, data: [null, null], series: [{}, series],
		valToPos: (v, key) => key === 'x' ? v : height - v,
	};
	const {hooks} = imagePlugin(getFirstColumn);
	hooks.init(u);

	function draw(data = u.data[1]) {
		u.data[1] = data;
		ctx.clearRect(0, 0, width, height);
		transfers.uploads.length = 0;
		hooks.drawSeries(u, 1);
		return transfers.uploads.reduce((area, upload) => area + upload.width * upload.height, 0);
	}

	function check(rows, colors = palette) {
		for (const [y, row] of rows.entries()) {
			for (const [x, bin] of row.entries()) {
				const [r, g, b, a = 255] = bin == null ? [0, 0, 0, 0] : colors[bin];
				assert.deepEqual(Array.from(ctx.getImageData(x, y, 1, 1).data), [r, g, b, a], `pixel (${x}, ${y})`);
			}
		}
	}
	return {u, series, draw, check};
}

it('paints partial and scrolling column windows and reuses their pixels on redraw and zoom', t => {
	const capacity = 8, height = 2, columns = [];
	let first = 0, next = 0;
	const {u, draw, check} = raster(t, capacity, height, {columnCapacity: capacity},
		() => columns.length === capacity ? first : null);

	function rows() {
		return [0, 1].map(y => Array.from({length: capacity}, (_, x) =>
			x < columns.length ? 2 * (first + x) + y : null));
	}

	function append(count) {
		for (let i = 0; i < count; i++, next++) {
			columns.push([2 * next, 2 * next + 1]);
			if (columns.length > capacity) {
				columns.shift();
				first++;
			}
		}
		const area = draw(frame(columns.length, height, columns));
		check(rows());
		if (count === 1)
			assert.ok(area <= capacity * height / 3, `one new column uploaded ${area} pixels`);
	}

	append(2);
	append(1);
	append(5); // First full window.
	append(1);
	append(6);
	append(2); // Batch straddles the wrap.
	assert.equal(draw(), 0, 'cached redraw uploaded pixels');
	check(rows());

	u.valToPos = (v, key) => key === 'x' ? (v - 2) * 2 : height - v;
	assert.equal(draw(), 0, 'zoom uploaded pixels');
	check(rows().map(row => row.slice(2, 6).flatMap(bin => [bin, bin])));

	u.valToPos = (v, key) => key === 'x' ? v : height - v;
	append(capacity + 3); // No overlap with the last painted window.
	append(1);
});

it('repaints a new stream even when clear and refill share a draw with identical bounds', t => {
	const {draw, check} = raster(t, 3, 2, {columnCapacity: 3}, () => 0);
	draw(frame(3, 2, [[0, 1], [2, 3], [4, 5]]));
	check([[0, 2, 4], [1, 3, 5]]);
	// No intervening empty draw: only the window identity signals a new stream.
	draw(frame(3, 2, [[6, 7], [8, 9], [10, 11]]));
	check([[6, 8, 10], [7, 9, 11]]);
	draw([[], [], []]);
	check([[null, null, null], [null, null, null]]);
});

it('recolors retained columns when the palette or either color bound changes', t => {
	const {draw, check, series} = raster(t, 3, 2, {columnCapacity: 3}, () => 0);
	const reversed = palette.slice().reverse();
	draw(frame(3, 2, [[0, 8], [16, 24], [32, 48]]));
	check([[0, 16, 32], [8, 24, 48]]);
	series.colormap = reversed;
	draw();
	check([[0, 16, 32], [8, 24, 48]], reversed);
	series.cmax = 128;
	draw();
	check([[0, 8, 16], [4, 12, 24]], reversed);
	series.cmin = -128;
	draw();
	check([[32, 36, 40], [34, 38, 44]], reversed);
});

it('paints a row-major matrix without columnCapacity', t => {
	const {draw, check} = raster(t, 3, 2);
	draw(frame(3, 2, [[-1, 2, 31], [7, 48, 65]]));
	check([[0, 2, 31], [7, 48, 63]]);
});
