// CPU-only sink for the auxiliary benchmarks. The plugin builds its real RGBA buffer;
// retain the submitted region through strip blits, without timing a software canvas copy.
import assert from 'node:assert/strict';
import './instrument.mjs';

const noop = () => {};
export function checksumContext(type, options) {
	if (type !== '2d') return null;
	if (this.benchContext) return this.benchContext;
	if (options?.willReadFrequently) {
		// These benchmarks use a single row of opaque palette swatches.
		const sampler = new OffscreenCanvas(1, 1).getContext('2d');
		let row;
		return this.benchContext = {canvas: this,
			fillRect(x, y, w, h) {
				assert.ok(y === 0 && w === 1 && h === 1 && this.canvas.height === 1);
				row ??= new ImageData(this.canvas.width, 1);
				sampler.fillStyle = this.fillStyle;
				sampler.fillRect(0, 0, 1, 1);
				row.data.set(sampler.getImageData(0, 0, 1, 1).data, 4 * x);
			},
			getImageData(x, y, w, h) {
				assert.ok(x === 0 && y === 0 && w === row.width && h === 1);
				return row;
			},
		};
	}
	return this.benchContext = {canvas: this, blits: 0,
		clearRect() { this.upload = null; this.blits = 0; },
		createImageData: (w, h) => new ImageData(w, h),
		putImageData(image, x, y, sx, sy, w, h) {
			assert.ok(x === 0 && y === 0 && sx === 0 && sy === 0 && w <= image.width && h <= image.height);
			this.upload = {image, w, h};
		},
		drawImage(source) {
			this.upload = source.getContext('2d').upload;
			this.blits++;
		},
		...Object.fromEntries(['save', 'restore', 'stroke', 'fill', 'clip', 'beginPath', 'rect', 'moveTo', 'lineTo',
			'fillRect', 'fillText', 'translate', 'rotate', 'setLineDash', 'arc'].map(name => [name, noop])),
	};
}

// Call only outside timing. Exclude unused scratch capacity from the fingerprint.
export function rasterSignature(ctx) {
	assert.ok(ctx.blits > 0 && ctx.upload, 'No heatmap bitmap submitted to the plot');
	const {image, w, h} = ctx.upload, pixels = new Uint32Array(image.data.buffer);
	let painted = 0, hash = 2166136261;
	for (let y = 0; y < h; y++) for (let x = 0, i = y * image.width; x < w; x++, i++) {
		if (image.data[4 * i + 3]) painted++;
		hash = Math.imul(hash ^ pixels[i], 16777619);
	}
	assert.ok(painted > 0, 'Submitted heatmap bitmap is transparent');
	return [w, h, ctx.blits, painted, hash >>> 0];
}
