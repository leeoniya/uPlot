// Add bitmap transfers to instrument.mjs's recorder for one test. Keep its path/text
// methods and single-pixel CSS color sampler, rather than parsing the palette here.
export function installRasterCanvas(t, transfers) {
	const proto = HTMLCanvasElement.prototype;
	const sampler = new OffscreenCanvas(1, 1).getContext('2d');
	const contexts = new WeakMap();
	// Happy DOM's (width, height) overload allocates a boxed Array before the RGBA buffer.
	const createImageData = (w, h) => new ImageData(new Uint8ClampedArray(w * h * 4), w, h);
	const words = image => new Uint32Array(image.data.buffer, image.data.byteOffset, image.width * image.height);

	function wrap(canvas, base) {
		let width, height, pixels, pathRect, clip;
		const stack = [];
		function bitmap() {
			if (width !== canvas.width || height !== canvas.height) {
				width = canvas.width;
				height = canvas.height;
				pixels = new Uint32Array(width * height);
			}
			return pixels;
		}
		function rows(x, y, w, h, visit) {
			const dst = bitmap();
			const l = Math.max(0, Math.ceil(x - .5)), r = Math.min(width, Math.ceil(x + w - .5));
			if (l >= r) return;
			for (let py = Math.max(0, Math.ceil(y - .5)); py < Math.min(height, y + h - .5); py++)
				visit(dst, py, l, r);
		}
		function fill(x, y, w, h, color) {
			rows(x, y, w, h, (dst, py, l, r) => dst.fill(color, py * width + l, py * width + r));
		}
		return Object.setPrototypeOf({
			canvas, fillStyle: '#000000', imageSmoothingEnabled: true,
			save() { stack.push([clip, this.imageSmoothingEnabled]); },
			restore() { [clip, this.imageSmoothingEnabled] = stack.pop(); },
			beginPath() { pathRect = null; },
			rect(x, y, w, h) { pathRect = [x, y, x + w, y + h]; },
			fill(...args) {
				base.fill(...args);
				// Unbatched native square points fill the current rectangle, not a Path2D.
				if (args.length === 0 && pathRect) {
					const [l, t, r, b] = pathRect;
					this.fillRect(l, t, r - l, b - t);
				}
			},
			clip() { clip = pathRect; },
			createImageData,
			clearRect(x, y, w, h) { fill(x, y, w, h, 0); },
			fillRect(x, y, w, h) {
				sampler.fillStyle = this.fillStyle;
				sampler.fillRect(0, 0, 1, 1);
				const color = new Uint32Array(sampler.getImageData(0, 0, 1, 1).data.buffer)[0];
				fill(x, y, w, h, color);
			},
			putImageData(image, x, y, dirtyX = 0, dirtyY = 0, w = image.width, h = image.height) {
				transfers?.uploads.push({canvas, width: w, height: h});
				const src = words(image);
				rows(x + dirtyX, y + dirtyY, w, h, (dst, py, l, r) => {
					const row = (py - y) * image.width - x;
					dst.set(src.subarray(row + l, row + r), py * width + l);
				});
			},
			getImageData(x, y, w, h) {
				const image = createImageData(w, h), out = words(image);
				x = Math.trunc(x); y = Math.trunc(y);
				rows(x, y, w, h, (src, py, l, r) => out.set(src.subarray(py * width + l, py * width + r), (py - y) * w + l - x));
				return image;
			},
			drawImage(source, ...args) {
				const [sx, sy, sw, sh, x, y, w = sw, h = sh] = args.length === 8 ? args : [0, 0, source.width, source.height, ...args];
				if (this.imageSmoothingEnabled && (sw !== w || sh !== h)) throw new Error('Smoothed scaling is not modeled');
				transfers?.blits.push({source, canvas});
				const image = source.getContext('2d').getImageData(sx, sy, sw, sh), src = image.data, rgba = words(image);
				const dst = new Uint8ClampedArray(bitmap().buffer);
				rows(x, y, w, h, (pixels, py, l, r) => {
					const row = Math.floor((py + .5 - y) / h * sh) * sw, dy = py * width;
					const cy = clip == null ? 1 : Math.max(0, Math.min(py + 1, clip[3]) - Math.max(py, clip[1]));
					// A stretched one-texel column has the same source color across the row.
					if (sw === 1) {
						const alpha = src[4 * row + 3];
						if (alpha === 0) return;
						if (alpha === 255 && cy === 1 && (clip == null || l >= clip[0] && r <= clip[2])) {
							pixels.fill(rgba[row], dy + l, dy + r);
							return;
						}
					}
					for (let px = l; px < r; px++) {
						const texel = row + Math.floor((px + .5 - x) / w * sw), s = 4 * texel;
						const coverage = clip == null ? 1 : cy * Math.max(0, Math.min(px + 1, clip[2]) - Math.max(px, clip[0]));
						const alpha = coverage * src[s + 3] / 255;
						if (!alpha) continue;
						if (alpha === 1) pixels[dy + px] = rgba[texel];
						else {
							const d = 4 * (dy + px), under = (1 - alpha) * dst[d + 3] / 255, out = alpha + under;
							for (let c = 0; c < 3; c++) dst[d + c] = (alpha * src[s + c] + under * dst[d + c]) / out;
							dst[d + 3] = out * 255;
						}
					}
				});
			},
		}, base);
	}

	const original = proto.getContext;
	proto.getContext = function(type, ...args) {
		if (type !== '2d') return original.call(this, type, ...args);
		if (!contexts.has(this)) contexts.set(this, wrap(this, original.call(this, type, ...args)));
		return contexts.get(this);
	};
	t.after(() => { proto.getContext = original; });
}
