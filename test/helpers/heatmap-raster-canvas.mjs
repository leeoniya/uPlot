// Add bitmap transfers to instrument.mjs's recorder for one test. Keep its path/text
// methods and single-pixel CSS color sampler, rather than parsing the palette here.
export function installRasterCanvas(t, transfers) {
	const proto = HTMLCanvasElement.prototype;
	const sampler = new OffscreenCanvas(1, 1).getContext('2d');
	const contexts = new WeakMap();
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
		function rect(x, y, w, h, write) {
			const dst = bitmap();
			for (let py = Math.max(0, Math.ceil(y - .5)); py < Math.min(height, y + h - .5); py++)
				for (let px = Math.max(0, Math.ceil(x - .5)); px < Math.min(width, x + w - .5); px++)
					write(dst, py * width + px, px, py);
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
			createImageData: (w, h) => new ImageData(w, h),
			clearRect(x, y, w, h) { rect(x, y, w, h, (dst, i) => { dst[i] = 0; }); },
			fillRect(x, y, w, h) {
				sampler.fillStyle = this.fillStyle;
				sampler.fillRect(0, 0, 1, 1);
				const color = new Uint32Array(sampler.getImageData(0, 0, 1, 1).data.buffer)[0];
				rect(x, y, w, h, (dst, i) => { dst[i] = color; });
			},
			putImageData(image, x, y, dirtyX = 0, dirtyY = 0, width = image.width, height = image.height) {
				transfers?.uploads.push({canvas, width, height});
				const src = words(image);
				rect(x + dirtyX, y + dirtyY, width, height, (dst, i, px, py) => { dst[i] = src[(py - y) * image.width + px - x]; });
			},
			getImageData(x, y, w, h) {
				const image = new ImageData(w, h), out = words(image);
				rect(x, y, w, h, (src, i, px, py) => { out[(py - y) * w + px - x] = src[i]; });
				return image;
			},
			drawImage(source, ...args) {
				const [sx, sy, sw, sh, x, y, w = sw, h = sh] = args.length === 8 ? args : [0, 0, source.width, source.height, ...args];
				if (this.imageSmoothingEnabled && (sw !== w || sh !== h)) throw new Error('Smoothed scaling is not modeled');
				transfers?.blits.push({source, canvas});
				const src = source.getContext('2d').getImageData(sx, sy, sw, sh).data;
				const dst = new Uint8ClampedArray(bitmap().buffer);
				rect(x, y, w, h, (_, i, px, py) => {
					const coverage = clip == null ? 1 :
						Math.max(0, Math.min(px + 1, clip[2]) - Math.max(px, clip[0])) *
						Math.max(0, Math.min(py + 1, clip[3]) - Math.max(py, clip[1]));
					const s = 4 * (Math.floor((py + .5 - y) / h * sh) * sw + Math.floor((px + .5 - x) / w * sw)), d = 4 * i;
					// Source-over: a transparent texel leaves the previous strip contents intact.
					const alpha = coverage * src[s + 3] / 255;
					if (!alpha) return;
					const under = (1 - alpha) * dst[d + 3] / 255, out = alpha + under;
					for (let c = 0; c < 3; c++) dst[d + c] = (alpha * src[s + c] + under * dst[d + c]) / out;
					dst[d + 3] = out * 255;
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
