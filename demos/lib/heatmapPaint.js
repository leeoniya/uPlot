const bands = () => ({lo: [], hi: [], edges: [], cuts: [0, 0]});
const maxStrips = 384, maxTiles = 128, edgeTolerance = .48; // Device pixels; exclude near-ties at .5.

// Split only where the set of covering bins changes. Every device pixel in a
// band has the same candidates, even on a nonuniform or partially clipped axis.
function projectBands(axis, pixels, origin, size, gap, heights, rawX) {
	const {lo, hi, edges} = axis;
	axis.origin = origin;
	axis.size = size;
	if (!axis.at || axis.at.length <= size) axis.at = new Uint32Array(size + 65);
	const at = axis.at;
	at.fill(0, 1, size);
	at[0] = at[size] = 1;
	lo.length = hi.length = pixels.length - 1;
	for (let i = 0; i < lo.length; i++) {
		const start = (heights ? pixels[i + 1] : pixels[i]) + gap / 2;
		let end = heights ? pixels[i] : pixels[i + 1] - gap / 2;
		if (gap && heights) end = Math.min(end, start + heights[i]);
		if (!(end > start)) {
			lo[i] = hi[i] = 0;
			continue;
		}
		let a = Math.floor(start), b = Math.ceil(end);
		if (rawX && end - start < 1 && b - a > 1) {
			// Two touched columns: choose by the full midpoint, not the clipped sliver.
			const l = a === origin ? rawX(i) : start;
			const r = b === origin + size ? rawX(i + 1) : end;
			if (r - l < 1) {
				if ((l + r) / 2 < a + 1) b--;
				else a++;
			}
		}
		lo[i] = a - origin;
		hi[i] = b - origin;
		at[lo[i]] = at[hi[i]] = 1;
		if (gap && b - a > 1) {
			if (start > a) at[a + 1 - origin] = 1;
			if (end < b) at[b - 1 - origin] = 1;
		}
	}
	edges.length = 0;
	for (let p = 0; p <= size; p++) {
		if (at[p]) edges.push(p);
		at[p] = edges.length - 1;
	}
	for (let i = 0; i < lo.length; i++) {
		lo[i] = at[lo[i]];
		hi[i] = at[hi[i]];
	}
	axis.count = edges.length - 1;
}

const bandAt = (axis, pixel) => axis.at[Math.min(axis.size - 1, Math.floor(pixel) - axis.origin)];
const overlap = (p, start, end) => Math.min(p + 1, end) - Math.max(p, start);

// An integer-aligned stretch [a,b] is exact if its line crosses every internal
// band edge within half a device pixel. Intersect those slope intervals as b
// advances. Keep clear of sampling ties and bound the length of fractional blits.
function planBlits(axis) {
	const {count: n, edges, size, cuts} = axis;
	const step = size / n;
	cuts.length = 2; // Interleaved source and destination boundaries, starting at (0, 0).
	if (n === size || edges.every((p, i) => Math.abs(p - i * step) < edgeTolerance)) {
		cuts.push(n, size);
		return n;
	}
	for (let a = 0; n <= size * .875 && cuts.length <= 2 * maxStrips;) {
		let best = a + 1, lo = 0, hi = Infinity;
		for (let b = a + 1; b <= n && b - a <= 64; b++) {
			const len = b - a, span = edges[b] - edges[a], slope = span / len;
			if (len > 1 && span > 256) break;
			if (slope > lo && slope < hi) best = b;
			lo = Math.max(lo, (span - edgeTolerance) / len);
			hi = Math.min(hi, (span + edgeTolerance) / len);
			if (lo >= hi) break;
		}
		cuts.push(best, edges[best]);
		if (best === n) return n;
		a = best;
	}
	cuts.length = 2;
	cuts.push(size, size);
	return size;
}

// Describe an unchanged axis for a one-dimensional pass through the same blitter.
const identity = size => [0, 0, size, size];

