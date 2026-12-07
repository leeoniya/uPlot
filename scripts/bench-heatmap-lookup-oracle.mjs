import { compileGridAxis } from '../demos/lib/heatmapGrid.js';

// Untimed reference for the gapless lookup fixtures (no zero marker). Paint source
// rectangles directly into a device-pixel array, independent of the blitter's bands.
export function pixelWinners(u, {grid, data}) {
	if (grid.y.zeroBucket) throw Error('Lookup oracle does not model an expanded zero marker');
	const {left, top, width, height} = u.bbox;
	const ox = Math.floor(left), oy = Math.floor(top), right = Math.ceil(left + width), bottom = Math.ceil(top + height);
	const stride = right - ox, ids = new Int32Array(stride * (bottom - oy)).fill(-1);
	function project(key, start, end) {
		const {index, values} = compileGridAxis(grid[key]);
		const raw = values.map(v => u.valToPos(v, key, true));
		const clip = p => Math.min(end, Math.max(start, p));
		const snap = raw.every((p, i) => !i || clip(p) === clip(raw[i - 1]) || Math.abs(p - raw[i - 1]) >= 1);
		return {index, raw, edges: raw.map(p => clip(snap && p > start && p < end ? Math.round(p) : p))};
	}
	const x = project('x', left, left + width), y = project('y', top, top + height);
	const [xs, ys, counts] = data[1];
	for (let i = 0; i < counts.length; i++) {
		const col = x.index(xs[i]), row = y.index(ys[i]);
		const l = x.edges[col], r = x.edges[col + 1], t = y.edges[row + 1], b = y.edges[row];
		if (!(r > l && b > t)) continue;
		let first = Math.floor(l), end = Math.ceil(r);
		const x0 = x.raw[col], x1 = x.raw[col + 1];
		if (x1 - x0 < 1) {
			first = Math.max(first, Math.min(end - 1, Math.floor((x0 + x1) / 2)));
			end = first + 1;
		}
		for (let py = Math.floor(t); py < b; py++) {
			const offset = (py - oy) * stride - ox;
			for (let px = first; px < end; px++) {
				const k = offset + px;
				if (ids[k] < 0 || counts[i] > counts[ids[k]]) ids[k] = i;
			}
		}
	}
	return (px, py) => {
		if (px < left || px > left + width || py < top || py > top + height) return null;
		const ix = Math.min(Math.floor(px), right - 1) - ox, iy = Math.min(Math.floor(py), bottom - 1) - oy;
		const id = ids[iy * stride + ix];
		return id < 0 ? null : id;
	};
}
