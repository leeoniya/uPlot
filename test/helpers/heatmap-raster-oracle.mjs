import assert from 'node:assert/strict';

// Reference in destination space. Scan the projected source boxes in original order;
// don't use the painter's compressed bands, source index, or color lookup table.
function sample(boxes, x, y) {
	let winner = null, area = 0;
	for (const box of boxes) {
		if (box.centerX != null && x !== box.centerX) continue;
		const [l, t, w, h] = box.rect;
		const dx = Math.min(x + 1, box.right ?? l + w) - Math.max(x, l);
		const dy = Math.min(y + 1, box.bottom ?? t + h) - Math.max(y, t);
		if (dx > 0 && dy > 0) {
			area += dx * dy;
			if (winner == null || box.count > winner.count) winner = box;
		}
	}
	return {winner, area};
}

export function rasterHit(u, boxes, x, y) {
	const {left, top, width, height} = u.bbox;
	if (x < left || y < top || x > left + width || y > top + height) return null;
	// The inclusive far edge of the plot belongs to its last device pixel.
	return sample(boxes, Math.min(Math.floor(x), Math.ceil(left + width) - 1),
		Math.min(Math.floor(y), Math.ceil(top + height) - 1)).winner?.id ?? null;
}

const named = {steelblue: [70, 130, 180], navy: [0, 0, 128], gold: [255, 215, 0], red: [255, 0, 0],
	blue: [0, 0, 255], black: [0, 0, 0], green: [0, 128, 0], orange: [255, 165, 0]};
const rgb = color => named[color] ?? color.match(/[\d.]+/g).map(Number);
export const pixel = (u, x, y) => Array.from(u.ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data);

// Probe both sides of every device-pixel transition and the interiors between them,
// including unoccupied rows/columns. At a gap, alpha is the sum of the covered areas;
// without a gap the winner fills the pixel, subject only to the plot clip.
export function checkPaint(u, boxes, gapped = false) {
	const {left, top, width, height} = u.bbox;
	function probes(k, start, end) {
		const points = new Set([Math.floor(start), Math.ceil(end) - 1]);
		for (const {rect} of boxes) {
			for (const edge of [rect[k], rect[k] + rect[k + 2]]) {
				for (const p of [Math.floor(edge) - 1, Math.floor(edge), Math.ceil(edge)])
					if (p >= Math.floor(start) && p < end) points.add(p);
			}
		}
		const sorted = [...points].sort((a, b) => a - b);
		for (let i = 1; i < sorted.length; i++) points.add(Math.floor((sorted[i] + sorted[i - 1]) / 2));
		return points;
	}
	const xs = probes(0, left, left + width), ys = probes(1, top, top + height);
	const x0 = Math.floor(left), w = Math.ceil(left + width) - x0;
	for (const y of ys) {
		const {data} = u.ctx.getImageData(x0, y, w, 1);
		for (const x of xs) {
			const {winner, area} = sample(boxes, x, y);
			const clip = (Math.min(x + 1, left + width) - Math.max(x, left)) * (Math.min(y + 1, top + height) - Math.max(y, top));
			const alpha = winner ? Math.min(1, gapped ? area : clip) * 255 : 0;
			const i = (x - x0) * 4, actual = data[i + 3];
			assert.ok(Math.abs(actual - alpha) <= .501, `alpha at (${x}, ${y}): ${actual} vs ${alpha}`);
			if (actual && winner?.color) assert.deepEqual(Array.from(data.subarray(i, i + 3)), rgb(winner.color), `color at (${x}, ${y})`);
		}
	}
}

export function checkEmpty(u) {
	const {width, height} = u.ctx.canvas;
	const {data} = u.ctx.getImageData(0, 0, width, height);
	const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
	for (let i = 0; i < pixels.length; i++) {
		if (pixels[i] !== 0) assert.fail(`empty frame has a nonzero pixel at (${i % width}, ${Math.floor(i / width)})`);
	}
}