function blit(ctx, src, x, y, ox, oy) {
	ctx.imageSmoothingEnabled = false;
	for (let j = 2; j < y.length; j += 2) {
		const sy = y[j - 2], dy = y[j - 1], sh = y[j] - sy, dh = y[j + 1] - dy;
		for (let i = 2; i < x.length; i += 2) {
			const sx = x[i - 2], dx = x[i - 1];
			ctx.drawImage(src, sx, sy, x[i] - sx, sh, ox + dx, oy + dy, x[i + 1] - dx, dh);
		}
	}
}

// Bucket both dimensions, including on shrink. Do not retain the product of unrelated historical maxima.
function fit(canvas, w, h) {
	const width = Math.ceil(w / 64) * 64, height = Math.ceil(h / 16) * 16;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
}

const scratch = (ctx, options) => ctx.canvas.ownerDocument.createElement('canvas').getContext('2d', options);

// Use the browser's CSS color parser and read all swatches in one transfer.
// Both views use native byte order, including the alpha byte.
function paletteWords(plotCtx, colors) {
	const ctx = scratch(plotCtx, {willReadFrequently: true});
	ctx.canvas.width = colors.length;
	ctx.canvas.height = 1;
	plotCtx.save();
	for (let i = 0; i < colors.length; i++) {
		// Resolve context-dependent CSS (e.g. currentColor) on the plot canvas.
		plotCtx.fillStyle = colors[i];
		ctx.fillStyle = plotCtx.fillStyle;
		ctx.fillRect(i, 0, 1, 1);
	}
	plotCtx.restore();
	return new Uint32Array(ctx.getImageData(0, 0, colors.length, 1).data.buffer);
}

