import { isArr, retArg0 } from '../utils.js';

export function arrayValue(values, i) {
	return values[i];
}

function discreteValue(values, i) {
	return values[0][values[1][i]];
}

// Select once per rebuild, not once per value.
export function dispReader(kind) {
	return kind == 1 ? retArg0 : kind == 2 ? discreteValue : arrayValue;
}

// Display data outlives pixel geometry. Inputs and callback results are immutable.
// Data or series index changes invalidate the entire chart's cache at once.
export function cacheDisp(u, seriesIdx, facet, prepare) {
	const caches = u._disp ??= [];
	const cache = caches[seriesIdx] ??= new WeakMap();
	let value = cache.get(facet);

	if (value == null) {
		const data = u.mode == 2 ? u.data[seriesIdx] : u.data;
		value = facet.values(u, seriesIdx, 0, data[0].length - 1);
		if (prepare != null)
			value = prepare(value);
		cache.set(facet, value);
	}

	return value;
}

function unaryColor(color) {
	return [[color], 0];
}

function indexColors(colors) {
	const palette = [null];
	const indices = new Uint32Array(colors.length);
	const unique = new Map();

	for (let i = 0; i < colors.length; i++) {
		const color = colors[i];
		if (color != null) {
			let idx = unique.get(color);
			if (idx == null) {
				idx = palette.length;
				unique.set(color, idx);
				palette.push(color);
			}
			indices[i] = idx;
		}
	}

	return [palette, indices];
}

export function cacheColors(u, seriesIdx, facet) {
	return facet == null ? null : cacheDisp(u, seriesIdx, facet, facet.kind == 1 ? unaryColor : facet.kind == 2 ? null : indexColors);
}

function colorIndex(colors, i) {
	// Unary colors use a single index instead of an array.
	return colors[1] === 0 ? 0 : colors[1][i];
}

export function colorAt(colors, i, fallback) {
	return colors == null ? fallback : colors[0][colorIndex(colors, i)];
}

// The primary color identifies the whole fill/stroke combination. Callers supply matched groups.
export function colorPaths(u, seriesIdx, disp, fillStyle, strokeStyle, stroke = true) {
	const fills = cacheColors(u, seriesIdx, disp.fill);
	const strokes = stroke || fills == null ? cacheColors(u, seriesIdx, disp.stroke) : null;
	const primary = fills ?? strokes ?? unaryColor(fillStyle);
	const groups = new Map();
	const byIndex = [];

	// The map preserves paint order and merges duplicate palette entries.
	primary[0].forEach(color => groups.set(color ?? null, null));

	return {
		groups,
		group(i) {
			const idx = colorIndex(primary, i);
			let group = byIndex[idx];
			if (group == null) {
				const color = primary[0][idx] ?? null;
				group = groups.get(color);
				if (group == null) {
					const fill = fills == null ? fillStyle : color;
					const outline = stroke ? colorAt(strokes, i, strokeStyle) : null;
					group = {fill, stroke: outline, path: fill == null && outline == null ? null : new Path2D()};
					groups.set(color, group);
				}
				byIndex[idx] = group;
			}
			return group;
		},
	};
}

export function paintPaths(groups, channel) {
	const paths = new Map();
	groups.forEach(group => {
		if (group?.[channel] != null) {
			const color = group[channel];
			const prev = paths.get(color);
			if (prev == null)
				paths.set(color, group.path);
			else if (isArr(prev))
				prev.push(group.path);
			else
				paths.set(color, [prev, group.path]);
		}
	});
	return paths;
}