export function createHeatmapPainter(hover = true) {
	const x = bands(), y = bands();
	const xCoverage = [];
	let surface, bridge, image, rgba, area, palette, words, winnerBuffer, usesCurrentColor, themeColor;

	function paint(u, {eachColumn, xs, rawX, ys, paintHeights, cellRows, rowBase, gapX, gapY, counts, colors, lookupColor}) {
		const {left, top, width, height} = u.bbox;
		if (!(width > 0 && height > 0)) {
			winnerBuffer = null;
			return;
		}
		const ox = Math.floor(left), oy = Math.floor(top);
		projectBands(x, xs, ox, Math.ceil(left + width) - ox, gapX, null, gapX ? null : rawX);
		projectBands(y, ys, oy, Math.ceil(top + height) - oy, gapY, paintHeights);
		const nx = x.count, n = nx * y.count;


		const {ctx} = u;
		if (colors !== palette) usesCurrentColor = colors.some(c => /currentcolor/i.test(c));
		const color = usesCurrentColor && ctx.canvas.ownerDocument.defaultView.getComputedStyle(ctx.canvas).color;
		if (colors !== palette || color !== themeColor) {
			words = paletteWords(ctx, colors);
			palette = colors;
			themeColor = color;
		}
		surface ??= scratch(ctx);
		const w = planBlits(x), h = planBlits(y);
		fit(surface.canvas, w, h);
		const stride = surface.canvas.width;
		if (image?.width !== stride || image.height !== surface.canvas.height) {
			image = surface.createImageData(stride, surface.canvas.height);
			rgba = new Uint32Array(image.data.buffer);
			area = new Float32Array(rgba.buffer);
		}
		// Without hover, gapless draws can overwrite the winning indices with their colors.
		// Gaps need the same ImageData space for coverage. Index + 1 reserves zero for empty bins.
		let winners = hover || gapX ? winnerBuffer : rgba;
		if (!winners || winners.length < n)
			winners = winnerBuffer = new Uint32Array(Math.max(n, Math.ceil((winners?.length ?? 0) * 1.25)));
		else winners.fill(0, 0, n);
		if (gapX) area.fill(0, 0, n);
		eachColumn((col, start, end) => {
			const l = x.lo[col], r = x.hi[col];
			if (l === r) return;
			// Dense gapless columns have one destination band. Walk only their Y spans.
			if (!gapX && r === l + 1) {
				for (let i = start; i < end; i++) {
					const row = cellRows[i] - rowBase, t = y.lo[row], b = y.hi[row];
					if (t === b) continue;
					const count = counts[i];
					for (let iy = t, k = t * nx + l; iy < b; iy++, k += nx) {
						const prev = winners[k];
						if (!prev || count > counts[prev - 1]) winners[k] = i + 1;
					}
				}
				return;
			}
			if (gapX) {
				const left = xs[col] + gapX / 2, right = xs[col + 1] - gapX / 2;
				for (let ix = l; ix < r; ix++) xCoverage[ix] = overlap(ox + x.edges[ix], left, right);
			}
			for (let i = start; i < end; i++) {
				const row = cellRows[i] - rowBase, t = y.lo[row], b = y.hi[row];
				if (t === b) continue;
				const count = counts[i], top = ys[row + 1] + gapY / 2;
				const bottom = gapX ? Math.min(ys[row], top + paintHeights[row]) : 0;
				for (let iy = t; iy < b; iy++) {
					const dy = gapX ? overlap(oy + y.edges[iy], top, bottom) : 0;
					for (let ix = l, k = iy * nx + l; ix < r; ix++, k++) {
						if (gapX) area[k] += dy * xCoverage[ix];
						// Runs visit sources in order. Equal counts keep the first.
						const prev = winners[k];
						if (!prev || count > counts[prev - 1]) winners[k] = i + 1;
					}
				}
			}
		});

		// Expand backwards so each output texel replaces only indices or coverage we already read.
		for (let row = y.count - 1, k = n - 1; row >= 0; row--) {
			const dst = (h === y.count ? row : y.edges[row]) * stride;
			for (let col = nx - 1; col >= 0; col--, k--) {
				const winner = winners[k], opacity = gapX ? area[k] : 1;
				const p = dst + (w === nx ? col : x.edges[col]);
				rgba[p] = winner ? words[lookupColor ? lookupColor(counts[winner - 1]) : 0] : 0;
				if (winner && opacity < 1) image.data[4 * p + 3] *= opacity;
				if (w !== nx) rgba.fill(rgba[p], p + 1, dst + x.edges[col + 1]);
			}
			if (h !== y.count) {
				const end = y.edges[row + 1] * stride;
				for (let p = dst + stride; p < end; p += stride) rgba.copyWithin(p, dst, dst + w);
			}
		}
		surface.putImageData(image, 0, 0, 0, 0, w, h);
		ctx.save();
		// Gapped spans already include the fractional plot clip in their coverage.
		if (!gapX && (left !== ox || top !== oy || width !== x.size || height !== y.size)) {
			ctx.beginPath();
			ctx.rect(left, top, width, height);
			ctx.clip();
		}
		const cols = x.cuts.length / 2 - 1, rows = y.cuts.length / 2 - 1;
		if (cols > 1 && rows > 1 && cols * rows > maxTiles) {
			// Two strip passes cost X + Y copies rather than X * Y. Expand the cheaper axis first.
			const yFirst = w * y.size < x.size * h;
			const bw = yFirst ? w : x.size, bh = yFirst ? y.size : h;
			bridge ??= scratch(ctx);
			fit(bridge.canvas, bw, bh);
			bridge.clearRect(0, 0, bw, bh);
			blit(bridge, surface.canvas, yFirst ? identity(w) : x.cuts, yFirst ? y.cuts : identity(h), 0, 0);
			blit(ctx, bridge.canvas, yFirst ? x.cuts : identity(bw), yFirst ? identity(bh) : y.cuts, ox, oy);
		}
		else blit(ctx, surface.canvas, x.cuts, y.cuts, ox, oy);
		ctx.restore();
	}

	if (!hover) return {paint};
	return {
		paint,
		winnerAt(px, py) {
			return winnerBuffer ? winnerBuffer[bandAt(y, py) * x.count + bandAt(x, px)] - 1 : -1;
		},
	};
}
